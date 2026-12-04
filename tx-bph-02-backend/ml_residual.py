"""Stage 2: SHA-256 verified frozen LightGBM delay & insulation aging predictor."""

from __future__ import annotations

import hashlib
import io
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import joblib
import numpy as np

from config import get_settings

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_MODEL_PATH = BASE_DIR / "models" / "residual_lgbm_v1.joblib"
DEFAULT_HASH_PATH = BASE_DIR / "models" / "residual_lgbm_v1.sha256"

PACKAGING_CODE_MAP = {
    "EPS_GEL": 0.0,
    "EPS_STANDARD": 0.0,
    "VIP_PCM": 1.0,
    "VIP_INSULATED": 1.0,
    "ACTIVE_REEFER": 2.0,
}


@dataclass(frozen=True)
class ResidualPrediction:
    """Frozen ML output: non-physical corridor delay and insulation aging."""

    delta_t_delay_hours: float
    delta_k_asset: float
    model_sha256: str
    shap_reason: str


@dataclass(frozen=True)
class PreDispatchCQRPrediction:
    """Layer 2/3 LightGBM Quantile (P10/P50/P90) + Split CQR pre-dispatch interval."""

    ode_baseline_c: float
    p10_c: float
    p50_c: float
    p90_c: float
    cqr_q_hat: float
    cqr_lower_c: float
    cqr_upper_c: float
    decision: str
    mitigations: tuple[str, ...]
    model_sha256: str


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
        model_bytes = self.model_path.read_bytes()
        actual_sha = hashlib.sha256(model_bytes).hexdigest().lower()

        if actual_sha != expected_sha:
            raise RuntimeError(
                f"ALCOA+/Annex-22 integrity error: {self.model_path.name} SHA-256 mismatch "
                f"(expected {expected_sha}, got {actual_sha})"
            )

        self._artifact = joblib.load(io.BytesIO(model_bytes))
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
        ml_enabled: bool | None = None,
    ) -> ResidualPrediction:
        """Predict corridor delay (hours) and asset aging multiplier using frozen weights or Day-1 priors."""
        use_ml = get_settings().ml_residual_enabled if ml_enabled is None else ml_enabled
        if not use_ml:
            prior_delay = 4.5 if lat >= 25.0 else (4.0 if t_amb_c >= 42.0 else 2.0)
            return ResidualPrediction(
                delta_t_delay_hours=prior_delay,
                delta_k_asset=1.0,
                model_sha256="PHYSICS_ONLY_DAY1_PILOT",
                shap_reason=f"PHYSICS_ONLY_DAY1_PILOT: static_corridor_prior=+{prior_delay:.1f}h",
            )

        if self._artifact is None:
            self.load_and_verify()

        assert self._artifact is not None
        pkg_code = PACKAGING_CODE_MAP.get(packaging_tier, 0.0)
        features = np.array(
            [[t_amb_c, solar_w_m2, hour_of_day, lat, lon, fan_amps, float(door_open), pkg_code]],
            dtype=float,
        )
        delay_model = self._artifact["delay_model"]
        aging_model = self._artifact["aging_model"]
        delay_raw = float(delay_model.predict(features)[0])
        aging_raw = float(aging_model.predict(features)[0])

        delay_pred = round(max(0.1, delay_raw), 2)
        aging_pred = round(max(0.9, min(1.6, aging_raw)), 3)

        # Leave-one-out feature sensitivity relative to nominal NH-16 baseline
        baseline = np.array([[32.0, 400.0, 12.0, 20.4625, 85.8830, 1.15, 0.0, 2.0]], dtype=float)
        feature_labels = [
            f"ambient={t_amb_c:.1f}C",
            f"solar={solar_w_m2:.0f}W/m2",
            f"hour={int(hour_of_day):02d}h",
            f"lat={lat:.2f}",
            f"lon={lon:.2f}",
            f"fan={fan_amps:.2f}A",
            "door_open" if door_open else "door_closed",
            f"pkg={packaging_tier}",
        ]
        perturbed = np.repeat(features, len(feature_labels), axis=0)
        for idx in range(len(feature_labels)):
            perturbed[idx, idx] = baseline[0, idx]
        delay_deltas = delay_raw - delay_model.predict(perturbed)
        aging_deltas = aging_raw - aging_model.predict(perturbed)

        scored: list[tuple[float, str]] = []
        for idx, label in enumerate(feature_labels):
            d_del = float(delay_deltas[idx])
            a_del = float(aging_deltas[idx])
            score = abs(d_del) + abs(a_del) * 5.0
            if d_del >= 0.05 or a_del >= 0.01:
                scored.append((score, f"{label}(+{d_del:.2f}h, +{a_del:.3f}k)"))
        scored.sort(key=lambda x: x[0], reverse=True)
        drivers = [item[1] for item in scored[:3]] or [f"NH16_corridor_delay={delay_pred:.2f}h"]

        return ResidualPrediction(
            delta_t_delay_hours=delay_pred,
            delta_k_asset=aging_pred,
            model_sha256=self._verified_sha256,
            shap_reason=" + ".join(drivers),
        )

    def predict_pre_dispatch_cqr(
        self,
        t_amb_c: float,
        humidity_pct: float,
        duration_hours: float,
        idling_factor: float,
        packaging_tier: str,
        baseline_ode_core_c: float,
        spoilage_limit_c: float = 8.0,
    ) -> PreDispatchCQRPrediction:
        """
        Compute LightGBM P10/P50/P90 arrival temperature predictions wrapped with
        Split Conformal Quantile Regression (CQR) finite-sample coverage guarantee.
        """
        if self._artifact is None:
            self.load_and_verify()

        assert self._artifact is not None
        pkg_code = PACKAGING_CODE_MAP.get(packaging_tier.strip().upper(), 0.0)
        features = np.array(
            [[t_amb_c, humidity_pct, duration_hours, idling_factor, pkg_code]],
            dtype=float,
        )

        q10_resid = float(self._artifact["q10_model"].predict(features)[0])
        q50_resid = float(self._artifact["q50_model"].predict(features)[0])
        q90_resid = float(self._artifact["q90_model"].predict(features)[0])
        cqr_q_hat = float(self._artifact["cqr_q_hat"])

        q10_s, q50_s, q90_s = sorted((q10_resid, q50_resid, q90_resid))
        p10_c = round(baseline_ode_core_c + q10_s, 2)
        p50_c = round(baseline_ode_core_c + q50_s, 2)
        p90_c = round(baseline_ode_core_c + q90_s, 2)
        cqr_lower_c = round(p10_c - cqr_q_hat, 2)
        cqr_upper_c = round(p90_c + cqr_q_hat, 2)

        blocked = cqr_upper_c > spoilage_limit_c
        mitigations: tuple[str, ...] = ()
        if blocked:
            mitigations = (
                ("UPGRADE_TO_VIP_BOX", "SHIFT_TO_NIGHT_TRANSIT")
                if pkg_code == 0.0
                else ("SHIFT_TO_NIGHT_TRANSIT", "STAGE_GDP_HUB_RELAY")
            )

        return PreDispatchCQRPrediction(
            ode_baseline_c=round(baseline_ode_core_c, 2),
            p10_c=p10_c,
            p50_c=p50_c,
            p90_c=p90_c,
            cqr_q_hat=round(cqr_q_hat, 4),
            cqr_lower_c=cqr_lower_c,
            cqr_upper_c=cqr_upper_c,
            decision="DISPATCH_BLOCKED" if blocked else "DISPATCH_APPROVED",
            mitigations=mitigations,
            model_sha256=self._verified_sha256,
        )
