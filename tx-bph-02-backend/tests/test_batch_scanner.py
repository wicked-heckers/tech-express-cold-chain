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
