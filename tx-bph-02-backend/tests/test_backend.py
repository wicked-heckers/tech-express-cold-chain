"""Comprehensive verification suite for TX-BPH-02 production backend."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, update

from aci_margin import MondrianACI
from database import (
    alerts_log,
    get_session,
    init_db,
    insert_telemetry_record,
    telemetry_logs,
    verify_hash_chain,
)
from ml_residual import FrozenResidualPredictor
from physics_rta import classify_regime, estimate_vehicle_moving, solve_rta_two_node_ode
from rule_engine import compute_usp_mkt, evaluate_batch_state


@pytest.fixture()
def isolated_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> str:
    db_file = tmp_path / "test_coldchain.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setenv("ENV", "development")
    monkeypatch.setenv("ALLOW_DEMO_ENDPOINTS", "true")
    init_db(db_url)
    return db_url


def test_alcoa_sha256_chain_and_tamper_detection(isolated_db: str) -> None:
    with get_session(isolated_db) as session:
        for i in range(3):
            insert_telemetry_record(
                session,
                {
                    "batch_id": "TEST-CHAIN-01",
                    "timestamp": f"2026-04-22T14:30:0{i}Z",
                    "air_temp": 5.0 + i * 0.1,
                    "core_temp": 4.5,
                    "fan_amps": 1.15,
                    "door_open": 0,
                    "light_exposed": 0,
                    "lat": 20.4625,
                    "lon": 85.8830,
                    "is_offline_sync": False,
                },
                regime_class="NOMINAL",
            )
        valid_res = verify_hash_chain(session, "TEST-CHAIN-01")
        assert valid_res["valid"] is True
        assert valid_res["total_records"] == 3

        # Simulate direct DB tampering on row 2
        session.execute(
            update(telemetry_logs).where(telemetry_logs.c.id == 2).values(core_temp=4.9)
        )
        tamper_res = verify_hash_chain(session, "TEST-CHAIN-01")
        assert tamper_res["valid"] is False
        assert tamper_res["broken_at_id"] == 2


def test_usp_mkt_trap_vs_hard_freeze_lockout() -> None:
    temps = [5.2] * 22 + [-2.5] * 2
    mkt = compute_usp_mkt(temps)
    assert 4.4 <= mkt <= 4.8

    status, alerts, _ = evaluate_batch_state(
        batch_id="MKT-TRAP-01",
        drug_name="Trastuzumab",
        packaging_tier="ACTIVE_REEFER",
        core_temp=-2.5,
        air_temp=-3.1,
        regime_class="NOMINAL",
        rta_hours_mean=20.0,
        rta_hours_low=16.0,
        rolling_mkt_c=mkt,
        prev_state=None,
    )
    assert status["status"] == "QUARANTINED"
    assert status["release_lane"] == "QUARANTINE_LOCKOUT"
    assert any(a["alert_type"] == "HARD_FREEZE_LOCKOUT" for a in alerts)

    next_status, _, _ = evaluate_batch_state(
        batch_id="MKT-TRAP-01",
        drug_name="Trastuzumab",
        packaging_tier="ACTIVE_REEFER",
        core_temp=4.8,
        air_temp=5.2,
        regime_class="NOMINAL",
        rta_hours_mean=20.0,
        rta_hours_low=16.0,
        rolling_mkt_c=mkt,
        prev_state=status,
    )
    assert next_status["status"] == "QUARANTINED"
    assert next_status["release_lane"] == "QUARANTINE_LOCKOUT"


def test_five_regime_classifier_gps_speed_and_ode() -> None:
    assert classify_regime(9.0, 5.0, fan_amps=0.0, door_open=0, light_exposed=0) == "COMPRESSOR_KILL"
    assert classify_regime(15.5, 5.2, fan_amps=1.1, door_open=1, light_exposed=1) == "DOOR_OPEN_OPS"
    assert classify_regime(13.0, 4.0, fan_amps=1.1, door_open=0, light_exposed=0) == "PROBE_GAMING"
    assert classify_regime(5.0, 4.5, fan_amps=1.1, door_open=0, light_exposed=1) == "LIGHT_TAMPER"
    assert classify_regime(5.4, 4.6, fan_amps=1.15, door_open=0, light_exposed=0) == "NOMINAL"

    # Stationary truck over 5 minutes -> vehicle_moving=False -> no false COMPRESSOR_KILL
    assert estimate_vehicle_moving(20.4625, 85.8830, 20.4625, 85.8830, dt_hours=5.0 / 60.0) is False
    assert estimate_vehicle_moving(20.4625, 85.8830, 20.5000, 85.9000, dt_hours=5.0 / 60.0) is True

    rta_eps = solve_rta_two_node_ode(4.5, 4.2, t_amb_c=46.0, solar_w_m2=880.0, fan_amps=0.0, door_open=0, packaging_tier="EPS_GEL")
    rta_vip = solve_rta_two_node_ode(4.5, 4.2, t_amb_c=46.0, solar_w_m2=880.0, fan_amps=0.0, door_open=0, packaging_tier="VIP_PCM")
    assert rta_vip > rta_eps * 2.0


def test_frozen_ml_and_mondrian_aci() -> None:
    predictor = FrozenResidualPredictor()
    sha = predictor.load_and_verify()
    assert len(sha) == 64

    pred = predictor.predict(
        t_amb_c=46.0,
        solar_w_m2=900.0,
        hour_of_day=13.0,
        lat=20.4625,
        lon=85.8830,
        fan_amps=0.0,
        door_open=0,
        packaging_tier="EPS_GEL",
    )
    assert pred.delta_t_delay_hours > 0.0
    assert pred.delta_k_asset >= 1.0

    aci = MondrianACI()
    normal_res = aci.update_and_bound("PASSIVE_SHIPPER", rta_hours_mean=24.0, delta_t_delay_hours=1.5, t_amb_c=32.0)
    heat_res = aci.update_and_bound("PASSIVE_SHIPPER", rta_hours_mean=24.0, delta_t_delay_hours=1.5, t_amb_c=46.0)
    assert heat_res.quantile_margin_hours >= normal_res.quantile_margin_hours
    assert heat_res.rta_hours_low <= normal_res.rta_hours_low


def test_api_endpoints_websocket_and_qp_signoff(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        h = client.get("/health")
        assert h.status_code == 200
        assert len(h.json()["model_sha256"]) == 64

        cfg = client.get("/config/public")
        assert cfg.status_code == 200
        assert "mapbox_access_token" in cfg.json()

        with client.websocket_connect("/ws/live") as ws:
            res = client.post(
                "/telemetry",
                json={
                    "batch_id": "KOL-CTC-001",
                    "timestamp": "2026-04-22T14:30:05Z",
                    "air_temp": 5.4,
                    "core_temp": 4.6,
                    "fan_amps": 1.15,
                    "door_open": 0,
                    "light_exposed": 0,
                    "lat": 20.4625,
                    "lon": 85.8830,
                    "is_offline_sync": False,
                },
            )
            assert res.status_code == 200
            body = res.json()
            assert body["batch_status"]["status"] == "SAFE"
            assert body["batch_status"]["release_lane"] == "ZERO_TOUCH"

            ws_msg = ws.receive_json()
            assert ws_msg["event"] == "telemetry_update"
            assert ws_msg["batch_status"]["batch_id"] == "KOL-CTC-001"

        replay = client.post(
            "/telemetry/batch",
            json=[
                {
                    "batch_id": "OFFLINE-002",
                    "timestamp": "2026-04-22T15:05:00Z",
                    "air_temp": 5.1,
                    "core_temp": 4.7,
                    "fan_amps": 1.15,
                    "door_open": 0,
                    "light_exposed": 0,
                    "lat": 20.4625,
                    "lon": 85.8830,
                    "is_offline_sync": True,
                },
                {
                    "batch_id": "OFFLINE-002",
                    "timestamp": "2026-04-22T15:02:00Z",
                    "air_temp": -3.0,
                    "core_temp": -2.5,
                    "fan_amps": 1.25,
                    "door_open": 0,
                    "light_exposed": 0,
                    "lat": 20.4625,
                    "lon": 85.8830,
                    "is_offline_sync": True,
                },
            ],
        )
        assert replay.status_code == 200
        assert replay.json()["batch_status"]["status"] == "QUARANTINED"

        gate = client.get("/pre-dispatch?corridor=NH16&drug=Trastuzumab&packaging=EPS_GEL&heatwave_demo=true")
        assert gate.status_code == 200
        gate_json = gate.json()
        assert gate_json["dispatch_allowed"] is False
        assert gate_json["recommended_packaging"] == "VIP_PCM"
        assert "routing_source" in gate_json

        client.post("/demo/trigger/reset_batch?batch_id=DEMO-MKT-01")
        mkt_demo = client.post("/demo/trigger/freeze_mkt_trap?batch_id=DEMO-MKT-01")
        assert mkt_demo.status_code == 200
        assert mkt_demo.json()["batch_status"]["status"] == "QUARANTINED"

        sign = client.post(
            "/audit-dossier/DEMO-MKT-01/sign",
            json={
                "qp_name": "Dr. S. Mohanty",
                "qp_license_id": "CDSCO-QP-OD-441",
                "decision": "QUARANTINED",
                "notes": "Hard freeze verified",
            },
        )
        assert sign.status_code == 200
        assert sign.json()["status"] == "SIGNED"

        dossier = client.get("/audit-dossier/DEMO-MKT-01")
        assert dossier.status_code == 200
        d_json = dossier.json()
        assert d_json["alcoa_hash_chain"]["valid"] is True
        assert d_json["usp_mkt_vs_biological_rules"]["mkt_trap_detected"] is True
        assert d_json["qa_qp_signoff_block"]["qp_name"] == "Dr. S. Mohanty"

        assert client.get("/").status_code == 200
        assert client.get("/pre-dispatch?packaging=CARDBOARD").status_code == 400
        assert client.post("/telemetry/batch", json=[]).status_code == 400
        assert client.get("/audit-dossier/NONEXISTENT").status_code == 404
        assert client.post("/demo/trigger/unknown_scenario").status_code == 404


def test_production_auth_and_alert_dedup(isolated_db: str, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    from main import app

    with pytest.raises(ValueError):
        compute_usp_mkt([-273.15])

    bad_hash = tmp_path / "bad.sha256"
    bad_hash.write_text('{"filename":"residual_lgbm_v1.joblib","sha256":"deadbeef"}', encoding="utf-8")
    tampered_ml = FrozenResidualPredictor(hash_path=bad_hash)
    with pytest.raises(RuntimeError, match="SHA-256 mismatch"):
        tampered_ml.load_and_verify()

    with TestClient(app) as client:
        for sec in ("00", "03"):
            r = client.post(
                "/telemetry",
                json={
                    "batch_id": "DEDUP-01",
                    "timestamp": f"2026-04-22T14:00:{sec}Z",
                    "air_temp": 10.2,
                    "core_temp": 5.8,
                    "fan_amps": 0.0,
                    "door_open": 0,
                    "light_exposed": 0,
                    "lat": 20.4625,
                    "lon": 85.8830,
                },
            )
            assert r.status_code == 200

        with get_session(isolated_db) as session:
            cnt = session.execute(
                select(func.count())
                .select_from(alerts_log)
                .where(alerts_log.c.batch_id == "DEDUP-01", alerts_log.c.is_active == 1)
            ).scalar_one()
            assert cnt == 1

        # Production mode enforces X-Device-Key & disables demo endpoints
        monkeypatch.setenv("ENV", "production")
        monkeypatch.setenv("ALLOW_DEMO_ENDPOINTS", "false")
        monkeypatch.setenv("DEVICE_API_KEY", "prod-secret-key")

        unauth = client.post(
            "/telemetry",
            json={
                "batch_id": "DEDUP-01",
                "timestamp": "2026-04-22T14:00:06Z",
                "air_temp": 5.5,
                "core_temp": 5.2,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert unauth.status_code == 401
        assert client.post("/demo/trigger/reset_batch").status_code == 403


def test_deep_scenarios_nan_tor_exhaustion_and_multibatch(isolated_db: str) -> None:
    from main import app

    # 1. NaN / Inf guard in evaluate_batch_state
    with pytest.raises(ValueError, match="finite"):
        evaluate_batch_state(
            batch_id="NAN-01",
            drug_name="Trastuzumab",
            packaging_tier="ACTIVE_REEFER",
            core_temp=float("nan"),
            air_temp=5.0,
            regime_class="NOMINAL",
            rta_hours_mean=10.0,
            rta_hours_low=8.0,
            rolling_mkt_c=5.0,
            prev_state=None,
        )

    # 2. DS18B20 -127.0C sensor fault triggers SENSOR_FAULT + QUARANTINED
    ds_status, ds_alerts, _ = evaluate_batch_state(
        batch_id="FAULT-127",
        drug_name="Trastuzumab",
        packaging_tier="ACTIVE_REEFER",
        core_temp=-127.0,
        air_temp=5.0,
        regime_class="NOMINAL",
        rta_hours_mean=10.0,
        rta_hours_low=8.0,
        rolling_mkt_c=4.0,
        prev_state=None,
    )
    assert ds_status["status"] == "QUARANTINED"
    assert any(a["alert_type"] == "SENSOR_FAULT" for a in ds_alerts)

    # 3. Full TOR exhaustion -> permanent QUARANTINED even after cooling back to 4.5C
    state = None
    for _ in range(25):  # 25 * 60 min = 1500 min > Trastuzumab 1440 min budget
        state, alerts, _ = evaluate_batch_state(
            batch_id="TOR-EX-01",
            drug_name="Trastuzumab",
            packaging_tier="ACTIVE_REEFER",
            core_temp=15.0,
            air_temp=18.0,
            regime_class="NOMINAL",
            rta_hours_mean=0.0,
            rta_hours_low=0.0,
            rolling_mkt_c=12.0,
            prev_state=state,
            dt_min=60.0,
        )
    assert state is not None
    assert state["tor_remaining_min"] == 0.0
    assert state["status"] == "QUARANTINED"
    assert state["release_lane"] == "QUARANTINE_LOCKOUT"

    cooled_state, _, _ = evaluate_batch_state(
        batch_id="TOR-EX-01",
        drug_name="Trastuzumab",
        packaging_tier="ACTIVE_REEFER",
        core_temp=4.5,
        air_temp=4.8,
        regime_class="NOMINAL",
        rta_hours_mean=15.0,
        rta_hours_low=12.0,
        rolling_mkt_c=9.0,
        prev_state=state,
        dt_min=0.05,
    )
    assert cooled_state["status"] == "QUARANTINED"

    # 4. API validation & multi-batch replay response
    with TestClient(app) as client:
        bad_pkg = client.post(
            "/telemetry",
            json={
                "batch_id": "BAD-PKG",
                "timestamp": "2026-04-22T14:00:00Z",
                "air_temp": 5.0,
                "core_temp": 4.5,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
                "packaging_tier": "CARDBOARD",
            },
        )
        assert bad_pkg.status_code == 422

        multi = client.post(
            "/telemetry/batch",
            json=[
                {
                    "batch_id": "MB-A",
                    "timestamp": "2026-04-22T10:00:00Z",
                    "air_temp": 5.0,
                    "core_temp": 4.5,
                    "fan_amps": 1.15,
                    "door_open": 0,
                    "light_exposed": 0,
                    "lat": 20.4625,
                    "lon": 85.8830,
                },
                {
                    "batch_id": "MB-B",
                    "timestamp": "2026-04-22T10:30:00Z",
                    "air_temp": 5.0,
                    "core_temp": 4.5,
                    "fan_amps": 1.15,
                    "door_open": 0,
                    "light_exposed": 0,
                    "lat": 20.4625,
                    "lon": 85.8830,
                },
            ],
        )
        assert multi.status_code == 200
        assert set(multi.json()["batch_statuses"].keys()) == {"MB-A", "MB-B"}

        # Signing non-existent batch returns 404
        missing_sign = client.post(
            "/audit-dossier/DOES-NOT-EXIST/sign",
            json={
                "qp_name": "Dr. S. Mohanty",
                "qp_license_id": "CDSCO-QP-OD-441",
                "decision": "QUARANTINED",
                "notes": "Test",
            },
        )
        assert missing_sign.status_code == 404

        # Pre-registered batch manifest via POST /batches
        reg = client.post(
            "/batches",
            json={
                "batch_id": "REG-VIP-01",
                "drug_name": "Adalimumab",
                "packaging_tier": "VIP_PCM",
                "origin": "Kolkata",
                "destination": "Cuttack",
            },
        )
        assert reg.status_code == 200
        assert reg.json()["status"] == "REGISTERED"

        pkt_res = client.post(
            "/telemetry",
            json={
                "batch_id": "REG-VIP-01",
                "timestamp": "2026-04-22T14:00:00Z",
                "air_temp": 5.0,
                "core_temp": 4.5,
                "fan_amps": 0.0,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert pkt_res.status_code == 200
        assert pkt_res.json()["batch_status"]["drug_name"] == "Adalimumab"
        assert pkt_res.json()["batch_status"]["packaging_tier"] == "VIP_PCM"
