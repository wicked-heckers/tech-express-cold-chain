"""Stage 4: Molecule TOR state machine, USP <1079.2> MKT trap, LSFO & multilingual alerts."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

from physics_rta import haversine_km

# USP <1079.2> Mean Kinetic Temperature constants
DELTA_H_J_PER_MOL = 83144.0  # 83.144 kJ/mol
GAS_CONSTANT_J_PER_MOL_K = 8.3144626
KELVIN_OFFSET = 273.15

# GDP-Licensed Rescue Hubs along NH-16 (Cuttack - Bhubaneswar)
GDP_RESCUE_HUBS = [
    {
        "name": "Cuttack Manguli GDP Pharma CFA Hub",
        "lat": 20.5140,
        "lon": 85.9180,
        "license": "CDSCO-OD-GDP-2025-014",
        "hospital_target": "AHPGIC Cuttack",
    },
    {
        "name": "Bhubaneswar Mancheswar GDP Biologics Depot",
        "lat": 20.2961,
        "lon": 85.8545,
        "license": "CDSCO-OD-GDP-2025-029",
        "hospital_target": "AIIMS Bhubaneswar",
    },
]

BLACKLIST_NOTE = (
    "BLACKLISTED: Do NOT divert to agricultural/potato cold stores "
    "(non-GDP, 0-4C unregulated humidity, freeze-denaturation risk)."
)


@dataclass(frozen=True)
class MoleculeProfile:
    """Stability and Time-Out-of-Refrigeration (TOR) profile for a biologic."""

    name: str
    min_temp_c: float
    max_temp_c: float
    freeze_limit_c: float
    max_tor_temp_c: float
    tor_budget_min: float


MOLECULE_PROFILES: dict[str, MoleculeProfile] = {
    "Trastuzumab": MoleculeProfile(
        name="Trastuzumab",
        min_temp_c=2.0,
        max_temp_c=8.0,
        freeze_limit_c=0.0,
        max_tor_temp_c=25.0,
        tor_budget_min=1440.0,  # 24 hours at <= 25C
    ),
    "Adalimumab": MoleculeProfile(
        name="Adalimumab",
        min_temp_c=2.0,
        max_temp_c=8.0,
        freeze_limit_c=0.0,
        max_tor_temp_c=25.0,
        tor_budget_min=20160.0,  # 14 days at <= 25C
    ),
    "Insulin Glargine": MoleculeProfile(
        name="Insulin Glargine",
        min_temp_c=2.0,
        max_temp_c=8.0,
        freeze_limit_c=0.0,
        max_tor_temp_c=30.0,
        tor_budget_min=40320.0,  # 28 days at <= 30C
    ),
    "Bevacizumab": MoleculeProfile(
        name="Bevacizumab",
        min_temp_c=2.0,
        max_temp_c=8.0,
        freeze_limit_c=0.0,
        max_tor_temp_c=25.0,
        tor_budget_min=2880.0,  # 48 hours at <= 25C
    ),
    "Rituximab": MoleculeProfile(
        name="Rituximab",
        min_temp_c=2.0,
        max_temp_c=8.0,
        freeze_limit_c=0.0,
        max_tor_temp_c=25.0,
        tor_budget_min=4320.0,  # 72 hours at <= 25C
    ),
    "Pegfilgrastim": MoleculeProfile(
        name="Pegfilgrastim",
        min_temp_c=2.0,
        max_temp_c=8.0,
        freeze_limit_c=0.0,
        max_tor_temp_c=25.0,
        tor_budget_min=4320.0,  # 72 hours at <= 25C
    ),
    "Epoetin Alfa": MoleculeProfile(
        name="Epoetin Alfa",
        min_temp_c=2.0,
        max_temp_c=8.0,
        freeze_limit_c=0.0,
        max_tor_temp_c=25.0,
        tor_budget_min=4320.0,  # 72 hours at <= 25C
    ),
    "Public UIP Vaccines": MoleculeProfile(
        name="Public UIP Vaccines",
        min_temp_c=2.0,
        max_temp_c=8.0,
        freeze_limit_c=-0.5,
        max_tor_temp_c=25.0,
        tor_budget_min=2880.0,  # 48 hours VVM envelope
    ),
}

_MOLECULE_ALIASES: dict[str, str] = {
    "adalimumab": "Adalimumab",
    "trastuzumab": "Trastuzumab",
    "rituximab": "Rituximab",
    "pegfilgrastim": "Pegfilgrastim",
    "bevacizumab": "Bevacizumab",
    "insulin glargine": "Insulin Glargine",
    "insulin_glargine": "Insulin Glargine",
    "epoetin alfa": "Epoetin Alfa",
    "epoetin alfa (epo)": "Epoetin Alfa",
    "epo": "Epoetin Alfa",
    "public uip vaccines": "Public UIP Vaccines",
    "uip_vaccine": "Public UIP Vaccines",
}


def get_molecule_profile(drug_name: str) -> MoleculeProfile:
    """Return profile for a drug name (case-insensitive); fail closed on unknown biologics."""
    cleaned = drug_name.strip().lower()
    canonical = _MOLECULE_ALIASES.get(cleaned)
    if canonical and canonical in MOLECULE_PROFILES:
        return MOLECULE_PROFILES[canonical]
    for key, profile in MOLECULE_PROFILES.items():
        if key.lower() == cleaned:
            return profile
    raise ValueError(f"Unknown biologic '{drug_name}'. Supported: {sorted(MOLECULE_PROFILES)}")


def compute_time_weighted_mkt(readings: list[tuple[float, float]]) -> float:
    """Compute time-weighted USP <1079.2> Arrhenius Mean Kinetic Temperature in Celsius."""
    if not readings:
        return 5.0
    ea_over_r = DELTA_H_J_PER_MOL / GAS_CONSTANT_J_PER_MOL_K
    weighted_sum = 0.0
    total_weight = 0.0
    for temp_c, weight in readings:
        kelvin = temp_c + KELVIN_OFFSET
        if kelvin <= 0.0:
            raise ValueError(f"Temperature {temp_c}C is at or below absolute zero.")
        w = max(0.01, float(weight))
        weighted_sum += w * math.exp(-ea_over_r / kelvin)
        total_weight += w
    mean_exp = weighted_sum / total_weight
    mkt_kelvin = ea_over_r / (-math.log(mean_exp))
    return round(mkt_kelvin - KELVIN_OFFSET, 2)


def compute_usp_mkt(temps_c: list[float]) -> float:
    """Compute USP <1079.2> Arrhenius Mean Kinetic Temperature for equally spaced readings."""
    return compute_time_weighted_mkt([(t, 1.0) for t in temps_c])


def nearest_gdp_hub(lat: float, lon: float) -> dict[str, Any]:
    """Return nearest GDP-licensed CFA rescue hub using great-circle Haversine distance."""
    return min(
        GDP_RESCUE_HUBS,
        key=lambda h: haversine_km(lat, lon, float(h["lat"]), float(h["lon"])),
    )


def build_multilingual_alert(
    alert_type: str,
    batch_id: str,
    drug_name: str,
    core_temp: float,
    air_temp: float,
    tor_remaining_min: float,
    rta_hours_low: float,
    lat: float,
    lon: float,
    shap_reason: str,
) -> dict[str, str]:
    """Generate localized English, Odia, and Hindi alerts with GDP rescue guidance."""
    hub = nearest_gdp_hub(lat, lon)

    if alert_type == "SENSOR_FAULT":
        return {
            "alert_type": alert_type,
            "message_en": (
                f"SENSOR FAULT [{batch_id}]: Probe disconnected or out-of-range "
                f"(core={core_temp:.1f}C, air={air_temp:.1f}C). Batch locked on "
                f"QUARANTINE_LOCKOUT pending physical probe & cargo inspection."
            ),
            "message_od": (
                f"ସେନ୍ସର ତ୍ରୁଟି [{batch_id}]: ପ୍ରୋବ୍ ବିଚ୍ଛିନ୍ନ ହୋଇଛି ({core_temp:.1f}C)। "
                f"ଯାଞ୍ଚ ନହେବା ପର୍ଯ୍ୟନ୍ତ ବ୍ୟାଚ୍ QUARANTINED ରହିଛି।"
            ),
            "message_hi": (
                f"सेंसर खराबी [{batch_id}]: प्रोब डिस्कनेक्ट या सीमा से बाहर ({core_temp:.1f}C)। "
                f"भौतिक जांच तक बैच QUARANTINED है।"
            ),
            "shap_reason": shap_reason,
        }

    if alert_type == "HARD_FREEZE_LOCKOUT":
        return {
            "alert_type": alert_type,
            "message_en": (
                f"CRITICAL LOCKOUT [{batch_id}]: {drug_name} core temp dropped to "
                f"{core_temp:.1f}C (sub-zero freeze). Batch permanently QUARANTINED per "
                f"CDSCO Schedule M. Do NOT administer."
            ),
            "message_od": (
                f"ଗୁରୁତର ସତର୍କତା [{batch_id}]: {drug_name} ତାପମାତ୍ରା {core_temp:.1f}C କୁ ଖସିଛି "
                f"(ବରଫ ଜମିବା ବିପଦ)। ବ୍ୟାଚ୍ ସ୍ଥାୟୀ ଭାବରେ QUARANTINED ହୋଇଛି। ବ୍ୟବହାର କରନ୍ତୁ ନାହିଁ।"
            ),
            "message_hi": (
                f"गंभीर लॉकआउट [{batch_id}]: {drug_name} का कोर तापमान {core_temp:.1f}C "
                f"(शून्य से नीचे) गिर गया। बैच स्थायी रूप से QUARANTINED है। उपयोग न करें।"
            ),
            "shap_reason": shap_reason,
        }

    if alert_type == "TOR_EXHAUSTED_LOCKOUT":
        return {
            "alert_type": alert_type,
            "message_en": (
                f"TOR EXHAUSTED [{batch_id}]: {drug_name} exceeded thermal budget "
                f"(core {core_temp:.1f}C, TOR left {tor_remaining_min:.1f} min). "
                f"Batch QUARANTINED."
            ),
            "message_od": (
                f"TOR ସୀମା ଶେଷ [{batch_id}]: {drug_name} ତାପମାତ୍ରା ସୀମା ଅତିକ୍ରମ କରିଛି "
                f"(କୋର୍ {core_temp:.1f}C)। ବ୍ୟାଚ୍ QUARANTINED ହୋଇଛି।"
            ),
            "message_hi": (
                f"TOR बजट समाप्त [{batch_id}]: {drug_name} की थर्मल सीमा समाप्त हो गई "
                f"(कोर {core_temp:.1f}C)। बैच QUARANTINED है।"
            ),
            "shap_reason": shap_reason,
        }

    if alert_type == "COMPRESSOR_KILL":
        return {
            "alert_type": alert_type,
            "message_en": (
                f"TAMPER ALERT [{batch_id}]: Reefer fan/compressor shut off "
                f"(0A draw) while door closed. Restart cooling immediately or divert to "
                f"{hub['name']} ({hub['lat']}, {hub['lon']}). {BLACKLIST_NOTE}"
            ),
            "message_od": (
                f"ଚେତାବନୀ [{batch_id}]: କବାଟ ବନ୍ଦ ଥିବାବେଳେ ରିଫର୍ ଫ୍ୟାନ୍ ବନ୍ଦ ଅଛି (0A)। "
                f"ତୁରନ୍ତ କୁଲିଂ ଚାଲୁ କରନ୍ତୁ କିମ୍ବା {hub['name']} କୁ ନିଅନ୍ତୁ। ଆଳୁ କୋଲ୍ଡ ଷ୍ଟୋରକୁ ନିଅନ୍ତୁ ନାହିଁ।"
            ),
            "message_hi": (
                f"छेड़छाड़ अलर्ट [{batch_id}]: दरवाज़ा बंद होने पर भी रीफ़र फैन बंद है (0A)। "
                f"तुरंत कूलिंग चालू करें या {hub['name']} पर जाएं। आलू कोल्ड स्टोर में न ले जाएं।"
            ),
            "shap_reason": shap_reason,
        }

    if alert_type == "PROBE_GAMING":
        return {
            "alert_type": alert_type,
            "message_en": (
                f"SENSOR TAMPER [{batch_id}]: Air-to-core delta > 8C while sealed "
                f"(Air {air_temp:.1f}C vs Core {core_temp:.1f}C). Inspect probe placement."
            ),
            "message_od": (
                f"ସେନ୍ସର ସତର୍କତା [{batch_id}]: ଏୟାର ଓ କୋର୍ ତାପମାତ୍ରାରେ 8C ରୁ ଅଧିକ ପାର୍ଥକ୍ୟ "
                f"({air_temp:.1f}C / {core_temp:.1f}C)। ପ୍ରୋବ୍ ଯାଞ୍ଚ କରନ୍ତୁ।"
            ),
            "message_hi": (
                f"सेंसर छेड़छाड़ [{batch_id}]: एयर और कोर तापमान में 8C से अधिक अंतर "
                f"({air_temp:.1f}C / {core_temp:.1f}C)। प्रोब की जांच करें।"
            ),
            "shap_reason": shap_reason,
        }

    if alert_type == "DOOR_OPEN_OPS":
        return {
            "alert_type": alert_type,
            "message_en": (
                f"OPERATIONAL NUDGE [{batch_id}]: Door open & air {air_temp:.1f}C, "
                f"core safe at {core_temp:.1f}C. Close door within 90s to protect RTA."
            ),
            "message_od": (
                f"ସୂଚନା [{batch_id}]: କବାଟ ଖୋଲା ଅଛି (ବାୟୁ {air_temp:.1f}C, କୋର୍ {core_temp:.1f}C ସୁରକ୍ଷିତ)। "
                f"ଦୟାକରି ୯୦ ସେକେଣ୍ଡ ମଧ୍ୟରେ କବାଟ ବନ୍ଦ କରନ୍ତୁ।"
            ),
            "message_hi": (
                f"परिचालन सूचना [{batch_id}]: दरवाज़ा खुला है (हवा {air_temp:.1f}C, कोर {core_temp:.1f}C सुरक्षित)। "
                f"कृपया 90 सेकंड में दरवाज़ा बंद करें।"
            ),
            "shap_reason": shap_reason,
        }

    if alert_type == "LIGHT_TAMPER":
        return {
            "alert_type": alert_type,
            "message_en": (
                f"TAMPER ALERT [{batch_id}]: Light exposure detected inside sealed container "
                f"(door_open=0, core {core_temp:.1f}C). Inspect tamper seal."
            ),
            "message_od": (
                f"ଟ୍ୟାମ୍ପର୍ ସତର୍କତା [{batch_id}]: ବନ୍ଦ ବାକ୍ସ ଭିତରେ ଆଲୋକ ଚିହ୍ନଟ ହୋଇଛି "
                f"(କୋର୍ {core_temp:.1f}C)। ସିଲ୍ ଯାଞ୍ଚ କରନ୍ତୁ।"
            ),
            "message_hi": (
                f"छेड़छाड़ अलर्ट [{batch_id}]: बंद कंटेनर के अंदर रोशनी पाई गई "
                f"(कोर {core_temp:.1f}C)। सील की जांच करें।"
            ),
            "shap_reason": shap_reason,
        }

    # TOR_EXCURSION_ACTIVE or LOW_RTA_RESCUE
    return {
        "alert_type": alert_type,
        "message_en": (
            f"QA / LSFO ALERT [{batch_id}]: {drug_name} core {core_temp:.1f}C, "
            f"RTA_low {rta_hours_low:.1f}h, TOR left {tor_remaining_min:.0f}m. "
            f"Prioritize {hub['hospital_target']} or divert to {hub['name']} "
            f"({hub['lat']}, {hub['lon']}). {BLACKLIST_NOTE}"
        ),
        "message_od": (
            f"QA ସତର୍କତା [{batch_id}]: {drug_name} କୋର୍ {core_temp:.1f}C, "
            f"ବଳକା ସମୟ {rta_hours_low:.1f} ଘଣ୍ଟା। {hub['hospital_target']} କୁ ପ୍ରାଥମିକତା ଦିଅନ୍ତୁ "
            f"କିମ୍ବା {hub['name']} କୁ ନିଅନ୍ତୁ। ଆଳୁ କୋଲ୍ଡ ଷ୍ଟୋର ନିଷିଦ୍ଧ।"
            ),
        "message_hi": (
            f"QA अलर्ट [{batch_id}]: {drug_name} कोर {core_temp:.1f}C, "
            f"शेष सुरक्षा समय {rta_hours_low:.1f} घंटे। {hub['hospital_target']} को प्राथमिकता दें "
            f"या {hub['name']} ले जाएं। आलू कोल्ड स्टोर वर्जित है।"
        ),
        "shap_reason": shap_reason,
    }


def evaluate_batch_state(
    batch_id: str,
    drug_name: str,
    packaging_tier: str,
    core_temp: float,
    air_temp: float,
    regime_class: str,
    rta_hours_mean: float,
    rta_hours_low: float,
    rolling_mkt_c: float,
    prev_state: dict[str, Any] | None,
    dt_min: float = 0.05,
    lat: float = 20.4625,
    lon: float = 85.8830,
    shap_reason: str = "physics_ode_nominal",
) -> tuple[dict[str, Any], list[dict[str, str]], list[str]]:
    """
    Evaluate molecule TOR state machine, hard-freeze lockout, and Dynamic LSFO.
    Returns (new_batch_status, alerts_to_create, alert_types_to_resolve).
    """
    if not (math.isfinite(core_temp) and math.isfinite(air_temp)):
        raise ValueError("core_temp and air_temp must be finite numbers (not NaN/Inf).")

    profile = get_molecule_profile(drug_name)
    prev_status = prev_state["status"] if prev_state else "SAFE"
    prev_tor = float(prev_state["tor_remaining_min"]) if prev_state else profile.tor_budget_min
    prev_lane = prev_state["release_lane"] if prev_state else "ZERO_TOUCH"

    tor_remaining = prev_tor
    alerts_to_create: list[dict[str, str]] = []
    alerts_to_resolve: list[str] = []

    # Permanent lockout check: once QUARANTINED, never auto-recover
    already_locked = prev_status == "QUARANTINED" or prev_lane == "QUARANTINE_LOCKOUT"

    sensor_fault = core_temp <= -50.0 or air_temp <= -50.0
    if sensor_fault or core_temp < profile.freeze_limit_c or (already_locked and prev_lane == "QUARANTINE_LOCKOUT"):
        status = "QUARANTINED"
        release_lane = "QUARANTINE_LOCKOUT"
        lsfo_priority = "HOLD_QUARANTINE"
        if sensor_fault:
            alerts_to_resolve.append("TOR_EXCURSION_ACTIVE")
            alerts_to_resolve.append("LOW_RTA_RESCUE")
            alerts_to_create.append(
                build_multilingual_alert(
                    "SENSOR_FAULT",
                    batch_id,
                    profile.name,
                    core_temp,
                    air_temp,
                    tor_remaining,
                    rta_hours_low,
                    lat,
                    lon,
                    f"probe_disconnected_fault core={core_temp:.1f}C air={air_temp:.1f}C",
                )
            )
        elif core_temp < profile.freeze_limit_c:
            alerts_to_resolve.append("TOR_EXCURSION_ACTIVE")
            alerts_to_resolve.append("LOW_RTA_RESCUE")
            alerts_to_create.append(
                build_multilingual_alert(
                    "HARD_FREEZE_LOCKOUT",
                    batch_id,
                    profile.name,
                    core_temp,
                    air_temp,
                    tor_remaining,
                    rta_hours_low,
                    lat,
                    lon,
                    f"core_temp={core_temp:.2f}C < {profile.freeze_limit_c}C (MKT={rolling_mkt_c:.2f}C)",
                )
            )
        else:
            alerts_to_resolve.extend(["TOR_EXCURSION_ACTIVE", "LOW_RTA_RESCUE"])
    else:
        # Check TOR excursion (core_temp > 8.0C)
        if core_temp > profile.max_temp_c:
            tor_remaining = max(0.0, tor_remaining - max(dt_min, 0.05))
            if core_temp > profile.max_tor_temp_c or tor_remaining <= 0.0:
                status = "QUARANTINED"
                release_lane = "QUARANTINE_LOCKOUT"
                lsfo_priority = "HOLD_QUARANTINE"
                alerts_to_resolve.extend(["TOR_EXCURSION_ACTIVE", "LOW_RTA_RESCUE"])
                alerts_to_create.append(
                    build_multilingual_alert(
                        "TOR_EXHAUSTED_LOCKOUT",
                        batch_id,
                        profile.name,
                        core_temp,
                        air_temp,
                        tor_remaining,
                        rta_hours_low,
                        lat,
                        lon,
                        shap_reason,
                    )
                )
            else:
                # Compliant stressed lot: stays SAFE under human QA review & Dynamic LSFO
                status = "SAFE" if rta_hours_low >= 6.0 else "WARNING"
                release_lane = "HUMAN_QA_HOLD"
                lsfo_priority = "HIGH_TURNOVER_URBAN"
                alerts_to_resolve.append("LOW_RTA_RESCUE")
                alerts_to_create.append(
                    build_multilingual_alert(
                        "TOR_EXCURSION_ACTIVE",
                        batch_id,
                        profile.name,
                        core_temp,
                        air_temp,
                        tor_remaining,
                        rta_hours_low,
                        lat,
                        lon,
                        shap_reason,
                    )
                )
        else:
            # Core temperature within 0C..8C
            alerts_to_resolve.append("TOR_EXCURSION_ACTIVE")
            if core_temp < profile.min_temp_c:
                # Freeze-proximity zone (0.0 .. 2.0C)
                status = "WARNING"
                release_lane = "HUMAN_QA_HOLD"
                lsfo_priority = "HIGH_TURNOVER_URBAN"
            elif tor_remaining < profile.tor_budget_min:
                # Previously stressed within TOR budget, now back in 2-8C
                status = "SAFE" if rta_hours_low >= 6.0 else "WARNING"
                release_lane = "HUMAN_QA_HOLD"
                lsfo_priority = "HIGH_TURNOVER_URBAN"
            else:
                status = "SAFE" if rta_hours_low >= 6.0 else "WARNING"
                release_lane = "ZERO_TOUCH" if status == "SAFE" else "HUMAN_QA_HOLD"
                lsfo_priority = "STANDARD" if status == "SAFE" else "HIGH_TURNOVER_URBAN"

            if rta_hours_low < 6.0 and regime_class not in {"COMPRESSOR_KILL", "PROBE_GAMING", "LIGHT_TAMPER"}:
                alerts_to_create.append(
                    build_multilingual_alert(
                        "LOW_RTA_RESCUE",
                        batch_id,
                        profile.name,
                        core_temp,
                        air_temp,
                        tor_remaining,
                        rta_hours_low,
                        lat,
                        lon,
                        shap_reason,
                    )
                )
            else:
                alerts_to_resolve.append("LOW_RTA_RESCUE")

    # Regime-specific alerts (non-locking operational / tamper)
    if regime_class == "COMPRESSOR_KILL" and status != "QUARANTINED":
        if status == "SAFE":
            status = "WARNING"
        if release_lane == "ZERO_TOUCH":
            release_lane = "HUMAN_QA_HOLD"
        alerts_to_create.append(
            build_multilingual_alert(
                "COMPRESSOR_KILL",
                batch_id,
                profile.name,
                core_temp,
                air_temp,
                tor_remaining,
                rta_hours_low,
                lat,
                lon,
                "fan_amps<0.1A while moving & door_open=0",
            )
        )
    else:
        alerts_to_resolve.append("COMPRESSOR_KILL")

    if regime_class == "PROBE_GAMING" and status != "QUARANTINED":
        if status == "SAFE":
            status = "WARNING"
        release_lane = "HUMAN_QA_HOLD"
        alerts_to_create.append(
            build_multilingual_alert(
                "PROBE_GAMING",
                batch_id,
                profile.name,
                core_temp,
                air_temp,
                tor_remaining,
                rta_hours_low,
                lat,
                lon,
                f"|air_temp - core_temp|={abs(air_temp - core_temp):.2f}C > 8.0C",
            )
        )
    else:
        alerts_to_resolve.append("PROBE_GAMING")

    if regime_class == "LIGHT_TAMPER" and status != "QUARANTINED":
        if status == "SAFE":
            status = "WARNING"
        if release_lane == "ZERO_TOUCH":
            release_lane = "HUMAN_QA_HOLD"
        alerts_to_create.append(
            build_multilingual_alert(
                "LIGHT_TAMPER",
                batch_id,
                profile.name,
                core_temp,
                air_temp,
                tor_remaining,
                rta_hours_low,
                lat,
                lon,
                "light_exposed=1 while door_open=0",
            )
        )
    else:
        alerts_to_resolve.append("LIGHT_TAMPER")

    if regime_class == "DOOR_OPEN_OPS" and status != "QUARANTINED":
        alerts_to_create.append(
            build_multilingual_alert(
                "DOOR_OPEN_OPS",
                batch_id,
                profile.name,
                core_temp,
                air_temp,
                tor_remaining,
                rta_hours_low,
                lat,
                lon,
                "door_open=1 (cargo monitored)",
            )
        )
    else:
        alerts_to_resolve.append("DOOR_OPEN_OPS")

    new_status = {
        "batch_id": batch_id,
        "drug_name": profile.name,
        "packaging_tier": packaging_tier,
        "tor_remaining_min": round(tor_remaining, 2),
        "rta_hours_mean": round(rta_hours_mean, 2),
        "rta_hours_low": round(rta_hours_low, 2),
        "rolling_mkt_c": round(rolling_mkt_c, 2),
        "status": status,
        "release_lane": release_lane,
        "lsfo_priority": lsfo_priority,
    }
    return new_status, alerts_to_create, alerts_to_resolve
