"""Frontend /api/* adapter router bridging BioShield East React UI with the 4-stage pipeline."""

from __future__ import annotations

import asyncio
import hashlib
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from database import (
    acquire_batch_lock,
    alerts_log,
    batch_status,
    cold_rooms_directory,
    escalate_batch_to_qa,
    get_active_alerts,
    get_batch_manifest,
    get_batch_status,
    get_batch_telemetry_rows,
    get_last_telemetry_point,
    get_latest_qp_signoff,
    get_sensor_nabl,
    get_session,
    list_sensors_nabl,
    query_gdp_rescue_nodes,
    record_qp_signoff,
    register_batch_manifest,
    set_batch_scenario,
    telemetry_logs,
    validate_sensors_nabl,
    verify_hash_chain,
)
from pdf_generator import generate_alcoa_pdf
from physics_rta import (
    compute_physics_residual,
    compute_sol_air_temp,
    haversine_km,
    run_stage1_physics,
    solve_rta_two_node_ode,
)
from rule_engine import compute_dynamic_lsfo, get_molecule_profile, nearest_gdp_hub
import weather_service

router = APIRouter(prefix="/api", tags=["frontend-live"])

_CORRIDORS: dict[str, dict[str, Any]] = {
    "NH-16": {
        "label": "NH-16 Coastal (Kolkata -> Bhubaneswar -> Berhampur)",
        "baseline_h": 14.0,
        "rtt_high_h": 18.0,
        "peak_amb_c": 46.2,
        "solar_wm2": 942.0,
        "imd": "IMD Red Heat Alert: Jharsuguda-Bolangir & NH-16 Coastal",
        "origin_coords": [88.3639, 22.5726],
        "coords": [86.9336, 21.4942],
        "dest_coords": [84.7941, 19.3150],
        "dest": "Berhampur Pharma CFA",
    },
    "NH-19": {
        "label": "NH-19 Chota Nagpur (Kolkata -> Dhanbad -> Gaya -> Patna / Ranchi)",
        "baseline_h": 13.5,
        "rtt_high_h": 16.5,
        "peak_amb_c": 44.8,
        "solar_wm2": 895.0,
        "imd": "IMD Orange Heat Advisory: Dhanbad-Gaya Chota Nagpur",
        "origin_coords": [88.3639, 22.5726],
        "coords": [86.4304, 23.7957],
        "dest_coords": [85.1376, 25.5941],
        "dest": "Patna Pharma CFA",
    },
    "NH-12-27": {
        "label": "NH-12 / NH-27 Northeast (Kolkata -> Siliguri -> Guwahati)",
        "baseline_h": 23.0,
        "rtt_high_h": 28.0,
        "peak_amb_c": 41.5,
        "solar_wm2": 810.0,
        "imd": None,
        "origin_coords": [88.3639, 22.5726],
        "coords": [88.1411, 25.0108],
        "dest_coords": [91.7362, 26.1445],
        "dest": "Guwahati Pharma CFA",
    },
}

_TIER_TO_BACKEND: dict[str, str] = {
    "eps_unconditioned_ice": "EPS_GEL",
    "eps_conditioned_gel": "EPS_GEL",
    "pu_pcm_5c": "VIP_PCM",
    "vip_pcm_5c": "VIP_PCM",
    "active_reefer_14ft": "ACTIVE_REEFER",
}
_BACKEND_TO_TIER: dict[str, str] = {
    "EPS_GEL": "eps_conditioned_gel",
    "VIP_PCM": "vip_pcm_5c",
    "ACTIVE_REEFER": "active_reefer_14ft",
}
_HOLDOVER_ROWS = [
    {"tierId": "eps_unconditioned_ice", "tierLabel": "EPS + Unconditioned Ice", "ista35CHours": 24.0, "easternIndia52CHours": 14.8, "collapsePct": 38.3},
    {"tierId": "eps_conditioned_gel", "tierLabel": "EPS + Conditioned Gel", "ista35CHours": 22.8, "easternIndia52CHours": 14.3, "collapsePct": 37.3},
    {"tierId": "pu_pcm_5c", "tierLabel": "PU Box + +5°C PCM", "ista35CHours": 52.0, "easternIndia52CHours": 33.8, "collapsePct": 35.0},
    {"tierId": "vip_pcm_5c", "tierLabel": "VIP + +5°C PCM", "ista35CHours": 91.0, "easternIndia52CHours": 59.6, "collapsePct": 34.5},
    {"tierId": "active_reefer_14ft", "tierLabel": "Active 14ft Reefer", "ista35CHours": 120.0, "easternIndia52CHours": 74.2, "collapsePct": 38.2},
]
_HOLDOVER_BY_ID = {r["tierId"]: r for r in _HOLDOVER_ROWS}
_HEATWAVE_ODE_REF: dict[str, float] = {
    tier: solve_rta_two_node_ode(
        4.5,
        4.2,
        t_amb_c=42.0,
        solar_w_m2=880.0,
        fan_amps=1.15 if tier == "ACTIVE_REEFER" else 0.0,
        door_open=0,
        packaging_tier=tier,
    )
    for tier in ("EPS_GEL", "VIP_PCM", "ACTIVE_REEFER")
}


def _scale_shipper_holdover(
    tier_id: str,
    ode_hours: float,
    peak_amb_c: float,
    delta_k_asset: float,
) -> float:
    """Scale benchtop 2-node ODE holdover onto commercial shipper ISTA/52C calibration."""
    base_row = _HOLDOVER_BY_ID[tier_id]
    tier_be = _TIER_TO_BACKEND[tier_id]
    ista_h = float(base_row["ista35CHours"])
    e_ind_h = float(base_row["easternIndia52CHours"])
    if tier_be == "ACTIVE_REEFER":
        thermal_factor = 1.0 + max(-0.15, (42.0 - peak_amb_c) * 0.015)
        scaled = e_ind_h * thermal_factor / max(delta_k_asset, 0.85)
    else:
        ref_h = max(_HEATWAVE_ODE_REF.get(tier_be, 1.0), 0.1)
        scaled = e_ind_h * (ode_hours / ref_h)
    return round(min(ista_h * 1.1, max(4.0, scaled)), 1)


class PreDispatchEvalIn(BaseModel):
    biologicId: str
    corridorId: Literal["NH-16", "NH-19", "NH-12-27", "CUSTOM"] = "NH-16"
    packagingTier: Literal[
        "eps_unconditioned_ice",
        "eps_conditioned_gel",
        "pu_pcm_5c",
        "vip_pcm_5c",
        "active_reefer_14ft",
    ]
    departureWindow: Literal["daytime", "overnight"] = "daytime"
    nablValid: bool = True
    originName: str | None = Field(default=None, max_length=128)
    destinationName: str | None = Field(default=None, max_length=128)
    originCoords: tuple[float, float] | None = None  # [lon, lat]
    destCoords: tuple[float, float] | None = None    # [lon, lat]


class CreateShipmentIn(PreDispatchEvalIn):
    origin: str = Field("Kolkata Central Pharma CFA", max_length=64)
    destination: str = Field("", max_length=64)
    sensorIds: list[str] | None = None


class StressTestIn(BaseModel):
    scenario: Literal[
        "reset",
        "door_open",
        "compressor_kill",
        "ice_pack_freeze",
        "heatwave_shift",
        "freeze_trap",
        "heatwave_48c",
    ]


class EscalateIn(BaseModel):
    reason: str = Field(
        "Operator manual escalation to EU Annex 16 Mandatory Quarantine Hold",
        max_length=280,
    )


class QaSignOffIn(BaseModel):
    qaOfficerName: str = Field(..., min_length=2, max_length=128)
    qpLicenseId: str = Field("CDSCO-QP-LIVE", max_length=64)
    disposition: Literal["APPROVE_LSFO", "REJECT_DESTROY"]
    justification: str = Field(..., min_length=1, max_length=2000)


