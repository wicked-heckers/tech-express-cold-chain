"""API v1 router for 1-minute telemetry ingestion, spike segmentation, drug life-expectancy, simulator, and public batch verification."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import math
from typing import Any, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy import select

from config import get_settings

from database import (
    acquire_batch_lock,
    batch_status,
    find_manifests_by_lot_or_id,
    get_batch_manifest,
    get_batch_status,
    get_batch_telemetry_rows,
    get_drug_catalog_entry,
    get_excursion_segments,
    get_latest_qp_signoff,
    get_session,
    get_telemetry_by_idempotency_key,
    insert_telemetry_record,
    list_drugs_catalog,
    record_qp_signoff,
    register_batch_manifest,
    replace_excursion_segments,
    upsert_batch_status,
    upsert_custom_formulation,
    verify_hash_chain,
)
from drug_life_engine import evaluate_all_drugs_counterfactual, evaluate_drug_timeline
from pdf_generator import generate_alcoa_pdf
from physics_rta import run_stage1_physics
from spike_detector import is_glitch_reading, parse_utc_ts

router = APIRouter(prefix="/api/v1", tags=["v1-telemetry"])

_SIMULATOR_STATE: dict[str, Any] = {
    "running": False,
    "speed": "10x",
    "interval_seconds": 6.0,
    "target_shipment_id": "SHIP-ADA-TOR-001",
    "ticks_emitted": 0,
    "last_tick_utc": None,
}


_SIM_WAKE_EVENT: asyncio.Event | None = None


def _wake_simulator_loop() -> None:
    if _SIM_WAKE_EVENT is not None:
        _SIM_WAKE_EVENT.set()


def _check_finite(val: float | None, name: str) -> None:
    if val is not None and not math.isfinite(val):
        raise ValueError(f"{name} must be a finite number (NaN/Inf rejected)")


def _require_device_key(x_device_key: str | None = Header(default=None)) -> None:
    from main import verify_device_key

    verify_device_key(x_device_key)


def _require_qa_key(x_qa_key: str | None = Header(default=None)) -> None:
    from main import verify_qa_key

    verify_qa_key(x_qa_key)


def _require_demo_allowed() -> None:
    cur = get_settings()
    if cur.env.lower() == "production" and not cur.allow_demo_endpoints:
        raise HTTPException(status_code=403, detail="Simulator endpoints disabled in production")


class GpsBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")
    lat: float = Field(ge=-90.0, le=90.0)
    lon: float = Field(ge=-180.0, le=180.0)
    speed_kmh: float = Field(default=42.0, ge=0.0, le=220.0)


class TempsBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")
    evap_air_c: float
    glycol_core_c: float
    rear_door_c: float | None = None
    ambient_c: float = 34.0


class ElectricalBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ct_amps: float = Field(default=10.5, ge=0.0, le=80.0)
    door_open: bool = False
    light_lux: float = Field(default=0.0, ge=0.0, le=200000.0)


class ImuBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")
    peak_shock_g: float = Field(default=0.6, ge=0.0, le=50.0)
    vibration_rms_g: float = Field(default=0.2, ge=0.0, le=25.0)
    max_tilt_deg: float = Field(default=2.0, ge=0.0, le=180.0)


class CommsBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")
    link_type: str = "4G"
    rssi_dbm: int = -76
    flash_queue_depth: int = 0


class V1TelemetryIngestIn(BaseModel):
    """Strict 1-minute hardware telemetry packet (nested hardware JSON or flat fields)."""

    model_config = ConfigDict(extra="forbid")

    shipment_id: str = Field(min_length=2, max_length=64, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$")
    device_id: str = Field(default="GW-OD-402", min_length=2, max_length=64)
    event_ts_utc: str = Field(min_length=10, max_length=64)

    @field_validator("event_ts_utc")
    @classmethod
    def _validate_iso_ts(cls, value: str) -> str:
        parse_utc_ts(value)
        return value
    source_mode: str = "HTTP_LIVE"
    is_backfilled: bool = False

    gps: GpsBlock | None = None
    temps: TempsBlock | None = None
    electrical: ElectricalBlock | None = None
    imu: ImuBlock | None = None
    comms: CommsBlock | None = None

    # Flat optional overrides
    temp_core_c: float | None = None
    temp_air_c: float | None = None
    temp_rear_c: float | None = None
    ambient_c: float | None = None
    ct_amps: float | None = None
    door_open: bool | None = None
    light_lux: float | None = None
    peak_shock_g: float | None = None
    vibration_rms_g: float | None = None
    max_tilt_deg: float | None = None
    lat: float | None = None
    lon: float | None = None
    speed_kmh: float | None = None
    comm_link: str | None = None

    @model_validator(mode="after")
    def _validate_finite_and_required(self) -> "V1TelemetryIngestIn":
        core = self.temps.glycol_core_c if self.temps else self.temp_core_c
        air = self.temps.evap_air_c if self.temps else self.temp_air_c
        if core is None or air is None:
            raise ValueError("temps.glycol_core_c/evap_air_c (or temp_core_c/temp_air_c) are required")
        rear = self.temps.rear_door_c if self.temps else self.temp_rear_c
        amb = self.temps.ambient_c if self.temps else (self.ambient_c if self.ambient_c is not None else 34.0)
        for name, val in [
            ("core_c", core),
            ("air_c", air),
            ("rear_c", rear),
            ("ambient_c", amb),
            ("ct_amps", self.electrical.ct_amps if self.electrical else self.ct_amps),
            ("light_lux", self.electrical.light_lux if self.electrical else self.light_lux),
            ("peak_shock_g", self.imu.peak_shock_g if self.imu else self.peak_shock_g),
            ("vibration_rms_g", self.imu.vibration_rms_g if self.imu else self.vibration_rms_g),
            ("max_tilt_deg", self.imu.max_tilt_deg if self.imu else self.max_tilt_deg),
            ("lat", self.gps.lat if self.gps else self.lat),
            ("lon", self.gps.lon if self.gps else self.lon),
            ("speed_kmh", self.gps.speed_kmh if self.gps else self.speed_kmh),
        ]:
            _check_finite(val, name)
        return self


class CustomFormulationIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    drug_id: str = Field(min_length=2, max_length=64)
    display_name: str = Field(min_length=2, max_length=128)
    brand_ref: str = Field(min_length=2, max_length=128)
    nominal_min_c: float = Field(default=2.0, ge=-45.0, le=50.0)
    nominal_max_c: float = Field(default=8.0, ge=-45.0, le=50.0)
    hard_freeze_lockout_c: float = Field(default=0.0, ge=-45.0, le=10.0)
    tor_policy: Literal[
        "FORMULATION_DEPENDENT",
        "SINGLE_PERIOD_TOR",
        "CONDITIONAL_TOR",
        "STRICT_NO_RT_ASSUMPTION",
        "STRICT_2_TO_8_UNOPENED",
        "CUMULATIVE_TOR",
    ] = "CUMULATIVE_TOR"
    tor_max_c: float = Field(default=25.0, ge=0.0, le=60.0)
    ceiling_lockout_c: float | None = Field(default=None, ge=0.0, le=60.0)
    tor_budget_minutes: float = Field(default=0.0, ge=0.0)
    allow_re_refrigeration: bool = False
    requires_formulation_check: bool = False
    shake_sensitive: bool = True
    light_sensitive: bool = True
    agitation_shock_limit_g: float = Field(default=4.0, gt=0.0, le=50.0)
    agitation_rms_limit_g: float = Field(default=1.2, gt=0.0, le=25.0)
    max_tilt_deg: float = Field(default=45.0, gt=0.0, le=180.0)
    label_reference_note: str = ""

    @model_validator(mode="after")
    def _validate_finite(self) -> "CustomFormulationIn":
        for name, val in [
            ("nominal_min_c", self.nominal_min_c),
            ("nominal_max_c", self.nominal_max_c),
            ("hard_freeze_lockout_c", self.hard_freeze_lockout_c),
            ("tor_max_c", self.tor_max_c),
            ("ceiling_lockout_c", self.ceiling_lockout_c),
            ("tor_budget_minutes", self.tor_budget_minutes),
        ]:
            _check_finite(val, name)
        return self


class CreateV1ShipmentIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    shipment_id: str = Field(min_length=2, max_length=64, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$")
    lot_number: str | None = Field(default=None, max_length=64)
    drug_id: str = Field(min_length=2, max_length=64)
    formulation_brand: str | None = Field(default=None, max_length=128)
    origin_hub: str = "Kolkata CFA"
    destination_hub: str = "Cuttack AHPGIC"
    corridor_id: str = "NH-16"
    packaging_tier: str = "VIP_PCM"
    sensor_id: str = "SENS-CORE-01"


class SimulatorControlIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["start", "stop", "status"] = "status"
    speed: Literal["1x", "10x", "60x"] = "10x"
    shipment_id: str | None = None


class V1QaSignoffIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    qa_officer_name: str = Field(min_length=2, max_length=128)
    qa_license_id: str = Field(min_length=3, max_length=64)
    decision: Literal["APPROVED", "REJECTED"]
    justification: str = Field(min_length=10, max_length=2000)


def _resolve_drug_for_batch(session: Any, batch_id: str, fallback_drug_name: str) -> dict[str, Any]:
    manifest = get_batch_manifest(session, batch_id)
    if manifest and manifest.get("formulation_brand"):
        custom = get_drug_catalog_entry(session, str(manifest["formulation_brand"]))
        if custom:
            return custom
    entry = get_drug_catalog_entry(session, fallback_drug_name)
    if entry:
        return entry
    # Fallback default strict entry
    return get_drug_catalog_entry(session, "bevacizumab") or list_drugs_catalog(session)[0]


def _normalize_comm_link(raw_link: str | None, is_backfilled: bool) -> str:
    if is_backfilled:
        return "FLASH_BACKFILL"
    if not raw_link:
        return "4G"
    upper = raw_link.strip().upper()
    if "LORA" in upper:
        return "LORA_IN865"
    if "2G" in upper or "GSM" in upper:
        return "2G"
    if "FLASH" in upper:
        return "FLASH_BACKFILL"
    return "4G"


def _persist_evaluation_to_batch(
    session: Any,
    batch_id: str,
    drug: dict[str, Any],
    packaging_tier: str,
    eval_res: dict[str, Any],
    last_row: dict[str, Any],
) -> dict[str, Any]:
    """Persist computed segments, TOR summary, and batch_status from evaluate_drug_timeline."""
    segments = replace_excursion_segments(session, batch_id, eval_res["highlighted_segments"])
    verdict = eval_res["usability_verdict"]
    is_quarantined = verdict.startswith("QUARANTINE_") or verdict == "VERIFY_FORMULATION_LABEL"
    status_str = "QUARANTINED" if is_quarantined else ("WARNING" if verdict == "TOR_BUDGET_ACTIVE" else "SAFE")
    release_lane = (
        "QUARANTINE_LOCKOUT"
        if is_quarantined
        else ("HUMAN_QA_HOLD" if verdict == "TOR_BUDGET_ACTIVE" else "ZERO_TOUCH")
    )
    lsfo_priority = (
        "HIGH_PRIORITY_DISPATCH"
        if verdict == "TOR_BUDGET_ACTIVE"
        else ("QUARANTINE_HOLD" if is_quarantined else "STANDARD")
    )

    phys = run_stage1_physics(
        air_temp=float(last_row["air_temp"]),
        core_temp=float(last_row["core_temp"]),
        fan_amps=float(last_row["fan_amps"]),
        door_open=int(last_row["door_open"]),
        light_exposed=int(last_row.get("light_exposed", 0)),
        t_amb_c=float(last_row.get("ambient_c", 34.0)),
        solar_w_m2=650.0,
        packaging_tier=packaging_tier,
    )

    existing_bs = get_batch_status(session, batch_id) or {}
    saved_bs = upsert_batch_status(
        session,
        {
            "batch_id": batch_id,
            "drug_name": drug["display_name"].split(" (")[0],
            "packaging_tier": packaging_tier,
            "tor_remaining_min": eval_res["tor_remaining_minutes"],
            "rta_hours_mean": phys.rta_hours_mean,
            "rta_hours_low": round(max(0.0, phys.rta_hours_mean * 0.88), 2),
            "rolling_mkt_c": eval_res["usp_mkt_c"],
            "status": status_str,
            "release_lane": release_lane,
            "lsfo_priority": lsfo_priority,
            "max_gap_minutes": float(existing_bs.get("max_gap_minutes", 0.0)),
            "latest_packet_timestamp": str(last_row["timestamp"]),
            "tor_budget_minutes": eval_res["tor_budget_minutes"],
            "tor_consumed_minutes": eval_res["tor_consumed_minutes"],
            "tor_clock_started_utc": eval_res["tor_clock_started_utc"],
            "projected_expiry_utc": eval_res["projected_expiry_utc"],
            "freeze_locked": eval_res["freeze_locked"],
            "ceiling_breached": eval_res["ceiling_breached"],
            "agitation_locked": eval_res["agitation_locked"],
            "tamper_flag_count": eval_res["tamper_flag_count"],
            "usability_verdict": verdict,
        },
    )
    return {"batch_status": saved_bs, "segments": segments}


def ingest_v1_telemetry_sync(req: V1TelemetryIngestIn) -> dict[str, Any]:
    """Canonical 1-minute hardware ingestion pipeline shared by HTTP POST, MQTT, and Simulator."""
    from main import publish_ws_sync

    core_c = req.temps.glycol_core_c if req.temps else float(req.temp_core_c or 4.8)
    air_c = req.temps.evap_air_c if req.temps else float(req.temp_air_c or 4.5)
    rear_c = req.temps.rear_door_c if req.temps else req.temp_rear_c
    amb_c = req.temps.ambient_c if req.temps else (float(req.ambient_c) if req.ambient_c is not None else 34.0)
    ct_amps = req.electrical.ct_amps if req.electrical else (float(req.ct_amps) if req.ct_amps is not None else 10.5)
    door_open = req.electrical.door_open if req.electrical else bool(req.door_open or False)
    light_lux = req.electrical.light_lux if req.electrical else float(req.light_lux or 0.0)
    peak_shock_g = req.imu.peak_shock_g if req.imu else float(req.peak_shock_g or 0.6)
    rms_g = req.imu.vibration_rms_g if req.imu else float(req.vibration_rms_g or 0.2)
    tilt_deg = req.imu.max_tilt_deg if req.imu else float(req.max_tilt_deg or 2.0)
    lat = req.gps.lat if req.gps else float(req.lat or 20.4625)
    lon = req.gps.lon if req.gps else float(req.lon or 85.8830)
    speed_kmh = req.gps.speed_kmh if req.gps else float(req.speed_kmh or 42.0)
    comm_link = _normalize_comm_link(req.comms.link_type if req.comms else req.comm_link, req.is_backfilled)

    # Clock skew guard
    now_utc = datetime.now(timezone.utc)
    raw_dt = parse_utc_ts(req.event_ts_utc)
    clock_skew_flag = (raw_dt - now_utc).total_seconds() > 120.0 or raw_dt.year < 2024
    normalized_ts = now_utc.isoformat() if clock_skew_flag else raw_dt.isoformat()
    ts_ms = int(parse_utc_ts(normalized_ts).timestamp() * 1000)
    idempotency_key = f"{req.shipment_id}:{req.device_id}:{ts_ms}"

    with get_session() as session:
        acquire_batch_lock(session, req.shipment_id)
        dup = get_telemetry_by_idempotency_key(session, idempotency_key)
        if dup is not None:
            bs = get_batch_status(session, req.shipment_id) or {}
            budget = float(bs.get("tor_budget_minutes", 0.0))
            rem = float(bs.get("tor_remaining_min", 0.0))
            pct = round((rem / budget) * 100.0, 2) if budget > 0.0 else (0.0 if bs.get("freeze_locked") or bs.get("ceiling_breached") else 100.0)
            return {
                "duplicate_ignored": True,
                "shipment_id": req.shipment_id,
                "idempotency_key": idempotency_key,
                "anomaly_type": dup.get("anomaly_type", "NONE"),
                "usability_verdict": bs.get("usability_verdict", "OPTIMAL_COLD_CHAIN"),
                "pct_remaining": pct,
                "batch_status": bs,
            }

        manifest = get_batch_manifest(session, req.shipment_id)
        existing_bs = get_batch_status(session, req.shipment_id)
        if not manifest and not existing_bs:
            register_batch_manifest(
                session,
                batch_id=req.shipment_id,
                drug_name="Adalimumab",
                packaging_tier="VIP_PCM",
                lot_number=f"LOT-{req.shipment_id}",
            )
            manifest = get_batch_manifest(session, req.shipment_id)

        drug_name_hint = (manifest or {}).get("drug_name") or (existing_bs or {}).get("drug_name") or "Adalimumab"
        pkg_tier = (manifest or {}).get("packaging_tier") or (existing_bs or {}).get("packaging_tier") or "VIP_PCM"
        drug = _resolve_drug_for_batch(session, req.shipment_id, str(drug_name_hint))

        prior_rows = get_batch_telemetry_rows(session, req.shipment_id)
        prev_valid = [r for r in prior_rows if r.get("is_valid_reading", True)]
        prev_core = float(prev_valid[-1]["core_temp"]) if prev_valid else None
        glitch, _ = is_glitch_reading(core_c, air_c, rear_c, prev_core_temp=prev_core)

        inserted = insert_telemetry_record(
            session,
            {
                "batch_id": req.shipment_id,
                "timestamp": normalized_ts,
                "air_temp": air_c,
                "core_temp": core_c,
                "rear_temp": rear_c if rear_c is not None else air_c,
                "fan_amps": ct_amps,
                "door_open": 1 if door_open else 0,
                "light_exposed": 1 if light_lux > 50.0 else 0,
                "lat": lat,
                "lon": lon,
                "is_offline_sync": req.is_backfilled,
                "idempotency_key": idempotency_key,
                "device_ts_raw": req.event_ts_utc,
                "clock_skew_flag": clock_skew_flag,
                "shock_g": peak_shock_g,
                "vibration_rms_g": rms_g,
                "max_tilt_deg": tilt_deg,
                "speed_kmh": speed_kmh,
                "ambient_c": amb_c,
                "comm_link": comm_link,
                "light_lux": light_lux,
                "is_valid_reading": not glitch,
                "source_mode": req.source_mode,
            },
            regime_class="SENSOR_GLITCH_FILTERED" if glitch else "NOMINAL",
        )

        all_rows = get_batch_telemetry_rows(session, req.shipment_id)
        eval_res = evaluate_drug_timeline(all_rows, drug)
        persisted = _persist_evaluation_to_batch(session, req.shipment_id, drug, pkg_tier, eval_res, inserted)

        latest_enriched = next(
            (p for p in eval_res["telemetry_1m"] if p.get("id") == inserted.get("id")),
            eval_res["telemetry_1m"][-1] if eval_res["telemetry_1m"] else inserted,
        )
        segments = persisted["segments"]

    ws_payload = {
        "event": "TELEMETRY_1MIN_TICK",
        "shipment_id": req.shipment_id,
        "anomaly_type": latest_enriched.get("anomaly_type", "NONE"),
        "usability_verdict": eval_res["usability_verdict"],
        "tor_remaining_minutes": eval_res["tor_remaining_minutes"],
        "pct_remaining": eval_res["pct_remaining"],
        "latest_point": {
            "timestamp": latest_enriched["timestamp"],
            "core_temp": latest_enriched["core_temp"],
            "air_temp": latest_enriched["air_temp"],
            "rear_temp": latest_enriched.get("rear_temp"),
            "delta_core_1m": latest_enriched.get("delta_core_1m", 0.0),
            "rolling_slope_5m": latest_enriched.get("rolling_slope_5m", 0.0),
            "anomaly_type": latest_enriched.get("anomaly_type", "NONE"),
            "comm_link": latest_enriched.get("comm_link", comm_link),
        },
        "highlighted_segments_count": len(segments),
    }
    publish_ws_sync(ws_payload)
    if latest_enriched.get("anomaly_type") not in (None, "NONE"):
        publish_ws_sync({"event": "SPIKE_DETECTED", "shipment_id": req.shipment_id, "anomaly_type": latest_enriched["anomaly_type"]})

    return {
        "duplicate_ignored": False,
        "shipment_id": req.shipment_id,
        "record_hash": inserted["record_hash"],
        "anomaly_type": latest_enriched.get("anomaly_type", "NONE"),
        "usability_verdict": eval_res["usability_verdict"],
        "tor_consumed_minutes": eval_res["tor_consumed_minutes"],
        "tor_remaining_minutes": eval_res["tor_remaining_minutes"],
        "pct_remaining": eval_res["pct_remaining"],
        "highlighted_segments": segments,
        "batch_status": persisted["batch_status"],
    }


def seed_v1_demo_shipments() -> None:
    """Idempotently seed 4 realistic multi-hour 1-minute demo shipments so the v1 studio looks rich immediately."""
    base_now = datetime.now(timezone.utc).replace(second=0, microsecond=0) - timedelta(minutes=45)
    specs = [
        {
            "shipment_id": "SHIP-ADA-TOR-001",
            "lot_number": "LOT-ADA-TOR-OK",
            "drug_id": "adalimumab",
            "drug_name": "Adalimumab",
            "origin": "Kolkata CFA",
            "destination": "Cuttack AHPGIC",
            "corridor_id": "NH-16",
            "packaging_tier": "VIP_PCM",
            "lat": 21.4942,
            "lon": 86.9336,
            "pattern": "adalimumab_tor_and_door",
        },
        {
            "shipment_id": "SHIP-BEV-STRICT-002",
            "lot_number": "LOT-BEV-BREACH-01",
            "drug_id": "bevacizumab",
            "drug_name": "Bevacizumab",
            "origin": "Kolkata CFA",
            "destination": "AIIMS Patna",
            "corridor_id": "NH-19",
            "packaging_tier": "ACTIVE_REEFER",
            "lat": 23.8124,
            "lon": 86.4472,
            "pattern": "bevacizumab_compressor_kill",
        },
        {
            "shipment_id": "SHIP-INS-FREEZE-003",
            "lot_number": "LOT-INS-FREEZE-02",
            "drug_id": "insulin_glargine",
            "drug_name": "Insulin Glargine",
            "origin": "Bhubaneswar Hub",
            "destination": "Cuttack AHPGIC",
            "corridor_id": "NH-16",
            "packaging_tier": "EPS_GEL",
            "lat": 20.4625,
            "lon": 85.8830,
            "pattern": "insulin_silent_freeze",
        },
        {
            "shipment_id": "SHIP-PEG-BUMP-004",
            "lot_number": "LOT-PEG-BUMP-03",
            "drug_id": "pegfilgrastim",
            "drug_name": "Pegfilgrastim",
            "origin": "Siliguri CFA",
            "destination": "GMCH Guwahati",
            "corridor_id": "NH-12-27",
            "packaging_tier": "VIP_PCM",
            "lat": 26.5200,
            "lon": 89.5100,
            "pattern": "pegfilgrastim_road_bump",
        },
    ]

    with get_session() as session:
        for spec in specs:
            sid = spec["shipment_id"]
            existing_bs = get_batch_status(session, sid)
            if existing_bs is not None:
                # Repair previously seeded rows if clinical TOR/verdict metadata was out of sync
                drug = get_drug_catalog_entry(session, spec["drug_id"])
                rows = get_batch_telemetry_rows(session, sid)
                if (
                    drug
                    and rows
                    and (
                        float(existing_bs.get("tor_budget_minutes", 0.0)) != float(drug.get("tor_budget_minutes", 0.0))
                        or (
                            float(drug.get("tor_budget_minutes", 0.0)) > 0.0
                            and float(existing_bs.get("tor_remaining_min", 0.0)) < float(drug.get("tor_budget_minutes", 0.0))
                            and float(existing_bs.get("tor_consumed_minutes", 0.0)) == 0.0
                        )
                    )
                ):
                    eval_res = evaluate_drug_timeline(rows, drug)
                    _persist_evaluation_to_batch(session, sid, drug, spec["packaging_tier"], eval_res, rows[-1])
                continue
            register_batch_manifest(
                session,
                batch_id=sid,
                drug_name=spec["drug_name"],
                packaging_tier=spec["packaging_tier"],
                origin=spec["origin"],
                destination=spec["destination"],
                corridor_id=spec["corridor_id"],
                lot_number=spec["lot_number"],
                carton_qr_code=f"QR-{spec['lot_number']}",
            )
            drug = get_drug_catalog_entry(session, spec["drug_id"])
            if not drug:
                continue

            for m in range(40):
                ts = (base_now + timedelta(minutes=m)).isoformat()
                core = 4.6 + 0.1 * math.sin(m / 4.0)
                air = core - 0.5
                rear = core + 0.4
                amps = 10.8
                door = 0
                shock = 0.7
                rms = 0.25
                tilt = 2.0
                link = "4G"

                pat = spec["pattern"]
                if pat == "adalimumab_tor_and_door":
                    if 8 <= m <= 14:
                        door = 1
                        air = 13.8
                        core = 5.4
                    elif 22 <= m <= 36:
                        core = 12.6 + (m - 22) * 0.18
                        air = core + 1.4
                        rear = core + 1.8
                        link = "2G"
                elif pat == "bevacizumab_compressor_kill":
                    if 18 <= m <= 32:
                        amps = 0.0
                        core = 5.0 + (m - 18) * 0.42
                        air = core + 3.2
                        rear = core + 2.5
                elif pat == "insulin_silent_freeze":
                    if 15 <= m <= 27:
                        core = -2.5
                        air = -4.0
                        rear = -1.9
                elif pat == "pegfilgrastim_road_bump":
                    if 16 <= m <= 19:
                        shock = 6.2
                        rms = 1.85
                        tilt = 48.0
                        link = "LORA_IN865"
                    elif 26 <= m <= 35:
                        core = 11.4
                        air = 12.8

                insert_telemetry_record(
                    session,
                    {
                        "batch_id": sid,
                        "timestamp": ts,
                        "air_temp": round(air, 3),
                        "core_temp": round(core, 3),
                        "rear_temp": round(rear, 3),
                        "fan_amps": amps,
                        "door_open": door,
                        "light_exposed": 1 if door else 0,
                        "lat": spec["lat"] + m * 0.002,
                        "lon": spec["lon"] + m * 0.002,
                        "is_offline_sync": False,
                        "idempotency_key": f"{sid}:SEED:{m}",
                        "shock_g": shock,
                        "vibration_rms_g": rms,
                        "max_tilt_deg": tilt,
                        "speed_kmh": 0.0 if door else 46.0,
                        "ambient_c": 41.2,
                        "comm_link": link,
                        "source_mode": "SEED_1M",
                    },
                    regime_class="NOMINAL",
                )

            rows = get_batch_telemetry_rows(session, sid)
            eval_res = evaluate_drug_timeline(rows, drug)
            _persist_evaluation_to_batch(session, sid, drug, spec["packaging_tier"], eval_res, rows[-1])


@router.get("/drugs")
def get_v1_drugs() -> dict[str, Any]:
    """List all biologic drug life-expectancy profiles from drugs_catalog."""
    with get_session() as session:
        return {"drugs": list_drugs_catalog(session)}


@router.post("/drugs/formulations", status_code=201, dependencies=[Depends(_require_qa_key)])
def create_or_update_formulation(req: CustomFormulationIn) -> dict[str, Any]:
    """Register or update a custom manufacturer/biosimilar formulation stability profile."""
    with get_session() as session:
        saved = upsert_custom_formulation(session, req.model_dump())
    return {"formulation": saved}


@router.get("/shipments")
def list_v1_shipments() -> dict[str, Any]:
    """List all tracked biologic shipments with 1-minute life-expectancy summaries."""
    with get_session() as session:
        statuses = session.execute(select(batch_status).order_by(batch_status.c.updated_at.desc())).mappings().all()
        items: list[dict[str, Any]] = []
        for row in statuses:
            bs = dict(row)
            sid = bs["batch_id"]
            manifest = get_batch_manifest(session, sid) or {}
            drug = _resolve_drug_for_batch(session, sid, bs["drug_name"])
            t_rows = get_batch_telemetry_rows(session, sid)
            eval_res = evaluate_drug_timeline(t_rows, drug)
            last_pt = eval_res["telemetry_1m"][-1] if eval_res["telemetry_1m"] else None
            items.append(
                {
                    "shipment_id": sid,
                    "lot_number": manifest.get("lot_number") or f"LOT-{sid}",
                    "carton_qr_code": manifest.get("carton_qr_code") or f"QR-{sid}",
                    "drug_id": drug["drug_id"],
                    "drug_name": drug["display_name"],
                    "formulation_brand": manifest.get("formulation_brand") or drug["brand_ref"],
                    "origin_hub": manifest.get("origin") or "Kolkata CFA",
                    "destination_hub": manifest.get("destination") or "Cuttack AHPGIC",
                    "corridor_id": manifest.get("corridor_id") or "NH-16",
                    "packaging_tier": bs["packaging_tier"],
                    "status": bs["status"],
                    "usability_verdict": eval_res["usability_verdict"],
                    "tor_budget_minutes": eval_res["tor_budget_minutes"],
                    "tor_consumed_minutes": eval_res["tor_consumed_minutes"],
                    "tor_remaining_minutes": eval_res["tor_remaining_minutes"],
                    "pct_remaining": eval_res["pct_remaining"],
                    "freeze_locked": eval_res["freeze_locked"],
                    "ceiling_breached": eval_res["ceiling_breached"],
                    "agitation_locked": eval_res["agitation_locked"],
                    "tamper_flag_count": eval_res["tamper_flag_count"],
                    "last_temp_core_c": round(float(last_pt["core_temp"]), 2) if last_pt else 4.8,
                    "last_delta_core_1m": float(last_pt.get("delta_core_1m", 0.0)) if last_pt else 0.0,
                    "comm_link": last_pt.get("comm_link", "4G") if last_pt else "4G",
                    "segment_count": len(eval_res["highlighted_segments"]),
                    "last_telemetry_utc": bs.get("latest_packet_timestamp") or bs["updated_at"],
                }
            )
        return {"shipments": items}


@router.post("/shipments", status_code=201, dependencies=[Depends(_require_qa_key)])
def create_v1_shipment(req: CreateV1ShipmentIn) -> dict[str, Any]:
    """Create a new tracked biologic shipment seeded with an initial nominal 1-minute reading."""
    with get_session() as session:
        if get_batch_status(session, req.shipment_id) is not None:
            raise HTTPException(status_code=409, detail=f"Shipment '{req.shipment_id}' already exists.")
        drug = get_drug_catalog_entry(session, req.drug_id)
        if not drug:
            raise HTTPException(status_code=404, detail=f"Drug '{req.drug_id}' not found in drugs_catalog")
        register_batch_manifest(
            session,
            batch_id=req.shipment_id,
            drug_name=drug["display_name"].split(" (")[0],
            packaging_tier=req.packaging_tier,
            origin=req.origin_hub,
            destination=req.destination_hub,
            corridor_id=req.corridor_id,
            sensor_id=req.sensor_id,
            lot_number=req.lot_number or f"LOT-{req.shipment_id}",
            formulation_brand=req.formulation_brand,
        )
    ingest_res = ingest_v1_telemetry_sync(
        V1TelemetryIngestIn(
            shipment_id=req.shipment_id,
            device_id="GW-INIT-01",
            event_ts_utc=datetime.now(timezone.utc).isoformat(),
            temp_core_c=4.6,
            temp_air_c=4.1,
            temp_rear_c=4.9,
            ct_amps=10.8,
            comm_link="4G",
        )
    )
    return {"shipment_id": req.shipment_id, "created": True, "initial_ingest": ingest_res}


@router.post("/telemetry/ingest", dependencies=[Depends(_require_device_key)])
def ingest_v1_telemetry(req: V1TelemetryIngestIn) -> dict[str, Any]:
    """Receive 1-minute hardware telemetry JSON, detect spikes/TOR, and append SHA-256 chain."""
    return ingest_v1_telemetry_sync(req)


@router.get("/shipments/{shipment_id}/dashboard")
def get_v1_shipment_dashboard(shipment_id: str) -> dict[str, Any]:
    """Aggregated 1-minute telemetry dashboard payload with spike segments, TOR summary, and MKT comparator."""
    from api_frontend import _ist_str

    with get_session() as session:
        bs = get_batch_status(session, shipment_id)
        if not bs:
            raise HTTPException(status_code=404, detail=f"Shipment '{shipment_id}' not found.")
        manifest = get_batch_manifest(session, shipment_id) or {}
        drug = _resolve_drug_for_batch(session, shipment_id, bs["drug_name"])
        rows = get_batch_telemetry_rows(session, shipment_id)
        eval_res = evaluate_drug_timeline(rows, drug)
        chain = verify_hash_chain(session, shipment_id)
        raw_segments = get_excursion_segments(session, shipment_id) or eval_res["highlighted_segments"]

    segments = [
        {
            **seg,
            "start_time_label_ist": _ist_str(str(seg["start_ts_utc"])).split(" ")[1],
            "end_time_label_ist": _ist_str(str(seg["end_ts_utc"])).split(" ")[1],
        }
        for seg in raw_segments
    ]

    telemetry_1m = [
        {
            "id": p.get("id"),
            "timestamp": p["timestamp"],
            "time_label": _ist_str(str(p["timestamp"])).split(" ")[1],
            "temp_core_c": round(float(p["core_temp"]), 3),
            "temp_air_c": round(float(p["air_temp"]), 3),
            "temp_rear_c": round(float(p["rear_temp"]) if p.get("rear_temp") is not None else float(p["air_temp"]), 3),
            "ambient_c": round(float(p.get("ambient_c", 34.0)), 2),
            "ct_amps": round(float(p.get("fan_amps", 10.5)), 2),
            "door_open": bool(int(p.get("door_open", 0))),
            "light_lux": round(float(p.get("light_lux", 0.0)), 1),
            "peak_shock_g": round(float(p.get("shock_g", 0.0)), 2),
            "vibration_rms_g": round(float(p.get("vibration_rms_g", 0.2)), 2),
            "max_tilt_deg": round(float(p.get("max_tilt_deg", 0.0)), 1),
            "delta_core_1m": float(p.get("delta_core_1m", 0.0)),
            "delta_air_1m": float(p.get("delta_air_1m", 0.0)),
            "rolling_slope_5m": float(p.get("rolling_slope_5m", 0.0)),
            "z_score_15m": float(p.get("z_score_15m", 0.0)),
            "anomaly_type": p.get("anomaly_type", "NONE"),
            "anomaly_reason": p.get("anomaly_reason", ""),
            "tor_minutes_deducted": float(p.get("tor_minutes_deducted", 0.0)),
            "comm_link": p.get("comm_link", "4G"),
            "is_backfilled": bool(p.get("is_offline_sync", False)),
            "is_valid_reading": bool(p.get("is_valid_reading", True)),
        }
        for p in eval_res["telemetry_1m"]
    ]

    return {
        "shipment": {
            "shipment_id": shipment_id,
            "lot_number": manifest.get("lot_number") or f"LOT-{shipment_id}",
            "carton_qr_code": manifest.get("carton_qr_code") or f"QR-{shipment_id}",
            "origin_hub": manifest.get("origin") or "Kolkata CFA",
            "destination_hub": manifest.get("destination") or "Cuttack AHPGIC",
            "corridor_id": manifest.get("corridor_id") or "NH-16",
            "packaging_tier": bs["packaging_tier"],
            "status": bs["status"],
            "formulation_brand": manifest.get("formulation_brand") or drug["brand_ref"],
        },
        "drug": drug,
        "life_expectancy_summary": {
            "tor_budget_minutes": eval_res["tor_budget_minutes"],
            "tor_consumed_minutes": eval_res["tor_consumed_minutes"],
            "tor_remaining_minutes": eval_res["tor_remaining_minutes"],
            "pct_remaining": eval_res["pct_remaining"],
            "projected_exhaustion_minutes": eval_res["projected_exhaustion_minutes"],
            "tor_clock_started_utc": eval_res["tor_clock_started_utc"],
            "projected_expiry_utc": eval_res["projected_expiry_utc"],
            "total_monitored_minutes": eval_res["total_monitored_minutes"],
            "nominal_compliance_pct": eval_res["nominal_compliance_pct"],
            "freeze_locked": eval_res["freeze_locked"],
            "ceiling_breached": eval_res["ceiling_breached"],
            "agitation_locked": eval_res["agitation_locked"],
            "usability_verdict": eval_res["usability_verdict"],
            "life_expectancy_status": eval_res["life_expectancy_status"],
            "policy_badge": eval_res["tor_policy"],
            "warning_banner": eval_res["warning_banner"],
        },
        "telemetry_1m": telemetry_1m,
        "highlighted_segments": segments,
        "mkt_vs_engine_comparator": {
            "usp_mkt_c": eval_res["usp_mkt_c"],
            "mkt_verdict": eval_res["mkt_verdict"],
            "engine_verdict": eval_res["engine_verdict"],
            "mkt_falsely_passes_freeze": eval_res["mkt_falsely_passes_freeze"],
        },
        "chain_integrity": chain,
        "simulator_state": dict(_SIMULATOR_STATE),
    }


@router.get("/shipments/{shipment_id}/evaluate-all-drugs")
def evaluate_shipment_across_all_drugs(shipment_id: str) -> dict[str, Any]:
    """Run the exact same 1-minute telemetry stream across all 6 biologic profiles side-by-side."""
    with get_session() as session:
        if not get_batch_status(session, shipment_id):
            raise HTTPException(status_code=404, detail=f"Shipment '{shipment_id}' not found.")
        rows = get_batch_telemetry_rows(session, shipment_id)
        catalog = list_drugs_catalog(session)
    comparisons = evaluate_all_drugs_counterfactual(rows, catalog)
    return {"shipment_id": shipment_id, "comparisons": comparisons}


@router.post("/simulator/control", dependencies=[Depends(_require_demo_allowed)])
def control_v1_simulator(req: SimulatorControlIn) -> dict[str, Any]:
    """Start, stop, or configure the background 1-minute hardware telemetry emitter."""
    speed_map = {"1x": 60.0, "10x": 6.0, "60x": 1.0}
    if req.shipment_id:
        _SIMULATOR_STATE["target_shipment_id"] = req.shipment_id
    if req.action == "start":
        _SIMULATOR_STATE["running"] = True
    elif req.action == "stop":
        _SIMULATOR_STATE["running"] = False
    if req.action in ("start", "stop") or _SIMULATOR_STATE.get("speed") != req.speed:
        _SIMULATOR_STATE["speed"] = req.speed
        _SIMULATOR_STATE["interval_seconds"] = speed_map[req.speed]
        _wake_simulator_loop()
    return {"simulator_state": dict(_SIMULATOR_STATE)}


@router.post("/simulator/inject/{scenario}", dependencies=[Depends(_require_demo_allowed)])
def inject_v1_scenario(scenario: str, shipment_id: str = "SHIP-ADA-TOR-001") -> dict[str, Any]:
    """Inject a multi-tick realistic 1-minute hardware anomaly scenario (including offline flash backfill)."""
    with get_session() as session:
        rows = get_batch_telemetry_rows(session, shipment_id)
        if not rows and not get_batch_status(session, shipment_id):
            raise HTTPException(status_code=404, detail=f"Shipment '{shipment_id}' not found.")
        last_ts = parse_utc_ts(str(rows[-1]["timestamp"])) if rows else datetime.now(timezone.utc)
        last_lat = float(rows[-1]["lat"]) if rows else 20.4625
        last_lon = float(rows[-1]["lon"]) if rows else 85.8830

    normalized = scenario.strip().lower()
    packets: list[V1TelemetryIngestIn] = []

    if normalized in ("thermal_spike_compressor_kill", "compressor_kill"):
        for i in range(1, 7):
            packets.append(
                V1TelemetryIngestIn(
                    shipment_id=shipment_id,
                    device_id="SIM-KILL",
                    event_ts_utc=(last_ts + timedelta(minutes=i)).isoformat(),
                    temp_core_c=round(6.2 + i * 0.85, 2),
                    temp_air_c=round(8.5 + i * 1.4, 2),
                    temp_rear_c=round(8.0 + i * 1.3, 2),
                    ct_amps=0.0,
                    door_open=False,
                    speed_kmh=48.0,
                    lat=last_lat + i * 0.005,
                    lon=last_lon + i * 0.005,
                )
            )
    elif normalized in ("silent_freeze_minus_2_5c", "freeze_spike"):
        for i in range(1, 5):
            packets.append(
                V1TelemetryIngestIn(
                    shipment_id=shipment_id,
                    device_id="SIM-FREEZE",
                    event_ts_utc=(last_ts + timedelta(minutes=i)).isoformat(),
                    temp_core_c=-2.5,
                    temp_air_c=-4.1,
                    temp_rear_c=-1.8,
                    ct_amps=9.2,
                    lat=last_lat + i * 0.004,
                    lon=last_lon + i * 0.004,
                )
            )
    elif normalized in ("benign_door_open_15m", "door_open_15m"):
        for i in range(1, 6):
            packets.append(
                V1TelemetryIngestIn(
                    shipment_id=shipment_id,
                    device_id="SIM-DOOR",
                    event_ts_utc=(last_ts + timedelta(minutes=i)).isoformat(),
                    temp_core_c=5.1 + i * 0.12,
                    temp_air_c=14.8 + i * 0.6,
                    temp_rear_c=16.5,
                    ct_amps=11.0,
                    door_open=True,
                    light_lux=340.0,
                    speed_kmh=0.0,
                    lat=last_lat,
                    lon=last_lon,
                )
            )
    elif normalized in ("tor_burn_room_temp_22c", "rapid_heat_spike"):
        for i in range(1, 7):
            packets.append(
                V1TelemetryIngestIn(
                    shipment_id=shipment_id,
                    device_id="SIM-TOR",
                    event_ts_utc=(last_ts + timedelta(minutes=i)).isoformat(),
                    temp_core_c=round(16.0 + i * 0.9, 2),
                    temp_air_c=round(21.5 + i * 0.6, 2),
                    temp_rear_c=22.4,
                    ct_amps=8.4,
                    ambient_c=45.5,
                    lat=last_lat + i * 0.004,
                    lon=last_lon + i * 0.004,
                )
            )
    elif normalized in ("road_bump_imu_6_2g", "road_bump_imu"):
        for i in range(1, 4):
            packets.append(
                V1TelemetryIngestIn(
                    shipment_id=shipment_id,
                    device_id="SIM-IMU",
                    event_ts_utc=(last_ts + timedelta(minutes=i)).isoformat(),
                    temp_core_c=4.9,
                    temp_air_c=4.4,
                    peak_shock_g=6.2 if i == 2 else 4.8,
                    vibration_rms_g=1.85,
                    max_tilt_deg=48.0 if i == 2 else 12.0,
                    comm_link="LORA_IN865",
                    lat=last_lat + i * 0.004,
                    lon=last_lon + i * 0.004,
                )
            )
    elif normalized in ("offline_lora_flash_backfill", "deadzone_backfill"):
        # Insert out-of-order packets 20 minutes earlier in timeline with is_backfilled=True
        back_ts = last_ts - timedelta(minutes=20)
        for i in range(3):
            packets.append(
                V1TelemetryIngestIn(
                    shipment_id=shipment_id,
                    device_id="SIM-FLASH",
                    event_ts_utc=(back_ts + timedelta(minutes=i)).isoformat(),
                    is_backfilled=True,
                    temp_core_c=9.8 if i == 1 else 5.2,
                    temp_air_c=11.4 if i == 1 else 4.8,
                    comm_link="FLASH_BACKFILL",
                    lat=last_lat - 0.02,
                    lon=last_lon - 0.02,
                )
            )
    else:
        raise HTTPException(status_code=422, detail=f"Unknown simulator scenario '{scenario}'")

    last_result: dict[str, Any] = {}
    for pkt in packets:
        last_result = ingest_v1_telemetry_sync(pkt)
    return {
        "scenario": scenario,
        "shipment_id": shipment_id,
        "packets_injected": len(packets),
        "latest_result": last_result,
    }


@router.get("/qa/queues", dependencies=[Depends(_require_qa_key)])
def get_v1_qa_queues() -> dict[str, Any]:
    """Return two-lane QA queues (Zero-Touch Released vs Mandatory Quarantine Hold)."""
    from api_frontend import list_qa_queue_api

    return {"items": list_qa_queue_api()}


@router.post("/qa/{shipment_id}/signoff", dependencies=[Depends(_require_qa_key)])
def submit_v1_qa_signoff(shipment_id: str, req: V1QaSignoffIn) -> dict[str, Any]:
    """Electronic QA officer disposition sign-off with ALCOA+ dossier hash binding."""
    from main import _build_audit_dossier, _compute_dossier_payload_hash, publish_ws_sync

    with get_session() as session:
        acquire_batch_lock(session, shipment_id)
        bs = get_batch_status(session, shipment_id)
        if not bs:
            raise HTTPException(status_code=404, detail=f"Shipment '{shipment_id}' not found.")
        if req.decision == "APPROVED" and bs["release_lane"] == "QUARANTINE_LOCKOUT":
            raise HTTPException(status_code=409, detail="Cannot approve QUARANTINE_LOCKOUT shipment.")
        chain = verify_hash_chain(session, shipment_id)
        if not chain.get("valid"):
            raise HTTPException(status_code=409, detail="Hash chain verification failed; cannot sign off tampered ledger.")
        full_dossier = _build_audit_dossier(shipment_id, session=session)
        dossier_sha = _compute_dossier_payload_hash(full_dossier)
        signoff = record_qp_signoff(
            session,
            batch_id=shipment_id,
            qp_name=req.qa_officer_name,
            qp_license_id=req.qa_license_id,
            decision=req.decision,
            notes=req.justification,
            dossier_sha256=dossier_sha,
        )
    publish_ws_sync({"type": "fleet_update", "batch_id": shipment_id, "event": f"signed_off:{req.decision}"})
    return {"shipment_id": shipment_id, "signoff": signoff}


@router.get("/shipments/{shipment_id}/verify-chain", dependencies=[Depends(_require_qa_key)])
def verify_v1_chain(shipment_id: str) -> dict[str, Any]:
    """Verify unbroken SHA-256 hash chain for a shipment."""
    with get_session() as session:
        if not get_batch_status(session, shipment_id):
            raise HTTPException(status_code=404, detail=f"Shipment '{shipment_id}' not found.")
        return verify_hash_chain(session, shipment_id)


@router.get("/shipments/{shipment_id}/audit-pdf", dependencies=[Depends(_require_qa_key)])
def download_v1_audit_pdf(shipment_id: str) -> Response:
    """Stream ALCOA+ Audit PDF including Highlighted Temperature Spikes & Change Events table."""
    from api_frontend import _build_qa_dossier

    with get_session() as session:
        bs = get_batch_status(session, shipment_id)
        if not bs:
            raise HTTPException(status_code=404, detail=f"Shipment '{shipment_id}' not found.")
        rows = get_batch_telemetry_rows(session, shipment_id)
        drug = _resolve_drug_for_batch(session, shipment_id, bs["drug_name"])
        eval_res = evaluate_drug_timeline(rows, drug)
        segments = get_excursion_segments(session, shipment_id) or eval_res["highlighted_segments"]
        dossier = _build_qa_dossier(session, bs)
        dossier["torConsumedPct"] = round(100.0 - eval_res["pct_remaining"], 1)

    pdf_bytes, pdf_sha256 = generate_alcoa_pdf(dossier, rows, bs, highlighted_segments=segments)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="TX-BPH-02-ALCOA-{shipment_id}.pdf"',
            "X-Audit-SHA256": pdf_sha256,
        },
    )


@router.get("/public/verify/{lot_or_shipment_id}")
def public_verify_batch(lot_or_shipment_id: str) -> dict[str, Any]:
    """
    Sanitized public batch/lot verification endpoint for patients, pharmacists, and hospitals.
    Never leaks live in-transit GPS coordinates or driver PII. Handles multi-leg split batches.
    """
    query = lot_or_shipment_id.strip()
    with get_session() as session:
        manifests = find_manifests_by_lot_or_id(session, query)
        if not manifests:
            bs_only = get_batch_status(session, query)
            if bs_only:
                manifests = [
                    {
                        "batch_id": query,
                        "lot_number": f"LOT-{query}",
                        "drug_name": bs_only["drug_name"],
                        "origin": "Kolkata CFA",
                        "destination": "Cuttack AHPGIC",
                        "corridor_id": "NH-16",
                        "packaging_tier": bs_only["packaging_tier"],
                    }
                ]

        if not manifests:
            return {
                "found": False,
                "query": query,
                "verdict": "NOT_TRACKED",
                "verdict_label": "NOT TRACKED — No TX-BPH-02 ALCOA+ telemetry record found",
                "legs": [],
                "checks": {
                    "thermal_tor": {"status": "UNKNOWN", "detail": "No telemetry logs"},
                    "freeze_lock": {"status": "UNKNOWN", "detail": "No telemetry logs"},
                    "road_bump_imu": {"status": "UNKNOWN", "detail": "No telemetry logs"},
                    "sha256_chain": {"status": "UNKNOWN", "detail": "No hash chain"},
                },
            }

        legs: list[dict[str, Any]] = []
        any_quarantine = False
        any_tor_active = False
        any_freeze = False
        any_agitation = False
        all_chains_valid = True
        all_qa_approved = True

        for man in manifests:
            sid = man["batch_id"]
            bs = get_batch_status(session, sid)
            rows = get_batch_telemetry_rows(session, sid)
            drug = _resolve_drug_for_batch(session, sid, man["drug_name"])
            eval_res = evaluate_drug_timeline(rows, drug)
            chain = verify_hash_chain(session, sid)
            qp = get_latest_qp_signoff(session, sid)

            if not chain.get("valid"):
                all_chains_valid = False
            if eval_res["freeze_locked"]:
                any_freeze = True
            if eval_res["agitation_locked"]:
                any_agitation = True
            if eval_res["usability_verdict"].startswith("QUARANTINE_") or eval_res["usability_verdict"] == "VERIFY_FORMULATION_LABEL":
                if not (qp and qp.get("decision") in ("APPROVED", "RELEASED")):
                    any_quarantine = True
            elif eval_res["usability_verdict"] == "TOR_BUDGET_ACTIVE":
                any_tor_active = True

            if not (qp and qp.get("decision") in ("APPROVED", "RELEASED")):
                all_qa_approved = False

            legs.append(
                {
                    "shipment_id": sid,
                    "lot_number": man.get("lot_number") or query,
                    "drug_id": drug["drug_id"],
                    "drug_name": drug["display_name"],
                    "corridor": f"{man.get('origin', 'Kolkata')} → {man.get('destination', 'Cuttack')} ({man.get('corridor_id', 'NH-16')})",
                    "packaging_tier": man.get("packaging_tier", "VIP_PCM"),
                    "usability_verdict": eval_res["usability_verdict"],
                    "tor_remaining_pct": eval_res["pct_remaining"],
                    "tor_consumed_minutes": eval_res["tor_consumed_minutes"],
                    "freeze_locked": eval_res["freeze_locked"],
                    "agitation_locked": eval_res["agitation_locked"],
                    "chain_verified": bool(chain.get("valid")),
                    "verified_records": int(chain.get("verified_records", 0)),
                    "qa_decision": qp.get("decision") if qp else None,
                    "last_checked_utc": (bs or {}).get("latest_packet_timestamp") or (bs or {}).get("updated_at"),
                }
            )

    if any_quarantine or any_freeze or any_agitation or not all_chains_valid:
        verdict = "QUARANTINED_DO_NOT_DISPENSE"
        verdict_label = "QUARANTINED — DO NOT DISPENSE"
    elif any_tor_active:
        verdict = "TOR_ACTIVE_QA_CLEARED"
        verdict_label = (
            "TOR ACTIVE — QA CLEARED"
            if all_qa_approved
            else "TOR ACTIVE — WITHIN LABELED STABILITY ENVELOPE"
        )
    else:
        verdict = "VERIFIED_SAFE"
        verdict_label = "VERIFIED SAFE — CONTINUOUS 2–8°C COLD CHAIN"

    return {
        "found": True,
        "query": query,
        "verdict": verdict,
        "verdict_label": verdict_label,
        "drug_name": legs[0]["drug_name"],
        "lot_number": legs[0]["lot_number"],
        "leg_count": len(legs),
        "legs": legs,
        "checks": {
            "thermal_tor": {
                "status": "FAIL" if (any_quarantine and not any_freeze and not any_agitation) else ("WARN" if any_tor_active else "PASS"),
                "detail": "Within labeled stability budget" if not any_quarantine else "Strict thermal excursion / ceiling breach",
            },
            "freeze_lock": {
                "status": "FAIL" if any_freeze else "PASS",
                "detail": "Hard freeze (<= 0°C) detected" if any_freeze else "Zero freeze excursions (>= 0°C)",
            },
            "road_bump_imu": {
                "status": "FAIL" if any_agitation else "PASS",
                "detail": "High-G agitation shock detected" if any_agitation else "No agitation/tilt breach",
            },
            "sha256_chain": {
                "status": "PASS" if all_chains_valid else "FAIL",
                "detail": f"ALCOA+ SHA-256 unbroken across {sum(l['verified_records'] for l in legs)} logs" if all_chains_valid else "Hash chain integrity error",
            },
        },
    }


async def v1_simulator_loop() -> None:
    """Background 1-minute hardware telemetry emitter loop when simulator is started."""
    global _SIM_WAKE_EVENT
    _SIM_WAKE_EVENT = asyncio.Event()
    step = 0
    while True:
        try:
            if not _SIMULATOR_STATE.get("running"):
                _SIM_WAKE_EVENT.clear()
                await _SIM_WAKE_EVENT.wait()
                continue
            sid = str(_SIMULATOR_STATE.get("target_shipment_id") or "SHIP-ADA-TOR-001")
            step += 1
            now_ts = datetime.now(timezone.utc).isoformat()
            core = round(4.8 + 0.3 * math.sin(step / 3.0), 2)
            pkt = V1TelemetryIngestIn(
                shipment_id=sid,
                device_id="SIM-LIVE-EMITTER",
                event_ts_utc=now_ts,
                source_mode="SIMULATOR",
                temp_core_c=core,
                temp_air_c=round(core - 0.6, 2),
                temp_rear_c=round(core + 0.4, 2),
                ambient_c=39.5,
                ct_amps=10.6,
                door_open=False,
                peak_shock_g=0.7,
                vibration_rms_g=0.22,
                comm_link="4G",
            )
            await asyncio.to_thread(ingest_v1_telemetry_sync, pkt)
            _SIMULATOR_STATE["ticks_emitted"] = int(_SIMULATOR_STATE.get("ticks_emitted", 0)) + 1
            _SIMULATOR_STATE["last_tick_utc"] = now_ts

            interval = max(0.5, float(_SIMULATOR_STATE.get("interval_seconds", 6.0)))
            _SIM_WAKE_EVENT.clear()
            try:
                await asyncio.wait_for(_SIM_WAKE_EVENT.wait(), timeout=interval)
            except asyncio.TimeoutError:
                pass
        except asyncio.CancelledError:
            raise
        except Exception:
            await asyncio.sleep(2.0)
