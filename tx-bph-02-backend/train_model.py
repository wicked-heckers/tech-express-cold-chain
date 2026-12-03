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


def train_and_freeze() -> str:
    """Train LightGBM models offline, freeze to joblib, and write SHA-256 manifest."""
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

    artifact = {
        "version": "1.0.0",
        "training_corpus": "90-day synthetic NH-16 shadow-pilot",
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
        "delay_model": delay_model,
        "aging_model": aging_model,
    }
    joblib.dump(artifact, MODEL_PATH)

    digest = hashlib.sha256(MODEL_PATH.read_bytes()).hexdigest()
    HASH_PATH.write_text(
        json.dumps({"filename": MODEL_PATH.name, "sha256": digest}, indent=2),
        encoding="utf-8",
    )
    print(f"Froze {MODEL_PATH} (SHA-256: {digest})")
    return digest


if __name__ == "__main__":
    train_and_freeze()