def _drug_id_from_name(name: str) -> str:
    low = name.strip().lower()
    if "epo" in low:
        return "epo"
    if "uip" in low:
        return "uip_vaccine"
    return low.replace(" ", "_")


def _ist_str(iso_ts: str | None = None) -> str:
    dt = (
        datetime.fromisoformat(iso_ts.replace("Z", "+00:00"))
        if iso_ts
        else datetime.now(timezone.utc)
    )
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    ist = dt.astimezone(timezone(timedelta(hours=5, minutes=30)))
    return ist.strftime("%Y-%m-%d %H:%M IST")


def _resolve_corridor_id(manifest: dict[str, Any] | None, batch_id: str) -> str:
    if manifest and (manifest.get("corridor_id") in _CORRIDORS or manifest.get("corridor_id") == "CUSTOM"):
        return str(manifest["corridor_id"])
    if "NH19" in batch_id:
        return "NH-19"
    if "NH12" in batch_id:
        return "NH-12-27"
    if "CUSTOM" in batch_id:
        return "CUSTOM"
    return "NH-16"


def _resolve_sensor_meta(session: Any, manifest: dict[str, Any] | None) -> dict[str, Any]:
    sensor_id = str(manifest.get("sensor_id")) if manifest and manifest.get("sensor_id") else "SENS-CORE-01"
    meta = get_sensor_nabl(session, sensor_id)
    if meta:
        return meta
    return {
        "sensorId": sensor_id,
        "nablCertNumber": "NABL-TC-6601-KOL",
        "nablExpiry": "2027-06-30",
        "nablValid": True,
    }


def _is_freeze_locked_batch(
    session: Any,
    bs: dict[str, Any],
    last_row: dict[str, Any] | None = None,
    alerts: list[dict[str, Any]] | None = None,
) -> bool:
    if bool(bs.get("freeze_locked")):
        return True
    if bs.get("release_lane") != "QUARANTINE_LOCKOUT":
        return False
    profile = get_molecule_profile(bs["drug_name"])
    if last_row and float(last_row["core_temp"]) < profile.freeze_limit_c:
        return True
    batch_alerts = alerts if alerts is not None else get_active_alerts(session, bs["batch_id"])
    return any(a.get("alert_type") == "HARD_FREEZE_LOCKOUT" for a in batch_alerts)


def _format_summary(
    bs: dict[str, Any],
    manifest: dict[str, Any] | None,
    last_row: dict[str, Any] | None,
    sensor_meta: dict[str, Any] | None = None,
    freeze_locked: bool | None = None,
) -> dict[str, Any]:
    profile = get_molecule_profile(bs["drug_name"])
    tor_pct = round(max(0.0, min(100.0, (float(bs["tor_remaining_min"]) / profile.tor_budget_min) * 100.0)), 1)
    core = float(last_row["core_temp"]) if last_row else 4.35
    air = float(last_row["air_temp"]) if last_row else 5.1
    lat = float(last_row["lat"]) if last_row else 21.4942
    lon = float(last_row["lon"]) if last_row else 86.9336
    corridor_id = _resolve_corridor_id(manifest, bs["batch_id"])
    corridor_meta = _CORRIDORS.get(corridor_id, _CORRIDORS["NH-16"])
    origin_label = manifest["origin"] if manifest else "Kolkata Central Pharma CFA"
    dest_label = manifest["destination"] if manifest else corridor_meta["dest"]
    corridor_label = (
        f"{origin_label} → {dest_label}"
        if corridor_id == "CUSTOM"
        else corridor_meta["label"]
    )
    status_map = {
        "SAFE": "SAFE",
        "WARNING": "WARNING",
        "QUARANTINED": "LOCKED",
        "LOCKED": "LOCKED",
    }
    is_frozen = (
        freeze_locked
        if freeze_locked is not None
        else (bs["release_lane"] == "QUARANTINE_LOCKOUT" and core < profile.freeze_limit_c)
    )
    return {
        "id": bs["batch_id"],
        "lotId": f"LOT-{bs['batch_id']}",
        "biologicId": _drug_id_from_name(profile.name),
        "biologicName": profile.name,
        "corridorId": corridor_id,
        "corridorLabel": corridor_label,
        "origin": origin_label,
        "destination": dest_label,
        "packagingTier": (
            manifest["frontend_tier"]
            if manifest and manifest.get("frontend_tier") in _TIER_TO_BACKEND
            else _BACKEND_TO_TIER.get(bs["packaging_tier"], "vip_pcm_5c")
        ),
        "status": status_map.get(bs["status"], "WARNING"),
        "rtaHours": float(bs["rta_hours_mean"]),
        "rttHours": corridor_meta["baseline_h"],
        "rtaLowHours": float(bs["rta_hours_low"]),
        "rttHighHours": corridor_meta["rtt_high_h"],
        "coreTempC": core,
        "airTempC": air,
        "torRemainingPct": tor_pct,
        "freezeLocked": is_frozen,
        "tamperAlert": last_row is not None and last_row["regime_class"] != "NOMINAL",
        "coordinates": [lon, lat],
        "etaLabel": f"ETA {corridor_meta['baseline_h']:.1f}h (Live)",
        "sensorId": sensor_meta["sensorId"] if sensor_meta else "SENS-CORE-01",
        "nablCertId": sensor_meta["nablCertNumber"] if sensor_meta else "NABL-TC-6601-KOL",
        "nablExpiry": sensor_meta["nablExpiry"] if sensor_meta else "2027-06-30",
    }


