"""Mobile App Batch/Box/Truck Scanner & Unresponded-Timeout Auto-Spoilage Engine."""

from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timedelta, timezone
import math
import threading
from typing import Any, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field, field_validator

from config import get_settings
from database import (
    acquire_batch_lock,
    find_manifests_by_lot_or_id,
    get_batch_status,
    get_batch_telemetry_rows,
    get_latest_qp_signoff,
    get_session,
    record_qp_signoff,
    upsert_batch_status,
    verify_hash_chain,
)

scanner_router = APIRouter(prefix="/api/v1/scanner", tags=["Mobile Batch Scanner"])
_SCANNER_LOCK = threading.RLock()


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


def _require_demo_enabled() -> None:
    """Block destructive/time-warping simulator endpoints in locked-down production."""
    settings = get_settings()
    if settings.env.strip().lower() == "production" and not settings.allow_demo_endpoints:
        raise HTTPException(
            status_code=403,
            detail="Demo scanner simulation endpoints are disabled in production mode.",
        )


def _lookup_live_shipment_as_scanner_batch(code: str) -> dict[str, Any] | None:
    """Fallback lookup in the live shipment DB so simulated & hardware shipments are scannable."""
    raw = code.strip()
    if not raw:
        return None
    needle = raw.upper()

    try:
        with get_session() as session:
            status = get_batch_status(session, raw) or get_batch_status(session, needle)
            matched_manifest: dict[str, Any] | None = None
            if status is None:
                manifests = find_manifests_by_lot_or_id(session, raw)
                for m in manifests:
                    if str(m.get("batch_id", "")).upper() == needle or str(m.get("lot_number", "")).upper() == needle:
                        matched_manifest = m
                        status = get_batch_status(session, str(m["batch_id"]))
                        break
            else:
                manifests = find_manifests_by_lot_or_id(session, str(status["batch_id"]))
                if manifests:
                    matched_manifest = manifests[0]

            if status is None:
                return None

            batch_id = str(status["batch_id"])
            rows = get_batch_telemetry_rows(session, batch_id)
            qp = get_latest_qp_signoff(session, batch_id)
    except Exception:
        return None

    raw_usability = str(status.get("usability_verdict") or "").upper()
    raw_status = str(status.get("status") or "").upper()
    freeze_locked = bool(status.get("freeze_locked"))
    ceiling_breached = bool(status.get("ceiling_breached"))
    agitation_locked = bool(status.get("agitation_locked"))
    qp_decision = str((qp or {}).get("decision") or "").upper()

    is_spoiled = (
        freeze_locked
        or ceiling_breached
        or agitation_locked
        or qp_decision in {"DESTROY", "REJECTED"}
        or raw_status in {"QUARANTINED", "QUARANTINE", "SPOILED"}
        or raw_usability.startswith("QUARANTINE")
        or raw_usability == "VERIFY_FORMULATION_LABEL"
        or "SPOIL" in raw_usability
    )
    if is_spoiled:
        verdict = "SPOILED"
    elif qp_decision in {"RELEASED", "APPROVED"} and raw_status == "SAFE":
        verdict = "GOOD"
    elif raw_status in {"WARNING", "EXCURSION", "ALERT"} or raw_usability == "TOR_BUDGET_ACTIVE":
        verdict = "PENDING_RESPONSE"
    else:
        verdict = "GOOD"

    def _row_core(r: dict[str, Any], default: float = 4.5) -> float:
        raw_t = r.get("core_temp")
        if raw_t is None:
            raw_t = r.get("core_temp_c")
        if raw_t is None:
            return default
        val = float(raw_t)
        return round(val, 2) if math.isfinite(val) else default

    core_val = _row_core(rows[-1]) if rows else (
        round(float(status["latest_core_c"]), 2)
        if status.get("latest_core_c") is not None and math.isfinite(float(status["latest_core_c"]))
        else 4.5
    )
    lot_num = (matched_manifest or {}).get("lot_number") or batch_id
    drug_name = status.get("drug_name") or (matched_manifest or {}).get("drug_name") or "Biologic Cold-Chain Batch"
    if matched_manifest and matched_manifest.get("origin") and matched_manifest.get("destination"):
        corridor = matched_manifest.get("corridor_id") or ""
        route = f"{matched_manifest['origin']} -> {matched_manifest['destination']}" + (f" ({corridor})" if corridor else "")
    else:
        route = (matched_manifest or {}).get("route_name") or status.get("route_name") or "Live Telemetry Route"
    truck_id = (matched_manifest or {}).get("vehicle_id") or f"TRK-{batch_id[-4:].upper()}"
    latest_ts = status.get("latest_packet_timestamp") or status.get("updated_at")

    if rows:
        sample_rows = rows[-3:]
        boxes = []
        for idx, r in enumerate(sample_rows, start=1):
            t_c = _row_core(r, core_val)
            ind = "SPOILED" if t_c <= 0.0 else ("EXCURSION" if t_c > 8.0 else "GOOD")
            boxes.append(
                {
                    "box_id": f"SENSOR-{batch_id[-4:].upper()}-{idx}",
                    "core_temp_c": t_c,
                    "individual_status": ind,
                    "box_status": verdict,
                }
            )
    else:
        ind = "SPOILED" if core_val <= 0.0 else ("EXCURSION" if core_val > 8.0 else "GOOD")
        boxes = [
            {
                "box_id": f"SENSOR-{batch_id[-4:].upper()}-1",
                "core_temp_c": core_val,
                "individual_status": ind,
                "box_status": verdict,
            }
        ]

    verdict_detail = raw_usability or raw_status or verdict
    reason = f"Live telemetry status: {verdict_detail} (latest core {core_val:.2f}C)."
    return {
        "batch_number": batch_id,
        "lot_number": lot_num,
        "drug_name": drug_name,
        "truck_id": truck_id,
        "route": route,
        "verdict": verdict,
        "is_spoiled": is_spoiled,
        "spoilage_reason": reason,
        "alert_active": verdict == "PENDING_RESPONSE",
        "alert_triggered_at": latest_ts if verdict == "PENDING_RESPONSE" else None,
        "response_sla_min": 15,
        "sla_remaining_min": 15.0 if verdict == "PENDING_RESPONSE" else 0.0,
        "responded": verdict != "PENDING_RESPONSE",
        "responded_by": "Live Telemetry Engine" if verdict == "GOOD" else None,
        "responded_at": latest_ts if verdict == "GOOD" else None,
        "scanned_code": code,
        "source": "live_database",
        "boxes": boxes,
    }


