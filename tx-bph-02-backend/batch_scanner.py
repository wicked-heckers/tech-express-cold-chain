"""Mobile App Batch/Box/Truck Scanner & Unresponded-Timeout Auto-Spoilage Engine."""

from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

scanner_router = APIRouter(prefix="/api/v1/scanner", tags=["Mobile Batch Scanner"])


def _seed_mock_batches() -> dict[str, dict[str, Any]]:
    """Build deterministic mock dataset of GOOD, SPOILED, and TIMEOUT batches."""
    now = datetime.now(timezone.utc)
    return {
        "BATCH-2026-GD01": {
            "batch_number": "BATCH-2026-GD01",
            "drug_name": "Trastuzumab 440mg",
            "truck_id": "TRK-OD-101",
            "route": "Kolkata -> Cuttack (AHPGIC)",
            "verdict": "GOOD",
            "is_spoiled": False,
            "spoilage_reason": "All boxes within 2.0-8.0C safe range. Verified GOOD.",
            "alert_active": False,
            "alert_triggered_at": None,
            "response_sla_min": 15,
            "responded": True,
            "responded_by": "Auto-Verified (NOMINAL)",
            "responded_at": now.isoformat(),
            "boxes": [
                {"box_id": "BOX-GD01-A", "core_temp_c": 4.3, "individual_status": "GOOD", "box_status": "GOOD"},
                {"box_id": "BOX-GD01-B", "core_temp_c": 4.6, "individual_status": "GOOD", "box_status": "GOOD"},
                {"box_id": "BOX-GD01-C", "core_temp_c": 4.8, "individual_status": "GOOD", "box_status": "GOOD"},
            ],
        },
        "BATCH-2026-SP01": {
            "batch_number": "BATCH-2026-SP01",
            "drug_name": "Adalimumab 40mg",
            "truck_id": "TRK-OD-204",
            "route": "Kolkata -> Bhubaneswar (AIIMS)",
            "verdict": "SPOILED",
            "is_spoiled": True,
            "spoilage_reason": (
                "HARD FREEZE SPOILAGE: BOX-SP01-A dropped to -2.6C (protein denaturation). "
                "Entire batch BATCH-2026-SP01 & truck TRK-OD-204 marked SPOILED."
            ),
            "alert_active": True,
            "alert_triggered_at": (now - timedelta(minutes=12)).isoformat(),
            "response_sla_min": 15,
            "responded": False,
            "responded_by": None,
            "responded_at": None,
            "boxes": [
                {"box_id": "BOX-SP01-A", "core_temp_c": -2.6, "individual_status": "SPOILED", "box_status": "SPOILED"},
                {"box_id": "BOX-SP01-B", "core_temp_c": 4.9, "individual_status": "GOOD", "box_status": "SPOILED"},
            ],
        },
        "BATCH-2026-TO01": {
            "batch_number": "BATCH-2026-TO01",
            "drug_name": "Insulin Glargine",
            "truck_id": "TRK-OD-309",
            "route": "Balasore -> Cuttack (NH-16)",
            "verdict": "PENDING_RESPONSE",
            "is_spoiled": False,
            "spoilage_reason": (
                "Alert triggered 22 min ago (15 min SLA). Checking timeout..."
            ),
            "alert_active": True,
            "alert_triggered_at": (now - timedelta(minutes=22)).isoformat(),
            "response_sla_min": 15,
            "responded": False,
            "responded_by": None,
            "responded_at": None,
            "boxes": [
                {"box_id": "BOX-TO01-A", "core_temp_c": 11.4, "individual_status": "EXCURSION", "box_status": "PENDING_RESPONSE"},
                {"box_id": "BOX-TO01-B", "core_temp_c": 5.1, "individual_status": "GOOD", "box_status": "PENDING_RESPONSE"},
                {"box_id": "BOX-TO01-C", "core_temp_c": 5.4, "individual_status": "GOOD", "box_status": "PENDING_RESPONSE"},
            ],
        },
        "BATCH-2026-PD01": {
            "batch_number": "BATCH-2026-PD01",
            "drug_name": "Rituximab 500mg",
            "truck_id": "TRK-OD-412",
            "route": "Kharagpur -> Balasore (NH-16)",
            "verdict": "PENDING_RESPONSE",
            "is_spoiled": False,
            "spoilage_reason": (
                "ACTIVE ALERT: Cooling fan warning on BOX-PD01-A (9.2C). "
                "BOX-PD01-B is still GOOD (4.7C). Respond within SLA or entire truck becomes SPOILED."
            ),
            "alert_active": True,
            "alert_triggered_at": (now - timedelta(minutes=4)).isoformat(),
            "response_sla_min": 15,
            "responded": False,
            "responded_by": None,
            "responded_at": None,
            "boxes": [
                {"box_id": "BOX-PD01-A", "core_temp_c": 9.2, "individual_status": "EXCURSION", "box_status": "PENDING_RESPONSE"},
                {"box_id": "BOX-PD01-B", "core_temp_c": 4.7, "individual_status": "GOOD", "box_status": "PENDING_RESPONSE"},
            ],
        },
    }