def _build_detail(session: Any, batch_id: str) -> dict[str, Any]:
    bs = get_batch_status(session, batch_id)
    if not bs:
        raise HTTPException(status_code=404, detail=f"Shipment '{batch_id}' not found.")
    manifest = get_batch_manifest(session, batch_id)
    rows = get_batch_telemetry_rows(session, batch_id)
    last_row = rows[-1] if rows else None
    alerts = get_active_alerts(session, batch_id)
    freeze_lock = _is_freeze_locked_batch(session, bs, last_row=last_row, alerts=alerts)
    sensor_meta = _resolve_sensor_meta(session, manifest)
    summary = _format_summary(bs, manifest, last_row, sensor_meta, freeze_locked=freeze_lock)
    hub = nearest_gdp_hub(summary["coordinates"][1], summary["coordinates"][0])

    from main import _parse_iso_ts, aci_engine, demo_ambient_override_c, get_replay_mode, redis_store

    lat_val, lon_val = summary["coordinates"][1], summary["coordinates"][0]
    w_data, _ = weather_service.get_weather_sync(
        lat_val, lon_val, redis_store=redis_store, replay_mode=get_replay_mode()
    )
    live_amb, live_solar = weather_service.extract_current_conditions(w_data)
    active_scenario = str(bs.get("active_scenario") or "reset")
    shared_override = redis_store.get_demo_ambient_override()
    effective_override = shared_override if shared_override is not None else demo_ambient_override_c
    if active_scenario == "heatwave_shift":
        live_amb = max(live_amb, 48.0)
        live_solar = max(live_solar, 940.0)
    elif effective_override is not None and effective_override >= 38.0:
        live_amb = max(live_amb, float(effective_override))
        live_solar = max(live_solar, 910.0)
    sol_air_c = round(compute_sol_air_temp(live_amb, live_solar), 1)

    physics_residual = 0.0
    if len(rows) >= 2:
        prev_r, cur_r = rows[-2], rows[-1]
        dt_h = max(
            1.0 / 120.0,
            (_parse_iso_ts(str(cur_r["timestamp"])) - _parse_iso_ts(str(prev_r["timestamp"]))).total_seconds() / 3600.0,
        )
        physics_residual = compute_physics_residual(
            prev_air_temp=float(prev_r["air_temp"]),
            air_temp=float(cur_r["air_temp"]),
            dt_hours=dt_h,
            core_temp=float(cur_r["core_temp"]),
            t_amb_c=live_amb,
            solar_w_m2=live_solar,
            fan_amps=float(cur_r["fan_amps"]),
            door_open=int(cur_r["door_open"]),
            packaging_tier=bs["packaging_tier"],
        )

    aci_mode = "ACTIVE_REEFER" if bs["packaging_tier"] == "ACTIVE_REEFER" else "PASSIVE_SHIPPER"
    redis_store.load_aci_state(aci_engine)
    with aci_engine._lock:
        live_alpha = float(aci_engine.alpha_by_mode.get(aci_mode, aci_engine.alpha_target))
        raw_errs = list(aci_engine.errors_by_mode.get(aci_mode, []))[-6:] or [1.0] * 6
    live_cov_pct = round((1.0 - live_alpha) * 100.0, 1)
    heatwave_active = live_amb >= 38.0 or active_scenario == "heatwave_shift"
    static_cov_pct = 54.0 if heatwave_active else 72.0
    median_err = sorted(raw_errs)[len(raw_errs) // 2]
    aci_series = []
    for idx, err in enumerate(raw_errs):
        step_num = len(raw_errs) - idx
        static_step = round(max(45.0, min(95.0, static_cov_pct - max(0.0, (err - median_err) * 6.0))), 1)
        aci_step = round(max(78.0, min(97.0, live_cov_pct + (median_err - err) * 1.5)), 1)
        aci_series.append({"step": f"T-{step_num}", "staticPct": static_step, "aciPct": aci_step})

    recent_rows = rows[-40:]
    first_row_ts = _parse_iso_ts(str(recent_rows[0]["timestamp"])) if recent_rows else datetime.now(timezone.utc)
    series = []
    for r in recent_rows:
        cur_row_ts = _parse_iso_ts(str(r["timestamp"]))
        hour_offset = round(max(0.0, (cur_row_ts - first_row_ts).total_seconds() / 3600.0), 2)
        evap_air = round(float(r["air_temp"]), 2)
        rear_val = float(r["rear_temp"]) if r.get("rear_temp") is not None else evap_air
        series.append(
            {
                "timeLabel": _ist_str(r["timestamp"]).split(" ")[1],
                "hourOffset": hour_offset,
                "evapAirC": evap_air,
                "glycolCoreC": round(float(r["core_temp"]), 2),
                "rearDoorZoneC": round(rear_val, 2),
                "roofSolAirC": sol_air_c,
            }
        )
    core = summary["coreTempC"]
    if freeze_lock:
        banner = {
            "severity": "crimson",
            "title": "HARD FREEZE LOCKOUT — IMMEDIATE QUARANTINE",
            "detail": f"Core {core:.2f}°C triggered permanent quarantine.",
        }
    elif bs["release_lane"] == "QUARANTINE_LOCKOUT" and alerts:
        banner = {"severity": "crimson", "title": alerts[0]["alert_type"], "detail": alerts[0]["message_en"]}
    elif alerts:
        banner = {"severity": "amber", "title": alerts[0]["alert_type"], "detail": alerts[0]["message_en"]}
    else:
        banner = {
            "severity": "emerald",
            "title": "NOMINAL THERMAL ENVELOPE — ACTIVE TRANSIT",
            "detail": f"Cleared {summary['rtaLowHours']:.1f}h RTA vs. {summary['rttHighHours']:.1f}h transit.",
        }

    return {
        "summary": summary,
        "activeScenario": active_scenario,
        "opsBanner": banner,
        "uspMktC": float(bs["rolling_mkt_c"]),
        "uspMktPass": 2.0 <= float(bs["rolling_mkt_c"]) <= 8.0,
        "hardFreezeLockout": freeze_lock,
        "telemetrySeries": series,
        "antiTamper": {
            "compressorCurrentA": float(last_row["fan_amps"]) if last_row else 1.15,
            "compressorNote": last_row["regime_class"] if last_row else "NOMINAL",
            "doorLightState": "OPEN / LIGHT" if (last_row and (last_row["door_open"] or last_row["light_exposed"])) else "CLOSED / DARK",
            "physicsResidualCPerHr": physics_residual,
            "offlineFlashSynced": sum(1 for r in rows if r["is_offline_sync"]),
            "offlineFlashTotal": len(rows),
            "offlineFlashGaps": round(float(bs.get("max_gap_minutes", 0.0)), 1),
            "torRemainingPct": summary["torRemainingPct"],
            "torConsumedPct": round(100.0 - summary["torRemainingPct"], 1),
        },
        "driverAlert": {
            "nearestGdpHub": hub["name"],
            "distanceKm": round(haversine_km(lat_val, lon_val, float(hub["lat"]), float(hub["lon"])) * 1.28, 1),
            "excludedWarning": "Potato/agro cold stores excluded (freeze-denaturation risk).",
            "messages": {
                "odia": alerts[0]["message_od"] if alerts else "ତାପମାତ୍ରା ସ୍ୱାଭାବିକ ଅଛି।",
                "bengali": (alerts[0].get("message_bn") or alerts[0]["message_en"]) if alerts else "তাপমাত্রা স্বাভাবিক আছে।",
                "hindi": alerts[0]["message_hi"] if alerts else "तापमान सामान्य है।",
            },
        },
        "aci": {
            "staticSplitConformalPct": static_cov_pct,
            "aciCoveragePct": live_cov_pct,
            "gamma": aci_engine.gamma,
            "rtaIntervalHours": [summary["rtaLowHours"], round(summary["rtaHours"] * 1.08, 1)],
            "heatwaveActive": heatwave_active,
            "series": aci_series,
        },
    }


def _build_qa_dossier(session: Any, bs: dict[str, Any]) -> dict[str, Any]:
    batch_id = bs["batch_id"]
    profile = get_molecule_profile(bs["drug_name"])
    tor_pct = round(max(0.0, min(100.0, (float(bs["tor_remaining_min"]) / profile.tor_budget_min) * 100.0)), 1)
    chain = verify_hash_chain(session, batch_id)
    rows = get_batch_telemetry_rows(session, batch_id)
    signoff = get_latest_qp_signoff(session, batch_id)
    lane = (
        "ZERO_TOUCH_RELEASED"
        if bs["release_lane"] in {"ZERO_TOUCH", "ZERO_TOUCH_ELIGIBLE"}
        else "MANDATORY_QUARANTINE_HOLD"
    )

    hash_entries = [
        {
            "index": idx,
            "timestampIst": _ist_str(r["timestamp"]),
            "eventType": r["regime_class"],
            "summary": f"Core {float(r['core_temp']):.2f}C | Air {float(r['air_temp']):.2f}C",
            "prevHash": r["prev_hash"],
            "sha256Hash": r["record_hash"],
        }
        for idx, r in enumerate(rows[-15:])
    ]
    last_pt = rows[-1] if rows else None
    freeze_locked = _is_freeze_locked_batch(session, bs, last_row=last_pt)
    manifest = get_batch_manifest(session, batch_id)
    sensor_meta = _resolve_sensor_meta(session, manifest)
    corridor_id = _resolve_corridor_id(manifest, batch_id)
    default_lon, default_lat = _CORRIDORS.get(corridor_id, _CORRIDORS["NH-16"])["coords"]
    lat_val = float(last_pt["lat"]) if last_pt else float(default_lat)
    lon_val = float(last_pt["lon"]) if last_pt else float(default_lon)
    lsfo_info = compute_dynamic_lsfo(
        freeze_locked=freeze_locked,
        tor_consumed_min=max(0.0, profile.tor_budget_min - float(bs["tor_remaining_min"])),
        tor_budget_min=profile.tor_budget_min,
        lat=lat_val,
        lon=lon_val,
    )
    dossier: dict[str, Any] = {
        "shipmentId": batch_id,
        "lotId": f"LOT-{batch_id}",
        "biologicId": _drug_id_from_name(profile.name),
        "biologicName": profile.name,
        "corridorId": corridor_id,
        "lane": lane,
        "status": "SIGNED & LOCKED" if signoff else ("RELEASED_ZERO_TOUCH" if lane == "ZERO_TOUCH_RELEASED" else "PENDING_QA"),
        "sensorId": sensor_meta["sensorId"],
        "nablCertId": sensor_meta["nablCertNumber"],
        "nablExpiry": sensor_meta["nablExpiry"],
        "nablValid": bool(sensor_meta["nablValid"]),
        "freezeLocked": freeze_locked,
        "torConsumedPct": round(100.0 - tor_pct, 1),
        "uspMktC": float(bs["rolling_mkt_c"]),
        "lsfoEligible": lsfo_info["lsfo_eligible"],
        "lsfoRoutingText": (
            f"{lsfo_info['lsfo_priority']} -> {lsfo_info['target_hospital']}"
            if lsfo_info["lsfo_eligible"]
            else bs["lsfo_priority"]
        ),
        "chainIntegrityVerified": bool(chain["valid"]),
        "hashChain": hash_entries,
    }
    if signoff:
        prev_h = hash_entries[-1]["sha256Hash"] if hash_entries else "0" * 64
        sig_ts = _ist_str(signoff["signed_at"])
        disp = "APPROVE_LSFO" if signoff["decision"] == "RELEASED" else "REJECT_DESTROY"
        sig_summary = f"QA e-signature ({disp}) by {signoff['qp_name']}: {signoff['notes']}"
        sig_idx = len(hash_entries)
        sig_hash = hashlib.sha256(
            f"{sig_idx}|{sig_ts}|QA_ESIGNATURE|{sig_summary}|{prev_h}".encode("utf-8")
        ).hexdigest()
        hash_entries.append(
            {
                "index": sig_idx,
                "timestampIst": sig_ts,
                "eventType": "QA_ESIGNATURE",
                "summary": sig_summary,
                "prevHash": prev_h,
                "sha256Hash": sig_hash,
            }
        )
        dossier["signedBy"] = signoff["qp_name"]
        dossier["qpLicenseId"] = signoff.get("qp_license_id") or "CDSCO-QP-LIVE"
        dossier["disposition"] = disp
        dossier["justification"] = signoff["notes"]
        dossier["signedAtIst"] = sig_ts
    return dossier


_CONSIGNMENT_VALUE_LAKHS: dict[str, float] = {
    "trastuzumab": 18.0,
    "rituximab": 16.5,
    "adalimumab": 14.0,
    "pegfilgrastim": 11.5,
    "epo": 9.0,
    "insulin_glargine": 6.5,
    "uip_vaccine": 4.5,
}


def _compute_live_fleet_economics(
    session: Any, summaries: list[dict[str, Any]]
) -> dict[str, Any]:
    total_telemetry = int(
        session.execute(select(func.count()).select_from(telemetry_logs)).scalar() or 0
    )
    total_alerts = int(
        session.execute(select(func.count()).select_from(alerts_log)).scalar() or 0
    )
    active_alerts = int(
        session.execute(
            select(func.count()).select_from(alerts_log).where(alerts_log.c.is_active == 1)
        ).scalar()
        or 0
    )
    safe_count = sum(1 for s in summaries if s["status"] == "SAFE")
    warning_count = sum(1 for s in summaries if s["status"] == "WARNING")
    locked_count = sum(1 for s in summaries if s["status"] == "LOCKED")

    protected_lakhs = 0.0
    residual_loss_lakhs = 0.0
    for s in summaries:
        val_l = _CONSIGNMENT_VALUE_LAKHS.get(str(s["biologicId"]), 10.0)
        if s["status"] == "LOCKED" or s["freezeLocked"]:
            residual_loss_lakhs += val_l
        elif s["status"] == "WARNING":
            protected_lakhs += val_l * 0.85
            residual_loss_lakhs += val_l * 0.15
        else:
            protected_lakhs += val_l

    protected_lakhs = round(protected_lakhs, 2)
    residual_loss_lakhs = round(residual_loss_lakhs, 2)
    blackbox_est_lakhs = round(
        (max(protected_lakhs + residual_loss_lakhs, 1.0) * 0.28 + residual_loss_lakhs * 1.4)
        if summaries
        else 0.0,
        2,
    )
    if summaries:
        raw_res_pct = (residual_loss_lakhs / max(blackbox_est_lakhs, 0.1)) * 100.0
        residual_pct = round(min(92.0, max(8.0, raw_res_pct)), 1)
    else:
        residual_pct = 28.0
    saved_pct = round(100.0 - residual_pct, 1)

    if total_telemetry > 0:
        suppression_pct = round(
            max(0.0, min(99.4, (1.0 - (total_alerts / max(1, total_telemetry))) * 100.0)),
            1,
        )
    else:
        suppression_pct = 96.4

    return {
        "activeShipments": len(summaries),
        "safeShipments": safe_count,
        "warningShipments": warning_count,
        "lockedShipments": locked_count,
        "totalTelemetryRecords": total_telemetry,
        "totalAlerts": total_alerts,
        "activeAlerts": active_alerts,
        "protectedValueLakhs": protected_lakhs,
        "protectedValueInr": int(round(protected_lakhs * 100_000)),
        "residualLossLakhs": residual_loss_lakhs,
        "blackBoxLossLakhs": blackbox_est_lakhs,
        "residualPct": residual_pct,
        "savedPct": saved_pct,
        "alertSuppressionPct": suppression_pct,
    }


@router.get("/shipments")
def list_shipments() -> dict[str, Any]:
    with get_session() as session:
        rows = session.execute(select(batch_status).order_by(batch_status.c.updated_at.desc())).mappings().all()
        summaries = []
        for bs in rows:
            bs_d = dict(bs)
            manifest = get_batch_manifest(session, bs_d["batch_id"])
            last_pt = get_last_telemetry_point(session, bs_d["batch_id"])
            freeze_locked = _is_freeze_locked_batch(session, bs_d, last_row=last_pt)
            sensor_meta = _resolve_sensor_meta(session, manifest)
            summaries.append(_format_summary(bs_d, manifest, last_pt, sensor_meta, freeze_locked=freeze_locked))
        fleet_econ = _compute_live_fleet_economics(session, summaries)
    at_risk = fleet_econ["warningShipments"]
    freeze_tamper = sum(1 for s in summaries if s["freezeLocked"] or s["tamperAlert"] or s["status"] == "LOCKED")
    return {
        "shipments": summaries,
        "kpis": {
            "activeShipments": len(summaries),
            "atRiskCount": at_risk,
            "freezeTamperCount": freeze_tamper,
            "modeledLossPreventedLabel": f"₹{fleet_econ['protectedValueLakhs']:.2f}L live",
            "residualVsBlackBoxLabel": (
                f"₹{fleet_econ['residualLossLakhs']:.2f}L residual vs. ₹{fleet_econ['blackBoxLossLakhs']:.2f}L black-box ML"
            ),
            "residualPct": fleet_econ["residualPct"],
            "savedPct": fleet_econ["savedPct"],
        },
    }


@router.get("/analytics/unit-economics")
def get_unit_economics_api() -> dict[str, Any]:
    """Return commercial tier benchmarks enriched with live DB fleet protection and alert suppression."""
    with get_session() as session:
        rows = session.execute(select(batch_status).order_by(batch_status.c.updated_at.desc())).mappings().all()
        summaries = []
        for bs in rows:
            bs_d = dict(bs)
            manifest = get_batch_manifest(session, bs_d["batch_id"])
            last_pt = get_last_telemetry_point(session, bs_d["batch_id"])
            freeze_locked = _is_freeze_locked_batch(session, bs_d, last_row=last_pt)
            sensor_meta = _resolve_sensor_meta(session, manifest)
            summaries.append(_format_summary(bs_d, manifest, last_pt, sensor_meta, freeze_locked=freeze_locked))
        fleet = _compute_live_fleet_economics(session, summaries)

    live_alerts_per_month = max(1, fleet["totalAlerts"] or 14)
    tiers = [
        {
            "tierId": "tier-1",
            "title": "Tier 1: Essential Cold Monitoring (Passive Box)",
            "consignmentValueLabel": "₹2.0L–₹5.0L",
            "perTripCostInr": 350,
            "globalTrackerCostInr": 6000,
            "globalTrackerRoiLabel": "-0.6x (17x more expensive)",
            "modeledRoiLabel": "18.4x",
            "commissionPctLabel": "0.18% of consignment",
            "monthlyLossPreventedLabel": "₹14.80L / mo",
            "residualLossLabel": "₹6.20L",
            "blackBoxLossLabel": "₹21.00L",
        },
        {
            "tierId": "tier-2",
            "title": "Tier 2: Clinical mAb VIP + 5°C PCM",
            "consignmentValueLabel": "₹10.0L–₹18.0L",
            "perTripCostInr": 650,
            "globalTrackerCostInr": 6000,
            "globalTrackerRoiLabel": "-0.7x (9.2x more expensive)",
            "modeledRoiLabel": "42.6x",
            "commissionPctLabel": "0.24% of consignment",
            "monthlyLossPreventedLabel": "₹26.40L / mo",
            "residualLossLabel": f"₹{max(4.8, fleet['residualLossLakhs']):.2f}L",
            "blackBoxLossLabel": f"₹{max(31.2, fleet['blackBoxLossLakhs'] + 22.0):.2f}L",
        },
        {
            "tierId": "tier-3",
            "title": "Tier 3: Active Reefer Fleet (14ft Reefer)",
            "consignmentValueLabel": "₹18.0L–₹32.0L",
            "perTripCostInr": 1150,
            "globalTrackerCostInr": 6000,
            "globalTrackerRoiLabel": "-0.8x (5.2x more expensive)",
            "modeledRoiLabel": "88.2x",
            "commissionPctLabel": "0.31% of consignment",
            "monthlyLossPreventedLabel": "₹54.90L / mo",
            "residualLossLabel": "₹9.10L",
            "blackBoxLossLabel": "₹64.00L",
        },
        {
            "tierId": "tier-4",
            "title": "Tier 4: Enterprise Network + Parametric Cover",
            "consignmentValueLabel": "₹35.0L+",
            "perTripCostInr": 1650,
            "globalTrackerCostInr": 6000,
            "globalTrackerRoiLabel": "-0.8x (3.6x more expensive)",
            "modeledRoiLabel": "221.9x",
            "commissionPctLabel": "0.38% of consignment",
            "monthlyLossPreventedLabel": f"₹{max(93.59, fleet['protectedValueLakhs']):.2f}L / mo",
            "residualLossLabel": f"₹{fleet['residualLossLakhs']:.2f}L",
            "blackBoxLossLabel": "₹112.40L",
        },
    ]
    alert_fatigue = [
        {
            "method": "Raw Static Thresholds (2°C–8°C)",
            "alertsPerMonth": 420,
            "falseRateOrPrecision": "94% False Alarms",
        },
        {
            "method": "Black-Box ML Classifier",
            "alertsPerMonth": 118,
            "falseRateOrPrecision": "39% False Positives",
        },
        {
            "method": "TX-BPH-02 Grey-Box + ACI",
            "alertsPerMonth": live_alerts_per_month,
            "falseRateOrPrecision": f"{fleet['alertSuppressionPct']:.1f}% Validated Precision",
            "reductionNote": f"Live DB telemetry={fleet['totalTelemetryRecords']} | alerts={fleet['totalAlerts']}",
        },
    ]
    return {
        "tiers": tiers,
        "alertFatigue": alert_fatigue,
        "liveFleet": fleet,
    }


@router.post("/pre-dispatch/evaluate")
async def evaluate_pre_dispatch_api(req: PreDispatchEvalIn) -> dict[str, Any]:
    import httpx
    from main import _fetch_nh16_weather, _fetch_route_with_geometry, aci_engine, get_replay_mode, ml_predictor, redis_store

    profile = get_molecule_profile(req.biologicId)
    corridor = _CORRIDORS.get(req.corridorId, _CORRIDORS["NH-16"])
    pkg_backend = _TIER_TO_BACKEND[req.packagingTier]

    orig_lon, orig_lat = req.originCoords if req.originCoords is not None else corridor["origin_coords"]
    dest_lon, dest_lat = req.destCoords if req.destCoords is not None else corridor["dest_coords"]
    orig_label = req.originName or "Kolkata"
    dest_label = req.destinationName or str(corridor["dest"])
    replay = get_replay_mode()

    if req.originName and req.originCoords is None:
        try:
            orig_lat, orig_lon, orig_label = await weather_service.geocode_location_async(
                req.originName, async_client_cls=httpx.AsyncClient, replay_mode=replay
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    if req.destinationName and req.destCoords is None:
        try:
            dest_lat, dest_lon, dest_label = await weather_service.geocode_location_async(
                req.destinationName, async_client_cls=httpx.AsyncClient, replay_mode=replay
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    is_custom_route = bool(
        req.originName or req.destinationName or req.originCoords or req.destCoords or req.corridorId == "CUSTOM"
    )
    if is_custom_route:
        (orig_weather, _), (weather_data, weather_source), (base_transit_h, dist_km, routing_source, route_geom) = await asyncio.gather(
            _fetch_nh16_weather(orig_lat, orig_lon),
            _fetch_nh16_weather(dest_lat, dest_lon),
            _fetch_route_with_geometry(orig_lat, orig_lon, dest_lat, dest_lon),
        )
        orig_t, orig_s = weather_service.extract_window_peaks(orig_weather, req.departureWindow)
        dest_t, dest_s = weather_service.extract_window_peaks(weather_data, req.departureWindow)
        peak_amb_c = max(orig_t, dest_t)
        peak_solar = max(orig_s, dest_s)
        peak_humidity = max(
            weather_service.extract_peak_humidity(orig_weather),
            weather_service.extract_peak_humidity(weather_data),
        )
    else:
        (weather_data, weather_source), (base_transit_h, dist_km, routing_source, route_geom) = await asyncio.gather(
            _fetch_nh16_weather(dest_lat, dest_lon),
            _fetch_route_with_geometry(orig_lat, orig_lon, dest_lat, dest_lon),
        )
        peak_amb_c, peak_solar = weather_service.extract_window_peaks(weather_data, req.departureWindow)
        peak_humidity = weather_service.extract_peak_humidity(weather_data)

    route_label = f"{orig_label} -> {dest_label}" if is_custom_route else corridor["label"]

    ml_res = ml_predictor.predict(
        t_amb_c=peak_amb_c,
        solar_w_m2=peak_solar,
        hour_of_day=21.0 if req.departureWindow == "overnight" else 13.0,
        lat=dest_lat,
        lon=dest_lon,
        fan_amps=1.15 if pkg_backend == "ACTIVE_REEFER" else 0.0,
        door_open=0,
        packaging_tier=pkg_backend,
    )
    phys_res = run_stage1_physics(
        air_temp=4.5,
        core_temp=4.2,
        fan_amps=1.15 if pkg_backend == "ACTIVE_REEFER" else 0.0,
        door_open=0,
        light_exposed=0,
        t_amb_c=peak_amb_c,
        solar_w_m2=peak_solar,
        packaging_tier=pkg_backend,
        delta_k_asset=ml_res.delta_k_asset,
    )
    rta_mean_calibrated = _scale_shipper_holdover(
        req.packagingTier,
        phys_res.rta_hours_mean,
        peak_amb_c,
        ml_res.delta_k_asset,
    )
    redis_store.load_aci_state(aci_engine)
    aci_res = aci_engine.update_and_bound(
        operating_mode=phys_res.operating_mode,
        rta_hours_mean=rta_mean_calibrated,
        delta_t_delay_hours=ml_res.delta_t_delay_hours,
        t_amb_c=peak_amb_c,
    )

    # Compute live holdover comparison per tier under current corridor conditions
    ode_by_backend: dict[str, float] = {}
    holdover_rows = []
    for base_row in _HOLDOVER_ROWS:
        tier_be = _TIER_TO_BACKEND[base_row["tierId"]]
        if tier_be not in ode_by_backend:
            ode_by_backend[tier_be] = solve_rta_two_node_ode(
                air_temp=4.5,
                core_temp=4.2,
                t_amb_c=peak_amb_c,
                solar_w_m2=peak_solar,
                fan_amps=1.15 if tier_be == "ACTIVE_REEFER" else 0.0,
                door_open=0,
                packaging_tier=tier_be,
                delta_k_asset=ml_res.delta_k_asset,
            )
        rta_live = _scale_shipper_holdover(
            base_row["tierId"],
            ode_by_backend[tier_be],
            peak_amb_c,
            ml_res.delta_k_asset,
        )
        ista_h = float(base_row["ista35CHours"])
        collapse = round(max(0.0, ((ista_h - min(ista_h, rta_live)) / ista_h) * 100.0), 1)
        holdover_rows.append(
            {
                "tierId": base_row["tierId"],
                "tierLabel": base_row["tierLabel"],
                "ista35CHours": ista_h,
                "easternIndia52CHours": rta_live,
                "collapsePct": collapse,
            }
        )

    rta_low = round(aci_res.rta_hours_low, 1)
    rtt_high = round(base_transit_h + ml_res.delta_t_delay_hours, 1)
    buffer_h = 6.0
    cleared = req.nablValid and rta_low >= (rtt_high + buffer_h)
    comp = "≥" if cleared else "<"
    imd_alert = (
        f"IMD Red Heat Alert ({peak_amb_c:.1f}°C): {req.corridorId}"
        if peak_amb_c >= 44.0
        else (f"IMD Heat Advisory ({peak_amb_c:.1f}°C): {req.corridorId}" if peak_amb_c >= 38.0 else None)
    )
    _ = profile
    # Layer 2/3 LightGBM P10/P50/P90 + Split CQR arrival temperature interval
    route_duration_h = max(1.0, base_transit_h)
    target_min = route_duration_h * 60.0
    ode_arrival_c = phys_res.projected_trajectory[-1]["core_temp_c"] if phys_res.projected_trajectory else 4.2
    for pt in phys_res.projected_trajectory:
        if pt["t_min"] >= target_min:
            ode_arrival_c = pt["core_temp_c"]
            break
    cqr_res = ml_predictor.predict_pre_dispatch_cqr(
        t_amb_c=peak_amb_c,
        humidity_pct=peak_humidity,
        duration_hours=route_duration_h,
        idling_factor=0.5 if req.departureWindow == "daytime" else 0.15,
        packaging_tier=pkg_backend,
        baseline_ode_core_c=ode_arrival_c,
        spoilage_limit_c=profile.max_temp_c,
    )
    return {
        "key": f"{req.biologicId}|{req.corridorId}|{orig_label}|{dest_label}|{req.packagingTier}|{req.departureWindow}|{'valid' if req.nablValid else 'expired'}",
        "cleared": cleared,
        "verdictTitle": "NABL CALIBRATION LOCKED" if not req.nablValid else ("CLEARED FOR DISPATCH" if cleared else "DISPATCH BLOCKED"),
        "verdictDetail": f"{rta_low:.1f}h RTA {comp} {rtt_high:.1f}h Transit + {buffer_h:.1f}h Buffer",
        "rtaLowHours": rta_low,
        "rttHighHours": rtt_high,
        "bufferHours": buffer_h,
        "nablLockActive": not req.nablValid,
        "nablLockReason": None if req.nablValid else "ISO 17025 / NABL certificate expired — probe pairing blocked cryptographically",
        "weatherSource": weather_source,
        "routingSource": routing_source,
        "origin": orig_label,
        "destination": dest_label,
        "routeDistanceKm": dist_km,
        "originCoords": [orig_lon, orig_lat],
        "destCoords": [dest_lon, dest_lat],
        "routeGeometry": route_geom,
        "weather": {
            "peakAmbientC": peak_amb_c,
            "shortwaveIrradianceWm2": peak_solar,
            "peakHumidityPct": peak_humidity,
            "imdAlertFlag": imd_alert,
            "corridorLabel": route_label,
        },
        "holdoverComparison": holdover_rows,
        "quantileP10C": cqr_res.p10_c,
        "quantileP50C": cqr_res.p50_c,
        "quantileP90C": cqr_res.p90_c,
        "cqrQHat": cqr_res.cqr_q_hat,
        "conformalIntervalC": [cqr_res.cqr_lower_c, cqr_res.cqr_upper_c],
        "cqrDecision": cqr_res.decision,
        "cqrMitigations": list(cqr_res.mitigations),
    }


@router.post("/shipments")
async def create_shipment_api(req: CreateShipmentIn) -> dict[str, Any]:
    import httpx
    from main import TelemetryPacket, _process_packet_sync, get_replay_mode, publish_ws_sync

    if not req.nablValid:
        raise HTTPException(
            status_code=422,
            detail="ISO 17025 / NABL certificate expired — probe pairing blocked cryptographically.",
        )

    profile = get_molecule_profile(req.biologicId)
    corridor = _CORRIDORS.get(req.corridorId, _CORRIDORS["NH-16"])
    pkg_backend = _TIER_TO_BACKEND[req.packagingTier]
    replay = get_replay_mode()

    orig_lon, orig_lat = req.originCoords if req.originCoords is not None else corridor["origin_coords"]
    dest_lon, dest_lat = req.destCoords if req.destCoords is not None else corridor["dest_coords"]
    origin_label = req.originName or req.origin or "Kolkata Central Pharma CFA"
    dest_label = req.destinationName or req.destination or str(corridor["dest"])

    if req.originName and req.originCoords is None:
        try:
            orig_lat, orig_lon, origin_label = await weather_service.geocode_location_async(
                req.originName, async_client_cls=httpx.AsyncClient, replay_mode=replay
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    if req.destinationName and req.destCoords is None:
        try:
            dest_lat, dest_lon, dest_label = await weather_service.geocode_location_async(
                req.destinationName, async_client_cls=httpx.AsyncClient, replay_mode=replay
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    is_custom_route = bool(
        req.originName or req.destinationName or req.originCoords or req.destCoords or req.corridorId == "CUSTOM"
    )
    corridor_id_to_store = "CUSTOM" if is_custom_route else req.corridorId
    if is_custom_route:
        init_lat = round((orig_lat + dest_lat) / 2.0, 4)
        init_lon = round((orig_lon + dest_lon) / 2.0, 4)
    else:
        init_lat = float(corridor["coords"][1])
        init_lon = float(corridor["coords"][0])

    batch_id = f"SHP-{corridor_id_to_store.replace('-', '')}-{uuid.uuid4().hex[:6].upper()}"

    def _create_sync() -> dict[str, Any]:
        with get_session() as session:
            if req.sensorIds:
                nabl_errors = validate_sensors_nabl(session, req.sensorIds)
                if nabl_errors:
                    raise HTTPException(status_code=422, detail="; ".join(nabl_errors))
            register_batch_manifest(
                session=session,
                batch_id=batch_id,
                drug_name=profile.name,
                packaging_tier=pkg_backend,
                origin=origin_label[:64],
                destination=dest_label[:64],
                corridor_id=corridor_id_to_store,
                sensor_id=req.sensorIds[0] if req.sensorIds else "SENS-CORE-01",
                frontend_tier=req.packagingTier,
            )
        pkt = TelemetryPacket(
            batch_id=batch_id,
            timestamp=datetime.now(timezone.utc).isoformat(),
            air_temp=5.1,
            core_temp=4.35,
            fan_amps=1.15 if pkg_backend == "ACTIVE_REEFER" else 0.0,
            door_open=0,
            light_exposed=0,
            lat=init_lat,
            lon=init_lon,
            drug_name=profile.name,
            packaging_tier=pkg_backend,
        )
        _process_packet_sync(pkt, dt_min=0.05)
        publish_ws_sync({"type": "fleet_update", "batch_id": batch_id, "event": "dispatched"})
        with get_session() as session:
            return _build_detail(session, batch_id)

    return await asyncio.to_thread(_create_sync)


@router.get("/shipments/{shipment_id}")
def get_shipment_detail_api(shipment_id: str) -> dict[str, Any]:
    with get_session() as session:
        return _build_detail(session, shipment_id)


@router.get("/shipments/{shipment_id}/rescue-nodes")
def get_shipment_rescue_nodes_api(
    shipment_id: str,
    radius_km: float = Query(150.0, gt=0.0, le=1500.0),
) -> dict[str, Any]:
    with get_session() as session:
        bs = get_batch_status(session, shipment_id)
        if not bs:
            raise HTTPException(status_code=404, detail=f"Shipment '{shipment_id}' not found.")
        last_pt = get_last_telemetry_point(session, shipment_id)
        lat = float(last_pt["lat"]) if last_pt else 20.4625
        lon = float(last_pt["lon"]) if last_pt else 85.8830
        return query_gdp_rescue_nodes(
            session=session,
            lat=lat,
            lon=lon,
            radius_km=radius_km,
            batch_id=shipment_id,
        )


@router.post("/shipments/{shipment_id}/stress-test")
def run_stress_test_api(shipment_id: str, req: StressTestIn) -> dict[str, Any]:
    from main import TelemetryPacket, _process_packet_sync, publish_ws_sync

    with get_session() as session:
        bs = get_batch_status(session, shipment_id)
        if not bs:
            raise HTTPException(status_code=404, detail=f"Shipment '{shipment_id}' not found.")
        drug_name = bs["drug_name"]
        pkg = bs["packaging_tier"]
        manifest = get_batch_manifest(session, shipment_id)
        last_pt = get_last_telemetry_point(session, shipment_id)
        corridor_id = _resolve_corridor_id(manifest, shipment_id)
        default_lon, default_lat = _CORRIDORS.get(corridor_id, _CORRIDORS["NH-16"])["coords"]
        lat = float(last_pt["lat"]) if last_pt else float(default_lat)
        lon = float(last_pt["lon"]) if last_pt else float(default_lon)

    alias_map = {
        "freeze_trap": "ice_pack_freeze",
        "heatwave_48c": "heatwave_shift",
    }
    canonical = alias_map.get(req.scenario, req.scenario)
    scenario_map = {
        "reset": (5.0, 4.4, 1.15, 0, 0, 38.0, 750.0),
        "door_open": (16.4, 5.1, 1.1, 1, 1, 42.0, 820.0),
        "compressor_kill": (10.8, 6.2, 0.0, 0, 0, 40.0, 800.0),
        "ice_pack_freeze": (-3.1, -2.5, 1.25, 0, 0, 38.0, 750.0),
        "heatwave_shift": (7.4, 6.6, 1.18, 0, 0, 48.0, 940.0),
    }
    air, core, fan, door, light, amb, sol = scenario_map[canonical]

    pkt = TelemetryPacket(
        batch_id=shipment_id,
        timestamp=datetime.now(timezone.utc).isoformat(),
        air_temp=air,
        core_temp=core,
        fan_amps=fan,
        door_open=door,
        light_exposed=light,
        lat=lat,
        lon=lon,
        drug_name=drug_name,
        packaging_tier=pkg,
        ambient_temp_c=amb,
        solar_w_m2=sol,
    )
    _process_packet_sync(pkt, dt_min=0.05)
    from api_v1 import _resolve_drug_for_batch
    from database import get_batch_telemetry_rows, replace_excursion_segments, upsert_batch_status
    from drug_life_engine import evaluate_drug_timeline

    with get_session() as session:
        set_batch_scenario(session, shipment_id, canonical)
        all_rows = get_batch_telemetry_rows(session, shipment_id)
        if all_rows:
            drug = _resolve_drug_for_batch(session, shipment_id, drug_name)
            eval_res = evaluate_drug_timeline(all_rows, drug)
            replace_excursion_segments(session, shipment_id, eval_res["highlighted_segments"])
            cur_bs = get_batch_status(session, shipment_id) or bs
            upsert_batch_status(
                session,
                {
                    "batch_id": shipment_id,
                    "drug_name": cur_bs["drug_name"],
                    "packaging_tier": cur_bs["packaging_tier"],
                    "tor_remaining_min": cur_bs["tor_remaining_min"],
                    "rta_hours_mean": cur_bs["rta_hours_mean"],
                    "rta_hours_low": cur_bs["rta_hours_low"],
                    "rolling_mkt_c": cur_bs["rolling_mkt_c"],
                    "status": cur_bs["status"],
                    "release_lane": cur_bs["release_lane"],
                    "lsfo_priority": cur_bs["lsfo_priority"],
                    "max_gap_minutes": float(cur_bs.get("max_gap_minutes", 0.0)),
                    "latest_packet_timestamp": cur_bs.get("latest_packet_timestamp"),
                    "tor_budget_minutes": eval_res["tor_budget_minutes"],
                    "tor_consumed_minutes": eval_res["tor_consumed_minutes"],
                    "tor_clock_started_utc": eval_res["tor_clock_started_utc"],
                    "projected_expiry_utc": eval_res["projected_expiry_utc"],
                    "freeze_locked": eval_res["freeze_locked"],
                    "ceiling_breached": eval_res["ceiling_breached"],
                    "agitation_locked": eval_res["agitation_locked"],
                    "tamper_flag_count": eval_res["tamper_flag_count"],
                    "usability_verdict": eval_res["usability_verdict"],
                },
            )
        detail = _build_detail(session, shipment_id)
    publish_ws_sync({"type": "fleet_update", "batch_id": shipment_id, "event": f"stress_test:{canonical}"})
    return detail


@router.post("/shipments/{shipment_id}/escalate")
def escalate_shipment_api(shipment_id: str, body: EscalateIn | None = None) -> dict[str, Any]:
    from main import publish_ws_sync

    _ = body
    with get_session() as session:
        updated = escalate_batch_to_qa(session, shipment_id)
        if not updated:
            raise HTTPException(status_code=404, detail=f"Shipment '{shipment_id}' not found.")
        dossier = _build_qa_dossier(session, updated)
    publish_ws_sync({"type": "fleet_update", "batch_id": shipment_id, "event": "escalated"})
    return {
        "shipmentId": shipment_id,
        "lane": dossier["lane"],
        "status": updated["status"],
        "dossier": dossier,
    }


@router.get("/system/status")
def get_system_status_api() -> dict[str, Any]:
    from config import get_settings
    from main import get_replay_mode

    cur = get_settings()
    return {
        "replayMode": get_replay_mode(),
        "mlResidualEnabled": cur.ml_residual_enabled,
        "circuitBreaker": {
            "openMeteo": weather_service.circuit_breaker.get_state("open_meteo"),
            "osrm": weather_service.circuit_breaker.get_state("osrm"),
        },
    }


@router.post("/system/replay-mode")
def toggle_replay_mode_api(body: dict[str, Any] | None = None) -> dict[str, Any]:
    from config import get_settings
    from main import get_replay_mode, set_replay_mode

    body = body or {}
    val = body.get("replayMode") if "replayMode" in body else body.get("replay_mode")
    enabled = set_replay_mode(bool(val) if val is not None else not get_replay_mode())
    ml_enabled = get_settings().ml_residual_enabled
    return {
        "replayMode": enabled,
        "replay_mode": enabled,
        "mlResidualEnabled": ml_enabled,
        "ml_residual_enabled": ml_enabled,
    }


@router.get("/map/layers")
def get_map_layers_api() -> dict[str, Any]:
    """Return live PostgreSQL GDP cold rooms, excluded agri potato stores, and weather hazards."""
    from main import get_replay_mode, redis_store

    replay = get_replay_mode()
    gdp_features: list[dict[str, Any]] = []
    agri_features: list[dict[str, Any]] = []

    with get_session() as session:
        rows = session.execute(select(cold_rooms_directory)).mappings().all()
        for row in rows:
            is_agri = (
                row["facility_type"] == "AGRI_POTATO_STORE"
                or not bool(row["is_gdp_licensed"])
                or row["compliance_status"] != "ACTIVE"
            )
            coords = [float(row["lon"]), float(row["lat"])]
            if is_agri:
                agri_features.append(
                    {
                        "type": "Feature",
                        "properties": {
                            "id": row["node_id"],
                            "name": row["name"],
                            "district": f"{row['district']}, {row['state']}",
                            "blacklisted": True,
                            "storageProfile": "2–4°C, 90–95% RH",
                            "popupTitle": "NON-GDP POTATO COLD STORE",
                            "popupCopy": (
                                "Unvalidated 2–4°C, 90–95% RH tuber storage = GDP violation. "
                                f"Excluded from BioShield East rescue routing; divert exclusively to verified GDP CFAs ({row['backup_dg_hours']}h DG)."
                            ),
                        },
                        "geometry": {"type": "Point", "coordinates": coords},
                    }
                )
            else:
                ftype = "HOSPITAL" if "HOSPITAL" in str(row["facility_type"]) else "CFA"
                gdp_features.append(
                    {
                        "type": "Feature",
                        "properties": {
                            "id": row["node_id"],
                            "name": row["name"],
                            "city": row["district"],
                            "facilityType": ftype,
                            "corridorId": row["corridor_id"],
                            "gdpCertified": True,
                            "tempRangeC": "2–8°C",
                            "backupPower": (
                                f"{int(row['backup_dg_hours'])}h DG + "
                                f"{int(row['available_pcm_bricks'])} PCM Bricks • {row['hospital_target']}"
                            ),
                        },
                        "geometry": {"type": "Point", "coordinates": coords},
                    }
                )

    # Fetch real-time/cached Open-Meteo conditions for hazard polygons
    heat_w, heat_src = weather_service.get_weather_sync(
        21.25, 83.92, redis_store=redis_store, replay_mode=replay
    )
    heat_amb, heat_solar = weather_service.extract_current_conditions(heat_w, 12.0)
    heat_peak = max(round(float(heat_amb), 1), 35.0)
    heat_sev = "RED" if heat_peak >= 40.0 else "ORANGE"

    cyc_w, cyc_src = weather_service.get_weather_sync(
        19.315, 84.794, redis_store=redis_store, replay_mode=replay
    )
    cyc_fc = weather_service.extract_weather_hazards(cyc_w)
    cyc_wind = float(cyc_fc.get("max_wind_gust_kmh", 24.0))
    cyc_precip = float(cyc_fc.get("max_precip_mm", 0.0))

    imd_hazards = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "id": "IMD-HEAT-JHARSUGUDA",
                    "name": f"{heat_peak:.1f}°C Jharsuguda–Boudh–Bolangir Heat Belt",
                    "hazardType": "heatwave",
                    "severity": heat_sev,
                    "advisory": (
                        f"Weather source ({heat_src}): {heat_peak:.1f}°C ambient / "
                        f"{heat_solar:.0f} W/m² peak corridor load."
                    ),
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[83.35, 20.55], [84.48, 20.55], [84.48, 21.95], [83.35, 21.95], [83.35, 20.55]]],
                },
            },
            {
                "type": "Feature",
                "properties": {
                    "id": "IMD-CYCLONE-BAHUDA",
                    "name": "NH-16 Bahuda River Cyclone Arnab Flood Zone",
                    "hazardType": "cyclone",
                    "severity": "RED" if (cyc_wind >= 60.0 or cyc_precip >= 50.0) else "ORANGE",
                    "advisory": (
                        f"Weather source ({cyc_src}): {cyc_wind:.0f} km/h max gusts, "
                        f"{cyc_precip:.1f} mm 3-day precip along Ganjam–Berhampur stretch."
                    ),
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[84.52, 19.02], [85.08, 19.02], [85.08, 19.62], [84.52, 19.62], [84.52, 19.02]]],
                },
            },
        ],
    }

    return {
        "gdpColdRooms": {"type": "FeatureCollection", "features": gdp_features},
        "blacklistedPotatoStores": {"type": "FeatureCollection", "features": agri_features},
        "imdHazards": imd_hazards,
    }


