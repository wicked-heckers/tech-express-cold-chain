"""Real-time 1-minute temperature spike, rate-of-change, and contiguous segment detector."""

from __future__ import annotations

from datetime import datetime, timezone
import math
from typing import Any

import numpy as np

ANOMALY_META: dict[str, tuple[str, str]] = {
    "FREEZE_CRITICAL": ("CRITICAL", "#DC2626"),
    "CEILING_BREACH": ("CRITICAL", "#DC2626"),
    "COMPRESSOR_KILL_SPIKE": ("CRITICAL", "#B91C1C"),
    "PROBE_GAMING_TAMPER": ("CRITICAL", "#991B1B"),
    "BENIGN_DOOR_SPIKE": ("INFO_SUPPRESSED", "#2563EB"),
    "TOR_BURN_ACTIVE": ("WARNING", "#D97706"),
    "RAPID_TEMP_SPIKE": ("WARNING", "#EA580C"),
    "RAPID_TEMP_DROP": ("WARNING", "#EA580C"),
    "IMU_ROAD_BUMP": ("CRITICAL", "#7C3AED"),
    "OFFLINE_DATA_GAP": ("WARNING", "#64748B"),
    "SENSOR_GLITCH_FILTERED": ("INFO_SUPPRESSED", "#64748B"),
    "NONE": ("INFO", "#059669"),
}


def parse_utc_ts(ts_str: str) -> datetime:
    """Parse an ISO-8601 UTC timestamp string safely."""
    dt = datetime.fromisoformat(str(ts_str).replace("Z", "+00:00"))
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def is_glitch_reading(
    core_temp: float,
    air_temp: float,
    rear_temp: float | None = None,
    prev_core_temp: float | None = None,
) -> tuple[bool, str | None]:
    """Identify DS18B20 sentinel faults (85.0C / -127.0C), NaN/Inf, or out-of-range spikes."""
    temps = [core_temp, air_temp] + ([rear_temp] if rear_temp is not None else [])
    for val in temps:
        if not math.isfinite(val):
            return True, "Non-finite sensor reading"
        if val < -45.0 or val > 110.0:
            return True, f"Sensor out of physical envelope ({val:.2f}°C)"
        if abs(val - 85.0) < 1e-6 or abs(val + 127.0) < 1e-6:
            return True, f"Probe power-on reset sentinel ({val:.1f}°C)"
    if prev_core_temp is not None and abs(core_temp - prev_core_temp) > 25.0:
        return True, f"Impossible 1-minute thermal jump ({prev_core_temp:.2f}°C -> {core_temp:.2f}°C)"
    return False, None


def compute_tick_metrics(
    row: dict[str, Any],
    trailing_valid_rows: list[dict[str, Any]],
) -> dict[str, float]:
    """Compute 1-min deltas, 5-min OLS slope, 15-min rolling z-score, and spatial gradients."""
    core_c = float(row["core_temp"])
    air_c = float(row["air_temp"])
    rear_c = float(row["rear_temp"]) if row.get("rear_temp") is not None else air_c
    cur_ts = parse_utc_ts(str(row["timestamp"]))

    if trailing_valid_rows:
        prev = trailing_valid_rows[-1]
        prev_ts = parse_utc_ts(str(prev["timestamp"]))
        dt_minutes = max(0.25, (cur_ts - prev_ts).total_seconds() / 60.0)
        delta_core_1m = core_c - float(prev["core_temp"])
        delta_air_1m = air_c - float(prev["air_temp"])
    else:
        dt_minutes = 1.0
        delta_core_1m = 0.0
        delta_air_1m = 0.0

    # 5-minute OLS slope (deg C / min)
    window_5 = trailing_valid_rows[-4:] + [row]
    slope_5m = 0.0
    if len(window_5) >= 2:
        t0 = parse_utc_ts(str(window_5[0]["timestamp"]))
        xs = np.array(
            [(parse_utc_ts(str(r["timestamp"])) - t0).total_seconds() / 60.0 for r in window_5],
            dtype=float,
        )
        ys = np.array([float(r["core_temp"]) for r in window_5], dtype=float)
        x_mean = float(np.mean(xs))
        denom = float(np.sum((xs - x_mean) ** 2))
        if denom > 1e-6:
            slope_5m = float(np.sum((xs - x_mean) * (ys - float(np.mean(ys)))) / denom)

    # 15-minute rolling Z-score
    window_15 = trailing_valid_rows[-14:] + [row]
    vals_15 = np.array([float(r["core_temp"]) for r in window_15], dtype=float)
    mu_15 = float(np.mean(vals_15))
    sigma_15 = max(float(np.std(vals_15)), 0.15)
    z_score_15m = (core_c - mu_15) / sigma_15

    return {
        "dt_minutes": round(dt_minutes, 3),
        "delta_core_1m": round(delta_core_1m, 3),
        "delta_air_1m": round(delta_air_1m, 3),
        "rolling_slope_5m": round(slope_5m, 3),
        "z_score_15m": round(z_score_15m, 3),
        "air_core_spread_c": round(abs(air_c - core_c), 3),
        "spatial_gradient_c": round(abs(rear_c - air_c), 3),
    }


