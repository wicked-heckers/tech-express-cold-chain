"""Stage 1: 2-node enthalpy/sol-air ODE & 5-regime tamper classifier."""

from __future__ import annotations

import math
from dataclasses import dataclass

# Packaging thermal parameters (capacitance J/K, conductance W/K, PCM buffer)
PACKAGING_PARAMS: dict[str, dict[str, float]] = {
    "EPS_GEL": {
        "c_air": 12000.0,
        "c_core": 42000.0,
        "ua_wall": 2.4,
        "ua_pack": 3.5,
        "pcm_latent_j": 140000.0,
        "reefer_cooling_w": 0.0,
    },
    "VIP_PCM": {
        "c_air": 15000.0,
        "c_core": 85000.0,
        "ua_wall": 0.65,
        "ua_pack": 1.8,
        "pcm_latent_j": 650000.0,
        "reefer_cooling_w": 0.0,
    },
    "ACTIVE_REEFER": {
        "c_air": 35000.0,
        "c_core": 95000.0,
        "ua_wall": 4.2,
        "ua_pack": 5.0,
        "pcm_latent_j": 180000.0,
        "reefer_cooling_w": 320.0,
    },
}

# Context-doc packaging aliases
PACKAGING_ALIASES: dict[str, str] = {
    "EPS_STANDARD": "EPS_GEL",
    "VIP_INSULATED": "VIP_PCM",
}


def normalize_packaging_tier(packaging_tier: str) -> str:
    """Normalize hardware/context packaging aliases to canonical internal tier names."""
    cleaned = packaging_tier.strip().upper()
    return PACKAGING_ALIASES.get(cleaned, cleaned)


SOLAR_ABSORPTIVITY = 0.65
OUTSIDE_CONVECTION_H = 22.0  # W / (m^2 * K)


