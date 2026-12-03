"""Stage 2: SHA-256 verified frozen LightGBM delay & insulation aging predictor."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import joblib
import numpy as np

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_MODEL_PATH = BASE_DIR / "models" / "residual_lgbm_v1.joblib"
DEFAULT_HASH_PATH = BASE_DIR / "models" / "residual_lgbm_v1.sha256"

PACKAGING_CODE_MAP = {
    "EPS_GEL": 0.0,
    "VIP_PCM": 1.0,
    "ACTIVE_REEFER": 2.0,
}


@dataclass(frozen=True)
class ResidualPrediction:
    """Frozen ML output: non-physical corridor delay and insulation aging."""

    delta_t_delay_hours: float
    delta_k_asset: float
    model_sha256: str
    shap_reason: str


class FrozenResidualPredictor:
    """Loads and SHA-256-verifies frozen LightGBM artifact (no online weight updates)."""

    def __init__(
        self,
        model_path: Path = DEFAULT_MODEL_PATH,
        hash_path: Path = DEFAULT_HASH_PATH,
    ) -> None:
        self.model_path = model_path
        self.hash_path = hash_path
        self._artifact: dict[str, Any] | None = None
        self._verified_sha256: str = ""

    def load_and_verify(self) -> str:
        """Verify SHA-256 checksum of residual_lgbm_v1.joblib before loading."""
        if not self.model_path.exists():
            raise FileNotFoundError(f"Frozen ML artifact missing: {self.model_path}")
        if not self.hash_path.exists():
            raise FileNotFoundError(f"SHA-256 manifest missing: {self.hash_path}")

        expected_meta = json.loads(self.hash_path.read_text(encoding="utf-8"))
        expected_sha = str(expected_meta["sha256"]).strip().lower()
        actual_sha = hashlib.sha256(self.model_path.read_bytes()).hexdigest().lower()

        if actual_sha != expected_sha:
            raise RuntimeError(
                f"ALCOA+/Annex-22 integrity error: {self.model_path.name} SHA-256 mismatch "
                f"(expected {expected_sha}, got {actual_sha})"
            )

        self._artifact = joblib.load(self.model_path)
        self._verified_sha256 = actual_sha
        return actual_sha

    @property
    def sha256(self) -> str:
        if not self._verified_sha256:
            self.load_and_verify()
        return self._verified_sha256

    def predict(
        self,
        t_amb_c: float,
        solar_w_m2: float,
        hour_of_day: float,
        lat: float,
        lon: float,
        fan_amps: float,
        door_open: int,
        packaging_tier: str,
    ) -> ResidualPrediction:
        """Predict corridor delay (hours) and asset aging multiplier using frozen weights."""
        if self._artifact is None:
            self.load_and_verify()

        assert self._artifact is not None
        pkg_code = PACKAGING_CODE_MAP.get(packaging_tier, 2.0)
        features = np.array(
            [[t_amb_c, solar_w_m2, hour_of_day, lat, lon, fan_amps, float(door_open), pkg_code]],
            dtype=float,
        )
        delay_pred = float(self._artifact["delay_model"].predict(features)[0])
        aging_pred = float(self._artifact["aging_model"].predict(features)[0])

        delay_pred = round(max(0.1, delay_pred), 2)
        aging_pred = round(max(0.9, min(1.6, aging_pred)), 3)

        drivers = []
        if t_amb_c >= 40.0:
            drivers.append(f"extreme_ambient={t_amb_c:.1f}C")
        if solar_w_m2 >= 600.0:
            drivers.append(f"high_solar={solar_w_m2:.0f}W/m2")
        if door_open == 1:
            drivers.append("door_open_infiltration")
        if pkg_code == 0.0:
            drivers.append("EPS_GEL_high_k")
        if not drivers:
            drivers.append(f"NH16_corridor_delay={delay_pred:.2f}h")

        return ResidualPrediction(
            delta_t_delay_hours=delay_pred,
            delta_k_asset=aging_pred,
            model_sha256=self._verified_sha256,
            shap_reason=" + ".join(drivers),
        )
