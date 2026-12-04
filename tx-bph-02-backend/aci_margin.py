"""Stage 3: Mondrian Adaptive Conformal Inference (ACI) safety margin wrapper."""

from __future__ import annotations

import threading
from collections import deque
from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class ACIMarginResult:
    """Output of Stage 3 Mondrian Adaptive Conformal Inference."""

    operating_mode: str
    alpha_t: float
    quantile_margin_hours: float
    rta_hours_low: float
    coverage_target: float


class MondrianACI:
    """
    Stratified (Mondrian) Adaptive Conformal Inference across ACTIVE_REEFER and
    PASSIVE_SHIPPER modes with a rolling 60-sample nonconformity error deque.
    """

    def __init__(
        self,
        alpha_target: float = 0.107,  # ~89.3% target coverage
        gamma: float = 0.05,
        alpha_min: float = 0.02,
        alpha_max: float = 0.35,
        window_size: int = 60,
    ) -> None:
        self.alpha_target = alpha_target
        self.gamma = gamma
        self.alpha_min = alpha_min
        self.alpha_max = alpha_max
        self.window_size = window_size
        self._lock = threading.RLock()

        self.alpha_by_mode: dict[str, float] = {
            "ACTIVE_REEFER": alpha_target,
            "PASSIVE_SHIPPER": alpha_target,
        }
        # Seed with realistic baseline nonconformity residuals (hours)
        self.errors_by_mode: dict[str, deque[float]] = {
            "ACTIVE_REEFER": deque([0.6, 0.8, 1.0, 1.1, 1.3, 1.5, 1.7, 1.9], maxlen=window_size),
            "PASSIVE_SHIPPER": deque([1.2, 1.5, 1.8, 2.1, 2.4, 2.8, 3.1, 3.5], maxlen=window_size),
        }

    def update_and_bound(
        self,
        operating_mode: str,
        rta_hours_mean: float,
        delta_t_delay_hours: float,
        t_amb_c: float,
        observed_error_hours: float | None = None,
    ) -> ACIMarginResult:
        """
        Update alpha_{t+1} when observed_error_hours is provided and compute
        lower conformal bound rta_hours_low with instantaneous heat-stress adjustment.
        """
        with self._lock:
            mode = operating_mode if operating_mode in self.errors_by_mode else "PASSIVE_SHIPPER"
            errors = self.errors_by_mode[mode]
            alpha_t = self.alpha_by_mode[mode]

            q_level = max(0.0, min(1.0, 1.0 - alpha_t))
            q_hat = float(np.quantile(np.array(errors, dtype=float), q_level)) if errors else 1.5

            if observed_error_hours is not None:
                e_t = max(0.0, observed_error_hours)
                miscoverage = 1.0 if e_t > q_hat else 0.0
                alpha_next = float(
                    np.clip(
                        alpha_t + self.gamma * (self.alpha_target - miscoverage),
                        self.alpha_min,
                        self.alpha_max,
                    )
                )
                self.alpha_by_mode[mode] = alpha_next
                errors.append(round(e_t, 3))
                q_level_next = max(0.0, min(1.0, 1.0 - alpha_next))
                q_hat = float(np.quantile(np.array(errors, dtype=float), q_level_next))
            else:
                alpha_next = alpha_t

            # Instantaneous heat-stress margin widening above 38C without polluting the window
            heat_shock_margin = max(0.0, (t_amb_c - 38.0) * 0.45)
            margin = q_hat + heat_shock_margin
            rta_low = max(0.0, rta_hours_mean - delta_t_delay_hours - margin)

            return ACIMarginResult(
                operating_mode=mode,
                alpha_t=round(alpha_next, 4),
                quantile_margin_hours=round(margin, 2),
                rta_hours_low=round(rta_low, 2),
                coverage_target=round(1.0 - self.alpha_target, 3),
            )