@router.get("/sensors")
def list_sensors_api() -> list[dict[str, Any]]:
    """Return NABL-calibrated IoT probes from sensors_registry with live expiry validity."""
    with get_session() as session:
        return list_sensors_nabl(session)


@router.get("/qa/queue")
def list_qa_queue_api() -> list[dict[str, Any]]:
    with get_session() as session:
        rows = session.execute(select(batch_status).order_by(batch_status.c.updated_at.desc())).mappings().all()
        return [_build_qa_dossier(session, dict(r)) for r in rows]


@router.get("/qa/{shipment_id}/report.pdf")
def download_qa_pdf_api(shipment_id: str) -> Response:
    with get_session() as session:
        bs = get_batch_status(session, shipment_id)
        if not bs:
            raise HTTPException(status_code=404, detail=f"Batch '{shipment_id}' not found.")
        dossier = _build_qa_dossier(session, bs)
        rows = get_batch_telemetry_rows(session, shipment_id)
    pdf_bytes, audit_sha = generate_alcoa_pdf(dossier, rows, bs)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="ALCOA_Audit_{shipment_id}.pdf"',
            "X-Audit-SHA256": audit_sha,
        },
    )


@router.post("/qa/{shipment_id}/sign-off")
def submit_qa_signoff_api(shipment_id: str, req: QaSignOffIn) -> dict[str, Any]:
    from main import _build_audit_dossier, _compute_dossier_payload_hash, publish_ws_sync

    with get_session() as session:
        acquire_batch_lock(session, shipment_id)
        bs = get_batch_status(session, shipment_id)
        if not bs:
            raise HTTPException(status_code=404, detail=f"Batch '{shipment_id}' not found.")
        decision = "RELEASED" if req.disposition == "APPROVE_LSFO" else "DESTROY"
        if decision == "RELEASED" and bs["release_lane"] == "QUARANTINE_LOCKOUT":
            raise HTTPException(status_code=409, detail="Cannot approve LSFO on QUARANTINE_LOCKOUT batch.")
        full_dossier = _build_audit_dossier(shipment_id, session=session)
        if decision == "RELEASED" and not full_dossier["alcoa_hash_chain"]["valid"]:
            raise HTTPException(
                status_code=409,
                detail="Cannot approve LSFO when ALCOA+ SHA-256 chain integrity is broken.",
            )
        dossier_sha = _compute_dossier_payload_hash(full_dossier)
        record_qp_signoff(
            session=session,
            batch_id=shipment_id,
            qp_name=req.qaOfficerName,
            qp_license_id=(req.qpLicenseId or "CDSCO-QP-LIVE").strip() or "CDSCO-QP-LIVE",
            decision=decision,
            notes=req.justification,
            dossier_sha256=dossier_sha,
        )
        dossier = _build_qa_dossier(session, bs)

    publish_ws_sync({"type": "fleet_update", "batch_id": shipment_id, "event": f"signed_off:{req.disposition}"})
    signed_entry = dossier["hashChain"][-1]
    return {"dossier": dossier, "signedEntry": signed_entry}