class BoxInput(BaseModel):
    box_id: str = Field(..., min_length=1)
    core_temp_c: float = 4.5

    @field_validator("core_temp_c")
    @classmethod
    def _validate_finite_temp(cls, v: float) -> float:
        if not math.isfinite(v):
            raise ValueError("core_temp_c must be a finite number")
        return round(float(v), 2)


class RegisterBatchTagRequest(BaseModel):
    batch_number: str = Field(..., min_length=3)
    drug_name: str = "Trastuzumab 440mg"
    truck_id: str = Field(..., min_length=3)
    route: str = "Kolkata -> Cuttack (NH-16)"
    response_sla_min: int = Field(15, ge=1, le=240)
    trigger_alert: bool = False
    boxes: list[BoxInput] = Field(
        default_factory=lambda: [BoxInput(box_id="BOX-NEW-A", core_temp_c=4.6)],
        min_length=1,
    )


class RespondAlertRequest(BaseModel):
    responder_name: str = Field(..., min_length=2)
    action_taken: str = "Verified cooling restored & cargo inspected"
    outcome: Literal["GOOD", "SPOILED"] = "GOOD"


@scanner_router.get("/batches")
def list_scanner_batches() -> dict[str, Any]:
    """List all batches, trucks, and medicine boxes with live SLA timeout evaluation."""
    with _SCANNER_LOCK:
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
    Scan ANY batch_number (e.g. BATCH-2026-TO01), box_id (BOX-TO01-B), truck_id (TRK-OD-309),
    or live simulated shipment ID / lot number (e.g. SHIP-ADA-TOR-001, LOT-ADA-TOR-OK).
    Returns whether it is GOOD, SPOILED, or PENDING_RESPONSE, plus per-box breakdown.
    """
    needle = code.strip().upper()
    with _SCANNER_LOCK:
        _evaluate_batch_timeouts()
        for batch in MOCK_SCANNER_DB.values():
            if batch["batch_number"].upper() == needle or batch["truck_id"].upper() == needle:
                return _format_batch_response(batch, scanned_code=code)
            for box in batch["boxes"]:
                if box["box_id"].upper() == needle:
                    res = _format_batch_response(batch, scanned_code=code)
                    res["matched_box"] = box
                    return res

    live_match = _lookup_live_shipment_as_scanner_batch(code)
    if live_match is not None:
        return live_match

    raise HTTPException(
        status_code=404,
        detail=f"Code '{code}' not found. Try BATCH-2026-GD01, BATCH-2026-SP01, BATCH-2026-TO01, BATCH-2026-PD01, or a live shipment ID.",
    )


@scanner_router.post("/register")
def register_tagged_batch(req: RegisterBatchTagRequest) -> dict[str, Any]:
    """Tag a truck and its medicine boxes with a batch_number."""
    now = datetime.now(timezone.utc)
    boxes_list = []
    any_freeze = False
    any_excursion = False

    for b in req.boxes:
        if b.core_temp_c <= 0.0:
            ind_status = "SPOILED"
            any_freeze = True
        elif b.core_temp_c > 8.0:
            ind_status = "EXCURSION"
            any_excursion = True
        else:
            ind_status = "GOOD"
        boxes_list.append(
            {
                "box_id": b.box_id.strip(),
                "core_temp_c": b.core_temp_c,
                "individual_status": ind_status,
                "box_status": "GOOD",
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

    for box in boxes_list:
        box["box_status"] = verdict

    record = {
        "batch_number": req.batch_number.strip().upper(),
        "drug_name": req.drug_name,
        "truck_id": req.truck_id.strip().upper(),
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
    with _SCANNER_LOCK:
        MOCK_SCANNER_DB[record["batch_number"]] = record
        return _format_batch_response(record)


def _require_scanner_qa_key(x_qa_key: str | None = Header(default=None)) -> None:
    from main import verify_qa_key

    verify_qa_key(x_qa_key)


def _respond_live_shipment_alert(batch_number: str, req: RespondAlertRequest) -> dict[str, Any] | None:
    """Persist field/QA alert acknowledgment for live DB shipments scanned in mobile-app."""
    from main import _build_audit_dossier, _compute_dossier_payload_hash, publish_ws_sync

    raw = batch_number.strip()
    if not raw:
        return None
    needle = raw.upper()

    with get_session() as session:
        bs = get_batch_status(session, raw) or get_batch_status(session, needle)
        if bs is None:
            for m in find_manifests_by_lot_or_id(session, raw):
                if str(m.get("batch_id", "")).upper() == needle or str(m.get("lot_number", "")).upper() == needle:
                    bs = get_batch_status(session, str(m["batch_id"]))
                    break
        if bs is None:
            return None

        batch_id = str(bs["batch_id"])
        acquire_batch_lock(session, batch_id)
        bs = get_batch_status(session, batch_id) or bs

        raw_usability = str(bs.get("usability_verdict") or "").upper()
        raw_status = str(bs.get("status") or "").upper()
        already_spoiled = (
            bool(bs.get("freeze_locked"))
            or bool(bs.get("ceiling_breached"))
            or bool(bs.get("agitation_locked"))
            or bs.get("release_lane") == "QUARANTINE_LOCKOUT"
            or raw_status in {"QUARANTINED", "QUARANTINE", "SPOILED"}
            or raw_usability.startswith("QUARANTINE")
        )
        if already_spoiled:
            raise HTTPException(
                status_code=409,
                detail=f"Too late: {batch_id} is already quarantined/SPOILED ({raw_usability or raw_status}).",
            )

        chain = verify_hash_chain(session, batch_id)
        if req.outcome == "GOOD" and not chain.get("valid", True):
            raise HTTPException(
                status_code=409,
                detail=f"Cannot approve {batch_id}: ALCOA+ hash chain verification failed.",
            )

        decision = "RELEASED" if req.outcome == "GOOD" else "DESTROY"
        full_dossier = _build_audit_dossier(batch_id, session=session)
        dossier_sha = _compute_dossier_payload_hash(full_dossier)
        record_qp_signoff(
            session=session,
            batch_id=batch_id,
            qp_name=req.responder_name,
            qp_license_id="MOBILE-QA-SCANNER",
            decision=decision,
            notes=req.action_taken,
            dossier_sha256=dossier_sha,
        )
        upsert_batch_status(
            session,
            {
                "batch_id": batch_id,
                "drug_name": bs["drug_name"],
                "packaging_tier": bs["packaging_tier"],
                "tor_remaining_min": bs["tor_remaining_min"],
                "rta_hours_mean": bs["rta_hours_mean"],
                "rta_hours_low": bs["rta_hours_low"],
                "rolling_mkt_c": bs["rolling_mkt_c"],
                "status": "SAFE" if req.outcome == "GOOD" else "QUARANTINED",
                "release_lane": "ZERO_TOUCH" if req.outcome == "GOOD" else "QUARANTINE_LOCKOUT",
                "lsfo_priority": bs["lsfo_priority"] if req.outcome == "GOOD" else "QUARANTINE_HOLD",
                "max_gap_minutes": float(bs.get("max_gap_minutes", 0.0)),
                "latest_packet_timestamp": bs.get("latest_packet_timestamp"),
                "usability_verdict": "TOR_BUDGET_ACTIVE" if req.outcome == "GOOD" else "QUARANTINE_HOLD_EXCURSION",
            },
        )
        updated = _lookup_live_shipment_as_scanner_batch(batch_id)
        if updated is not None:
            updated["verdict"] = "GOOD" if req.outcome == "GOOD" else "SPOILED"
            updated["is_spoiled"] = req.outcome == "SPOILED"
            updated["alert_active"] = False
            updated["responded"] = True
            updated["responded_by"] = req.responder_name
            updated["responded_at"] = datetime.now(timezone.utc).isoformat()
            updated["spoilage_reason"] = (
                f"Rescued within SLA by {req.responder_name}: {req.action_taken}"
                if req.outcome == "GOOD"
                else f"Marked SPOILED by {req.responder_name}: {req.action_taken}"
            )
            for box in updated["boxes"]:
                box["box_status"] = updated["verdict"]

    publish_ws_sync({"type": "fleet_update", "batch_id": batch_id, "event": f"scanner_respond:{req.outcome}"})
    return updated


@scanner_router.post("/respond/{batch_number}", dependencies=[Depends(_require_scanner_qa_key)])
def respond_to_batch_alert(batch_number: str, req: RespondAlertRequest) -> dict[str, Any]:
    """Driver / QA responds before the SLA expires, preventing auto-spoilage."""
    key = batch_number.strip().upper()
    with _SCANNER_LOCK:
        _evaluate_batch_timeouts()
        batch = MOCK_SCANNER_DB.get(key)
        if batch:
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

    live_updated = _respond_live_shipment_alert(batch_number, req)
    if live_updated is not None:
        return live_updated

    raise HTTPException(status_code=404, detail=f"Batch '{batch_number}' not found.")


@scanner_router.post("/simulate-timeout/{batch_number}")
def simulate_no_response_timeout(
    batch_number: str,
    elapsed_min: int = Query(20, ge=1, le=180),
) -> dict[str, Any]:
    """Fast-forward alert age past SLA to demonstrate auto-spoilage when nobody responds."""
    _require_demo_enabled()
    key = batch_number.strip().upper()
    with _SCANNER_LOCK:
        batch = MOCK_SCANNER_DB.get(key)
        if not batch:
            raise HTTPException(status_code=404, detail=f"Batch '{batch_number}' not found.")

        sla_min = int(batch.get("response_sla_min", 15))
        batch["alert_active"] = True
        batch["responded"] = False
        batch["responded_by"] = None
        batch["responded_at"] = None
        batch["is_spoiled"] = False
        batch["verdict"] = "PENDING_RESPONSE"
        batch["spoilage_reason"] = (
            f"Alert active ({elapsed_min} min elapsed vs {sla_min} min SLA). "
            f"Respond immediately or entire batch & truck {batch['truck_id']} will be marked SPOILED."
        )
        for box in batch["boxes"]:
            box["box_status"] = "PENDING_RESPONSE"
        batch["alert_triggered_at"] = (datetime.now(timezone.utc) - timedelta(minutes=elapsed_min)).isoformat()
        _evaluate_batch_timeouts()
        return _format_batch_response(batch)


@scanner_router.post("/reset")
def reset_scanner_mock_data() -> dict[str, Any]:
    """Reset mock scanner batches to initial demo state."""
    _require_demo_enabled()
    with _SCANNER_LOCK:
        MOCK_SCANNER_DB.clear()
        MOCK_SCANNER_DB.update(_seed_mock_batches())
        return {"status": "RESET_COMPLETE", "batches": list(MOCK_SCANNER_DB.keys())}
