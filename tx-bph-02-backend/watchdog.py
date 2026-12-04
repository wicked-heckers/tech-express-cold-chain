"""Dead-reckoning silence watchdog ("Silence Is an Alarm") for cellular dead zones."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select

from database import (
    acquire_batch_lock,
    batch_status,
    create_dedup_alert,
    get_batch_status,
    get_last_telemetry_point,
    get_session,
    upsert_batch_status,
)
from physics_rta import solve_rta_two_node_ode
from rule_engine import build_multilingual_alert
import weather_service


def _run_dead_reckoning_sync(silence_threshold_min: float = 15.0) -> dict[str, Any]:
    """Scan active shipments silent beyond silence_threshold_min and extrapolate thermal decay."""
    now_utc = datetime.now(timezone.utc)
    ist_hour = float(((now_utc + timedelta(hours=5, minutes=30)).hour))
    transitioned: list[str] = []
    candidates: list[dict[str, Any]] = []

    with get_session() as session:
        rows = session.execute(select(batch_status)).mappings().all()
        for row in rows:
            bs = dict(row)
            if bs["status"] == "QUARANTINED" or bs["release_lane"] == "QUARANTINE_LOCKOUT":
                continue
            latest_ts = bs.get("latest_packet_timestamp") or bs.get("updated_at")
            if not latest_ts:
                continue
            last_dt = datetime.fromisoformat(str(latest_ts).replace("Z", "+00:00"))
            if last_dt.tzinfo is None:
                last_dt = last_dt.replace(tzinfo=timezone.utc)
            gap_min = (now_utc - last_dt).total_seconds() / 60.0
            if gap_min <= silence_threshold_min:
                continue

            last_pt = get_last_telemetry_point(session, bs["batch_id"])
            candidates.append(
                {
                    "batch_id": bs["batch_id"],
                    "lat": float(last_pt["lat"]) if last_pt else 20.4625,
                    "lon": float(last_pt["lon"]) if last_pt else 85.8830,
                    "core_temp": float(last_pt["core_temp"]) if last_pt else 4.5,
                    "air_temp": float(last_pt["air_temp"]) if last_pt else 5.2,
                    "fan_amps": float(last_pt["fan_amps"]) if last_pt else 1.15,
                }
            )

    if not candidates:
        return {"transitioned_batches": transitioned, "checked_at": now_utc.isoformat()}

    from main import get_replay_mode, redis_store

    # Fetch corridor weather outside open DB lock/transactions
    weather_by_batch: dict[str, tuple[float, float]] = {}
    replay = get_replay_mode()
    for cand in candidates:
        w_data, _ = weather_service.get_weather_sync(
            cand["lat"], cand["lon"], redis_store=redis_store, replay_mode=replay
        )
        weather_by_batch[cand["batch_id"]] = weather_service.extract_current_conditions(
            w_data, ist_hour
        )

    for cand in candidates:
        batch_id = cand["batch_id"]
        t_amb, solar = weather_by_batch[batch_id]
        with get_session() as session:
            acquire_batch_lock(session, batch_id)
            bs = get_batch_status(session, batch_id)
            if not bs or bs["status"] == "QUARANTINED" or bs["release_lane"] == "QUARANTINE_LOCKOUT":
                continue
            latest_ts = bs.get("latest_packet_timestamp") or bs.get("updated_at")
            if not latest_ts:
                continue
            last_dt = datetime.fromisoformat(str(latest_ts).replace("Z", "+00:00"))
            if last_dt.tzinfo is None:
                last_dt = last_dt.replace(tzinfo=timezone.utc)
            gap_min = (now_utc - last_dt).total_seconds() / 60.0
            if gap_min <= silence_threshold_min:
                continue

            rta_proj = solve_rta_two_node_ode(
                air_temp=cand["air_temp"],
                core_temp=cand["core_temp"],
                t_amb_c=t_amb,
                solar_w_m2=solar,
                fan_amps=cand["fan_amps"],
                door_open=0,
                packaging_tier=bs["packaging_tier"],
            )
            # Linear, tick-idempotent dead-reckoning decay from ODE projection
            linear_low = max(0.0, rta_proj * 0.85 - (gap_min / 60.0) * 0.5)
            rta_low_proj = round(min(float(bs["rta_hours_low"]), linear_low), 2)

            updated = dict(bs)
            updated["max_gap_minutes"] = round(max(float(bs.get("max_gap_minutes", 0.0)), gap_min), 2)
            updated["rta_hours_mean"] = min(float(bs["rta_hours_mean"]), rta_proj)
            updated["rta_hours_low"] = rta_low_proj
            updated["status"] = "WARNING"
            if bs["release_lane"] not in ("AUDIT_HOLD", "QUARANTINE_LOCKOUT"):
                updated["release_lane"] = "HUMAN_QA_HOLD"
            upsert_batch_status(session, updated)

            alert = build_multilingual_alert(
                "COMM_LOSS",
                batch_id,
                bs["drug_name"],
                cand["core_temp"],
                cand["air_temp"],
                float(bs["tor_remaining_min"]),
                rta_low_proj,
                cand["lat"],
                cand["lon"],
                f"dead_reckoning_silence={gap_min:.1f}m > {silence_threshold_min:.0f}m",
            )
            create_dedup_alert(
                session=session,
                batch_id=batch_id,
                alert_type=alert["alert_type"],
                message_en=alert["message_en"],
                message_od=alert["message_od"],
                message_hi=alert["message_hi"],
                shap_reason=alert["shap_reason"],
                created_at=now_utc.isoformat(),
                message_bn=alert.get("message_bn", ""),
            )
            transitioned.append(batch_id)

    return {"transitioned_batches": transitioned, "checked_at": now_utc.isoformat()}


async def check_dead_reckoning_once(silence_threshold_min: float = 15.0) -> dict[str, Any]:
    """Run one async watchdog pass offloaded to a worker thread."""
    return await asyncio.to_thread(_run_dead_reckoning_sync, silence_threshold_min)


async def watchdog_loop(interval_sec: float = 60.0, silence_threshold_min: float = 15.0) -> None:
    """Periodic 60s background task detecting cellular dead-zone telemetry silence."""
    while True:
        await asyncio.sleep(interval_sec)
        try:
            await check_dead_reckoning_once(silence_threshold_min=silence_threshold_min)
        except asyncio.CancelledError:
            raise
        except Exception:
            pass