def classify_1m_anomaly(
    row: dict[str, Any],
    metrics: dict[str, float],
    drug: dict[str, Any],
    *,
    consecutive_kill_minutes: float = 0.0,
    door_open_minutes: float = 0.0,
) -> tuple[str, str]:
    """
    Classify a 1-minute telemetry reading by priority and return (anomaly_type, human_reason).
    """
    if not bool(row.get("is_valid_reading", True)):
        return "SENSOR_GLITCH_FILTERED", "Probe sentinel/out-of-range fault filtered from thermal math"

    core_c = float(row["core_temp"])
    air_c = float(row["air_temp"])
    rear_c = float(row["rear_temp"]) if row.get("rear_temp") is not None else core_c
    fan_amps = float(row.get("fan_amps", 1.2))
    door_open = bool(int(row.get("door_open", 0)))
    shock_g = float(row.get("shock_g", 0.0))
    rms_g = float(row.get("vibration_rms_g", 0.2))
    tilt_deg = float(row.get("max_tilt_deg", 0.0))
    speed_kmh = float(row.get("speed_kmh", 40.0))

    freeze_limit = float(drug.get("hard_freeze_lockout_c", 0.0))
    nominal_max = float(drug.get("nominal_max_c", 8.0))
    tor_max = float(drug.get("tor_max_c", 8.0))
    ceiling_max = float(drug.get("ceiling_lockout_c", tor_max))
    tor_budget = float(drug.get("tor_budget_minutes", 0.0))

    if min(core_c, rear_c) <= freeze_limit:
        return "FREEZE_CRITICAL", f"Hard freeze lockout ({min(core_c, rear_c):.2f}°C <= {freeze_limit:.1f}°C)"

    if core_c > ceiling_max or (tor_budget <= 0.0 and core_c > nominal_max):
        limit_label = nominal_max if tor_budget <= 0.0 else ceiling_max
        return "CEILING_BREACH", f"Core {core_c:.2f}°C exceeded strict ceiling ({limit_label:.1f}°C)"

    if (
        fan_amps < 0.5
        and not door_open
        and (speed_kmh > 5.0 or metrics["rolling_slope_5m"] >= 0.20 or consecutive_kill_minutes >= 5.0)
    ):
        return "COMPRESSOR_KILL_SPIKE", f"Compressor clamp {fan_amps:.2f}A with closed door (slope {metrics['rolling_slope_5m']:+.2f}°C/m)"

    if metrics["spatial_gradient_c"] > 8.0 and core_c < 2.0 and fan_amps < 1.0:
        return "PROBE_GAMING_TAMPER", f"3-zone gradient {metrics['spatial_gradient_c']:.1f}°C indicates ice-pack probe gaming"

    if (
        door_open
        and (metrics["delta_air_1m"] >= 1.5 or air_c > 10.0)
        and core_c <= 6.5
        and door_open_minutes <= 20.0
    ):
        return "BENIGN_DOOR_SPIKE", f"Dock door open air spike ({air_c:.1f}°C) while glycol core safe ({core_c:.2f}°C)"

    if nominal_max < core_c <= tor_max and tor_budget > 0.0:
        return "TOR_BURN_ACTIVE", f"Active TOR excursion ({core_c:.2f}°C within <= {tor_max:.1f}°C budget)"

    if (
        abs(metrics["delta_core_1m"]) >= 0.6
        or abs(metrics["rolling_slope_5m"]) >= 0.35
        or abs(metrics["z_score_15m"]) >= 3.0
    ):
        if metrics["delta_core_1m"] < 0 or metrics["rolling_slope_5m"] < 0:
            return "RAPID_TEMP_DROP", f"Rapid core cooling ({metrics['delta_core_1m']:+.2f}°C/m, z={metrics['z_score_15m']:+.1f})"
        return "RAPID_TEMP_SPIKE", f"Rapid core heating ({metrics['delta_core_1m']:+.2f}°C/m, slope={metrics['rolling_slope_5m']:+.2f}°C/m)"

    if (
        shock_g > float(drug.get("agitation_shock_limit_g", 4.0))
        or rms_g > float(drug.get("agitation_rms_limit_g", 1.2))
        or tilt_deg > float(drug.get("max_tilt_deg", 45.0))
    ):
        return "IMU_ROAD_BUMP", f"IMU agitation event (peak {shock_g:.1f}G, RMS {rms_g:.2f}G, tilt {tilt_deg:.0f}°)"

    if metrics["dt_minutes"] > 3.0:
        return "OFFLINE_DATA_GAP", f"Offline telemetry blackout gap ({metrics['dt_minutes']:.1f} min)"

    return "NONE", "Nominal cold-chain envelope"


