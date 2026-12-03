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
    import main

    db_file = tmp_path / "test_coldchain.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setenv("ENV", "development")
    monkeypatch.setenv("ALLOW_DEMO_ENDPOINTS", "true")
    monkeypatch.setenv("REDIS_URL", "redis://127.0.0.1:63999/0")
    main.aci_engine = MondrianACI()
    main.demo_ambient_override_c = None
    main.redis_store.redis_url = "redis://127.0.0.1:63999/0"
    main.redis_store._sync_client = None
    main.redis_store._async_client = None
    main.redis_store.available = False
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
    assert classify_regime(17.0, 4.0, fan_amps=1.1, door_open=0, light_exposed=0) == "PROBE_GAMING"
    assert classify_regime(13.0, 4.0, fan_amps=1.1, door_open=0, light_exposed=0) == "NOMINAL"
    assert classify_regime(17.0, 4.0, fan_amps=1.1, door_open=0, light_exposed=1) == "LIGHT_TAMPER"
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


def test_task001_qa_manifest_dossier_ws_auth_and_quarantine_signoff_guard(
    isolated_db: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    from starlette.websockets import WebSocketDisconnect
    from main import app

    with TestClient(app) as client:
        # Seed a quarantined batch in dev before switching to production
        res = client.post(
            "/telemetry",
            json={
                "batch_id": "AUTH-LOCK-01",
                "timestamp": "2026-04-22T14:00:00Z",
                "air_temp": -3.0,
                "core_temp": -2.0,
                "fan_amps": 1.2,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert res.status_code == 200
        assert res.json()["batch_status"]["release_lane"] == "QUARANTINE_LOCKOUT"

        monkeypatch.setenv("ENV", "production")
        monkeypatch.setenv("ALLOW_DEMO_ENDPOINTS", "false")
        monkeypatch.setenv("DEVICE_API_KEY", "prod-device-secret-99")
        monkeypatch.setenv("QA_API_KEY", "prod-qa-secret-99")

        # Valid device key works for telemetry, but cannot call QA endpoints
        ok_tel = client.post(
            "/telemetry",
            headers={"X-Device-Key": "prod-device-secret-99"},
            json={
                "batch_id": "AUTH-SAFE-01",
                "timestamp": "2026-04-22T14:01:00Z",
                "air_temp": 5.0,
                "core_temp": 4.5,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert ok_tel.status_code == 200

        # Unauthenticated / wrong-key QA endpoints must reject with 401
        assert client.post("/batches", json={"batch_id": "UNAUTH-01"}).status_code == 401
        assert client.get("/pre-dispatch?packaging=EPS_GEL").status_code == 401
        assert client.get("/audit-dossier/AUTH-LOCK-01").status_code == 401
        assert (
            client.post(
                "/audit-dossier/AUTH-LOCK-01/sign",
                headers={"X-Device-Key": "prod-device-secret-99"},
                json={
                    "qp_name": "Attacker",
                    "qp_license_id": "FAKE-001",
                    "decision": "RELEASED",
                },
            ).status_code
            == 401
        )

        # WebSocket rejects unauthenticated connection in production
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect("/ws/live") as ws:
                ws.receive_text()

        # Authenticated QA key works for /batches, /audit-dossier
        qa_headers = {"X-QA-Key": "prod-qa-secret-99"}
        assert client.post("/batches", headers=qa_headers, json={"batch_id": "AUTH-REG-01"}).status_code == 200
        assert client.get("/audit-dossier/AUTH-LOCK-01", headers=qa_headers).status_code == 200

        # Cannot certify RELEASED on a QUARANTINE_LOCKOUT batch
        bad_release = client.post(
            "/audit-dossier/AUTH-LOCK-01/sign",
            headers=qa_headers,
            json={
                "qp_name": "Dr. S. Mohanty",
                "qp_license_id": "CDSCO-QP-OD-441",
                "decision": "RELEASED",
                "notes": "Override attempt",
            },
        )
        assert bad_release.status_code == 409

        # Authenticated WS connection succeeds
        with client.websocket_connect("/ws/live?token=prod-qa-secret-99"):
            pass


def test_task002_full_dossier_hash_and_signature_freshness(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        r1 = client.post(
            "/telemetry",
            json={
                "batch_id": "DOSSIER-HASH-01",
                "timestamp": "2026-04-22T14:00:00Z",
                "air_temp": 5.0,
                "core_temp": 4.5,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert r1.status_code == 200

        sign = client.post(
            "/audit-dossier/DOSSIER-HASH-01/sign",
            json={
                "qp_name": "Dr. S. Mohanty",
                "qp_license_id": "CDSCO-QP-OD-441",
                "decision": "RELEASED",
                "notes": "Initial clean lot",
            },
        )
        assert sign.status_code == 200

        dossier_clean = client.get("/audit-dossier/DOSSIER-HASH-01").json()
        assert dossier_clean["qa_qp_signoff_block"]["signature_valid_for_current_state"] is True
        assert (
            dossier_clean["qa_qp_signoff_block"]["dossier_sha256"]
            == dossier_clean["qa_qp_signoff_block"]["current_dossier_sha256"]
        )

        # Post-sign excursion invalidates prior RELEASED signature
        r2 = client.post(
            "/telemetry",
            json={
                "batch_id": "DOSSIER-HASH-01",
                "timestamp": "2026-04-22T14:05:00Z",
                "air_temp": -3.5,
                "core_temp": -2.5,
                "fan_amps": 1.2,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert r2.status_code == 200

        dossier_stale = client.get("/audit-dossier/DOSSIER-HASH-01").json()
        assert dossier_stale["qa_qp_signoff_block"]["signature_valid_for_current_state"] is False
        assert (
            dossier_stale["qa_qp_signoff_block"]["dossier_sha256"]
            != dossier_stale["qa_qp_signoff_block"]["current_dossier_sha256"]
        )


def test_task003_chronological_replay_and_elapsed_tor(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        # 1. Live telemetry computes elapsed dt_min from previous packet timestamp
        t1 = client.post(
            "/telemetry",
            json={
                "batch_id": "TOR-LIVE-01",
                "timestamp": "2026-04-22T15:00:00Z",
                "air_temp": 12.0,
                "core_temp": 11.0,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert t1.status_code == 200
        tor_after_1 = t1.json()["batch_status"]["tor_remaining_min"]

        t2 = client.post(
            "/telemetry",
            json={
                "batch_id": "TOR-LIVE-01",
                "timestamp": "2026-04-22T15:10:00Z",
                "air_temp": 12.0,
                "core_temp": 11.0,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert t2.status_code == 200
        tor_after_2 = t2.json()["batch_status"]["tor_remaining_min"]
        assert abs((tor_after_1 - tor_after_2) - 10.0) < 0.05

        # 2. Live packet arrives at 14:30, then older offline dead-zone packets (14:00, 14:20) replay
        live_later = client.post(
            "/telemetry",
            json={
                "batch_id": "REPLAY-CHRONO-01",
                "timestamp": "2026-04-22T14:30:00Z",
                "air_temp": 5.0,
                "core_temp": 4.6,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert live_later.status_code == 200

        replay = client.post(
            "/telemetry/batch",
            json=[
                {
                    "batch_id": "REPLAY-CHRONO-01",
                    "timestamp": "2026-04-22T14:20:00Z",
                    "air_temp": 12.0,
                    "core_temp": 10.5,
                    "fan_amps": 1.15,
                    "door_open": 0,
                    "light_exposed": 0,
                    "lat": 20.4625,
                    "lon": 85.8830,
                    "is_offline_sync": True,
                },
                {
                    "batch_id": "REPLAY-CHRONO-01",
                    "timestamp": "2026-04-22T14:00:00Z",
                    "air_temp": 12.0,
                    "core_temp": 10.5,
                    "fan_amps": 1.15,
                    "door_open": 0,
                    "light_exposed": 0,
                    "lat": 20.4625,
                    "lon": 85.8830,
                    "is_offline_sync": True,
                },
            ],
        )
        assert replay.status_code == 200
        bs = replay.json()["batch_status"]
        # Chronological state ends at 14:30 (cooled back to 4.6C), with ~30m TOR deducted
        assert bs["tor_remaining_min"] <= 1420.0
        assert bs["release_lane"] == "HUMAN_QA_HOLD"
        # Active TOR_EXCURSION_ACTIVE from 14:00-14:20 must be resolved by 14:30 nominal reading
        active_types = {a["alert_type"] for a in replay.json()["active_alerts"]}
        assert "TOR_EXCURSION_ACTIVE" not in active_types


def test_task004_xss_and_batch_id_validation(isolated_db: str) -> None:
    from main import UI_HTML_PATH, app

    with TestClient(app) as client:
        xss_pkt = client.post(
            "/telemetry",
            json={
                "batch_id": "<img src=x onerror=alert(1)>",
                "timestamp": "2026-04-22T14:00:00Z",
                "air_temp": 5.0,
                "core_temp": -2.0,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert xss_pkt.status_code == 422

        too_long = client.post(
            "/batches",
            json={"batch_id": "A" * 65},
        )
        assert too_long.status_code == 422

    html = UI_HTML_PATH.read_text(encoding="utf-8")
    assert "box.innerHTML = alerts.map" not in html
    assert "textContent" in html


def test_task005_prod_secret_guard_cors_bytesio_and_docker_hardening(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from config import Settings
    from main import _build_cors_options, validate_production_config

    cors_opts = _build_cors_options("*")
    assert cors_opts["allow_credentials"] is False

    bad_prod = Settings(
        env="production",
        device_api_key="tx-bph-02-dev-key",
        qa_api_key="prod-qa-ok-key",
        cors_allow_origins="https://dashboard.example.com",
    )
    with pytest.raises(RuntimeError, match="DEVICE_API_KEY"):
        validate_production_config(bad_prod)

    bad_cors_prod = Settings(
        env="production",
        device_api_key="real-prod-device-key",
        qa_api_key="real-prod-qa-key",
        cors_allow_origins="*",
    )
    with pytest.raises(RuntimeError, match="CORS_ALLOW_ORIGINS"):
        validate_production_config(bad_cors_prod)

    # Verify ml_residual loads via BytesIO (no path-based TOCTOU)
    ml_src = (Path(__file__).resolve().parent.parent / "ml_residual.py").read_text(encoding="utf-8")
    assert "BytesIO" in ml_src

    dockerfile_src = (Path(__file__).resolve().parent.parent / "Dockerfile").read_text(encoding="utf-8")
    assert "USER " in dockerfile_src


def test_task006_concurrent_sqlite_hash_chain_no_fork(isolated_db: str) -> None:
    from concurrent.futures import ThreadPoolExecutor

    def _write_one(idx: int) -> None:
        with get_session(isolated_db) as session:
            insert_telemetry_record(
                session,
                {
                    "batch_id": "RACE-SQLITE-01",
                    "timestamp": f"2026-04-22T14:00:{idx:02d}Z",
                    "air_temp": 5.0,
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

    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = [pool.submit(_write_one, i) for i in range(16)]
        for f in futures:
            f.result()

    with get_session(isolated_db) as session:
        check = verify_hash_chain(session, "RACE-SQLITE-01")
        assert check["valid"] is True
        assert check["total_records"] == 16


def test_task007_light_tamper_low_rta_and_tor_resolution() -> None:
    # 1. LIGHT_TAMPER triggers WARNING, HUMAN_QA_HOLD, and alert
    st_light, al_light, _ = evaluate_batch_state(
        batch_id="LIGHT-01",
        drug_name="Trastuzumab",
        packaging_tier="ACTIVE_REEFER",
        core_temp=4.5,
        air_temp=5.0,
        regime_class="LIGHT_TAMPER",
        rta_hours_mean=20.0,
        rta_hours_low=15.0,
        rolling_mkt_c=4.5,
        prev_state=None,
    )
    assert st_light["status"] == "WARNING"
    assert st_light["release_lane"] == "HUMAN_QA_HOLD"
    assert any(a["alert_type"] == "LIGHT_TAMPER" for a in al_light)

    # 2. LOW_RTA_RESCUE emitted when core <= 8.0C and rta_hours_low < 6.0h
    st_rta, al_rta, _ = evaluate_batch_state(
        batch_id="RTA-01",
        drug_name="Trastuzumab",
        packaging_tier="EPS_GEL",
        core_temp=7.2,
        air_temp=7.8,
        regime_class="NOMINAL",
        rta_hours_mean=4.5,
        rta_hours_low=2.5,
        rolling_mkt_c=6.0,
        prev_state=None,
    )
    assert st_rta["status"] == "WARNING"
    assert any(a["alert_type"] == "LOW_RTA_RESCUE" for a in al_rta)

    # 3. TOR_EXCURSION_ACTIVE resolved when TOR_EXHAUSTED_LOCKOUT triggers
    st_ex, al_ex, res_ex = evaluate_batch_state(
        batch_id="TOR-RES-01",
        drug_name="Trastuzumab",
        packaging_tier="ACTIVE_REEFER",
        core_temp=12.0,
        air_temp=14.0,
        regime_class="NOMINAL",
        rta_hours_mean=0.0,
        rta_hours_low=0.0,
        rolling_mkt_c=11.0,
        prev_state={
            "status": "WARNING",
            "tor_remaining_min": 5.0,
            "release_lane": "HUMAN_QA_HOLD",
        },
        dt_min=10.0,
    )
    assert st_ex["status"] == "QUARANTINED"
    assert any(a["alert_type"] == "TOR_EXHAUSTED_LOCKOUT" for a in al_ex)
    assert "TOR_EXCURSION_ACTIVE" in res_ex


def test_task008_aci_no_flood_redis_recovery_and_async_offload(monkeypatch: pytest.MonkeyPatch) -> None:
    from redis_store import RedisStore

    aci = MondrianACI()
    base_margin = aci.update_and_bound("PASSIVE_SHIPPER", 24.0, 1.5, t_amb_c=32.0).quantile_margin_hours
    for _ in range(70):
        hot = aci.update_and_bound("PASSIVE_SHIPPER", 24.0, 1.5, t_amb_c=46.0)
        assert hot.quantile_margin_hours > base_margin

    # After heatwave ends, unpolluted calibration window returns to normal margin
    post_heat = aci.update_and_bound("PASSIVE_SHIPPER", 24.0, 1.5, t_amb_c=32.0).quantile_margin_hours
    assert abs(post_heat - base_margin) < 0.25

    # RedisStore.save_aci_state retries connect_sync when _sync_client is None
    store = RedisStore(redis_url="redis://127.0.0.1:63999/0")
    attempts = {"n": 0}

    def fake_connect() -> bool:
        attempts["n"] += 1
        return False

    monkeypatch.setattr(store, "connect_sync", fake_connect)
    store.save_aci_state(aci)
    assert attempts["n"] == 1

    # Confirm telemetry endpoints offload _process_packet_sync via asyncio.to_thread
    main_src = (Path(__file__).resolve().parent.parent / "main.py").read_text(encoding="utf-8")
    assert "asyncio.to_thread(_process_packet_sync" in main_src


def test_task009_physics_cold_door_drug_validation_and_weather_guard(
    isolated_db: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    from main import app
    from rule_engine import get_molecule_profile

    # 1. Open door with light exposed at low ambient air_temp must NOT be NOMINAL
    assert classify_regime(10.0, 5.0, fan_amps=1.1, door_open=1, light_exposed=1) == "DOOR_OPEN_OPS"

    # 2. Unknown drug fails closed instead of silently coercing to Trastuzumab
    with pytest.raises(ValueError, match="Unknown"):
        get_molecule_profile("UnknownBiologic")

    # 3. Unknown packaging in ML falls back conservatively to EPS_GEL (0.0)
    from ml_residual import PACKAGING_CODE_MAP

    assert PACKAGING_CODE_MAP.get("UNKNOWN_TIER", 0.0) == 0.0

    # 4. API rejects unknown drug_name with 422 and handles null Open-Meteo arrays gracefully
    with TestClient(app) as client:
        bad_drug = client.post(
            "/telemetry",
            json={
                "batch_id": "BAD-DRUG-01",
                "timestamp": "2026-04-22T14:00:00Z",
                "air_temp": 5.0,
                "core_temp": 4.5,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
                "drug_name": "UnknownBiologic",
            },
        )
        assert bad_drug.status_code == 422

        async def fake_weather(*_args, **_kwargs):
            return {"hourly": {"temperature_2m": [None, 39.5], "shortwave_radiation": [None, 800.0]}}, "mock_weather"

        async def fake_route(*_args, **_kwargs):
            return 10.5, 440.0, "mock_route"

        monkeypatch.setattr("main._fetch_nh16_weather", fake_weather)
        monkeypatch.setattr("main._fetch_route_eta", fake_route)

        gate_vip = client.get("/pre-dispatch?packaging=VIP_PCM&heatwave_demo=true")
        assert gate_vip.status_code == 200
        # Even if blocked or approved, VIP_PCM must never be told to "Upgrade to 60-hour VIP_PCM"
        if not gate_vip.json()["dispatch_allowed"]:
            assert "Upgrade to 60-hour VIP_PCM" not in gate_vip.json()["recommendation"]


def test_task010_bounds_weighted_mkt_haversine_health_and_dockerignore(isolated_db: str) -> None:
    from main import app
    from rule_engine import compute_time_weighted_mkt

    # 1. Time-weighted MKT weights longer intervals proportionally
    # 59 minutes at 8.0C + 1 minute at 2.0C -> weighted MKT much closer to 8.0 than unweighted mean (~5.3)
    weighted = compute_time_weighted_mkt([(8.0, 59.0), (2.0, 1.0)])
    assert weighted > 7.5

    with TestClient(app) as client:
        # 2. Out-of-bounds lat/temp rejected with 422
        bad_geo = client.post(
            "/telemetry",
            json={
                "batch_id": "GEO-01",
                "timestamp": "2026-04-22T14:00:00Z",
                "air_temp": 5.0,
                "core_temp": 4.5,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 120.0,
                "lon": 85.8830,
            },
        )
        assert bad_geo.status_code == 422

        bad_temp = client.post(
            "/telemetry",
            json={
                "batch_id": "TEMP-01",
                "timestamp": "2026-04-22T14:00:00Z",
                "air_temp": 5.0,
                "core_temp": -300.0,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert bad_temp.status_code == 422

        # 3. /health includes db_connected check
        h = client.get("/health")
        assert h.status_code == 200
        assert h.json()["db_connected"] is True

    dockerignore = (Path(__file__).resolve().parent.parent / ".dockerignore").read_text(encoding="utf-8")
    assert ".env" in dockerignore


def test_task011_frontend_hardening_and_a11y() -> None:
    from main import UI_HTML_PATH

    html = UI_HTML_PATH.read_text(encoding="utf-8")
    assert "<main" in html
    assert 'for="batch-id"' in html
    assert 'id="qp-decision"' in html
    assert "decision: \"QUARANTINED\"" not in html
    assert "min(100%, 340px)" in html
    assert "aria-live=" in html
    assert "color-scheme: dark" in html
    # Mapbox GL JS should not be render-blocked in <head> when unconfigured
    assert '<script src="https://api.mapbox.com/mapbox-gl-js' not in html


def test_task012_alert_resolution_freeze_proximity_and_weather_fallback(
    isolated_db: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    import httpx
    from main import app

    # 1. Freeze-proximity zone (0.0 <= core_temp < 2.0) -> WARNING + HUMAN_QA_HOLD (not QUARANTINED)
    st_fp, _, _ = evaluate_batch_state(
        batch_id="FP-01",
        drug_name="Trastuzumab",
        packaging_tier="ACTIVE_REEFER",
        core_temp=1.2,
        air_temp=1.5,
        regime_class="NOMINAL",
        rta_hours_mean=25.0,
        rta_hours_low=20.0,
        rolling_mkt_c=2.5,
        prev_state=None,
    )
    assert st_fp["status"] == "WARNING"
    assert st_fp["release_lane"] == "HUMAN_QA_HOLD"

    with TestClient(app) as client:
        # 2. Alert creation & automatic resolution when COMPRESSOR_KILL clears
        tamper = client.post(
            "/telemetry",
            json={
                "batch_id": "RESOLVE-01",
                "timestamp": "2026-04-22T14:00:00Z",
                "air_temp": 10.5,
                "core_temp": 5.5,
                "fan_amps": 0.0,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert tamper.status_code == 200
        assert any(a["alert_type"] == "COMPRESSOR_KILL" for a in tamper.json()["active_alerts"])

        cleared = client.post(
            "/telemetry",
            json={
                "batch_id": "RESOLVE-01",
                "timestamp": "2026-04-22T14:00:05Z",
                "air_temp": 5.0,
                "core_temp": 4.8,
                "fan_amps": 1.2,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert cleared.status_code == 200
        assert not any(a["alert_type"] == "COMPRESSOR_KILL" for a in cleared.json()["active_alerts"])

        # 3. Deterministic offline fallback for /pre-dispatch when external APIs fail
        class OfflineAsyncClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, *_args, **_kwargs):
                raise httpx.ConnectError("offline test")

        monkeypatch.setattr("main.httpx.AsyncClient", OfflineAsyncClient)
        pd = client.get("/pre-dispatch?packaging=EPS_GEL&heatwave_demo=false")
        assert pd.status_code == 200
        assert pd.json()["weather_source"] == "nh16_weather_cache_fallback"
        assert pd.json()["routing_source"] == "nh16_static_baseline"


def test_ai_ml_trajectory_calibration_cqr_and_freeze_boundary(isolated_db: str) -> None:
    from main import app
    from physics_rta import calibrate_thermal_conductance, project_rta_trajectory
    from rule_engine import get_molecule_profile

    # 1. Trajectory projection & online thermal conductance calibration
    rta_h, rta_min, urgency, traj = project_rta_trajectory(
        air_temp=5.0,
        core_temp=4.2,
        t_amb_c=46.0,
        solar_w_m2=880.0,
        fan_amps=0.0,
        door_open=0,
        packaging_tier="EPS_STANDARD",
    )
    assert rta_h > 0.0
    assert rta_min > 0.0
    assert urgency in {"NOMINAL", "ELEVATED", "CRITICAL"}
    assert len(traj) >= 2
    assert traj[0]["t_min"] == 0.0

    scaled = calibrate_thermal_conductance(4.5, 4.0, 6.0, 4.05, dt_sec=60.0, packaging_tier="EPS_STANDARD")
    assert 0.6 <= scaled <= 1.6

    # 2. Benign door-open suppression (< 120s while core stays in 2..8C)
    assert (
        classify_regime(
            air_temp=12.5,
            core_temp=4.5,
            fan_amps=0.3,
            door_open=1,
            light_exposed=1,
            packaging_tier="ACTIVE_REEFER",
            door_open_duration_s=15.0,
        )
        == "BENIGN_INSPECTION_SUPPRESSED"
    )

    # 3. Drug normalization & <= 0.0C freeze boundary
    assert get_molecule_profile("INSULIN_GLARGINE").name == "Insulin Glargine"
    freeze_status, freeze_alerts, _ = evaluate_batch_state(
        batch_id="FREEZE-ZERO-01",
        drug_name="TRASTUZUMAB",
        packaging_tier="ACTIVE_REEFER",
        core_temp=0.0,
        air_temp=1.0,
        regime_class="NOMINAL",
        rta_hours_mean=12.0,
        rta_hours_low=10.0,
        rolling_mkt_c=4.0,
        prev_state=None,
    )
    assert freeze_status["status"] == "QUARANTINED"
    assert any(a["alert_type"] == "HARD_FREEZE_LOCKOUT" for a in freeze_alerts)

    # 4. Pre-dispatch Split CQR endpoint (/api/pre-dispatch/evaluate)
    with TestClient(app) as client:
        blocked = client.post(
            "/api/pre-dispatch/evaluate",
            json={
                "origin": "Kolkata",
                "destination": "Bhubaneswar",
                "ambient_temp_override": 46.0,
                "humidity": 80.0,
                "duration_hours": 10.0,
                "insulation_grade": "EPS_STANDARD",
                "drug_type": "TRASTUZUMAB",
                "idling_factor": 0.7,
            },
        )
        assert blocked.status_code == 200
        b_json = blocked.json()
        assert b_json["decision"] == "DISPATCH_BLOCKED"
        assert b_json["dispatch_allowed"] is False
        assert "UPGRADE_TO_VIP_BOX" in b_json["mitigations"]
        assert b_json["conformal_interval_c"][1] > 8.0

        approved = client.post(
            "/api/pre-dispatch/evaluate",
            json={
                "origin": "Kolkata",
                "destination": "Bhubaneswar",
                "ambient_temp_override": 46.0,
                "humidity": 70.0,
                "duration_hours": 6.0,
                "insulation_grade": "VIP_INSULATED",
                "drug_type": "TRASTUZUMAB",
                "idling_factor": 0.2,
            },
        )
        assert approved.status_code == 200
        a_json = approved.json()
        assert a_json["conformal_interval_c"][1] < b_json["conformal_interval_c"][1]
        assert len(a_json["model_sha256"]) == 64


def test_node2_api_aliases_and_bench_demo_mode(isolated_db: str) -> None:
    import main
    from main import app

    main.bench_demo_mode = True

    with TestClient(app) as client:
        # 1. Stationary bench-demo override keeps COMPRESSOR_KILL active > 60s at static GPS
        r1 = client.post(
            "/api/telemetry",
            json={
                "batch_id": "NODE2-BENCH-01",
                "seq": 1,
                "timestamp": "2026-04-22T14:00:00Z",
                "air_temp": 5.0,
                "core_temp": 4.2,
                "fan_amps": 0.30,
                "reed_closed": 1,
                "lite_open": 0,
            },
        )
        assert r1.status_code == 200
        assert r1.json()["trigger_buzzer"] is False

        r2 = client.post(
            "/api/telemetry",
            json={
                "batch_id": "NODE2-BENCH-01",
                "seq": 2,
                "timestamp": "2026-04-22T14:02:00Z",
                "air_temp": 6.5,
                "core_temp": 4.4,
                "fan_amps": 0.0,
                "reed_closed": 1,
                "lite": 0,
            },
        )
        assert r2.status_code == 200
        assert r2.json()["latest_telemetry"]["regime_class"] == "COMPRESSOR_KILL"
        assert r2.json()["trigger_buzzer"] is True
        assert r2.json()["alert_level"] == "WARNING"

        # 2. NO reed closed (reed_closed=1 -> door_open=0) + LDR bright (lite_open=1) -> LIGHT_TAMPER
        r3 = client.post(
            "/api/telemetry",
            json={
                "batch_id": "NODE2-BENCH-01",
                "seq": 3,
                "timestamp": "2026-04-22T14:02:10Z",
                "air_temp": 14.0,
                "core_temp": 4.5,
                "fan_amps": 0.30,
                "reed_closed": 1,
                "lite_open": 1,
            },
        )
        assert r3.status_code == 200
        assert r3.json()["latest_telemetry"]["regime_class"] == "LIGHT_TAMPER"
        assert r3.json()["trigger_buzzer"] is True

        # 3. Disable bench_demo_mode via POST /api/demo/mode
        mode_res = client.post("/api/demo/mode", json={"bench_demo_mode": False})
        assert mode_res.status_code == 200
        assert mode_res.json()["bench_demo_mode"] is False

        # 4. Node 2 /api/telemetry/batch sticky freeze quarantine
        batch_res = client.post(
            "/api/telemetry/batch",
            json=[
                {
                    "batch_id": "NODE2-BATCH-02",
                    "seq": 10,
                    "timestamp": "2026-04-22T15:00:00Z",
                    "air_temp": -1.5,
                    "core_temp": -0.5,
                    "fan_amps": 0.30,
                    "reed_closed": 1,
                    "lite_open": 0,
                    "offline_buffered": True,
                },
                {
                    "batch_id": "NODE2-BATCH-02",
                    "seq": 11,
                    "timestamp": "2026-04-22T15:01:00Z",
                    "air_temp": 5.0,
                    "core_temp": 4.5,
                    "fan_amps": 0.30,
                    "reed_closed": 1,
                    "lite_open": 0,
                    "offline_buffered": True,
                },
            ],
        )
        assert batch_res.status_code == 200
        assert batch_res.json()["batch_status"]["status"] == "QUARANTINED"
        assert batch_res.json()["trigger_buzzer"] is True

        # Restore default bench_demo_mode
        client.post("/api/demo/mode", json={"bench_demo_mode": True})
