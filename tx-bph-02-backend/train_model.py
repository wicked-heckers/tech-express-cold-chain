"""Offline 90-day synthetic NH-16 shadow-pilot training script for frozen LightGBM."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import joblib
import lightgbm as lgb
import numpy as np

BASE_DIR = Path(__file__).resolve().parent
MODEL_PATH = BASE_DIR / "models" / "residual_lgbm_v1.joblib"
HASH_PATH = BASE_DIR / "models" / "residual_lgbm_v1.sha256"


def generate_nh16_shadow_pilot_data(n_samples: int = 500, seed: int = 42) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    Generate synthetic 90-day NH-16 (Kolkata -> Balasore -> Cuttack -> Bhubaneswar)
    shadow-pilot telemetry & corridor delay / insulation aging targets.
    Features:
      [t_amb_c, solar_w_m2, hour_of_day, lat, lon, fan_amps, door_open, packaging_code]
    """
    rng = np.random.default_rng(seed)

    t_amb = rng.uniform(26.0, 46.5, size=n_samples)
    solar = np.clip(rng.normal(520.0, 280.0, size=n_samples), 0.0, 950.0)
    hour = rng.integers(0, 24, size=n_samples).astype(float)
    lat = rng.uniform(20.25, 22.57, size=n_samples)
    lon = rng.uniform(85.80, 88.36, size=n_samples)
    fan_amps = rng.choice([0.0, 1.1, 1.25], size=n_samples, p=[0.2, 0.5, 0.3])
    door_open = rng.choice([0.0, 1.0], size=n_samples, p=[0.88, 0.12])
    packaging_code = rng.choice([0.0, 1.0, 2.0], size=n_samples, p=[0.3, 0.3, 0.4])  # 0=EPS_GEL,1=VIP_PCM,2=ACTIVE

    X = np.column_stack([t_amb, solar, hour, lat, lon, fan_amps, door_open, packaging_code])

    # Corridor delay (hours): NH-16 toll/bridge congestion peaks daytime + heatwave slowdown
    daytime_congestion = np.where((hour >= 9) & (hour <= 20), 1.4, 0.35)
    heat_stress_delay = np.maximum(0.0, (t_amb - 36.0) * 0.18)
    door_delay = door_open * 0.45
    delay_hours = np.clip(
        0.5 + daytime_congestion + heat_stress_delay + door_delay + rng.normal(0, 0.25, size=n_samples),
        0.1,
        6.5,
    )

    # Insulation aging multiplier (delta_k_asset >= 1.0 means degraded insulation)
    aging = np.clip(
        1.0 + 0.012 * np.maximum(0.0, t_amb - 32.0) + 0.00015 * solar + 0.08 * (packaging_code == 0) + rng.normal(0, 0.03, size=n_samples),
        0.92,
        1.55,
    )
    return X, delay_hours, aging


def generate_cqr_arrival_residual_data(
    n_samples: int = 2000, seed: int = 42
) -> tuple[np.ndarray, np.ndarray]:
    """
    Generate physics-perturbed Odisha freight trips for LightGBM P10/P50/P90
    quantile regression & Split Conformal Quantile Regression (CQR).
    Features:
      [t_amb_c, humidity_pct, duration_hours, idling_factor, packaging_code]
    Target:
      delta_t_resid_c = T_actual_arrival - T_ODE_arrival (Celsius)
    """
    rng = np.random.default_rng(seed)

    t_amb = rng.uniform(25.0, 48.0, size=n_samples)
    humidity = rng.uniform(30.0, 95.0, size=n_samples)
    duration = rng.uniform(1.0, 12.0, size=n_samples)
    idling = rng.uniform(0.0, 1.0, size=n_samples)
    pkg_code = rng.choice([0.0, 1.0, 2.0], size=n_samples, p=[0.4, 0.35, 0.25])

    X = np.column_stack([t_amb, humidity, duration, idling, pkg_code])

    # Unmodeled thermal residuals: latent humidity, traffic idling & solar heatwave amplification
    heat_excess = np.maximum(0.0, t_amb - 34.0) * 0.14
    humidity_latent = np.maximum(0.0, humidity - 55.0) * 0.025
    idling_heat = idling * 0.95
    pkg_attenuation = np.where(pkg_code == 0.0, 1.25, np.where(pkg_code == 1.0, 0.35, 0.25))
    heteroscedastic_noise = rng.normal(
        0.0,
        0.35 + 0.04 * heat_excess + 0.08 * duration * (pkg_code == 0.0),
        size=n_samples,
    )

    delta_t_resid = (
        (heat_excess + humidity_latent + idling_heat) * (duration / 6.0) * pkg_attenuation
        + heteroscedastic_noise
    )
    return X, delta_t_resid


