"""Stage 1: Fixed-step RK4 2-node enthalpy/sol-air ODEs & 5-regime tamper classifier."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable

# Packaging thermal parameters (capacitance J/K, conductance W/K, PCM buffer)
PACKAGING_PARAMS: dict[str, dict[str, float]] = {
    "EPS_GEL": {
        "c_air": 12000.0,
        "c_core": 42000.0,
        "ua_wall": 2.4,
        "ua_pack": 3.5,
        "pcm_latent_j": 140000.0,
        "t_melt": 0.5,
        "eta": 0.72,
        "reefer_cooling_w": 0.0,
    },
    "VIP_PCM": {
        "c_air": 15000.0,
        "c_core": 85000.0,
        "ua_wall": 0.65,
        "ua_pack": 1.8,
        "pcm_latent_j": 650000.0,
        "t_melt": 4.5,
        "eta": 0.80,
        "reefer_cooling_w": 0.0,
    },
    "ACTIVE_REEFER": {
        "c_air": 35000.0,
        "c_core": 195000.0,
        "ua_wall": 4.2,
        "ua_pack": 5.0,
        "pcm_latent_j": 180000.0,
        "t_melt": 4.0,
        "eta": 0.50,
        "reefer_cooling_w": 320.0,
    },
}

# Dusty white 14-ft reefer roof parameters (45C + 950 W/m2 -> 66.38C roof sol-air)
SOLAR_ABSORPTIVITY = 0.45
OUTSIDE_CONVECTION_H = 20.0  # W / (m^2 * K)


@dataclass(frozen=True)
class PhysicsResult:
    """Output of Stage 1 grey-box physics and regime classification."""

    regime_class: str
    operating_mode: str  # ACTIVE_REEFER or PASSIVE_SHIPPER (for Mondrian ACI)
    t_sol_air_c: float
    rta_hours_mean: float
    rta_counterfactual_hours: float = 0.0
    physics_residual_c_hr: float = 0.0


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute great-circle distance in kilometers between two GPS points."""
    r_km = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)
    a = max(
        0.0,
        min(
            1.0,
            math.sin(d_phi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2,
        ),
    )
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
    if dt_hours >= (1.0 / 60.0) and (dist_km / dt_hours) < 2.0:
        return False
    return True


def compute_sol_air_temp(t_amb_c: float, solar_w_m2: float) -> float:
    """Compute active reefer roof sol-air temperature: T_amb + alpha * I_solar / h_o."""
    return t_amb_c + (SOLAR_ABSORPTIVITY * max(0.0, solar_w_m2)) / OUTSIDE_CONVECTION_H


def compute_van_cabin_temp(t_amb_c: float, solar_w_m2: float) -> float:
    """Compute non-AC parcel van cabin temperature: T_amb + 6C * (I_solar / 950)."""
    solar_gain = 6.0 * max(0.0, min(1.2, solar_w_m2 / 950.0))
    return t_amb_c + solar_gain


def classify_regime(
    air_temp: float,
    core_temp: float,
    fan_amps: float,
    door_open: int,
    light_exposed: int,
    packaging_tier: str = "ACTIVE_REEFER",
    vehicle_moving: bool = True,
    rear_temp: float | None = None,
    physics_residual_c_hr: float = 0.0,
) -> str:
    """
    Physical disambiguation & anti-tamper classifier across 6 operational regimes:
    1. COMPRESSOR_KILL: fan_amps < 0.1 while moving & door closed (active reefer)
    2. MECHANICAL_COP_FAULT: high draw (> 18 A) while door closed & residual > +2.5C/hr
    3. DOOR_OPEN_OPS: door_open == 1
    4. PROBE_GAMING: |air_temp - core_temp| > 8.0 or |rear_temp - air_temp| > 8.0 while sealed
    5. LIGHT_TAMPER: light_exposed == 1 & door_open == 0
    6. NOMINAL: normal operation
    7. SENSOR_FAULT: disconnected probe sentinel (<= -50C)
    """
    if (
        air_temp <= -50.0
        or core_temp <= -50.0
        or (rear_temp is not None and rear_temp <= -50.0)
    ):
        return "SENSOR_FAULT"

    if (
        packaging_tier == "ACTIVE_REEFER"
        and fan_amps < 0.1
        and vehicle_moving
        and door_open == 0
    ):
        return "COMPRESSOR_KILL"

    if (
        packaging_tier == "ACTIVE_REEFER"
        and fan_amps > 18.0
        and door_open == 0
        and physics_residual_c_hr > 2.5
    ):
        return "MECHANICAL_COP_FAULT"

    if door_open == 1:
        return "DOOR_OPEN_OPS"

    spatial_delta = abs(air_temp - core_temp)
    if rear_temp is not None:
        spatial_delta = max(spatial_delta, abs(rear_temp - air_temp))
    if spatial_delta > 8.0 and door_open == 0:
        return "PROBE_GAMING"

    if light_exposed == 1 and door_open == 0:
        return "LIGHT_TAMPER"

    return "NOMINAL"


def _rk4_step(
    y0: float,
    y1: float,
    rhs: Callable[[float, float], tuple[float, float]],
    dt: float,
) -> tuple[float, float]:
    """Advance a 2-state ODE by dt seconds using classical 4th-order Runge-Kutta."""
    k1a, k1b = rhs(y0, y1)
    k2a, k2b = rhs(y0 + 0.5 * dt * k1a, y1 + 0.5 * dt * k1b)
    k3a, k3b = rhs(y0 + 0.5 * dt * k2a, y1 + 0.5 * dt * k2b)
    k4a, k4b = rhs(y0 + dt * k3a, y1 + dt * k3b)
    return (
        y0 + (dt / 6.0) * (k1a + 2.0 * k2a + 2.0 * k3a + k4a),
        y1 + (dt / 6.0) * (k1b + 2.0 * k2b + 2.0 * k3b + k4b),
    )


def _reefer_derivatives(
    t_air: float,
    t_core: float,
    t_amb_c: float,
    t_sol_air: float,
    ua_wall: float,
    ua_pack: float,
    c_air: float,
    c_core: float,
    cooling_w: float,
    door_infiltration_w: float,
) -> tuple[float, float]:
    ua_roof = 0.35 * ua_wall
    ua_sides = 0.65 * ua_wall
    q_wall = ua_roof * (t_sol_air - t_air) + ua_sides * (t_amb_c - t_air)
    q_pack = ua_pack * (t_air - t_core)
    active_cool = cooling_w if t_air > 3.5 else 0.0
    q_net_air = q_wall - q_pack - active_cool + door_infiltration_w
    return q_net_air / c_air, q_pack / c_core


def _pcm_temperature(enthalpy_j: float, latent_j: float, t_melt: float, c_solid: float, c_liquid: float) -> float:
    if enthalpy_j < 0.0:
        return t_melt + enthalpy_j / c_solid
    if enthalpy_j <= latent_j:
        return t_melt
    return t_melt + (enthalpy_j - latent_j) / c_liquid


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
    Fixed-step RK4 integrator for two coupled thermal modes:
    - Mode 1 (Passive EPS/VIP): coolant enthalpy H & payload core T_pay forced by cabin air
    - Mode 2 (Active Reefer): box air T_air & pallet core T_core forced by roof sol-air
    """
    if core_temp >= 8.0:
        return 0.0

    params = PACKAGING_PARAMS.get(packaging_tier, PACKAGING_PARAMS["EPS_GEL"])
    ua_wall = params["ua_wall"] * max(0.5, delta_k_asset)
    ua_pack = params["ua_pack"]
    c_air = params["c_air"]
    c_core = params["c_core"]
    latent_j = params["pcm_latent_j"]
    door_infiltration_w = 180.0 if door_open == 1 else 0.0

    elapsed_sec = 0.0
    max_sec = max_horizon_hours * 3600.0

    if packaging_tier == "ACTIVE_REEFER":
        t_sol_air = compute_sol_air_temp(t_amb_c, solar_w_m2)
        cooling_w = params["reefer_cooling_w"] if (fan_amps >= 0.1 and door_open == 0) else 0.0
        t_air = air_temp
        t_core = core_temp

        def rhs_active(a: float, c: float) -> tuple[float, float]:
            return _reefer_derivatives(
                a, c, t_amb_c, t_sol_air, ua_wall, ua_pack, c_air, c_core, cooling_w, door_infiltration_w
            )

        while elapsed_sec < max_sec and t_core < 8.0:
            t_air, t_core = _rk4_step(t_air, t_core, rhs_active, dt_sec)
            elapsed_sec += dt_sec
        return round(elapsed_sec / 3600.0, 2)

    # Mode 1: Passive Shipper (coolant enthalpy H, payload temperature T_pay)
    t_van = compute_van_cabin_temp(t_amb_c, solar_w_m2)
    t_melt = params["t_melt"]
    eta = params["eta"]
    c_solid = c_air * 0.85
    c_liquid = c_air
    enthalpy = latent_j * 0.05  # Freshly conditioned onset
    t_pay = core_temp

    def rhs_passive(h: float, tp: float) -> tuple[float, float]:
        t_pcm = _pcm_temperature(h, latent_j, t_melt, c_solid, c_liquid)
        dh_dt = eta * ua_wall * (t_van - t_pcm) + ua_pack * (tp - t_pcm)
        dtp_dt = (
            (1.0 - eta) * ua_wall * (t_van - tp)
            - ua_pack * (tp - t_pcm)
            + door_infiltration_w
        ) / c_core
        return dh_dt, dtp_dt

    while elapsed_sec < max_sec and t_pay < 8.0:
        enthalpy, t_pay = _rk4_step(enthalpy, t_pay, rhs_passive, dt_sec)
        elapsed_sec += dt_sec

    return round(elapsed_sec / 3600.0, 2)


def compute_physics_residual(
    prev_air_temp: float | None,
    air_temp: float,
    dt_hours: float,
    core_temp: float,
    t_amb_c: float,
    solar_w_m2: float,
    fan_amps: float,
    door_open: int,
    packaging_tier: str = "ACTIVE_REEFER",
    delta_k_asset: float = 1.0,
) -> float:
    """Compute r(t) = (dT_air/dt)_obs - (dT_air/dt)_model in deg C/hour."""
    if prev_air_temp is None or dt_hours <= 0.0:
        return 0.0

    params = PACKAGING_PARAMS.get(packaging_tier, PACKAGING_PARAMS["EPS_GEL"])
    ua_wall = params["ua_wall"] * max(0.5, delta_k_asset)
    ua_pack = params["ua_pack"]
    t_boundary = (
        compute_sol_air_temp(t_amb_c, solar_w_m2)
        if packaging_tier == "ACTIVE_REEFER"
        else compute_van_cabin_temp(t_amb_c, solar_w_m2)
    )
    cooling_w = params["reefer_cooling_w"] if (packaging_tier == "ACTIVE_REEFER" and fan_amps >= 0.1 and door_open == 0) else 0.0
    door_w = 180.0 if door_open == 1 else 0.0

    d_air_per_sec, _ = _reefer_derivatives(
        prev_air_temp,
        core_temp,
        t_amb_c if packaging_tier == "ACTIVE_REEFER" else t_boundary,
        t_boundary,
        ua_wall,
        ua_pack,
        params["c_air"],
        params["c_core"],
        cooling_w,
        door_w,
    )
    d_obs_c_hr = (air_temp - prev_air_temp) / max(dt_hours, 1.0 / 120.0)
    d_model_c_hr = d_air_per_sec * 3600.0
    return round(d_obs_c_hr - d_model_c_hr, 2)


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
    rear_temp: float | None = None,
    prev_air_temp: float | None = None,
    dt_hours: float = 0.0,
) -> PhysicsResult:
    """Execute Stage 1 sol-air/cabin forcing, tamper classifier, RK4 ODE & counterfactual rescue RTA."""
    t_sol_air = (
        compute_sol_air_temp(t_amb_c, solar_w_m2)
        if packaging_tier == "ACTIVE_REEFER"
        else compute_van_cabin_temp(t_amb_c, solar_w_m2)
    )
    residual_c_hr = compute_physics_residual(
        prev_air_temp=prev_air_temp,
        air_temp=air_temp,
        dt_hours=dt_hours,
        core_temp=core_temp,
        t_amb_c=t_amb_c,
        solar_w_m2=solar_w_m2,
        fan_amps=fan_amps,
        door_open=door_open,
        packaging_tier=packaging_tier,
        delta_k_asset=delta_k_asset,
    )
    regime = classify_regime(
        air_temp=air_temp,
        core_temp=core_temp,
        fan_amps=fan_amps,
        door_open=door_open,
        light_exposed=light_exposed,
        packaging_tier=packaging_tier,
        vehicle_moving=vehicle_moving,
        rear_temp=rear_temp,
        physics_residual_c_hr=residual_c_hr,
    )
    operating_mode = (
        "ACTIVE_REEFER"
        if (packaging_tier == "ACTIVE_REEFER" and fan_amps >= 0.1)
        else "PASSIVE_SHIPPER"
    )
    rta_mean = solve_rta_two_node_ode(
        air_temp=air_temp,
        core_temp=core_temp,
        t_amb_c=t_amb_c,
        solar_w_m2=solar_w_m2,
        fan_amps=fan_amps,
        door_open=door_open,
        packaging_tier=packaging_tier,
        delta_k_asset=delta_k_asset,
    )
    if operating_mode == "ACTIVE_REEFER":
        rta_counterfactual = solve_rta_two_node_ode(
            air_temp=air_temp,
            core_temp=core_temp,
            t_amb_c=t_amb_c,
            solar_w_m2=solar_w_m2,
            fan_amps=0.0,
            door_open=0,
            packaging_tier="ACTIVE_REEFER",
            delta_k_asset=delta_k_asset,
        )
    else:
        rta_counterfactual = rta_mean

    return PhysicsResult(
        regime_class=regime,
        operating_mode=operating_mode,
        t_sol_air_c=round(t_sol_air, 2),
        rta_hours_mean=rta_mean,
        rta_counterfactual_hours=rta_counterfactual,
        physics_residual_c_hr=residual_c_hr,
    )
