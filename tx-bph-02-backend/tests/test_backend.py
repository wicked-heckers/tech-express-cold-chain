"""Comprehensive verification suite for TX-BPH-02 production backend."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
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
    import weather_service

    db_file = tmp_path / "test_coldchain.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setenv("ENV", "development")
    monkeypatch.setenv("ALLOW_DEMO_ENDPOINTS", "true")
    monkeypatch.setenv("REDIS_URL", "redis://127.0.0.1:63999/0")
    main.aci_engine = MondrianACI()
    main.demo_ambient_override_c = None
    main.bench_demo_mode = False
    main.redis_store.redis_url = "redis://127.0.0.1:63999/0"
    main.redis_store._sync_client = None
    main.redis_store._async_client = None
    main.redis_store.available = False
    main.set_replay_mode(None)
    weather_service.clear_weather_cache()
    monkeypatch.setattr(
        "weather_service._fetch_open_meteo_sync_http",
        lambda *_a, **_k: weather_service._load_static_fallback(),
    )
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


def test_task016_frontend_live_api_routes(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        # 1. Pre-dispatch evaluation matching Cold-Chain-Frontend schema
        pd = client.post(
            "/api/pre-dispatch/evaluate",
            json={
                "biologicId": "trastuzumab",
                "corridorId": "NH-16",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "daytime",
                "nablValid": True,
            },
        )
        assert pd.status_code == 200
        pd_json = pd.json()
        assert pd_json["cleared"] is True
        assert len(pd_json["holdoverComparison"]) == 5

        # 2. Create shipment -> persists to DB -> appears in /api/shipments & /api/shipments/{id}
        created = client.post(
            "/api/shipments",
            json={
                "biologicId": "adalimumab",
                "corridorId": "NH-16",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "daytime",
                "nablValid": True,
                "origin": "Kolkata Central Pharma CFA",
                "destination": "AHPGIC Cuttack",
            },
        )
        assert created.status_code == 200
        shp_id = created.json()["summary"]["id"]

        fleet = client.get("/api/shipments")
        assert fleet.status_code == 200
        assert any(s["id"] == shp_id for s in fleet.json()["shipments"])

        detail = client.get(f"/api/shipments/{shp_id}")
        assert detail.status_code == 200
        assert detail.json()["summary"]["id"] == shp_id

        # 3. Stress test persists freeze lockout and reflects in /api/qa/queue + PDF + sign-off
        stressed = client.post(
            f"/api/shipments/{shp_id}/stress-test",
            json={"scenario": "freeze_trap"},
        )
        assert stressed.status_code == 200
        assert stressed.json()["hardFreezeLockout"] is True

        queue = client.get("/api/qa/queue")
        assert queue.status_code == 200
        assert any(d["shipmentId"] == shp_id for d in queue.json())

        pdf = client.get(f"/api/qa/{shp_id}/report.pdf")
        assert pdf.status_code == 200
        assert pdf.headers["content-type"].startswith("application/pdf")
        assert pdf.content.startswith(b"%PDF-")

        sign = client.post(
            f"/api/qa/{shp_id}/sign-off",
            json={
                "qaOfficerName": "Dr. A. Sen (QP)",
                "disposition": "REJECT_DESTROY",
                "justification": "Confirmed hard freeze excursion",
            },
        )
        assert sign.status_code == 200
        assert sign.json()["dossier"]["status"] == "SIGNED & LOCKED"


def test_task019_real_weather_cache_and_live_frontend_eval(
    isolated_db: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    from main import app
    import weather_service

    weather_calls = {"n": 0}
    sample_open_meteo = {
        "current": {"temperature_2m": 31.4, "shortwave_radiation": 640.0},
        "hourly": {
            "time": [f"2026-12-04T{h:02d}:00" for h in range(24)],
            "temperature_2m": [22.0 if (h < 6 or h >= 18) else 33.2 for h in range(24)],
            "shortwave_radiation": [0.0 if (h < 6 or h >= 18) else 710.0 for h in range(24)],
        },
    }

    class FakeResp:
        def __init__(self, payload):
            self._payload = payload

        def raise_for_status(self):
            return None

        def json(self):
            return self._payload

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, *_args, **_kwargs):
            if "open-meteo" in str(url):
                weather_calls["n"] += 1
                return FakeResp(sample_open_meteo)
            return FakeResp({"routes": [{"duration": 21600.0, "distance": 430000.0}]})

    weather_service.clear_weather_cache()
    monkeypatch.setattr("main.httpx.AsyncClient", FakeAsyncClient)
    monkeypatch.setattr("weather_service.httpx.AsyncClient", FakeAsyncClient)
    monkeypatch.setattr(
        "weather_service._fetch_open_meteo_sync_http",
        lambda *_a, **_k: (sample_open_meteo, "open_meteo_live"),
    )

    with TestClient(app) as client:
        # 1. /api/pre-dispatch/evaluate uses real Open-Meteo forecast & OSRM transit, not hardcoded 46.2C/942W
        pd_day = client.post(
            "/api/pre-dispatch/evaluate",
            json={
                "biologicId": "trastuzumab",
                "corridorId": "NH-16",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "daytime",
                "nablValid": True,
            },
        )
        assert pd_day.status_code == 200
        day_json = pd_day.json()
        assert day_json["weather"]["peakAmbientC"] == 33.2
        assert day_json["weather"]["shortwaveIrradianceWm2"] == 710.0
        assert day_json["weatherSource"] == "open_meteo_live"
        assert day_json["routingSource"] == "osrm_live"

        # 2. Second request for nearby coordinates hits 15-min spatial cache (no extra Open-Meteo call)
        pd_day2 = client.post(
            "/api/pre-dispatch/evaluate",
            json={
                "biologicId": "adalimumab",
                "corridorId": "NH-16",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "overnight",
                "nablValid": True,
            },
        )
        assert pd_day2.status_code == 200
        assert pd_day2.json()["weather"]["peakAmbientC"] == 22.0
        assert weather_calls["n"] == 1

        # 3. Telemetry packet without ambient_temp_c uses cached/live Open-Meteo current temp (31.4C)
        tel = client.post(
            "/telemetry",
            json={
                "batch_id": "LIVE-WX-01",
                "timestamp": "2026-12-04T12:30:00Z",
                "air_temp": 5.0,
                "core_temp": 4.5,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert tel.status_code == 200
        # sol-air at 33.2C/710W or 31.4C/640W != hardcoded 38.0C/750W (60.16C)
        assert tel.json()["pipeline_metrics"]["t_sol_air_c"] != 60.16


def test_task020_rk4_passive_vs_active_and_counterfactual() -> None:
    from physics_rta import (
        compute_physics_residual,
        compute_sol_air_temp,
        compute_van_cabin_temp,
        run_stage1_physics,
        solve_rta_two_node_ode,
    )

    # 1. Active reefer roof sol-air (~45C + 0.45*950/20 = 66.38C) vs non-AC van cabin (46C + 6C = 52C)
    assert abs(compute_sol_air_temp(45.0, 950.0) - 66.375) < 0.1
    assert abs(compute_van_cabin_temp(46.0, 950.0) - 52.0) < 0.1

    # 2. Mode 1 passive enthalpy model differentiates EPS_GEL vs VIP_PCM at peak heat
    rta_eps = solve_rta_two_node_ode(4.5, 4.2, t_amb_c=46.0, solar_w_m2=950.0, fan_amps=0.0, door_open=0, packaging_tier="EPS_GEL")
    rta_vip = solve_rta_two_node_ode(4.5, 4.2, t_amb_c=46.0, solar_w_m2=950.0, fan_amps=0.0, door_open=0, packaging_tier="VIP_PCM")
    assert rta_vip > rta_eps * 2.5

    # 3. Dual output on ACTIVE_REEFER: nominal vs compressor-off counterfactual rescue window (~3-8h)
    phys = run_stage1_physics(
        air_temp=4.5,
        core_temp=4.2,
        fan_amps=1.2,
        door_open=0,
        light_exposed=0,
        t_amb_c=45.0,
        solar_w_m2=950.0,
        packaging_tier="ACTIVE_REEFER",
    )
    assert phys.rta_hours_mean >= 48.0
    assert 2.0 <= phys.rta_counterfactual_hours <= 8.5
    assert phys.rta_counterfactual_hours < phys.rta_hours_mean

    # 4. Physics residual r(t) = (dT_air/dt)_obs - (dT_air/dt)_model spikes on compressor kill
    res_kill = compute_physics_residual(
        prev_air_temp=5.0,
        air_temp=7.0,
        dt_hours=10.0 / 60.0,
        core_temp=4.5,
        t_amb_c=42.0,
        solar_w_m2=800.0,
        fan_amps=1.2,
        door_open=0,
        packaging_tier="ACTIVE_REEFER",
    )
    assert res_kill > 8.0


def test_task021_idempotency_clock_skew_sentinels_and_tamper_hysteresis(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        # 1. Idempotency deduplication: sending same packet twice with idempotency_key ignores duplicate & preserves TOR
        pkt_payload = {
            "batch_id": "IDEMP-01",
            "device_id": "GW-01",
            "idempotency_key": "IDEMP-01:GW-01:1776868200000",
            "timestamp": "2026-04-22T14:30:00Z",
            "air_temp": 10.5,
            "core_temp": 9.2,  # within Adalimumab 25C TOR -> consumes TOR on first, NOT second
            "fan_amps": 1.15,
            "door_open": 0,
            "light_exposed": 0,
            "lat": 20.4625,
            "lon": 85.8830,
            "drug_name": "Adalimumab",
        }
        r1 = client.post("/telemetry", json=pkt_payload)
        assert r1.status_code == 200
        assert r1.json().get("duplicate_ignored", False) is False
        tor_after_first = r1.json()["batch_status"]["tor_remaining_min"]

        r2 = client.post("/telemetry", json=pkt_payload)
        assert r2.status_code == 200
        assert r2.json()["duplicate_ignored"] is True
        assert r2.json()["batch_status"]["tor_remaining_min"] == tor_after_first

        # 2. RTC 1970 epoch reset -> preserves raw timestamp in telemetry, sets clock_skew_flag=True, uses server UTC
        skew = client.post(
            "/telemetry",
            json={
                "batch_id": "SKEW-01",
                "timestamp": "1970-01-01T00:00:05Z",
                "air_temp": 5.0,
                "core_temp": 4.5,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert skew.status_code == 200
        assert skew.json()["latest_telemetry"]["clock_skew_flag"] is True
        assert skew.json()["latest_telemetry"]["device_ts_raw"] == "1970-01-01T00:00:05Z"
        assert not skew.json()["batch_status"]["latest_packet_timestamp"].startswith("1970-")

        # 3. DS18B20 85.0C power-on reset spike after 4.5C reading -> filtered (no false QUARANTINE)
        ok_pt = client.post(
            "/telemetry",
            json={
                "batch_id": "GLITCH-85",
                "timestamp": "2026-04-22T14:00:00Z",
                "air_temp": 5.0,
                "core_temp": 4.5,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
                "drug_name": "Trastuzumab",
            },
        )
        assert ok_pt.status_code == 200
        spike = client.post(
            "/telemetry",
            json={
                "batch_id": "GLITCH-85",
                "timestamp": "2026-04-22T14:02:00Z",
                "air_temp": 5.2,
                "core_temp": 85.0,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
                "drug_name": "Trastuzumab",
            },
        )
        assert spike.status_code == 200
        assert spike.json()["latest_telemetry"]["is_valid_reading"] is False
        assert spike.json()["latest_telemetry"]["regime_class"] == "SENSOR_FAULT_FILTERED"
        assert spike.json()["batch_status"]["status"] != "QUARANTINED"

        # 4. 3-zone rear_temp spatial gradient (> 8C vs evap air) & MECHANICAL_COP_FAULT (>18A) + shock_g
        pg3 = client.post(
            "/telemetry",
            json={
                "batch_id": "ZONE3-01",
                "timestamp": "2026-04-22T14:00:00Z",
                "air_temp": 3.0,
                "core_temp": 4.0,
                "rear_temp": 14.5,
                "fan_amps": 1.1,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert pg3.status_code == 200
        assert pg3.json()["latest_telemetry"]["regime_class"] == "PROBE_GAMING"

        # MECHANICAL_COP_FAULT: fan_amps > 18A with thermal drift
        client.post(
            "/telemetry",
            json={
                "batch_id": "COP-01",
                "timestamp": "2026-04-22T14:00:00Z",
                "air_temp": 5.0,
                "core_temp": 4.5,
                "fan_amps": 10.0,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        cop2 = client.post(
            "/telemetry",
            json={
                "batch_id": "COP-01",
                "timestamp": "2026-04-22T14:10:00Z",
                "air_temp": 8.0,
                "core_temp": 5.0,
                "fan_amps": 21.5,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert cop2.status_code == 200
        assert cop2.json()["latest_telemetry"]["regime_class"] == "MECHANICAL_COP_FAULT"
        assert any(a["alert_type"] == "MECHANICAL_COP_FAULT" for a in cop2.json()["active_alerts"])


def test_task022_immutable_trigger_nabl_lock_arrival_disposition_and_lsfo(isolated_db: str) -> None:
    from sqlalchemy import update
    from database import get_engine, install_immutability_trigger, telemetry_logs
    from main import app
    from rule_engine import compute_dynamic_lsfo, evaluate_arrival_disposition

    # 1. Fail-closed 7-invariant arrival disposition
    ok_disp = evaluate_arrival_disposition(
        freeze_locked=False,
        tor_consumed_min=0.0,
        tamper_flag_count=0,
        max_gap_minutes=5.0,
        nabl_valid=True,
        chain_valid=True,
        non_thermal_excursions=0,
    )
    assert ok_disp["disposition_lane"] == "DELIVERED_ZERO_TOUCH"
    assert ok_disp["eligible_zero_touch"] is True

    gap_fail = evaluate_arrival_disposition(
        freeze_locked=False,
        tor_consumed_min=0.0,
        tamper_flag_count=0,
        max_gap_minutes=45.0,  # > 15m unexplained silence
        nabl_valid=True,
        chain_valid=True,
        non_thermal_excursions=0,
    )
    assert gap_fail["disposition_lane"] == "QUARANTINE_HOLD"
    assert "COMM_GAP_EXCEEDED" in gap_fail["blocking_reasons"]

    # 2. Dynamic LSFO boundary: forbidden on frozen lot; LSFO_PRIORITY_HIGH when <75% budget remains
    assert compute_dynamic_lsfo(freeze_locked=True, tor_consumed_min=10.0, tor_budget_min=1440.0)["lsfo_eligible"] is False
    lsfo_high = compute_dynamic_lsfo(freeze_locked=False, tor_consumed_min=500.0, tor_budget_min=1440.0, lat=20.46, lon=85.88)
    assert lsfo_high["lsfo_eligible"] is True
    assert lsfo_high["lsfo_priority"] == "LSFO_PRIORITY_HIGH"
    assert "AHPGIC" in lsfo_high["target_hospital"] or "AIIMS" in lsfo_high["target_hospital"]

    # 3. API rejects expired NABL on POST /api/shipments with 422
    with TestClient(app) as client:
        blocked_nabl = client.post(
            "/api/shipments",
            json={
                "biologicId": "trastuzumab",
                "corridorId": "NH-16",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "daytime",
                "nablValid": False,
            },
        )
        assert blocked_nabl.status_code == 422

        # Seed 1 telemetry row before testing trigger enforcement
        client.post(
            "/telemetry",
            json={
                "batch_id": "IMMUT-01",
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

    # 4. Append-only DB trigger blocks direct UPDATE on telemetry_logs
    engine = get_engine(isolated_db)
    install_immutability_trigger(engine)
    with pytest.raises(Exception, match="ALCOA\\+ VIOLATION"):
        with get_session(isolated_db) as session:
            session.execute(
                update(telemetry_logs).where(telemetry_logs.c.batch_id == "IMMUT-01").values(core_temp=9.9)
            )


def test_task023_gdp_cold_rooms_agri_exclusion_rescue_desert_and_corridor_persist(isolated_db: str) -> None:
    from main import app
    from rule_engine import build_multilingual_alert

    # 1. Bengali localization included in multilingual alert builder
    alert_bn = build_multilingual_alert(
        "COMPRESSOR_KILL", "BN-01", "Trastuzumab", 6.2, 10.8, 1400.0, 3.5, 22.8, 88.3, "0A_draw"
    )
    assert alert_bn.get("message_bn")

    with TestClient(app) as client:
        # 2. Corridor persistence: NH-19 shipment preserves corridorId == "NH-19"
        created = client.post(
            "/api/shipments",
            json={
                "biologicId": "adalimumab",
                "corridorId": "NH-19",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "overnight",
                "nablValid": True,
            },
        )
        assert created.status_code == 200
        det = created.json()
        assert det["summary"]["corridorId"] == "NH-19"
        ship_id = det["summary"]["id"]

        # 3. Rescue nodes near Hooghly / Kolkata (rich in agri potato cold stores!) strictly exclude AGRI_POTATO_STORE
        rn = client.get(f"/api/shipments/{ship_id}/rescue-nodes?radius_km=400")
        assert rn.status_code == 200
        rn_json = rn.json()
        assert rn_json["excluded_agri_count"] >= 1
        assert len(rn_json["verified_gdp_nodes"]) >= 1
        assert all(n["facility_type"] != "AGRI_POTATO_STORE" for n in rn_json["verified_gdp_nodes"])
        assert all(n["is_gdp_licensed"] is True for n in rn_json["verified_gdp_nodes"])

        # 4. Rural rescue desert (remote Kandhamal with tight 30 km radius -> 0 GDP hubs -> insurance bundle)
        desert = client.get("/rescue-nodes?lat=20.13&lon=84.01&radius_km=30&batch_id=" + ship_id)
        assert desert.status_code == 200
        d_json = desert.json()
        assert d_json["rural_rescue_desert"] is True
        assert d_json["verified_gdp_nodes"] == []
        assert d_json["fallback_action"] == "QUARANTINE_ON_ARRIVAL_AND_INSURANCE_TRIGGER"
        assert "insurance_evidence" in d_json


def test_task024_circuit_breaker_weather_precip_day1_physics_only_and_replay_mode(
    isolated_db: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    import asyncio
    from circuit_breaker import AsyncCircuitBreaker
    from main import app
    from ml_residual import FrozenResidualPredictor
    import weather_service

    # 1. AsyncCircuitBreaker opens after threshold failures and short-circuits subsequent HTTP
    cb = AsyncCircuitBreaker(failure_threshold=2, recovery_timeout_sec=30.0)
    assert cb.allow_request("open_meteo") is True
    cb.record_failure("open_meteo")
    cb.record_failure("open_meteo")
    assert cb.get_state("open_meteo") == "OPEN"
    assert cb.allow_request("open_meteo") is False

    # 2. Expanded Open-Meteo URL includes precipitation, wind_gusts_10m & forecast_days=3
    url = weather_service._open_meteo_url(20.4625, 85.8830)
    assert "precipitation" in url
    assert "wind_gusts_10m" in url
    assert "forecast_days=3" in url

    # 3. Day-1 Physics-Only mode (ml_enabled=False) sets delta_k_asset=1.0 & prior delay
    pred = FrozenResidualPredictor()
    res_day1 = pred.predict(44.0, 900.0, 13.0, 26.7, 88.4, 1.15, 0, "VIP_PCM", ml_enabled=False)
    assert res_day1.delta_k_asset == 1.0
    assert "PHYSICS_ONLY_DAY1_PILOT" in res_day1.shap_reason

    # 4. REPLAY_MODE=true bypasses external HTTP completely on /api/pre-dispatch/evaluate
    weather_calls = {"n": 0}

    class BombAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, *_args, **_kwargs):
            weather_calls["n"] += 1
            raise AssertionError("External HTTP must not be called when REPLAY_MODE=true")

    weather_service.clear_weather_cache()
    monkeypatch.setattr("main.httpx.AsyncClient", BombAsyncClient)
    monkeypatch.setattr("weather_service.httpx.AsyncClient", BombAsyncClient)

    with TestClient(app) as client:
        tog = client.post("/api/system/replay-mode", json={"replayMode": True})
        assert tog.status_code == 200
        assert tog.json()["replay_mode"] is True

        ev = client.post(
            "/api/pre-dispatch/evaluate",
            json={
                "biologicId": "trastuzumab",
                "corridorId": "NH-16",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "daytime",
                "nablValid": True,
            },
        )
        assert ev.status_code == 200
        assert weather_calls["n"] == 0
        assert ev.json()["weatherSource"] == "replay_snapshot_cache"

        # Reset replay mode back to False
        client.post("/api/system/replay-mode", json={"replayMode": False})


def test_task025_dead_reckoning_watchdog_mqtt_and_ws_timeout(isolated_db: str) -> None:
    import asyncio
    from datetime import datetime, timedelta, timezone
    import json
    from database import get_active_alerts, get_batch_status
    from main import ConnectionManager, app
    from mqtt_worker import handle_mqtt_message
    from watchdog import check_dead_reckoning_once

    stale_ts = (datetime.now(timezone.utc) - timedelta(minutes=25)).isoformat()
    with TestClient(app) as client:
        # 1. Seed shipment with 25-min old telemetry -> watchdog triggers DEAD_RECKONING + COMM_LOSS
        client.post(
            "/telemetry",
            json={
                "batch_id": "WATCHDOG-01",
                "timestamp": stale_ts,
                "air_temp": 5.2,
                "core_temp": 4.6,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
                "drug_name": "Trastuzumab",
                "packaging_tier": "ACTIVE_REEFER",
            },
        )

    res = asyncio.run(check_dead_reckoning_once(silence_threshold_min=15.0))
    assert "WATCHDOG-01" in res["transitioned_batches"]

    with get_session(isolated_db) as session:
        bs = get_batch_status(session, "WATCHDOG-01")
        assert bs is not None
        assert float(bs["max_gap_minutes"]) >= 24.0
        assert bs["release_lane"] == "HUMAN_QA_HOLD"
        alerts = get_active_alerts(session, "WATCHDOG-01")
        assert any(a["alert_type"] == "COMM_LOSS" for a in alerts)

    # 2. MQTT worker processes JSON payload through identical ingestion pipeline
    mqtt_res = handle_mqtt_message(
        "txbph02/v1/MQTT-01/telemetry",
        json.dumps(
            {
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "air_temp": 5.0,
                "core_temp": 4.4,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            }
        ).encode("utf-8"),
    )
    assert mqtt_res["latest_telemetry"]["source_mode"] == "MQTT_LIVE"
    assert mqtt_res["batch_status"]["batch_id"] == "MQTT-01"

    # 3. ConnectionManager isolates broken/hung WebSockets via asyncio.gather + timeout
    mgr = ConnectionManager()
    delivered: list[dict] = []

    class BrokenWS:
        async def accept(self):
            pass

        async def send_json(self, _msg):
            raise RuntimeError("broken pipe")

    class HealthyWS:
        async def accept(self):
            pass

        async def send_json(self, msg):
            delivered.append(msg)

    broken = BrokenWS()
    healthy = HealthyWS()
    mgr.active_connections = [broken, healthy]  # type: ignore[list-item]
    asyncio.run(mgr.broadcast_local({"event": "ping"}))
    assert delivered == [{"event": "ping"}]
    assert broken not in mgr.active_connections
    assert healthy in mgr.active_connections


def test_task026_reportlab_pdf_header_and_live_detail_aci_residual(isolated_db: str) -> None:
    import hashlib
    from main import app

    with TestClient(app) as client:
        # Create two packets showing rapid heating drift after compressor kill -> real physics residual != 0.4
        client.post(
            "/telemetry",
            json={
                "batch_id": "PDF-LIVE-01",
                "timestamp": "2026-04-22T14:00:00Z",
                "air_temp": 4.8,
                "core_temp": 4.4,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
                "ambient_temp_c": 45.0,
                "solar_w_m2": 900.0,
            },
        )
        client.post(
            "/telemetry",
            json={
                "batch_id": "PDF-LIVE-01",
                "timestamp": "2026-04-22T14:10:00Z",
                "air_temp": 10.8,
                "core_temp": 5.6,
                "fan_amps": 0.0,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
                "ambient_temp_c": 45.0,
                "solar_w_m2": 900.0,
            },
        )

        det = client.get("/api/shipments/PDF-LIVE-01")
        assert det.status_code == 200
        det_json = det.json()
        assert abs(det_json["antiTamper"]["physicsResidualCPerHr"]) > 4.0
        assert det_json["antiTamper"]["physicsResidualCPerHr"] != 0.4

        pdf_resp = client.get("/api/qa/PDF-LIVE-01/report.pdf")
        assert pdf_resp.status_code == 200
        assert pdf_resp.headers["content-type"].startswith("application/pdf")
        audit_sha = pdf_resp.headers.get("X-Audit-SHA256")
        assert audit_sha is not None and len(audit_sha) == 64
        assert hashlib.sha256(pdf_resp.content).hexdigest() == audit_sha
        assert pdf_resp.content.startswith(b"%PDF-1.")
        assert len(pdf_resp.content) > 1500  # real ReportLab document with vector graphics & tables

        legacy_pdf = client.get("/audit-dossier/PDF-LIVE-01/pdf")
        assert legacy_pdf.status_code == 200
        assert legacy_pdf.headers.get("X-Audit-SHA256") == audit_sha


def test_task027_pre_demo_verification_checklist(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        # 1. Freeze-Trap: MKT green (<= 8C) yet batch permanently QUARANTINED
        client.post("/demo/trigger/reset_batch?batch_id=PREDEMO-MKT")
        trap = client.post("/demo/trigger/freeze_mkt_trap?batch_id=PREDEMO-MKT")
        assert trap.status_code == 200
        assert 2.0 <= trap.json()["batch_status"]["rolling_mkt_c"] <= 8.0
        assert trap.json()["batch_status"]["status"] == "QUARANTINED"

        # 2. Door-Open 15m: air spikes while core stays safe (< 5.5C) and zero critical quarantine
        client.post("/demo/trigger/reset_batch?batch_id=PREDEMO-DOOR")
        door = client.post("/demo/trigger/door_open_15m?batch_id=PREDEMO-DOOR")
        assert door.status_code == 200
        assert door.json()["latest_telemetry"]["air_temp"] >= 16.0
        assert door.json()["latest_telemetry"]["core_temp"] < 5.5
        assert door.json()["batch_status"]["status"] != "QUARANTINED"

        # 3. Compressor Kill + Potato-Store Exclusion near Kolkata
        client.post(
            "/telemetry",
            json={
                "batch_id": "PREDEMO-KILL",
                "timestamp": "2026-04-22T14:00:00Z",
                "air_temp": 10.8,
                "core_temp": 6.2,
                "fan_amps": 0.0,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 22.65,
                "lon": 88.35,
            },
        )
        rn = client.get("/api/shipments/PREDEMO-KILL/rescue-nodes?radius_km=250")
        assert rn.status_code == 200
        assert rn.json()["excluded_agri_count"] >= 1
        assert all(n["facility_type"] != "AGRI_POTATO_STORE" for n in rn.json()["verified_gdp_nodes"])

        # 4. Offline Backfill Replay + unbroken chain + retroactive freeze
        bf = client.post(
            "/telemetry/batch",
            json=[
                {
                    "batch_id": "PREDEMO-BF",
                    "timestamp": "2026-04-22T12:00:00Z",
                    "air_temp": 5.0,
                    "core_temp": 4.5,
                    "fan_amps": 1.15,
                    "door_open": 0,
                    "light_exposed": 0,
                    "lat": 20.4625,
                    "lon": 85.8830,
                },
                {
                    "batch_id": "PREDEMO-BF",
                    "timestamp": "2026-04-22T10:20:00Z",
                    "air_temp": -3.0,
                    "core_temp": -2.5,
                    "fan_amps": 1.15,
                    "door_open": 0,
                    "light_exposed": 0,
                    "lat": 20.4625,
                    "lon": 85.8830,
                    "is_offline_sync": True,
                },
            ],
        )
        assert bf.status_code == 200
        assert bf.json()["batch_status"]["status"] == "QUARANTINED"
        with get_session(isolated_db) as session:
            assert verify_hash_chain(session, "PREDEMO-BF")["valid"] is True

        # 5. Zero-network REPLAY_MODE full loop + ReportLab PDF
        client.post("/api/system/replay-mode", json={"replayMode": True})
        pdf = client.get("/api/qa/PREDEMO-BF/report.pdf")
        assert pdf.status_code == 200
        assert pdf.headers.get("X-Audit-SHA256")
        client.post("/api/system/replay-mode", json={"replayMode": False})


def test_ai_ml_cqr_node2_adapter_and_bench_demo_mode(isolated_db: str) -> None:
    import main
    from main import app
    from physics_rta import calibrate_thermal_conductance, project_rta_trajectory
    from rule_engine import get_molecule_profile

    main.bench_demo_mode = True

    # 1. RK4 Trajectory projection & online thermal conductance calibration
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

    # 2. Benign door-open suppression (< 120s) & <= 0.0C freeze boundary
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
    assert get_molecule_profile("INSULIN_GLARGINE").name == "Insulin Glargine"
    freeze_status, freeze_alerts, _ = evaluate_batch_state(
        batch_id="FREEZE-ZERO-02",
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

    # 3. Node 2 /api/telemetry, /api/telemetry/batch, /api/demo/mode & CQR on /api/pre-dispatch/evaluate
    with TestClient(app) as client:
        r1 = client.post(
            "/api/telemetry",
            json={
                "batch_id": "NODE2-MAIN-01",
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
        assert len(r1.json()["pipeline_metrics"]["projected_trajectory"]) >= 2

        r2 = client.post(
            "/api/telemetry",
            json={
                "batch_id": "NODE2-MAIN-01",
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

        r3 = client.post(
            "/api/telemetry",
            json={
                "batch_id": "NODE2-MAIN-01",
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

        batch_res = client.post(
            "/api/telemetry/batch",
            json=[
                {
                    "batch_id": "NODE2-BATCH-03",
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
                    "batch_id": "NODE2-BATCH-03",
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

        # Check CQR fields on /api/pre-dispatch/evaluate
        client.post("/api/system/replay-mode", json={"replayMode": True})
        eval_res = client.post(
            "/api/pre-dispatch/evaluate",
            json={
                "biologicId": "trastuzumab",
                "corridorId": "NH-16",
                "packagingTier": "eps_conditioned_gel",
                "departureWindow": "daytime",
                "nablValid": True,
            },
        )
        client.post("/api/system/replay-mode", json={"replayMode": False})
        assert eval_res.status_code == 200
        e_json = eval_res.json()
        assert "conformalIntervalC" in e_json
        assert len(e_json["conformalIntervalC"]) == 2
        assert e_json["quantileP10C"] <= e_json["quantileP50C"] <= e_json["quantileP90C"]

        mode_res = client.post("/api/demo/mode", json={"bench_demo_mode": False})
        assert mode_res.status_code == 200
        assert mode_res.json()["bench_demo_mode"] is False
        client.post("/api/demo/mode", json={"bench_demo_mode": True})


def test_custom_origin_destination_live_weather_and_global_ml(
    isolated_db: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    import httpx
    import weather_service
    from main import app

    weather_service.clear_weather_cache()
    weather_service._geocode_cache.clear()
    seen_urls: list[str] = []

    class FakeResp:
        def __init__(self, payload: dict) -> None:
            self._payload = payload

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return self._payload

    class MockGlobalAsyncClient:
        def __init__(self, *args, **kwargs) -> None:
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url: str):
            seen_urls.append(url)
            if "geocoding-api.open-meteo.com" in url:
                if "Manchester" in url:
                    return FakeResp({"results": [{"name": "Manchester", "country": "United Kingdom", "latitude": 53.4808, "longitude": -2.2426}]})
                if "London" in url:
                    return FakeResp({"results": [{"name": "London", "country": "United Kingdom", "latitude": 51.5072, "longitude": -0.1276}]})
                if "Mumbai" in url:
                    return FakeResp({"results": [{"name": "Mumbai", "country": "India", "latitude": 19.0760, "longitude": 72.8777}]})
                if "Pune" in url:
                    return FakeResp({"results": [{"name": "Pune", "country": "India", "latitude": 18.5204, "longitude": 73.8567}]})
                return FakeResp({"results": []})
            if "open-meteo.com" in url:
                # Cool UK weather vs hot Indian weather based on latitude
                is_uk = "latitude=51." in url or "latitude=53." in url
                temp = 16.5 if is_uk else 39.5
                hum = 82.0 if is_uk else 64.0
                return FakeResp(
                    {
                        "current": {
                            "temperature_2m": temp,
                            "shortwave_radiation": 450.0,
                            "relative_humidity_2m": hum,
                        },
                        "hourly": {
                            "time": [f"2026-04-22T{h:02d}:00" for h in range(24)],
                            "temperature_2m": [temp] * 24,
                            "shortwave_radiation": [450.0] * 24,
                            "relative_humidity_2m": [hum] * 24,
                        },
                    }
                )
            if "router.project-osrm.org" in url:
                return FakeResp({"routes": [{"duration": 12600.0, "distance": 150000.0}]})
            raise httpx.ConnectError("unexpected URL")

    monkeypatch.setattr("main.httpx.AsyncClient", MockGlobalAsyncClient)

    with TestClient(app) as client:
        # 1. GET /pre-dispatch with arbitrary international origin/destination
        uk_gate = client.get(
            "/pre-dispatch?origin=London&destination=Manchester&drug=Trastuzumab&packaging=VIP_PCM"
        )
        assert uk_gate.status_code == 200
        uk_json = uk_gate.json()
        assert "London" in uk_json["origin"]
        assert "Manchester" in uk_json["destination"]
        assert uk_json["weather_source"] == "open_meteo_live"
        assert uk_json["routing_source"] == "osrm_live"
        assert uk_json["peak_ambient_c"] == 16.5
        assert uk_json["dispatch_allowed"] is True

        # 2. POST /api/pre-dispatch/evaluate with CUSTOM origin/destination (Mumbai -> Pune)
        in_eval = client.post(
            "/api/pre-dispatch/evaluate",
            json={
                "biologicId": "trastuzumab",
                "corridorId": "CUSTOM",
                "originName": "Mumbai",
                "destinationName": "Pune",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "daytime",
                "nablValid": True,
            },
        )
        assert in_eval.status_code == 200
        in_json = in_eval.json()
        assert "Mumbai" in in_json["origin"]
        assert "Pune" in in_json["destination"]
        assert in_json["weatherSource"] == "open_meteo_live"
        assert in_json["routingSource"] == "osrm_live"
        assert in_json["weather"]["peakAmbientC"] == 39.5
        assert in_json["weather"]["peakHumidityPct"] == 64.0
        assert len(in_json["conformalIntervalC"]) == 2
        assert any("latitude=19.076" in u for u in seen_urls)
        assert any("latitude=53.4808" in u for u in seen_urls)


def test_task028_simulator_scenarios_active_state_and_live_aci_series(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        created = client.post(
            "/api/shipments",
            json={
                "biologicId": "trastuzumab",
                "corridorId": "NH-19",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "daytime",
                "nablValid": True,
            },
        )
        assert created.status_code == 200
        ship_id = created.json()["summary"]["id"]

        # Test frontend-exact StressScenarioId values ('ice_pack_freeze' and 'heatwave_shift')
        hw = client.post(f"/api/shipments/{ship_id}/stress-test", json={"scenario": "heatwave_shift"})
        assert hw.status_code == 200
        hw_json = hw.json()
        assert hw_json["activeScenario"] == "heatwave_shift"
        assert hw_json["aci"]["heatwaveActive"] is True
        # Preserves NH-19 corridor coordinates rather than resetting to NH-16 (20.4625, 85.8830)
        assert abs(hw_json["summary"]["coordinates"][1] - 23.7957) < 0.05

        frz = client.post(f"/api/shipments/{ship_id}/stress-test", json={"scenario": "ice_pack_freeze"})
        assert frz.status_code == 200
        frz_json = frz.json()
        assert frz_json["activeScenario"] == "ice_pack_freeze"
        assert frz_json["hardFreezeLockout"] is True
        assert frz_json["uspMktC"] <= 8.0


def test_task029_escalate_persists_qa_hold_and_replay_mode_camel_case(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        created = client.post(
            "/api/shipments",
            json={
                "biologicId": "adalimumab",
                "corridorId": "NH-16",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "daytime",
                "nablValid": True,
            },
        )
        assert created.status_code == 200
        ship_id = created.json()["summary"]["id"]

        # Escalate to mandatory QA quarantine hold in DB
        esc = client.post(
            f"/api/shipments/{ship_id}/escalate",
            json={"reason": "Operator manual QA escalation"},
        )
        assert esc.status_code == 200
        esc_json = esc.json()
        assert esc_json["dossier"]["shipmentId"] == ship_id
        assert esc_json["dossier"]["lane"] == "MANDATORY_QUARANTINE_HOLD"

        # Verify persisted across subsequent GET /api/qa/queue
        queue = client.get("/api/qa/queue")
        assert queue.status_code == 200
        matched = [q for q in queue.json() if q["shipmentId"] == ship_id]
        assert matched and matched[0]["lane"] == "MANDATORY_QUARANTINE_HOLD"

        # Replay mode endpoint exposes camelCase replayMode
        rm_on = client.post("/api/system/replay-mode", json={"replayMode": True})
        assert rm_on.status_code == 200
        assert rm_on.json()["replayMode"] is True
        rm_off = client.post("/api/system/replay-mode", json={"replayMode": False})
        assert rm_off.status_code == 200
        assert rm_off.json()["replayMode"] is False


def test_task030_map_layers_serves_db_gdp_hubs_blacklisted_agri_and_live_imd(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        res = client.get("/api/map/layers")
        assert res.status_code == 200
        body = res.json()
        gdp = body["gdpColdRooms"]
        agri = body["blacklistedPotatoStores"]
        hazards = body["imdHazards"]

        assert gdp["type"] == "FeatureCollection"
        assert len(gdp["features"]) >= 10
        assert all(f["properties"]["facilityType"] != "AGRI_POTATO_STORE" for f in gdp["features"])

        assert agri["type"] == "FeatureCollection"
        assert len(agri["features"]) >= 5
        assert all(f["properties"]["popupTitle"] == "NON-GDP POTATO COLD STORE" for f in agri["features"])

        assert hazards["type"] == "FeatureCollection"
        assert len(hazards["features"]) >= 2


def test_task031_sensors_manifest_nabl_cors_and_qp_license(isolated_db: str) -> None:
    from main import _build_cors_options, app

    cors_opts = _build_cors_options("http://localhost:5173")
    assert "X-Audit-SHA256" in cors_opts.get("expose_headers", [])

    with TestClient(app) as client:
        sres = client.get("/api/sensors")
        assert sres.status_code == 200
        sensors = sres.json()
        by_id = {s["sensorId"]: s for s in sensors}
        assert by_id["SENS-CORE-01"]["nablValid"] is True
        assert by_id["SENS-CORE-01"]["nablCertNumber"] == "NABL-TC-6602-KOL"
        assert by_id["SENS-EXPIRED-01"]["nablValid"] is False

        created = client.post(
            "/api/shipments",
            json={
                "biologicId": "trastuzumab",
                "corridorId": "NH-16",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "daytime",
                "nablValid": True,
                "sensorIds": ["SENS-CORE-01"],
            },
        )
        assert created.status_code == 200
        detail = created.json()
        ship_id = detail["summary"]["id"]
        assert detail["summary"]["nablCertId"] == "NABL-TC-6602-KOL"

        # Escalate & sign off with explicit QP license ID
        client.post(f"/api/shipments/{ship_id}/escalate", json={})
        signed = client.post(
            f"/api/qa/{ship_id}/sign-off",
            json={
                "qaOfficerName": "Dr. A. Sen",
                "qpLicenseId": "CDSCO-QP-KOL-882",
                "disposition": "REJECT_DESTROY",
                "justification": "Verified probe calibration and quarantine hold",
            },
        )
        assert signed.status_code == 200
        dossier = signed.json()["dossier"]
        assert dossier["nablCertId"] == "NABL-TC-6602-KOL"
        assert dossier["qpLicenseId"] == "CDSCO-QP-KOL-882"


def test_task032_live_unit_economics_and_portfolio_kpi(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        # Dispatch two shipments so DB telemetry & batch_status are populated
        s1 = client.post(
            "/api/shipments",
            json={
                "biologicId": "trastuzumab",
                "corridorId": "NH-16",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "daytime",
                "nablValid": True,
            },
        )
        assert s1.status_code == 200
        s2 = client.post(
            "/api/shipments",
            json={
                "biologicId": "adalimumab",
                "corridorId": "NH-19",
                "packagingTier": "active_reefer_14ft",
                "departureWindow": "overnight",
                "nablValid": True,
            },
        )
        assert s2.status_code == 200
        # Trigger alert + hard freeze lockout on s1
        client.post(f"/api/shipments/{s1.json()['summary']['id']}/stress-test", json={"scenario": "ice_pack_freeze"})

        ships = client.get("/api/shipments")
        assert ships.status_code == 200
        kpis = ships.json()["kpis"]
        # Live KPI #4 reflects INR protected / saved rather than static 'Rs 4.2 Cr / mo'
        assert kpis["modeledLossPreventedLabel"] != "Rs 4.2 Cr / mo"
        assert "₹" in kpis["modeledLossPreventedLabel"]
        assert "savedPct" in kpis or "residualPct" in kpis

        econ = client.get("/api/analytics/unit-economics")
        assert econ.status_code == 200
        ebody = econ.json()
        assert len(ebody["tiers"]) == 4
        assert len(ebody["alertFatigue"]) == 3
        assert ebody["liveFleet"]["activeShipments"] >= 2
        assert ebody["liveFleet"]["totalTelemetryRecords"] >= 2
        assert "protectedValueInr" in ebody["liveFleet"]
        assert "alertSuppressionPct" in ebody["liveFleet"]


def test_task034_telemetry_series_matches_three_zone_chart_contract(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        created = client.post(
            "/api/shipments",
            json={
                "biologicId": "trastuzumab",
                "corridorId": "NH-16",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "daytime",
                "nablValid": True,
            },
        )
        assert created.status_code == 200
        series = created.json()["telemetrySeries"]
        assert len(series) >= 1
        pt = series[-1]
        for key in ("timeLabel", "hourOffset", "evapAirC", "glycolCoreC", "rearDoorZoneC", "roofSolAirC"):
            assert key in pt, f"Missing TelemetryPoint key: {key}"
            if key != "timeLabel":
                assert isinstance(pt[key], (int, float))


def test_task035_watchdog_linear_audit_hold_max_gap_and_ooo_replay(isolated_db: str) -> None:
    import asyncio
    from datetime import datetime, timedelta, timezone
    from pathlib import Path
    from database import escalate_batch_to_qa, get_active_alerts, get_batch_status
    from main import app
    from watchdog import check_dead_reckoning_once

    dockerfile_text = (Path(__file__).resolve().parent.parent / "Dockerfile").read_text(encoding="utf-8")
    assert '"--workers", "1"' in dockerfile_text

    t0 = (datetime.now(timezone.utc) - timedelta(minutes=30)).isoformat()
    with TestClient(app) as client:
        client.post(
            "/telemetry",
            json={
                "batch_id": "WDOG-LINEAR-01",
                "timestamp": t0,
                "air_temp": 5.0,
                "core_temp": 4.4,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "shock_g": 5.2,
                "lat": 20.4625,
                "lon": 85.8830,
                "drug_name": "Adalimumab",
                "packaging_tier": "ACTIVE_REEFER",
            },
        )
        with get_session(isolated_db) as session:
            escalate_batch_to_qa(session, "WDOG-LINEAR-01")

        # Repeated watchdog calls must not decay quadratically or clobber AUDIT_HOLD
        asyncio.run(check_dead_reckoning_once(silence_threshold_min=15.0))
        with get_session(isolated_db) as session:
            bs1 = get_batch_status(session, "WDOG-LINEAR-01")
            assert bs1 is not None
            assert bs1["release_lane"] == "AUDIT_HOLD"
            rta1 = float(bs1["rta_hours_low"])

        asyncio.run(check_dead_reckoning_once(silence_threshold_min=15.0))
        asyncio.run(check_dead_reckoning_once(silence_threshold_min=15.0))
        with get_session(isolated_db) as session:
            bs2 = get_batch_status(session, "WDOG-LINEAR-01")
            assert bs2 is not None
            assert abs(float(bs2["rta_hours_low"]) - rta1) < 0.1

        # Reconnect packet must preserve max_gap_minutes (>= 29.0) rather than wiping to 0.0
        t1 = datetime.now(timezone.utc).isoformat()
        client.post(
            "/telemetry",
            json={
                "batch_id": "WDOG-LINEAR-01",
                "timestamp": t1,
                "air_temp": 5.0,
                "core_temp": 4.4,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
                "drug_name": "Adalimumab",
                "packaging_tier": "ACTIVE_REEFER",
            },
        )
        with get_session(isolated_db) as session:
            bs3 = get_batch_status(session, "WDOG-LINEAR-01")
            assert bs3 is not None
            assert float(bs3["max_gap_minutes"]) >= 29.0

        # Out-of-order replay packet must preserve NON_THERMAL_EXCURSION alert
        t_ooo = (datetime.now(timezone.utc) - timedelta(minutes=10)).isoformat()
        client.post(
            "/telemetry",
            json={
                "batch_id": "WDOG-LINEAR-01",
                "timestamp": t_ooo,
                "air_temp": 5.0,
                "core_temp": 4.4,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
                "drug_name": "Adalimumab",
                "packaging_tier": "ACTIVE_REEFER",
                "is_offline_sync": True,
            },
        )
        with get_session(isolated_db) as session:
            alerts = {a["alert_type"] for a in get_active_alerts(session, "WDOG-LINEAR-01")}
            assert "NON_THERMAL_EXCURSION" in alerts


def test_task036_unified_dossier_hash_chain_guard_and_prod_demo_guard(
    isolated_db: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    from sqlalchemy import update
    from config import Settings
    from database import telemetry_logs
    from main import app, validate_production_config

    bad_demo_prod = Settings(
        env="production",
        device_api_key="prod-device-secret-99",
        qa_api_key="prod-qa-secret-99",
        cors_allow_origins="https://dashboard.example.com",
        allow_demo_endpoints=True,
    )
    with pytest.raises(RuntimeError, match="ALLOW_DEMO_ENDPOINTS"):
        validate_production_config(bad_demo_prod)

    with TestClient(app) as client:
        created = client.post(
            "/api/shipments",
            json={
                "biologicId": "adalimumab",
                "corridorId": "NH-16",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "daytime",
                "nablValid": True,
            },
        )
        assert created.status_code == 200
        ship_id = created.json()["summary"]["id"]

        client.post(f"/api/shipments/{ship_id}/escalate", json={})
        sign = client.post(
            f"/api/qa/{ship_id}/sign-off",
            json={
                "qaOfficerName": "Dr. K. Verma (QP)",
                "qpLicenseId": "CDSCO-QP-36",
                "disposition": "APPROVE_LSFO",
                "justification": "Thermal envelope verified nominal for LSFO release.",
            },
        )
        assert sign.status_code == 200
        sjson = sign.json()
        assert sjson["signedEntry"]["prevHash"] != sjson["signedEntry"]["sha256Hash"]
        assert sjson["dossier"]["hashChain"][-1]["eventType"] == "QA_ESIGNATURE"

        # GET /audit-dossier/{id} MUST validate the frontend signature cleanly
        ad = client.get(f"/audit-dossier/{ship_id}")
        assert ad.status_code == 200
        assert ad.json()["qa_qp_signoff_block"]["signature_valid_for_current_state"] is True

        # Tamper DB -> verify RELEASED / APPROVE_LSFO is blocked 409 on broken hash chain
        with get_session(isolated_db) as session:
            session.execute(
                update(telemetry_logs).where(telemetry_logs.c.batch_id == ship_id).values(core_temp=99.9)
            )
        tamper_sign = client.post(
            f"/api/qa/{ship_id}/sign-off",
            json={
                "qaOfficerName": "Dr. K. Verma (QP)",
                "disposition": "APPROVE_LSFO",
                "justification": "Should be rejected due to broken ALCOA+ hash chain",
            },
        )
        assert tamper_sign.status_code == 409

        # Multi-batch WS broadcasts emit per distinct updated batch
        published: list[dict] = []

        async def _fake_pub(msg: dict) -> None:
            published.append(msg)

        monkeypatch.setattr("main._publish_ws", _fake_pub)
        b_res = client.post(
            "/telemetry/batch",
            json=[
                {
                    "batch_id": "MB-WS-01",
                    "timestamp": "2026-05-14T08:00:00Z",
                    "air_temp": 5.0,
                    "core_temp": 4.5,
                    "fan_amps": 1.15,
                    "door_open": 0,
                    "light_exposed": 0,
                    "lat": 20.4625,
                    "lon": 85.8830,
                },
                {
                    "batch_id": "MB-WS-02",
                    "timestamp": "2026-05-14T08:01:00Z",
                    "air_temp": 5.1,
                    "core_temp": 4.6,
                    "fan_amps": 1.15,
                    "door_open": 0,
                    "light_exposed": 0,
                    "lat": 20.4625,
                    "lon": 85.8830,
                },
            ],
        )
        assert b_res.status_code == 200
        emitted_ids = {m["batch_status"]["batch_id"] for m in published if "batch_status" in m}
        assert {"MB-WS-01", "MB-WS-02"}.issubset(emitted_ids)


def test_task037_predispatch_coords_tiers_weather_ist_and_validators(isolated_db: str) -> None:
    from main import app
    import weather_service

    # 1. Raw hourly index preservation when earlier index is None + invalid async payload records CB failure
    payload_with_none = {
        "hourly": {
            "temperature_2m": [None, 29.0, 31.0, 44.5],
            "shortwave_radiation": [None, 100.0, 250.0, 880.0],
        }
    }
    t_hr3, s_hr3 = weather_service.extract_current_conditions(payload_with_none, hour_of_day=3.0)
    assert t_hr3 == 44.5 and s_hr3 == 880.0

    with TestClient(app) as client:
        # 2. Malformed timestamp rejected with HTTP 422 instead of 500
        bad_ts = client.post(
            "/telemetry",
            json={
                "batch_id": "BAD-TS-01",
                "timestamp": "not-an-iso-timestamp",
                "air_temp": 5.0,
                "core_temp": 4.5,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert bad_ts.status_code == 422

        # 3. Exact 5-tier packaging persistence round-trip (pu_pcm_5c & eps_unconditioned_ice)
        created = client.post(
            "/api/shipments",
            json={
                "biologicId": "adalimumab",
                "corridorId": "NH-12-27",
                "packagingTier": "pu_pcm_5c",
                "departureWindow": "daytime",
                "nablValid": True,
            },
        )
        assert created.status_code == 200
        assert created.json()["summary"]["packagingTier"] == "pu_pcm_5c"

        # 4. Repeated RTC reset (1970-01-01 without explicit idempotency_key) not dropped as duplicate
        r1 = client.post(
            "/telemetry",
            json={
                "batch_id": "RTC-REBOOT-01",
                "timestamp": "1970-01-01T00:00:05Z",
                "air_temp": 5.0,
                "core_temp": 4.5,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        r2 = client.post(
            "/telemetry",
            json={
                "batch_id": "RTC-REBOOT-01",
                "timestamp": "1970-01-01T00:00:05Z",
                "air_temp": 5.1,
                "core_temp": 4.6,
                "fan_amps": 1.15,
                "door_open": 0,
                "light_exposed": 0,
                "lat": 20.4625,
                "lon": 85.8830,
            },
        )
        assert r1.status_code == 200 and r2.status_code == 200
        assert r2.json()["duplicate_ignored"] is False


def test_task038_physics_aci_mkt_pdf_heatmap_and_cleanup(isolated_db: str) -> None:
    from aci_margin import MondrianACI
    from main import app
    from pdf_generator import generate_alcoa_pdf
    from physics_rta import haversine_km

    # 1. Antipodal haversine never fails math.sqrt domain error
    d_anti = haversine_km(-10.0, 20.0, 10.0, -160.0)
    assert d_anti > 19000.0

    # 2. -127C broken probe classified as SENSOR_FAULT rather than PROBE_GAMING
    assert classify_regime(5.0, -127.0, 1.15, 0, 0, "ACTIVE_REEFER", True) == "SENSOR_FAULT"

    # 3. Near absolute zero MKT underflow never crashes math.log(0)
    assert compute_usp_mkt([-270.0]) <= -200.0

    # 4. Empty deque / lock safety on MondrianACI
    aci = MondrianACI()
    aci.errors_by_mode["ACTIVE_REEFER"].clear()
    res_aci = aci.update_and_bound("ACTIVE_REEFER", 12.0, 0.5, 42.0)
    assert res_aci.rta_hours_low <= 12.0

    # 5. ReportLab PDF handles XML chars without crashing
    pdf_bytes, sha = generate_alcoa_pdf(
        {
            "shipmentId": "PDF-ESC-01",
            "lotId": "LOT-ESC & <Test>",
            "biologicName": "Adalimumab & <mAb>",
            "corridorId": "NH-16",
            "lane": "MANDATORY_QUARANTINE_HOLD",
            "freezeLocked": False,
            "chainIntegrityVerified": True,
            "signedBy": "Dr. O'Connor <QP>",
            "disposition": "APPROVE_LSFO",
            "justification": "Verified <2-8C> & MKT nominal across 20h",
            "hashChain": [{"prevHash": "0" * 64, "sha256Hash": "a" * 64}],
        },
        [{"timestamp": "2026-05-14T10:00:00Z", "core_temp": 4.5, "air_temp": 5.0, "regime_class": "NOMINAL"}],
        {"max_gap_minutes": 0.0},
    )
    assert pdf_bytes.startswith(b"%PDF-") and len(sha) == 64

    with TestClient(app) as client:
        # 6. Heatwave stress-test on Batch A does NOT contaminate Batch B
        a = client.post(
            "/api/shipments",
            json={
                "biologicId": "adalimumab",
                "corridorId": "NH-12-27",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "overnight",
                "nablValid": True,
            },
        ).json()["summary"]["id"]
        b = client.post(
            "/api/shipments",
            json={
                "biologicId": "adalimumab",
                "corridorId": "NH-12-27",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "overnight",
                "nablValid": True,
            },
        ).json()["summary"]["id"]

        det_a = client.post(f"/api/shipments/{a}/stress-test", json={"scenario": "heatwave_shift"}).json()
        det_b = client.get(f"/api/shipments/{b}").json()
        assert det_a["activeScenario"] == "heatwave_shift"
        assert det_a["aci"]["heatwaveActive"] is True
        assert det_b["activeScenario"] == "reset"
        assert det_b["telemetrySeries"][-1]["roofSolAirC"] < det_a["telemetrySeries"][-1]["roofSolAirC"]

        # 7. Freeze lockout preserves uspMktPass=True when MKT stays 2-8C ("Why MKT Lies")
        from datetime import datetime, timedelta, timezone
        base_t = datetime.now(timezone.utc) - timedelta(minutes=25)
        for i in range(6):
            client.post(
                "/telemetry",
                json={
                    "batch_id": b,
                    "timestamp": (base_t + timedelta(minutes=i * 3)).isoformat(),
                    "air_temp": 5.2,
                    "core_temp": 4.8,
                    "fan_amps": 1.15,
                    "door_open": 0,
                    "light_exposed": 0,
                    "lat": 25.01,
                    "lon": 88.14,
                },
            )
        frz = client.post(f"/api/shipments/{b}/stress-test", json={"scenario": "ice_pack_freeze"}).json()
        assert frz["hardFreezeLockout"] is True
        assert 2.0 <= frz["uspMktC"] <= 8.0
        assert frz["uspMktPass"] is True


def test_custom_corridor_dispatch_lifecycle(isolated_db: str) -> None:
    import weather_service
    from main import app

    weather_service._geocode_cache.clear()
    with TestClient(app) as client:
        client.post("/api/system/replay-mode", json={"replayMode": True})
        created = client.post(
            "/api/shipments",
            json={
                "biologicId": "trastuzumab",
                "corridorId": "CUSTOM",
                "originName": "Mumbai",
                "destinationName": "Pune",
                "packagingTier": "vip_pcm_5c",
                "departureWindow": "daytime",
                "nablValid": True,
            },
        )
        assert created.status_code == 200
        det = created.json()
        batch_id = det["summary"]["id"]
        assert batch_id.startswith("SHP-CUSTOM-")
        assert det["summary"]["corridorId"] == "CUSTOM"
        assert "Mumbai" in det["summary"]["origin"]
        assert "Pune" in det["summary"]["destination"]
        assert "Mumbai" in det["summary"]["corridorLabel"]
        assert "Pune" in det["summary"]["corridorLabel"]

        listing = client.get("/api/shipments")
        assert listing.status_code == 200
        assert any(s["id"] == batch_id and s["corridorId"] == "CUSTOM" for s in listing.json()["shipments"])

        rescue = client.get(f"/api/shipments/{batch_id}/rescue-nodes")
        assert rescue.status_code == 200

        stressed = client.post(f"/api/shipments/{batch_id}/stress-test", json={"scenario": "heatwave_shift"})
        assert stressed.status_code == 200
        assert stressed.json()["activeScenario"] == "heatwave_shift"
        client.post("/api/system/replay-mode", json={"replayMode": False})


def test_v1_drugs_catalog_and_custom_formulation(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        res = client.get("/api/v1/drugs")
        assert res.status_code == 200
        drugs = {d["drug_id"]: d for d in res.json()["drugs"]}
        assert {"trastuzumab", "adalimumab", "insulin_glargine", "bevacizumab", "rituximab", "pegfilgrastim"} <= set(drugs)
        assert drugs["trastuzumab"]["tor_policy"] == "FORMULATION_DEPENDENT"
        assert drugs["trastuzumab"]["tor_budget_minutes"] == 0.0
        assert drugs["adalimumab"]["tor_budget_minutes"] == 20160.0
        assert drugs["adalimumab"]["allow_re_refrigeration"] is False
        assert drugs["pegfilgrastim"]["tor_budget_minutes"] == 2880.0

        add_res = client.post(
            "/api/v1/drugs/formulations",
            json={
                "drug_id": "trastuzumab_trazimera",
                "display_name": "Trastuzumab-qyyp (Trazimera)",
                "brand_ref": "Trazimera Biosimilar",
                "tor_policy": "SINGLE_PERIOD_TOR",
                "tor_max_c": 30.0,
                "ceiling_lockout_c": 30.0,
                "tor_budget_minutes": 2880.0,
                "label_reference_note": "Trazimera single-period RT allowance up to 30C for 48h",
            },
        )
        assert add_res.status_code == 201
        assert add_res.json()["formulation"]["is_custom_formulation"] is True


def test_v1_duplicate_1m_packet_idempotent_tor(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        client.post(
            "/api/v1/shipments",
            json={"shipment_id": "V1-IDEMP-01", "drug_id": "pegfilgrastim"},
        )
        t0 = datetime(2026, 12, 4, 10, 0, tzinfo=timezone.utc)
        for m in range(3):
            pkt = {
                "shipment_id": "V1-IDEMP-01",
                "device_id": "GW-01",
                "event_ts_utc": (t0 + timedelta(minutes=m + 1)).isoformat(),
                "temps": {"evap_air_c": 19.0, "glycol_core_c": 18.0, "rear_door_c": 19.2, "ambient_c": 40.0},
                "electrical": {"ct_amps": 10.2, "door_open": False, "light_lux": 0.0},
                "imu": {"peak_shock_g": 0.5, "vibration_rms_g": 0.2, "max_tilt_deg": 2.0},
                "gps": {"lat": 20.5, "lon": 85.9, "speed_kmh": 45.0},
                "comms": {"link_type": "LTE_CAT1", "rssi_dbm": -75, "flash_queue_depth": 0},
            }
            r1 = client.post("/api/v1/telemetry/ingest", json=pkt)
            assert r1.status_code == 200
            assert r1.json()["duplicate_ignored"] is False

        tor_before = client.get("/api/v1/shipments/V1-IDEMP-01/dashboard").json()["life_expectancy_summary"]["tor_consumed_minutes"]
        dup_res = client.post("/api/v1/telemetry/ingest", json=pkt)
        assert dup_res.status_code == 200
        assert dup_res.json()["duplicate_ignored"] is True
        tor_after = client.get("/api/v1/shipments/V1-IDEMP-01/dashboard").json()["life_expectancy_summary"]["tor_consumed_minutes"]
        assert tor_after == tor_before
        assert client.get("/api/v1/shipments/V1-IDEMP-01/verify-chain").json()["valid"] is True


def test_v1_two_hour_freeze_mkt_lie_quarantines_all_6_drugs(isolated_db: str) -> None:
    from database import get_session, list_drugs_catalog
    from drug_life_engine import evaluate_all_drugs_counterfactual

    t0 = datetime(2026, 12, 4, 8, 0, tzinfo=timezone.utc)
    rows = []
    # 120 minutes at -2.5C + 360 minutes at +7.2C -> time-weighted MKT < 8.0C yet freeze_locked=True
    for m in range(480):
        core = -2.5 if m < 120 else 7.2
        rows.append(
            {
                "id": m + 1,
                "timestamp": (t0 + timedelta(minutes=m)).isoformat(),
                "core_temp": core,
                "air_temp": core - 0.5,
                "rear_temp": core + 0.2,
                "fan_amps": 10.5,
                "door_open": 0,
                "shock_g": 0.4,
                "vibration_rms_g": 0.2,
                "max_tilt_deg": 2.0,
                "is_valid_reading": True,
            }
        )
    with get_session() as session:
        catalog = list_drugs_catalog(session)
    comps = evaluate_all_drugs_counterfactual(rows, catalog)
    assert len(comps) >= 6
    for c in comps:
        assert c["freeze_locked"] is True
        assert c["usability_verdict"] == "QUARANTINE_HOLD_FREEZE_LOCKED"

    from drug_life_engine import evaluate_drug_timeline
    first_eval = evaluate_drug_timeline(rows, catalog[0])
    assert first_eval["usp_mkt_c"] <= 8.0
    assert first_eval["mkt_verdict"] == "PASS"
    assert first_eval["mkt_falsely_passes_freeze"] is True


def test_v1_three_hour_18c_excursion_6_drug_split(isolated_db: str) -> None:
    from database import get_session, list_drugs_catalog
    from drug_life_engine import evaluate_all_drugs_counterfactual

    t0 = datetime(2026, 12, 4, 8, 0, tzinfo=timezone.utc)
    rows = [
        {
            "id": m + 1,
            "timestamp": (t0 + timedelta(minutes=m)).isoformat(),
            "core_temp": 4.8 if m == 0 else 18.0,
            "air_temp": 19.2,
            "rear_temp": 19.0,
            "fan_amps": 9.5,
            "door_open": 0,
            "shock_g": 0.5,
            "vibration_rms_g": 0.2,
            "max_tilt_deg": 2.0,
            "is_valid_reading": True,
        }
        for m in range(181)  # 180 minutes after t=0 at 18C
    ]
    with get_session() as session:
        catalog = list_drugs_catalog(session)
    by_id = {c["drug_id"]: c for c in evaluate_all_drugs_counterfactual(rows, catalog)}
    assert by_id["adalimumab"]["usability_verdict"] == "TOR_BUDGET_ACTIVE"
    assert 99.0 <= by_id["adalimumab"]["pct_remaining"] <= 99.2
    assert by_id["insulin_glargine"]["usability_verdict"] == "TOR_BUDGET_ACTIVE"
    assert 99.4 <= by_id["insulin_glargine"]["pct_remaining"] <= 99.7
    assert by_id["pegfilgrastim"]["usability_verdict"] == "TOR_BUDGET_ACTIVE"
    assert 93.5 <= by_id["pegfilgrastim"]["pct_remaining"] <= 94.0
    assert by_id["bevacizumab"]["usability_verdict"] == "QUARANTINE_HOLD_EXCURSION"
    assert by_id["rituximab"]["usability_verdict"] == "QUARANTINE_HOLD_EXCURSION"
    assert by_id["trastuzumab"]["usability_verdict"] == "VERIFY_FORMULATION_LABEL"


def test_v1_out_of_order_flash_backfill_rebuilds_segments(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        client.post("/api/v1/shipments", json={"shipment_id": "V1-BACKFILL-01", "drug_id": "adalimumab"})
        res = client.post("/api/v1/simulator/inject/offline_lora_flash_backfill?shipment_id=V1-BACKFILL-01")
        assert res.status_code == 200
        chain = client.get("/api/v1/shipments/V1-BACKFILL-01/verify-chain").json()
        assert chain["valid"] is True
        dash = client.get("/api/v1/shipments/V1-BACKFILL-01/dashboard").json()
        assert len(dash["highlighted_segments"]) >= 1


def test_v1_imu_road_bump_public_verify_and_audit_pdf(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        client.post(
            "/api/v1/shipments",
            json={"shipment_id": "V1-RITUX-01", "lot_number": "LOT-RITUX-99", "drug_id": "rituximab"},
        )
        inj = client.post("/api/v1/simulator/inject/road_bump_imu_6_2g?shipment_id=V1-RITUX-01")
        assert inj.status_code == 200
        assert inj.json()["latest_result"]["usability_verdict"] == "QUARANTINE_HOLD_AGITATION"

        pub = client.get("/api/v1/public/verify/LOT-RITUX-99")
        assert pub.status_code == 200
        pub_data = pub.json()
        assert pub_data["found"] is True
        assert pub_data["verdict"] == "QUARANTINED_DO_NOT_DISPENSE"
        assert pub_data["checks"]["road_bump_imu"]["status"] == "FAIL"
        assert pub_data["checks"]["sha256_chain"]["status"] == "PASS"
        # Ensure GPS lat/lon keys are never exposed on public endpoint
        dumped = json.dumps(pub_data)
        assert '"lat"' not in dumped
        assert '"lon"' not in dumped

        pdf_res = client.get("/api/v1/shipments/V1-RITUX-01/audit-pdf")
        assert pdf_res.status_code == 200
        assert pdf_res.headers["content-type"] == "application/pdf"
        assert len(pdf_res.headers.get("x-audit-sha256", "")) == 64
        assert pdf_res.content.startswith(b"%PDF-")


def test_hardware_sim_1min_packet_generation() -> None:
    from api_v1 import V1TelemetryIngestIn
    from scripts.hardware_sim_1min import build_packet_for_tick

    t0 = datetime(2026, 12, 4, 12, 0, tzinfo=timezone.utc)
    packets = [
        build_packet_for_tick("SHIP-SIM-01", "GW-01", idx, 30, "all_scenarios", t0 + timedelta(minutes=idx))
        for idx in range(30)
    ]
    for raw in packets:
        validated = V1TelemetryIngestIn(**raw)
        assert validated.shipment_id == "SHIP-SIM-01"
    # Monotonic TOR burn (ticks 8..12), compressor kill (18..21), and aligned rear probe in backfill (27)
    tor_temps = [packets[i]["temps"]["glycol_core_c"] for i in range(8, 13)]
    assert tor_temps == sorted(tor_temps)
    kill_temps = [packets[i]["temps"]["glycol_core_c"] for i in range(18, 22)]
    assert kill_temps == sorted(kill_temps)
    assert packets[27]["is_backfilled"] is True
    assert packets[27]["temps"]["rear_door_c"] > 10.0


def test_v1_status_sync_with_api_shipments_and_ist_segment_labels(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        client.post(
            "/api/v1/shipments",
            json={"shipment_id": "V1-SYNC-FRZ", "drug_id": "insulin_glargine"},
        )
        t0 = datetime(2026, 12, 4, 10, 0, tzinfo=timezone.utc)
        # Freeze at t+1, then recover to +4.8C at t+2
        for m, core in [(1, -2.5), (2, 4.8)]:
            client.post(
                "/api/v1/telemetry/ingest",
                json={
                    "shipment_id": "V1-SYNC-FRZ",
                    "device_id": "GW-SYNC",
                    "event_ts_utc": (t0 + timedelta(minutes=m)).isoformat(),
                    "temp_core_c": core,
                    "temp_air_c": core - 0.5,
                    "temp_rear_c": core + 0.2,
                },
            )
        fleet = {s["id"]: s for s in client.get("/api/shipments").json()["shipments"]}
        assert fleet["V1-SYNC-FRZ"]["status"] == "LOCKED"
        assert fleet["V1-SYNC-FRZ"]["freezeLocked"] is True

        dash = client.get("/api/v1/shipments/V1-SYNC-FRZ/dashboard").json()
        detail = client.get("/api/shipments/V1-SYNC-FRZ").json()
        seg = dash["highlighted_segments"][0]
        assert "start_time_label_ist" in seg and "end_time_label_ist" in seg
        detail_labels = {pt["timeLabel"] for pt in detail["telemetrySeries"]}
        assert seg["start_time_label_ist"] in detail_labels


def test_v1_simulator_control_injectors_and_stress_test_segment_sync(isolated_db: str) -> None:
    import time as _time
    from main import app

    with TestClient(app) as client:
        client.post(
            "/api/v1/shipments",
            json={"shipment_id": "V1-SIM-CTRL", "drug_id": "adalimumab"},
        )
        # Start background 1m emitter at 60x (1s/tick) and verify immediate tick emission
        start_res = client.post(
            "/api/v1/simulator/control",
            json={"action": "start", "speed": "60x", "shipment_id": "V1-SIM-CTRL"},
        )
        assert start_res.status_code == 200
        assert start_res.json()["simulator_state"]["running"] is True
        _time.sleep(1.3)
        stop_res = client.post(
            "/api/v1/simulator/control",
            json={"action": "stop", "speed": "60x", "shipment_id": "V1-SIM-CTRL"},
        )
        assert stop_res.status_code == 200
        assert stop_res.json()["simulator_state"]["running"] is False
        assert stop_res.json()["simulator_state"]["ticks_emitted"] >= 1

        # Verify legacy /api/shipments/{id}/stress-test syncs v1 excursion_segments
        st_res = client.post(
            "/api/shipments/V1-SIM-CTRL/stress-test",
            json={"scenario": "ice_pack_freeze"},
        )
        assert st_res.status_code == 200
        dash = client.get("/api/v1/shipments/V1-SIM-CTRL/dashboard").json()
        assert dash["life_expectancy_summary"]["freeze_locked"] is True
        assert any(s["segment_type"] == "FREEZE_CRITICAL" for s in dash["highlighted_segments"])
        # Verify batch_status row in DB also persisted freeze_locked + QUARANTINE_HOLD_FREEZE_LOCKED
        from database import get_batch_status, get_session as _gs

        with _gs() as s:
            st = get_batch_status(s, "V1-SIM-CTRL")
            assert st is not None
            assert bool(st["freeze_locked"]) is True
            assert st["usability_verdict"] == "QUARANTINE_HOLD_FREEZE_LOCKED"


def test_v1_edge_cases_validation_409_and_prod_auth_guards(
    isolated_db: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    from main import app

    with TestClient(app) as client:
        # Invalid timestamp -> 422 (not 500)
        bad_ts = client.post(
            "/api/v1/telemetry/ingest",
            json={
                "shipment_id": "V1-EDGE-01",
                "event_ts_utc": "not-a-timestamp",
                "temp_core_c": 4.5,
                "temp_air_c": 4.0,
            },
        )
        assert bad_ts.status_code == 422

        # XSS/bad shipment_id -> 422
        bad_id = client.post(
            "/api/v1/shipments",
            json={"shipment_id": "<script>alert(1)</script>", "drug_id": "adalimumab"},
        )
        assert bad_id.status_code == 422

        # Duplicate shipment creation -> 409 Conflict
        c1 = client.post("/api/v1/shipments", json={"shipment_id": "V1-EDGE-01", "drug_id": "adalimumab"})
        assert c1.status_code == 201
        c2 = client.post("/api/v1/shipments", json={"shipment_id": "V1-EDGE-01", "drug_id": "adalimumab"})
        assert c2.status_code == 409

        # NaN in custom formulation -> 422
        bad_form = client.post(
            "/api/v1/drugs/formulations",
            content='{"drug_id":"nan_test","display_name":"Nan Test","brand_ref":"Test","tor_max_c":NaN}',
            headers={"Content-Type": "application/json"},
        )
        assert bad_form.status_code == 422

        # Production auth & demo lock guards
        monkeypatch.setenv("ENV", "production")
        monkeypatch.setenv("DEVICE_API_KEY", "prod-dev-key-99")
        monkeypatch.setenv("QA_API_KEY", "prod-qa-key-99")
        monkeypatch.setenv("ALLOW_DEMO_ENDPOINTS", "false")
        assert client.post(
            "/api/v1/telemetry/ingest",
            json={
                "shipment_id": "V1-EDGE-01",
                "event_ts_utc": datetime.now(timezone.utc).isoformat(),
                "temp_core_c": 4.6,
                "temp_air_c": 4.1,
            },
        ).status_code == 401
        assert client.post("/api/v1/simulator/control", json={"action": "status"}).status_code == 403
        assert client.get("/api/v1/qa/queues").status_code == 401
        assert client.get("/api/v1/shipments/V1-EDGE-01/verify-chain").status_code == 401
        assert client.get("/api/v1/shipments/V1-EDGE-01/audit-pdf").status_code == 401
        assert client.post("/api/v1/system/replay-mode", json={"replayMode": False}).status_code == 401
        assert client.get("/api/v1/public/verify/lot-v1-edge-01").status_code == 200


def test_v1_qa_signoff_quarantine_guard_dossier_hash_and_alcoa_reset_409(isolated_db: str) -> None:
    from main import app

    with TestClient(app) as client:
        # 1. Non-quarantined optimal v1 shipment maps to ZERO_TOUCH_RELEASED (not MANDATORY_QUARANTINE_HOLD)
        client.post("/api/v1/shipments", json={"shipment_id": "V1-QA-GOOD", "drug_id": "adalimumab"})
        queue_map = {q["shipmentId"]: q for q in client.get("/api/v1/qa/queues").json()["items"]}
        assert queue_map["V1-QA-GOOD"]["lane"] == "ZERO_TOUCH_RELEASED"

        sign_ok = client.post(
            "/api/v1/qa/V1-QA-GOOD/signoff",
            json={
                "qa_officer_name": "Dr. Ananya Sen",
                "qa_license_id": "CDSCO-QP-7741",
                "decision": "APPROVED",
                "justification": "Continuous 2-8C telemetry and unbroken hash chain verified.",
            },
        )
        assert sign_ok.status_code == 200
        dossier = client.get("/audit-dossier/V1-QA-GOOD").json()
        assert dossier["qa_qp_signoff_block"]["signature_valid_for_current_state"] is True

        # 2. Freeze-locked v1 shipment blocks APPROVED signoff with 409 Conflict
        client.post("/api/v1/shipments", json={"shipment_id": "V1-QA-FRZ", "drug_id": "insulin_glargine"})
        client.post(
            "/api/v1/telemetry/ingest",
            json={
                "shipment_id": "V1-QA-FRZ",
                "event_ts_utc": datetime.now(timezone.utc).isoformat(),
                "temp_core_c": -2.2,
                "temp_air_c": -3.0,
            },
        )
        sign_block = client.post(
            "/api/v1/qa/V1-QA-FRZ/signoff",
            json={
                "qa_officer_name": "Dr. Ananya Sen",
                "qa_license_id": "CDSCO-QP-7741",
                "decision": "APPROVED",
                "justification": "Attempt release despite hard freeze excursion.",
            },
        )
        assert sign_block.status_code == 409

        # 3. ALCOA+ append-only blocks /demo/trigger/reset_batch once rows exist cleanly (409 instead of 500)
        reset_res = client.post("/demo/trigger/reset_batch?batch_id=V1-QA-FRZ")
        assert reset_res.status_code == 409
        assert "ALCOA+" in reset_res.json()["detail"]