def train_and_freeze() -> str:
    """Train LightGBM models offline, calibrate Split CQR, freeze to joblib, and write SHA-256 manifest."""
    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    X, y_delay, y_aging = generate_nh16_shadow_pilot_data(n_samples=600, seed=42)

    delay_model = lgb.LGBMRegressor(
        n_estimators=60,
        max_depth=4,
        learning_rate=0.08,
        random_state=42,
        verbose=-1,
    )
    delay_model.fit(X, y_delay)

    aging_model = lgb.LGBMRegressor(
        n_estimators=50,
        max_depth=4,
        learning_rate=0.08,
        random_state=42,
        verbose=-1,
    )
    aging_model.fit(X, y_aging)

    # Layer 2 & 3: LightGBM Quantile (P10/P50/P90) + Split CQR calibration (alpha = 0.10)
    X_cqr, y_resid = generate_cqr_arrival_residual_data(n_samples=2000, seed=42)
    split_idx = 1500
    X_train, X_cal = X_cqr[:split_idx], X_cqr[split_idx:]
    y_train, y_cal = y_resid[:split_idx], y_resid[split_idx:]

    quantile_models: dict[str, lgb.LGBMRegressor] = {}
    for q, key in [(0.10, "q10_model"), (0.50, "q50_model"), (0.90, "q90_model")]:
        qm = lgb.LGBMRegressor(
            objective="quantile",
            alpha=q,
            n_estimators=80,
            max_depth=4,
            learning_rate=0.07,
            random_state=42,
            verbose=-1,
        )
        qm.fit(X_train, y_train)
        quantile_models[key] = qm

    pred_q10 = quantile_models["q10_model"].predict(X_cal)
    pred_q90 = quantile_models["q90_model"].predict(X_cal)
    nonconformity_scores = np.maximum(pred_q10 - y_cal, y_cal - pred_q90)
    alpha_cqr = 0.10
    n_cal = len(nonconformity_scores)
    q_level = min(1.0, (1.0 - alpha_cqr) * (1.0 + 1.0 / n_cal))
    cqr_q_hat = round(float(np.quantile(nonconformity_scores, q_level)), 4)

    artifact = {
        "version": "2.0.0",
        "training_corpus": "90-day synthetic NH-16 shadow-pilot + 2000 Odisha CQR trips",
        "feature_names": [
            "t_amb_c",
            "solar_w_m2",
            "hour_of_day",
            "lat",
            "lon",
            "fan_amps",
            "door_open",
            "packaging_code",
        ],
        "cqr_feature_names": [
            "t_amb_c",
            "humidity_pct",
            "duration_hours",
            "idling_factor",
            "packaging_code",
        ],
        "delay_model": delay_model,
        "aging_model": aging_model,
        "q10_model": quantile_models["q10_model"],
        "q50_model": quantile_models["q50_model"],
        "q90_model": quantile_models["q90_model"],
        "cqr_alpha": alpha_cqr,
        "cqr_q_hat": cqr_q_hat,
    }
    joblib.dump(artifact, MODEL_PATH)

    digest = hashlib.sha256(MODEL_PATH.read_bytes()).hexdigest()
    HASH_PATH.write_text(
        json.dumps({"filename": MODEL_PATH.name, "sha256": digest}, indent=2),
        encoding="utf-8",
    )
    print(f"Froze {MODEL_PATH} (SHA-256: {digest}, CQR q_hat: {cqr_q_hat})")
    return digest


if __name__ == "__main__":
    train_and_freeze()
