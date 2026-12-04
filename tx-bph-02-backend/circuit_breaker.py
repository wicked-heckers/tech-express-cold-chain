"""Thread/async-safe Circuit Breaker (CLOSED / OPEN / HALF_OPEN) for external APIs."""

from __future__ import annotations

import threading
import time
from typing import Any


class AsyncCircuitBreaker:
    """Protects Open-Meteo & OSRM calls against network hangs and HTTP 429 storms."""

    def __init__(
        self,
        failure_threshold: int = 3,
        recovery_timeout_sec: float = 60.0,
    ) -> None:
        self.failure_threshold = max(1, failure_threshold)
        self.recovery_timeout_sec = max(1.0, recovery_timeout_sec)
        self._lock = threading.RLock()
        self._failures: dict[str, int] = {}
        self._opened_at: dict[str, float] = {}
        self._state: dict[str, str] = {}
        self._half_open_in_flight: dict[str, bool] = {}

    def get_state(self, provider: str) -> str:
        with self._lock:
            state = self._state.get(provider, "CLOSED")
            if state == "OPEN":
                opened = self._opened_at.get(provider, 0.0)
                if (time.monotonic() - opened) >= self.recovery_timeout_sec:
                    self._state[provider] = "HALF_OPEN"
                    self._half_open_in_flight[provider] = False
                    return "HALF_OPEN"
            return state

    def allow_request(self, provider: str, redis_store: Any = None) -> bool:
        with self._lock:
            state = self.get_state(provider)
            if state == "OPEN":
                return False
            if state == "HALF_OPEN":
                if self._half_open_in_flight.get(provider, False):
                    return False
                self._half_open_in_flight[provider] = True
                return True
        if redis_store is not None:
            cached = redis_store.get_json_cache(f"txbph02:cb:{provider}:state")
            if cached and cached.get("state") == "OPEN":
                return False
        return True

    def record_success(self, provider: str, redis_store: Any = None) -> None:
        with self._lock:
            self._failures[provider] = 0
            self._opened_at.pop(provider, None)
            self._state[provider] = "CLOSED"
            self._half_open_in_flight[provider] = False
        if redis_store is not None and hasattr(redis_store, "set_json_cache"):
            redis_store.set_json_cache(
                f"txbph02:cb:{provider}:state",
                {"state": "CLOSED", "failures": 0},
                ttl_seconds=300,
            )

    def record_failure(self, provider: str, redis_store: Any = None) -> str:
        with self._lock:
            self._half_open_in_flight[provider] = False
            count = self._failures.get(provider, 0) + 1
            self._failures[provider] = count
            if count >= self.failure_threshold:
                self._state[provider] = "OPEN"
                self._opened_at[provider] = time.monotonic()
            state = self._state.get(provider, "CLOSED")
        if redis_store is not None and hasattr(redis_store, "set_json_cache"):
            redis_store.set_json_cache(
                f"txbph02:cb:{provider}:state",
                {"state": state, "failures": count},
                ttl_seconds=int(self.recovery_timeout_sec),
            )
        return state

    def reset(self, provider: str | None = None) -> None:
        with self._lock:
            if provider is None:
                self._failures.clear()
                self._opened_at.clear()
                self._state.clear()
                self._half_open_in_flight.clear()
            else:
                self._failures.pop(provider, None)
                self._opened_at.pop(provider, None)
                self._state.pop(provider, None)
                self._half_open_in_flight.pop(provider, None)