@dataclass(frozen=True)
class PhysicsResult:
    """Output of Stage 1 grey-box physics and regime classification."""

    regime_class: str
    operating_mode: str  # ACTIVE_REEFER or PASSIVE_SHIPPER (for Mondrian ACI)
    t_sol_air_c: float
    rta_hours_mean: float
    rta_minutes: float = 0.0
    urgency_level: str = "NOMINAL"
    projected_trajectory: tuple[dict[str, float], ...] = ()


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute great-circle distance in kilometers between two GPS points."""
    r_km = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)
    a = math.sin(d_phi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2
    return 2.0 * r_km * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def estimate_vehicle_moving(
    prev_lat: float | None,
    prev_lon: float | None,
    lat: float,
    lon: float,
    dt_hours: float,
    default_moving: bool = True,
) -> bool:
    """Infer whether vehicle is moving (> 2 km/h) from consecutive GPS coordinates."""
    if prev_lat is None or prev_lon is None or dt_hours <= 0.0:
        return default_moving
    dist_km = haversine_km(prev_lat, prev_lon, lat, lon)
    # If GPS jitter/stationary (< 2 km/h) over >= 60s window, treat as parked
    if dt_hours >= (1.0 / 60.0) and (dist_km / dt_hours) < 2.0:
        return False
    return True


def compute_sol_air_temp(t_amb_c: float, solar_w_m2: float) -> float:
    """Compute roof sol-air temperature: T_amb + alpha * I_solar / h_o."""
    return t_amb_c + (SOLAR_ABSORPTIVITY * solar_w_m2) / OUTSIDE_CONVECTION_H


def classify_regime(
    air_temp: float,
    core_temp: float,
    fan_amps: float,
    door_open: int,
    light_exposed: int,
    packaging_tier: str = "ACTIVE_REEFER",
    vehicle_moving: bool = True,
    door_open_duration_s: float | None = None,
) -> str:
    """
    Multi-sensor physical disambiguation & tamper classifier:
    1. COMPRESSOR_KILL: fan_amps < 0.1 (or < 0.08A) while moving & door closed (active reefer)
    2. BENIGN_INSPECTION_SUPPRESSED: brief door_open (< 120s) with air > 8C while core in [2, 8]C
    3. DOOR_OPEN_OPS: door_open == 1
    4. PROBE_GAMING: |air_temp - core_temp| > 12.0 & door_open == 0 & light_exposed == 0
    5. LIGHT_TAMPER: light_exposed == 1 & door_open == 0 (catches reed bypass / pry)
    6. NOMINAL: normal operation
    """
    canon_tier = normalize_packaging_tier(packaging_tier)
    if (
        canon_tier == "ACTIVE_REEFER"
        and fan_amps < 0.1
        and vehicle_moving
        and door_open == 0
    ):
        return "COMPRESSOR_KILL"

    if door_open == 1:
        if (
            door_open_duration_s is not None
            and door_open_duration_s < 120.0
            and air_temp > 8.0
            and 2.0 <= core_temp <= 8.0
        ):
            return "BENIGN_INSPECTION_SUPPRESSED"
        return "DOOR_OPEN_OPS"

    if abs(air_temp - core_temp) > 12.0 and door_open == 0 and light_exposed == 0:
        return "PROBE_GAMING"

    if light_exposed == 1 and door_open == 0:
        return "LIGHT_TAMPER"

    return "NOMINAL"


def calibrate_thermal_conductance(
    prev_air: float,
    prev_core: float,
    cur_air: float,
    cur_core: float,
    dt_sec: float,
    packaging_tier: str = "ACTIVE_REEFER",
    current_scale: float = 1.0,
    ema_alpha: float = 0.15,
) -> float:
    """
    Online bounded exponential-smoothing calibration of effective wall/vial thermal
    conductance multiplier from live (air_temp, core_temp) deltas.
    """
    if dt_sec <= 0.0:
        return round(max(0.6, min(1.6, current_scale)), 4)

    canon_tier = normalize_packaging_tier(packaging_tier)
    params = PACKAGING_PARAMS.get(canon_tier, PACKAGING_PARAMS["EPS_GEL"])
    avg_air = 0.5 * (prev_air + cur_air)
    avg_core = 0.5 * (prev_core + cur_core)
    expected_dcore = (params["ua_pack"] * (avg_air - avg_core) / params["c_core"]) * dt_sec
    observed_dcore = cur_core - prev_core

    if abs(expected_dcore) < 1e-4:
        return round(max(0.6, min(1.6, current_scale)), 4)

    ratio = max(0.6, min(1.6, observed_dcore / expected_dcore))
    updated = (1.0 - ema_alpha) * current_scale + ema_alpha * ratio
    return round(max(0.6, min(1.6, updated)), 4)


def _rta_urgency_level(core_temp: float, rta_minutes: float) -> str:
    """Map core temperature and RTA minutes to operational urgency level."""
    if core_temp >= 8.0:
        return "EXCURSION"
    if rta_minutes < 30.0:
        return "CRITICAL"
    if rta_minutes < 180.0:
        return "ELEVATED"
    return "NOMINAL"


def project_rta_trajectory(
    air_temp: float,
    core_temp: float,
    t_amb_c: float,
    solar_w_m2: float,
    fan_amps: float,
    door_open: int,
    packaging_tier: str = "ACTIVE_REEFER",
    delta_k_asset: float = 1.0,
    max_horizon_hours: float = 96.0,
    dt_sec: float = 60.0,
    sample_interval_min: int = 10,
) -> tuple[float, float, str, tuple[dict[str, float], ...]]:
    """
    Integrate 2-node (air + payload core with PCM enthalpy buffer) ODE forward
    until core_temp >= 8.0C.
    Returns (rta_hours_mean, rta_minutes, urgency_level, projected_trajectory).
    """
    if core_temp >= 8.0:
        traj = ({"t_min": 0.0, "core_temp_c": round(core_temp, 2), "air_temp_c": round(air_temp, 2)},)
        return 0.0, 0.0, "EXCURSION", traj

    canon_tier = normalize_packaging_tier(packaging_tier)
    params = PACKAGING_PARAMS.get(canon_tier, PACKAGING_PARAMS["EPS_GEL"])
    t_sol_air = compute_sol_air_temp(t_amb_c, solar_w_m2)

    ua_wall = params["ua_wall"] * max(0.5, delta_k_asset)
    ua_pack = params["ua_pack"]
    c_air = params["c_air"]
    c_core = params["c_core"]
    pcm_remaining = params["pcm_latent_j"]

    cooling_w = (
        params["reefer_cooling_w"]
        if (canon_tier == "ACTIVE_REEFER" and fan_amps >= 0.1 and door_open == 0)
        else 0.0
    )
    door_infiltration_w = 180.0 if door_open == 1 else 0.0

    t_air = air_temp
    t_core = core_temp
    elapsed_sec = 0.0
    max_sec = max_horizon_hours * 3600.0
    sample_step_sec = max(dt_sec, float(sample_interval_min) * 60.0)
    next_sample_sec = 0.0
    trajectory: list[dict[str, float]] = []

    while elapsed_sec < max_sec and t_core < 8.0:
        if elapsed_sec >= next_sample_sec and len(trajectory) < 120:
            trajectory.append(
                {
                    "t_min": round(elapsed_sec / 60.0, 1),
                    "core_temp_c": round(t_core, 2),
                    "air_temp_c": round(t_air, 2),
                }
            )
            next_sample_sec += sample_step_sec

        q_wall = ua_wall * (t_sol_air - t_air)
        q_pack = ua_pack * (t_air - t_core)
        q_net_air = q_wall - q_pack - cooling_w + door_infiltration_w

        # Thermostat cut-off prevents active reefer from over-freezing below 3.5C
        if cooling_w > 0.0 and t_air <= 3.5:
            q_net_air = q_wall - q_pack + door_infiltration_w

        t_air += (q_net_air / c_air) * dt_sec

        # PCM latent heat buffer absorbs incoming heat in its 1.5-6.5C phase-change window
        if q_pack > 0.0 and pcm_remaining > 0.0 and 1.5 <= t_core <= 6.5:
            absorbed = min(pcm_remaining, q_pack * dt_sec * 0.75)
            pcm_remaining -= absorbed
            effective_q_core = q_pack - (absorbed / dt_sec)
        else:
            effective_q_core = q_pack

        t_core += (effective_q_core / c_core) * dt_sec
        elapsed_sec += dt_sec

    trajectory.append(
        {
            "t_min": round(elapsed_sec / 60.0, 1),
            "core_temp_c": round(t_core, 2),
            "air_temp_c": round(t_air, 2),
        }
    )
    rta_hours = round(elapsed_sec / 3600.0, 2)
    rta_minutes = round(elapsed_sec / 60.0, 1)
    urgency = _rta_urgency_level(core_temp, rta_minutes)
    return rta_hours, rta_minutes, urgency, tuple(trajectory)


def solve_rta_two_node_ode(
    air_temp: float,
    core_temp: float,
    t_amb_c: float,
    solar_w_m2: float,
    fan_amps: float,
    door_open: int,
    packaging_tier: str = "ACTIVE_REEFER",
    delta_k_asset: float = 1.0,
    max_horizon_hours: float = 96.0,
    dt_sec: float = 60.0,
) -> float:
    """
    Integrate 2-node (air + payload core with PCM enthalpy buffer) ODE forward
    until core_temp >= 8.0C to estimate Remaining Time to Excursion (rta_hours_mean).
    """
    rta_hours, _, _, _ = project_rta_trajectory(
        air_temp=air_temp,
        core_temp=core_temp,
        t_amb_c=t_amb_c,
        solar_w_m2=solar_w_m2,
        fan_amps=fan_amps,
        door_open=door_open,
        packaging_tier=packaging_tier,
        delta_k_asset=delta_k_asset,
        max_horizon_hours=max_horizon_hours,
        dt_sec=dt_sec,
    )
    return rta_hours


def run_stage1_physics(
    air_temp: float,
    core_temp: float,
    fan_amps: float,
    door_open: int,
    light_exposed: int,
    t_amb_c: float = 38.0,
    solar_w_m2: float = 750.0,
    packaging_tier: str = "ACTIVE_REEFER",
    delta_k_asset: float = 1.0,
    vehicle_moving: bool = True,
    door_open_duration_s: float | None = None,
) -> PhysicsResult:
    """Execute Stage 1 sol-air, multi-regime classifier, and 2-node ODE solver."""
    canon_tier = normalize_packaging_tier(packaging_tier)
    t_sol_air = compute_sol_air_temp(t_amb_c, solar_w_m2)
    regime = classify_regime(
        air_temp=air_temp,
        core_temp=core_temp,
        fan_amps=fan_amps,
        door_open=door_open,
        light_exposed=light_exposed,
        packaging_tier=canon_tier,
        vehicle_moving=vehicle_moving,
        door_open_duration_s=door_open_duration_s,
    )
    operating_mode = (
        "ACTIVE_REEFER"
        if (canon_tier == "ACTIVE_REEFER" and fan_amps >= 0.1)
        else "PASSIVE_SHIPPER"
    )
    rta_mean, rta_minutes, urgency_level, trajectory = project_rta_trajectory(
        air_temp=air_temp,
        core_temp=core_temp,
        t_amb_c=t_amb_c,
        solar_w_m2=solar_w_m2,
        fan_amps=fan_amps,
        door_open=door_open,
        packaging_tier=canon_tier,
        delta_k_asset=delta_k_asset,
    )
    return PhysicsResult(
        regime_class=regime,
        operating_mode=operating_mode,
        t_sol_air_c=round(t_sol_air, 2),
        rta_hours_mean=rta_mean,
        rta_minutes=rta_minutes,
        urgency_level=urgency_level,
        projected_trajectory=trajectory,
    )
