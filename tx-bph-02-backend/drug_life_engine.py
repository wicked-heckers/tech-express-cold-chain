"""Drug-specific stability life-expectancy (TOR), USP MKT comparator, and 6-drug counterfactual engine."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from rule_engine import compute_time_weighted_mkt
from spike_detector import evaluate_timeline_and_segments, parse_utc_ts


def evaluate_drug_timeline(
    rows: list[dict[str, Any]],
    drug: dict[str, Any],
) -> dict[str, Any]:
    """
    Evaluate an entire chronological telemetry stream against a single drug profile
    from `drugs_catalog`, returning life-expectancy, lock flags, MKT comparator,
    annotated points, and merged highlight segments.
    """
    enriched, segments = evaluate_timeline_and_segments(rows, drug)

    freeze_limit = float(drug.get("hard_freeze_lockout_c", 0.0))
    nominal_min = float(drug.get("nominal_min_c", 2.0))
    nominal_max = float(drug.get("nominal_max_c", 8.0))
    tor_max = float(drug.get("tor_max_c", 8.0))
    ceiling_max = float(drug.get("ceiling_lockout_c", tor_max))
    tor_budget = float(drug.get("tor_budget_minutes", 0.0))
    tor_policy = str(drug.get("tor_policy", "STRICT_NO_RT_ASSUMPTION"))
    allow_re_fridge = bool(drug.get("allow_re_refrigeration", True))
    requires_formulation = bool(drug.get("requires_formulation_check", False))
    shake_sensitive = bool(drug.get("shake_sensitive", True))

    valid_points = [p for p in enriched if p.get("is_valid_reading", True)]
    total_monitored_minutes = 0.0
    in_range_minutes = 0.0
    tor_consumed_minutes = 0.0
    freeze_locked = False
    ceiling_breached = False
    agitation_locked = False
    tamper_flag_count = 0
    warm_streak_minutes = 0.0
    tor_clock_started_utc: str | None = None
    projected_expiry_utc: str | None = None

    mkt_readings: list[tuple[float, float]] = []

    for idx, pt in enumerate(valid_points):
        dt_min = 1.0 if idx == 0 else min(max(0.25, float(pt.get("dt_minutes", 1.0))), 60.0)
        total_monitored_minutes += dt_min

        core_c = float(pt["core_temp"])
        rear_c = float(pt["rear_temp"]) if pt.get("rear_temp") is not None else core_c
        shock_g = float(pt.get("shock_g", 0.0))
        rms_g = float(pt.get("vibration_rms_g", 0.2))
        tilt_deg = float(pt.get("max_tilt_deg", 0.0))

        mkt_readings.append((core_c, dt_min))

        if min(core_c, rear_c) <= freeze_limit:
            freeze_locked = True

        if core_c > ceiling_max or (tor_budget <= 0.0 and core_c > nominal_max):
            ceiling_breached = True

        if (
            shock_g > float(drug.get("agitation_shock_limit_g", 4.0))
            or rms_g > float(drug.get("agitation_rms_limit_g", 1.2))
            or tilt_deg > float(drug.get("max_tilt_deg", 45.0))
        ):
            if shake_sensitive:
                agitation_locked = True

        if pt.get("anomaly_type") in ("COMPRESSOR_KILL_SPIKE", "PROBE_GAMING_TAMPER"):
            tamper_flag_count += 1

        if nominal_min <= core_c <= nominal_max:
            in_range_minutes += dt_min
            warm_streak_minutes = 0.0
        elif nominal_max < core_c <= tor_max and tor_budget > 0.0:
            tor_consumed_minutes += dt_min
            warm_streak_minutes += dt_min
            if tor_policy == "SINGLE_PERIOD_TOR" and not allow_re_fridge:
                if tor_clock_started_utc is None and warm_streak_minutes >= 2.0:
                    tor_clock_started_utc = str(pt["timestamp"])
                    exp_dt = parse_utc_ts(tor_clock_started_utc) + timedelta(minutes=tor_budget)
                    projected_expiry_utc = exp_dt.isoformat()
        else:
            warm_streak_minutes = 0.0

    # If single-period warm clock started (Adalimumab), non-resettable wall-clock elapsed also counts
    if tor_policy == "SINGLE_PERIOD_TOR" and tor_clock_started_utc and valid_points:
        elapsed_since_start = max(
            0.0,
            (parse_utc_ts(str(valid_points[-1]["timestamp"])) - parse_utc_ts(tor_clock_started_utc)).total_seconds()
            / 60.0,
        )
        effective_consumed = max(tor_consumed_minutes, elapsed_since_start)
    else:
        effective_consumed = tor_consumed_minutes

    tor_remaining_minutes = max(0.0, tor_budget - effective_consumed) if tor_budget > 0.0 else 0.0
    tor_remaining_pct = round((tor_remaining_minutes / tor_budget) * 100.0, 2) if tor_budget > 0.0 else 0.0
    nominal_compliance_pct = (
        round((in_range_minutes / total_monitored_minutes) * 100.0, 1) if total_monitored_minutes > 0 else 100.0
    )

    usp_mkt_c = compute_time_weighted_mkt(mkt_readings)
    mkt_verdict = "PASS" if nominal_min <= usp_mkt_c <= nominal_max else "FAIL"
    mkt_falsely_passes_freeze = bool(usp_mkt_c <= nominal_max and freeze_locked)

    # Determine usability verdict
    warning_banner: str | None = None
    if freeze_locked:
        usability_verdict = "QUARANTINE_HOLD_FREEZE_LOCKED"
        life_expectancy_status = "IRREVERSIBLE_FREEZE_LOCKOUT"
        warning_banner = "Hard freeze lockout (<= 0°C) detected. Biologic proteins irreversibly denatured."
    elif agitation_locked:
        usability_verdict = "QUARANTINE_HOLD_AGITATION"
        life_expectancy_status = "AGITATION_LOCKOUT"
        warning_banner = "Mechanical shock/vibration exceeded shake-sensitive biologic threshold."
    elif ceiling_breached and requires_formulation and tor_budget <= 0.0:
        usability_verdict = "VERIFY_FORMULATION_LABEL"
        life_expectancy_status = "EXCURSION_REQUIRES_MANUFACTURER_QA_ASSESSMENT"
        warning_banner = (
            "Excursion > 8°C on formulation-dependent biologic. Verify manufacturer dossier "
            "(e.g., Herceptin unopened vs. biosimilar RT allowance) before disposition."
        )
    elif ceiling_breached or (tor_budget > 0.0 and tor_remaining_minutes <= 0.0):
        usability_verdict = "QUARANTINE_HOLD_EXCURSION"
        life_expectancy_status = "EXCURSION_REQUIRES_MANUFACTURER_QA_ASSESSMENT"
        warning_banner = "Thermal ceiling exceeded or TOR life-expectancy budget exhausted; mandatory Quarantine Hold."
    elif effective_consumed > 0.0:
        usability_verdict = "TOR_BUDGET_ACTIVE"
        life_expectancy_status = "TOR_ACTIVE_WITHIN_LABEL"
        if tor_policy == "SINGLE_PERIOD_TOR" and tor_clock_started_utc:
            warning_banner = (
                "Single-period room-temp clock started — per label, cannot be reset by re-refrigerating."
            )
    else:
        usability_verdict = "OPTIMAL_COLD_CHAIN"
        life_expectancy_status = "OPTIMAL_2_TO_8C"

    last_core = float(valid_points[-1]["core_temp"]) if valid_points else 4.8
    if tor_budget > 0.0 and tor_remaining_minutes > 0.0 and last_core > nominal_max:
        projected_exhaustion_minutes: float | None = round(tor_remaining_minutes, 1)
    elif tor_budget > 0.0:
        projected_exhaustion_minutes = round(tor_remaining_minutes, 1)
    else:
        projected_exhaustion_minutes = 0.0

    return {
        "drug_id": drug["drug_id"],
        "display_name": drug["display_name"],
        "tor_policy": tor_policy,
        "tor_max_c": tor_max,
        "ceiling_lockout_c": ceiling_max,
        "tor_budget_minutes": round(tor_budget, 2),
        "tor_consumed_minutes": round(effective_consumed, 2),
        "tor_remaining_minutes": round(tor_remaining_minutes, 2),
        "pct_remaining": tor_remaining_pct if tor_budget > 0.0 else (0.0 if ceiling_breached or freeze_locked else 100.0),
        "tor_clock_started_utc": tor_clock_started_utc,
        "projected_expiry_utc": projected_expiry_utc,
        "projected_exhaustion_minutes": projected_exhaustion_minutes,
        "total_monitored_minutes": round(total_monitored_minutes, 2),
        "in_range_2_to_8_minutes": round(in_range_minutes, 2),
        "nominal_compliance_pct": nominal_compliance_pct,
        "freeze_locked": freeze_locked,
        "ceiling_breached": ceiling_breached,
        "agitation_locked": agitation_locked,
        "tamper_flag_count": tamper_flag_count,
        "usability_verdict": usability_verdict,
        "life_expectancy_status": life_expectancy_status,
        "warning_banner": warning_banner,
        "usp_mkt_c": round(usp_mkt_c, 2),
        "mkt_verdict": mkt_verdict,
        "engine_verdict": "SAFE" if usability_verdict in ("OPTIMAL_COLD_CHAIN", "TOR_BUDGET_ACTIVE") else "QUARANTINE",
        "mkt_falsely_passes_freeze": mkt_falsely_passes_freeze,
        "telemetry_1m": enriched,
        "highlighted_segments": segments,
    }


def evaluate_all_drugs_counterfactual(
    rows: list[dict[str, Any]],
    catalog_entries: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Run the exact same 1-minute telemetry stream across all biologic profiles side-by-side."""
    comparisons: list[dict[str, Any]] = []
    for drug in catalog_entries:
        res = evaluate_drug_timeline(rows, drug)
        comparisons.append(
            {
                "drug_id": res["drug_id"],
                "display_name": res["display_name"],
                "brand_ref": drug.get("brand_ref", ""),
                "tor_policy": res["tor_policy"],
                "tor_max_c": res["tor_max_c"],
                "tor_budget_minutes": res["tor_budget_minutes"],
                "tor_consumed_minutes": res["tor_consumed_minutes"],
                "tor_remaining_minutes": res["tor_remaining_minutes"],
                "pct_remaining": res["pct_remaining"],
                "freeze_locked": res["freeze_locked"],
                "ceiling_breached": res["ceiling_breached"],
                "agitation_locked": res["agitation_locked"],
                "usability_verdict": res["usability_verdict"],
                "life_expectancy_status": res["life_expectancy_status"],
                "engine_verdict": res["engine_verdict"],
                "warning_banner": res["warning_banner"],
                "segment_count": len(res["highlighted_segments"]),
            }
        )
    return comparisons
