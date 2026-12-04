"""Redis state persistence (Mondrian ACI) and Pub/Sub WebSocket broadcaster."""

from __future__ import annotations

import json
import time
from collections import deque
from datetime import datetime, timezone
from typing import Any

import redis
import redis.asyncio as aioredis

from aci_margin import MondrianACI
from config import get_settings

ACI_STATE_KEY = "txbph02:aci_state"
DEMO_AMBIENT_KEY = "txbph02:demo_ambient_override_c"
WS_CHANNEL = "txbph02:ws:live"


class RedisStore:
    """Manages Redis persistence for ACI state and Pub/Sub for WebSocket fan-out."""

    def __init__(self, redis_url: str | None = None) -> None:
        self.redis_url = redis_url or get_settings().redis_url
        self._sync_client: redis.Redis | None = None
        self._async_client: aioredis.Redis | None = None
        self.available: bool = False
        self._last_sync_attempt: float = 0.0
        self._memory_fault_windows: dict[str, str] = {}

    def connect_sync(self) -> bool:
        """Initialize sync Redis client; returns False if Redis is unreachable."""
        self._last_sync_attempt = time.monotonic()
        try:
            client = redis.Redis.from_url(
                self.redis_url,
                decode_responses=True,
                socket_connect_timeout=1.0,
                socket_timeout=1.0,
            )
            client.ping()
            self._sync_client = client
            self.available = True
            return True
        except Exception:
            self._sync_client = None
            self.available = False
            return False

    def _ensure_sync_client(self, min_retry_interval: float = 5.0) -> redis.Redis | None:
        if self._sync_client is not None:
            return self._sync_client
        now = time.monotonic()
        if self._last_sync_attempt == 0.0 or (now - self._last_sync_attempt) >= min_retry_interval:
            self.connect_sync()
        return self._sync_client

    def ping_sync(self) -> bool:
        """Probe Redis connectivity synchronously and update availability flag."""
        client = self._ensure_sync_client(min_retry_interval=1.0)
        if not client:
            return False
        try:
            client.ping()
            self.available = True
            return True
        except Exception:
            self._sync_client = None
            self.available = False
            return False

    def load_aci_state(self, aci: MondrianACI) -> None:
        """Restore MondrianACI alpha & error deques from Redis if available."""
        client = self._ensure_sync_client()
        if not client:
            return
        try:
            raw = client.get(ACI_STATE_KEY)
            if not raw:
                return
            data = json.loads(raw)
            with aci._lock:
                for mode, alpha in data.get("alpha_by_mode", {}).items():
                    if mode in aci.alpha_by_mode:
                        aci.alpha_by_mode[mode] = float(alpha)
                for mode, errs in data.get("errors_by_mode", {}).items():
                    if mode in aci.errors_by_mode and errs:
                        aci.errors_by_mode[mode] = deque(
                            [float(e) for e in errs],
                            maxlen=aci.window_size,
                        )
        except Exception:
            self._sync_client = None
            self.available = False

    def save_aci_state(self, aci: MondrianACI) -> None:
        """Persist MondrianACI alpha & error deques to Redis."""
        client = self._ensure_sync_client()
        if not client:
            return
        try:
            with aci._lock:
                payload = {
                    "alpha_by_mode": dict(aci.alpha_by_mode),
                    "errors_by_mode": {k: list(v) for k, v in aci.errors_by_mode.items()},
                }
            client.set(ACI_STATE_KEY, json.dumps(payload))
        except Exception:
            self._sync_client = None
            self.available = False

    def get_demo_ambient_override(self) -> float | None:
        """Read shared demo ambient heatwave override from Redis if available."""
        client = self._ensure_sync_client()
        if not client:
            return None
        try:
            raw = client.get(DEMO_AMBIENT_KEY)
            return float(raw) if raw is not None else None
        except Exception:
            self._sync_client = None
            self.available = False
            return None

    def set_demo_ambient_override(self, value: float | None) -> None:
        """Persist or clear shared demo ambient override in Redis."""
        client = self._ensure_sync_client()
        if not client:
            return
        try:
            if value is None:
                client.delete(DEMO_AMBIENT_KEY)
            else:
                client.set(DEMO_AMBIENT_KEY, str(float(value)))
        except Exception:
            self._sync_client = None
            self.available = False

    def get_json_cache(self, key: str) -> dict[str, Any] | None:
        """Read a JSON-encoded cache entry from Redis if connected."""
        client = self._ensure_sync_client()
        if not client:
            return None
        try:
            raw = client.get(key)
            return json.loads(raw) if raw else None
        except Exception:
            self._sync_client = None
            self.available = False
            return None

    def set_json_cache(self, key: str, value: dict[str, Any], ttl_seconds: int = 900) -> None:
        """Write a JSON-encoded cache entry with TTL to Redis if connected."""
        client = self._ensure_sync_client()
        if not client:
            return
        try:
            client.setex(key, ttl_seconds, json.dumps(value))
        except Exception:
            self._sync_client = None
            self.available = False

    def record_fault_window(self, batch_id: str, fault_type: str, event_ts_iso: str) -> float:
        """Record fault onset timestamp in Redis (with memory fallback) and return sustained minutes."""
        key = f"txbph02:ship:{batch_id}:fault_window:{fault_type}"
        now_dt = datetime.fromisoformat(event_ts_iso.replace("Z", "+00:00"))
        if now_dt.tzinfo is None:
            now_dt = now_dt.replace(tzinfo=timezone.utc)

        start_iso = self._memory_fault_windows.get(key)
        client = self._ensure_sync_client()
        if client:
            try:
                existing = client.get(key)
                if existing:
                    start_iso = str(existing)
                else:
                    client.setex(key, 7200, now_dt.isoformat())
                    start_iso = now_dt.isoformat()
            except Exception:
                self._sync_client = None
                self.available = False

        if not start_iso:
            start_iso = now_dt.isoformat()
        self._memory_fault_windows[key] = start_iso
        start_dt = datetime.fromisoformat(start_iso.replace("Z", "+00:00"))
        if start_dt.tzinfo is None:
            start_dt = start_dt.replace(tzinfo=timezone.utc)
        return max(0.0, (now_dt - start_dt).total_seconds() / 60.0)

    def clear_fault_window(self, batch_id: str, fault_type: str) -> None:
        """Clear sustained fault window once condition returns to nominal."""
        key = f"txbph02:ship:{batch_id}:fault_window:{fault_type}"
        self._memory_fault_windows.pop(key, None)
        client = self._ensure_sync_client()
        if client:
            try:
                client.delete(key)
            except Exception:
                self._sync_client = None
                self.available = False

    async def get_async_client(self) -> aioredis.Redis | None:
        """Return connected async Redis client or None if unreachable."""
        if self._async_client is not None:
            return self._async_client
        try:
            client = aioredis.from_url(
                self.redis_url,
                decode_responses=True,
                socket_connect_timeout=1.0,
            )
            await client.ping()
            self._async_client = client
            self.available = True
            return self._async_client
        except Exception:
            self._async_client = None
            self.available = False
            return None

    async def publish_ws_event(self, message: dict[str, Any]) -> bool:
        """Publish live telemetry/alert event to Redis Pub/Sub channel."""
        client = await self.get_async_client()
        if not client:
            return False
        try:
            await client.publish(WS_CHANNEL, json.dumps(message))
            return True
        except Exception:
            self._async_client = None
            self.available = False
            return False