MOCK_SCANNER_DB: dict[str, dict[str, Any]] = _seed_mock_batches()


def _evaluate_batch_timeouts() -> None:
    """
    Core SLA Rule:
    If an alert is active, nobody responded within `response_sla_min`,
    mark the ENTIRE batch, truck, and ALL boxes as SPOILED—even if some boxes are individually GOOD.
    """
    now = datetime.now(timezone.utc)
    for batch in MOCK_SCANNER_DB.values():
        if batch["is_spoiled"] or not batch["alert_active"] or batch["responded"]:
            continue

        triggered_raw = batch.get("alert_triggered_at")
        if not triggered_raw:
            continue
        triggered_dt = datetime.fromisoformat(str(triggered_raw).replace("Z", "+00:00"))
        elapsed_min = (now - triggered_dt).total_seconds() / 60.0
        sla_min = float(batch.get("response_sla_min", 15))

        if elapsed_min > sla_min:
            good_count = sum(1 for b in batch["boxes"] if b["individual_status"] == "GOOD")
            total_count = len(batch["boxes"])
            batch["verdict"] = "SPOILED"
            batch["is_spoiled"] = True
            batch["spoilage_reason"] = (
                f"AUTO-SPOILED (NO RESPONSE): Nobody responded within {int(sla_min)} min SLA "
                f"(elapsed {elapsed_min:.1f} min). Entire batch {batch['batch_number']} & truck "
                f"{batch['truck_id']} marked SPOILED even though {good_count}/{total_count} boxes "
                f"were individually within 2-8C."
            )
            for box in batch["boxes"]:
                box["box_status"] = "SPOILED"


def _compute_sla_remaining(batch: dict[str, Any]) -> float:
    if batch["is_spoiled"] or not batch["alert_active"] or batch["responded"] or not batch.get("alert_triggered_at"):
        return 0.0
    triggered_dt = datetime.fromisoformat(str(batch["alert_triggered_at"]).replace("Z", "+00:00"))
    elapsed_min = (datetime.now(timezone.utc) - triggered_dt).total_seconds() / 60.0
    return round(max(0.0, float(batch["response_sla_min"]) - elapsed_min), 1)


def _format_batch_response(batch: dict[str, Any], scanned_code: str | None = None) -> dict[str, Any]:
    out = deepcopy(batch)
    out["sla_remaining_min"] = _compute_sla_remaining(batch)
    if scanned_code is not None:
        out["scanned_code"] = scanned_code
    return out


class BoxInput(BaseModel):
    box_id: str
    core_temp_c: float = 4.5


class RegisterBatchTagRequest(BaseModel):
    batch_number: str = Field(..., min_length=3)
    drug_name: str = "Trastuzumab 440mg"
    truck_id: str = Field(..., min_length=3)
    route: str = "Kolkata -> Cuttack (NH-16)"
    response_sla_min: int = Field(15, ge=1, le=240)
    trigger_alert: bool = False
    boxes: list[BoxInput] = Field(default_factory=lambda: [BoxInput(box_id="BOX-NEW-A", core_temp_c=4.6)])


class RespondAlertRequest(BaseModel):
    responder_name: str = Field(..., min_length=2)
    action_taken: str = "Verified cooling restored & cargo inspected"
    outcome: Literal["GOOD", "SPOILED"] = "GOOD"


@scanner_router.get("/batches")
def list_scanner_batches() -> dict[str, Any]:
    """List all batches, trucks, and medicine boxes with live SLA timeout evaluation."""
    _evaluate_batch_timeouts()
    items = [_format_batch_response(b) for b in MOCK_SCANNER_DB.values()]
    spoiled_count = sum(1 for i in items if i["is_spoiled"])
    good_count = sum(1 for i in items if i["verdict"] == "GOOD")
    pending_count = sum(1 for i in items if i["verdict"] == "PENDING_RESPONSE")
    return {
        "total_batches": len(items),
        "summary": {"good": good_count, "spoiled": spoiled_count, "pending_response": pending_count},
        "batches": items,
    }


@scanner_router.get("/scan/{code}")
def scan_batch_box_or_truck(code: str) -> dict[str, Any]:
    """
    Mobile Scanner Endpoint:
    Scan ANY batch_number (e.g. BATCH-2026-TO01), box_id (BOX-TO01-B), or truck_id (TRK-OD-309).
    Returns whether it is GOOD, SPOILED, or PENDING_RESPONSE, plus per-box breakdown.
    """
    _evaluate_batch_timeouts()
    needle = code.strip().upper()

    for batch in MOCK_SCANNER_DB.values():
        if batch["batch_number"].upper() == needle or batch["truck_id"].upper() == needle:
            return _format_batch_response(batch, scanned_code=code)
        for box in batch["boxes"]:
            if box["box_id"].upper() == needle:
                res = _format_batch_response(batch, scanned_code=code)
                res["matched_box"] = box
                return res

    raise HTTPException(
        status_code=404,
        detail=f"Code '{code}' not found. Try BATCH-2026-GD01, BATCH-2026-SP01, BATCH-2026-TO01, or BATCH-2026-PD01.",
    )