def evaluate_timeline_and_segments(
    rows: list[dict[str, Any]],
    drug: dict[str, Any],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """
    Evaluate an ordered or out-of-order telemetry row list chronologically, returning:
      - enriched_points: per-minute annotated dicts
      - segments: contiguous merged excursion_segments dicts
    """
    ordered = sorted(rows, key=lambda r: (parse_utc_ts(str(r["timestamp"])), int(r.get("id") or 0)))
    enriched: list[dict[str, Any]] = []
    valid_history: list[dict[str, Any]] = []
    segments: list[dict[str, Any]] = []

    consecutive_kill_min = 0.0
    door_open_min = 0.0
    nominal_max = float(drug.get("nominal_max_c", 8.0))
    tor_max = float(drug.get("tor_max_c", 8.0))
    tor_budget = float(drug.get("tor_budget_minutes", 0.0))

    for row in ordered:
        row_copy = dict(row)
        prev_valid_core = float(valid_history[-1]["core_temp"]) if valid_history else None
        glitch, glitch_reason = is_glitch_reading(
            float(row_copy["core_temp"]),
            float(row_copy["air_temp"]),
            float(row_copy["rear_temp"]) if row_copy.get("rear_temp") is not None else None,
            prev_core_temp=prev_valid_core,
        )
        if glitch or not bool(row_copy.get("is_valid_reading", True)):
            row_copy["is_valid_reading"] = False
            metrics = {
                "dt_minutes": 1.0,
                "delta_core_1m": 0.0,
                "delta_air_1m": 0.0,
                "rolling_slope_5m": 0.0,
                "z_score_15m": 0.0,
                "air_core_spread_c": 0.0,
                "spatial_gradient_c": 0.0,
            }
            anomaly_type = "SENSOR_GLITCH_FILTERED"
            reason = glitch_reason or "Filtered sensor fault"
            tor_deducted = 0.0
        else:
            metrics = compute_tick_metrics(row_copy, valid_history)
            dt_min = min(metrics["dt_minutes"], 60.0) if valid_history else 1.0

            fan_amps = float(row_copy.get("fan_amps", 1.2))
            door_open = bool(int(row_copy.get("door_open", 0)))
            if fan_amps < 0.5 and not door_open:
                consecutive_kill_min += dt_min
            else:
                consecutive_kill_min = 0.0

            if door_open:
                door_open_min += dt_min
            else:
                door_open_min = 0.0

            anomaly_type, reason = classify_1m_anomaly(
                row_copy,
                metrics,
                drug,
                consecutive_kill_minutes=consecutive_kill_min,
                door_open_minutes=door_open_min,
            )

            core_c = float(row_copy["core_temp"])
            tor_deducted = 0.0
            if tor_budget > 0.0 and nominal_max < core_c <= tor_max:
                tor_deducted = round(dt_min, 3)

            valid_history.append(row_copy)

        row_copy.update(
            {
                "dt_minutes": metrics["dt_minutes"],
                "delta_core_1m": metrics["delta_core_1m"],
                "delta_air_1m": metrics["delta_air_1m"],
                "rolling_slope_5m": metrics["rolling_slope_5m"],
                "z_score_15m": metrics["z_score_15m"],
                "air_core_spread_c": metrics["air_core_spread_c"],
                "anomaly_type": anomaly_type,
                "anomaly_reason": reason,
                "tor_minutes_deducted": tor_deducted,
            }
        )
        enriched.append(row_copy)

        if anomaly_type == "NONE":
            if segments and segments[-1]["is_active"]:
                segments[-1]["is_active"] = False
            continue

        severity, color_hex = ANOMALY_META.get(anomaly_type, ("WARNING", "#D97706"))
        if anomaly_type == "IMU_ROAD_BUMP" and not bool(drug.get("shake_sensitive", True)):
            severity = "WARNING"

        core_c = float(row_copy["core_temp"])
        shock_g = float(row_copy.get("shock_g", 0.0))
        ts_str = str(row_copy["timestamp"])
        step_dur = max(1.0, round(metrics["dt_minutes"], 2))

        if segments and segments[-1]["is_active"] and segments[-1]["segment_type"] == anomaly_type:
            cur = segments[-1]
            cur["end_ts_utc"] = ts_str
            cur["duration_minutes"] = round(
                max(
                    cur["duration_minutes"] + step_dur,
                    (parse_utc_ts(ts_str) - parse_utc_ts(cur["start_ts_utc"])).total_seconds() / 60.0 + 1.0,
                ),
                2,
            )
            cur["peak_temp_c"] = round(max(cur["peak_temp_c"], core_c), 3)
            cur["min_temp_c"] = round(min(cur["min_temp_c"], core_c), 3)
            cur["max_rate_c_per_min"] = round(
                max(cur["max_rate_c_per_min"], abs(metrics["delta_core_1m"]), abs(metrics["rolling_slope_5m"])),
                3,
            )
            cur["peak_shock_g"] = round(max(cur["peak_shock_g"], shock_g), 2)
            cur["tor_minutes_deducted"] = round(cur["tor_minutes_deducted"] + tor_deducted, 2)
            cur["summary_reason"] = reason
        else:
            if segments and segments[-1]["is_active"]:
                segments[-1]["is_active"] = False
            segments.append(
                {
                    "segment_type": anomaly_type,
                    "severity": severity,
                    "start_ts_utc": ts_str,
                    "end_ts_utc": ts_str,
                    "duration_minutes": step_dur,
                    "start_temp_c": round(core_c, 3),
                    "peak_temp_c": round(core_c, 3),
                    "min_temp_c": round(core_c, 3),
                    "max_rate_c_per_min": round(
                        max(abs(metrics["delta_core_1m"]), abs(metrics["rolling_slope_5m"])), 3
                    ),
                    "peak_shock_g": round(shock_g, 2),
                    "tor_minutes_deducted": round(tor_deducted, 2),
                    "summary_reason": reason,
                    "chart_color_hex": color_hex,
                    "is_active": True,
                }
            )

    return enriched, segments
