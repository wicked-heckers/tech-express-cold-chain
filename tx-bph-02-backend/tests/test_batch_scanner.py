"""Verification tests for Mobile Batch/Box/Truck Scanner & SLA Timeout Auto-Spoilage."""

from __future__ import annotations

from fastapi.testclient import TestClient

from main import app


def test_mobile_scanner_good_spoiled_and_timeout_auto_spoilage() -> None:
    with TestClient(app) as client:
        # Reset mock dataset
        r = client.post("/api/v1/scanner/reset")
        assert r.status_code == 200

        # 1. Scan GOOD batch
        gd = client.get("/api/v1/scanner/scan/BATCH-2026-GD01")
        assert gd.status_code == 200
        assert gd.json()["verdict"] == "GOOD"
        assert gd.json()["is_spoiled"] is False

        # 2. Scan SPOILED batch by box_id & truck_id
        sp_box = client.get("/api/v1/scanner/scan/BOX-SP01-B")
        assert sp_box.status_code == 200
        assert sp_box.json()["verdict"] == "SPOILED"
        assert sp_box.json()["is_spoiled"] is True
        assert sp_box.json()["matched_box"]["individual_status"] == "GOOD"
        assert sp_box.json()["matched_box"]["box_status"] == "SPOILED"

        sp_trk = client.get("/api/v1/scanner/scan/TRK-OD-204")
        assert sp_trk.status_code == 200
        assert sp_trk.json()["batch_number"] == "BATCH-2026-SP01"

        # 3. Unresponded SLA timeout auto-marks ENTIRE batch & good boxes as SPOILED
        to_res = client.get("/api/v1/scanner/scan/BATCH-2026-TO01")
        assert to_res.status_code == 200
        to_json = to_res.json()
        assert to_json["verdict"] == "SPOILED"
        assert to_json["is_spoiled"] is True
        assert "AUTO-SPOILED" in to_json["spoilage_reason"]
        assert all(b["box_status"] == "SPOILED" for b in to_json["boxes"])
        assert any(b["individual_status"] == "GOOD" for b in to_json["boxes"])

        # 4. Responding in time rescues PENDING_RESPONSE batch
        pd_rescue = client.post(
            "/api/v1/scanner/respond/BATCH-2026-PD01",
            json={"responder_name": "Driver Rajesh", "action_taken": "Restarted fan", "outcome": "GOOD"},
        )
        assert pd_rescue.status_code == 200
        assert pd_rescue.json()["verdict"] == "GOOD"
        assert pd_rescue.json()["is_spoiled"] is False

        # 5. Register custom batch and trigger simulated timeout
        reg = client.post(
            "/api/v1/scanner/register",
            json={
                "batch_number": "BATCH-2026-MOB99",
                "drug_name": "Bevacizumab",
                "truck_id": "TRK-OD-999",
                "response_sla_min": 10,
                "trigger_alert": True,
                "boxes": [
                    {"box_id": "BOX-M99-1", "core_temp_c": 10.5},
                    {"box_id": "BOX-M99-2", "core_temp_c": 4.4},
                ],
            },
        )
        assert reg.status_code == 200
        assert reg.json()["verdict"] == "PENDING_RESPONSE"

        sim = client.post("/api/v1/scanner/simulate-timeout/BATCH-2026-MOB99?elapsed_min=15")
        assert sim.status_code == 200
        assert sim.json()["verdict"] == "SPOILED"
        assert sim.json()["is_spoiled"] is True
        assert all(b["box_status"] == "SPOILED" for b in sim.json()["boxes"])

        # 6. Sub-zero/zero freeze on later box must spoil ALL preceding boxes too
        freeze_reg = client.post(
            "/api/v1/scanner/register",
            json={
                "batch_number": "BATCH-2026-FRZ99",
                "drug_name": "Insulin Glargine",
                "truck_id": "TRK-FRZ-99",
                "response_sla_min": 15,
                "boxes": [
                    {"box_id": "BOX-FRZ-1", "core_temp_c": 4.5},
                    {"box_id": "BOX-FRZ-2", "core_temp_c": 0.0},
                ],
            },
        )
        assert freeze_reg.status_code == 200
        freeze_json = freeze_reg.json()
        assert freeze_json["verdict"] == "SPOILED"
        assert freeze_json["is_spoiled"] is True
        assert all(b["box_status"] == "SPOILED" for b in freeze_json["boxes"])

        # 7. Sub-SLA timeout transitions GOOD batch to PENDING_RESPONSE before exceeding SLA spoils it
        client.post("/api/v1/scanner/reset")
        sub_sla = client.post("/api/v1/scanner/simulate-timeout/BATCH-2026-GD01?elapsed_min=5")
        assert sub_sla.status_code == 200
        assert sub_sla.json()["verdict"] == "PENDING_RESPONSE"
        assert sub_sla.json()["sla_remaining_min"] > 0
        assert all(b["box_status"] == "PENDING_RESPONSE" for b in sub_sla.json()["boxes"])

        over_sla = client.post("/api/v1/scanner/simulate-timeout/BATCH-2026-GD01?elapsed_min=20")
        assert over_sla.status_code == 200
        assert over_sla.json()["verdict"] == "SPOILED"
        assert over_sla.json()["is_spoiled"] is True

        # 8. Scanning seeded live shipments / lots (case-insensitive) & responding cleanly
        live_scan = client.get("/api/v1/scanner/scan/lot-ada-tor-ok")
        assert live_scan.status_code == 200
        assert live_scan.json()["source"] == "live_database"
        assert live_scan.json()["verdict"] in {"GOOD", "PENDING_RESPONSE"}
        assert len(live_scan.json()["boxes"]) >= 1

        # Responding to live TOR-active shipment rescues it and persists GOOD state on re-scan
        live_respond = client.post(
            "/api/v1/scanner/respond/SHIP-ADA-TOR-001",
            json={"responder_name": "Mobile Field QA", "action_taken": "Verified PCM within 14d TOR", "outcome": "GOOD"},
        )
        assert live_respond.status_code == 200
        assert live_respond.json()["verdict"] == "GOOD"
        rescan_live = client.get("/api/v1/scanner/scan/SHIP-ADA-TOR-001")
        assert rescan_live.status_code == 200
        assert rescan_live.json()["verdict"] == "GOOD"

        freeze_live = client.get("/api/v1/scanner/scan/SHIP-INS-FREEZE-003")
        assert freeze_live.status_code == 200
        assert freeze_live.json()["source"] == "live_database"
        assert freeze_live.json()["verdict"] == "SPOILED"
        assert freeze_live.json()["is_spoiled"] is True
        assert all(b["box_status"] == "SPOILED" for b in freeze_live.json()["boxes"])

        # Attempting to rescue an already freeze-locked live batch returns 409 Conflict
        freeze_respond = client.post(
            "/api/v1/scanner/respond/SHIP-INS-FREEZE-003",
            json={"responder_name": "Mobile Field QA", "action_taken": "Attempt override", "outcome": "GOOD"},
        )
        assert freeze_respond.status_code == 409

        # 9. Empty boxes list & non-finite temp rejected (422)
        empty_reg = client.post(
            "/api/v1/scanner/register",
            json={"batch_number": "BATCH-2026-EMPTY", "truck_id": "TRK-EMP-1", "boxes": []},
        )
        assert empty_reg.status_code == 422
        nan_reg = client.post(
            "/api/v1/scanner/register",
            content='{"batch_number":"BATCH-2026-NAN","truck_id":"TRK-NAN-1","boxes":[{"box_id":"B1","core_temp_c":NaN}]}',
            headers={"Content-Type": "application/json"},
        )
        assert nan_reg.status_code == 422