@scanner_router.post("/register")
def register_tagged_batch(req: RegisterBatchTagRequest) -> dict[str, Any]:
    """Tag a truck and its medicine boxes with a batch_number."""
    now = datetime.now(timezone.utc)
    boxes_list = []
    any_freeze = False
    any_excursion = False

    for b in req.boxes:
        if b.core_temp_c < 0.0:
            ind_status = "SPOILED"
            any_freeze = True
        elif b.core_temp_c > 8.0:
            ind_status = "EXCURSION"
            any_excursion = True
        else:
            ind_status = "GOOD"
        boxes_list.append(
            {
                "box_id": b.box_id,
                "core_temp_c": b.core_temp_c,
                "individual_status": ind_status,
                "box_status": "SPOILED" if any_freeze else ("PENDING_RESPONSE" if (req.trigger_alert or any_excursion) else "GOOD"),
            }
        )

    if any_freeze:
        verdict = "SPOILED"
        is_spoiled = True
        reason = "Sub-zero freeze detected on box. Entire batch & truck marked SPOILED."
    elif req.trigger_alert or any_excursion:
        verdict = "PENDING_RESPONSE"
        is_spoiled = False
        reason = f"Alert active. Respond within {req.response_sla_min} min or entire batch & truck will be marked SPOILED."
    else:
        verdict = "GOOD"
        is_spoiled = False
        reason = "All boxes within 2.0-8.0C safe range."

    record = {
        "batch_number": req.batch_number.upper(),
        "drug_name": req.drug_name,
        "truck_id": req.truck_id.upper(),
        "route": req.route,
        "verdict": verdict,
        "is_spoiled": is_spoiled,
        "spoilage_reason": reason,
        "alert_active": req.trigger_alert or any_excursion or any_freeze,
        "alert_triggered_at": now.isoformat() if (req.trigger_alert or any_excursion or any_freeze) else None,
        "response_sla_min": req.response_sla_min,
        "responded": not (req.trigger_alert or any_excursion or any_freeze),
        "responded_by": "Auto-Verified" if verdict == "GOOD" else None,
        "responded_at": now.isoformat() if verdict == "GOOD" else None,
        "boxes": boxes_list,
    }
    MOCK_SCANNER_DB[record["batch_number"]] = record
    return _format_batch_response(record)


@scanner_router.post("/respond/{batch_number}")
def respond_to_batch_alert(batch_number: str, req: RespondAlertRequest) -> dict[str, Any]:
    """Driver / QA responds before the SLA expires, preventing auto-spoilage."""
    _evaluate_batch_timeouts()
    key = batch_number.strip().upper()
    batch = MOCK_SCANNER_DB.get(key)
    if not batch:
        raise HTTPException(status_code=404, detail=f"Batch '{batch_number}' not found.")

    if batch["is_spoiled"]:
        raise HTTPException(
            status_code=409,
            detail=f"Too late: {key} is already permanently SPOILED ({batch['spoilage_reason']}).",
        )

    now = datetime.now(timezone.utc).isoformat()
    batch["responded"] = True
    batch["responded_by"] = req.responder_name
    batch["responded_at"] = now
    batch["alert_active"] = False

    if req.outcome == "SPOILED":
        batch["verdict"] = "SPOILED"
        batch["is_spoiled"] = True
        batch["spoilage_reason"] = f"Marked SPOILED by {req.responder_name}: {req.action_taken}"
        for box in batch["boxes"]:
            box["box_status"] = "SPOILED"
    else:
        batch["verdict"] = "GOOD"
        batch["is_spoiled"] = False
        batch["spoilage_reason"] = f"Rescued within SLA by {req.responder_name}: {req.action_taken}"
        for box in batch["boxes"]:
            box["box_status"] = "GOOD"

    return _format_batch_response(batch)


@scanner_router.post("/simulate-timeout/{batch_number}")
def simulate_no_response_timeout(
    batch_number: str,
    elapsed_min: int = Query(20, ge=1, le=180),
) -> dict[str, Any]:
    """Fast-forward alert age past SLA to demonstrate auto-spoilage when nobody responds."""
    key = batch_number.strip().upper()
    batch = MOCK_SCANNER_DB.get(key)
    if not batch:
        raise HTTPException(status_code=404, detail=f"Batch '{batch_number}' not found.")

    batch["alert_active"] = True
    batch["responded"] = False
    batch["is_spoiled"] = False
    batch["alert_triggered_at"] = (datetime.now(timezone.utc) - timedelta(minutes=elapsed_min)).isoformat()
    _evaluate_batch_timeouts()
    return _format_batch_response(batch)


@scanner_router.post("/reset")
def reset_scanner_mock_data() -> dict[str, Any]:
    """Reset mock scanner batches to initial demo state."""
    MOCK_SCANNER_DB.clear()
    MOCK_SCANNER_DB.update(_seed_mock_batches())
    return {"status": "RESET_COMPLETE", "batches": list(MOCK_SCANNER_DB.keys())}
