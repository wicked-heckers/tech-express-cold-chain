"""Cached real-time & forecast Open-Meteo weather service with resilient local fallbacks."""

from __future__ import annotations

import asyncio
import json
import math
import threading
import time
from pathlib import Path
from typing import Any

import httpx

from circuit_breaker import AsyncCircuitBreaker
from config import get_settings

BASE_DIR = Path(__file__).resolve().parent
WEATHER_CACHE_PATH = BASE_DIR / "data" / "nh16_weather_cache.json"
WEATHER_CACHE_TTL_SEC = 900.0  # 15 minutes

circuit_breaker = AsyncCircuitBreaker(failure_threshold=3, recovery_timeout_sec=60.0)
_cache_lock = threading.RLock()
_weather_cache: dict[tuple[float, float], tuple[float, dict[str, Any], str]] = {}


def clear_weather_cache() -> None:
    """Clear in-process weather cache & circuit breaker state (primarily for isolated tests)."""
    with _cache_lock:
        _weather_cache.clear()
    circuit_breaker.reset()


def _coord_key(lat: float, lon: float) -> tuple[float, float]:
    return (round(float(lat), 2), round(float(lon), 2))


def _redis_key(lat_r: float, lon_r: float) -> str:
    return f"txbph02:weather:{lat_r:.2f}:{lon_r:.2f}"


def _valid_weather_payload(data: Any) -> bool:
    if not isinstance(data, dict):
        return False
    hourly = data.get("hourly") or {}
    temps = [v for v in (hourly.get("temperature_2m") or []) if v is not None]
    solars = [v for v in (hourly.get("shortwave_radiation") or []) if v is not None]
    return bool(temps and solars)


def _load_static_fallback() -> tuple[dict[str, Any], str]:
    try:
        cached = json.loads(WEATHER_CACHE_PATH.read_text(encoding="utf-8"))
        if _valid_weather_payload(cached):
            return cached, "nh16_weather_cache_fallback"
    except Exception:
        pass
    return (
        {
            "current": {"temperature_2m": 42.0, "shortwave_radiation": 900.0},
            "hourly": {
                "time": [f"2026-04-22T{h:02d}:00" for h in range(24)],
                "temperature_2m": [42.0] * 24,
                "shortwave_radiation": [900.0] * 24,
            },
        },
        "hardcoded_worst_case_fallback",
    )


def _read_cached_entry(
    lat: float, lon: float, redis_store: Any = None
) -> tuple[dict[str, Any], str] | None:
    key = _coord_key(lat, lon)
    now = time.monotonic()
    with _cache_lock:
        entry = _weather_cache.get(key)
        if entry and (now - entry[0]) < WEATHER_CACHE_TTL_SEC:
            return entry[1], entry[2]

    if redis_store is not None and hasattr(redis_store, "get_json_cache"):
        cached = redis_store.get_json_cache(_redis_key(*key))
        if cached and _valid_weather_payload(cached.get("data")):
            data = cached["data"]
            source = str(cached.get("source") or "open_meteo_live")
            with _cache_lock:
                _weather_cache[key] = (now, data, source)
            return data, source
    return None


def _write_cached_entry(
    lat: float,
    lon: float,
    data: dict[str, Any],
    source: str,
    redis_store: Any = None,
) -> None:
    key = _coord_key(lat, lon)
    now = time.monotonic()
    with _cache_lock:
        _weather_cache[key] = (now, data, source)
    if redis_store is not None and hasattr(redis_store, "set_json_cache"):
        redis_store.set_json_cache(
            _redis_key(*key),
            {"data": data, "source": source},
            ttl_seconds=int(WEATHER_CACHE_TTL_SEC),
        )


def _open_meteo_url(lat: float, lon: float) -> str:
    cur = get_settings()
    return (
        f"{cur.open_meteo_base_url}"
        f"?latitude={lat}&longitude={lon}"
        "&current=temperature_2m,shortwave_radiation,precipitation,wind_gusts_10m"
        "&hourly=temperature_2m,shortwave_radiation,precipitation,wind_gusts_10m"
        "&forecast_days=3&wind_speed_unit=kmh&timezone=Asia%2FKolkata"
    )


async def fetch_weather_async(
    lat: float = 20.4625,
    lon: float = 85.8830,
    redis_store: Any = None,
    async_client_cls: Any = httpx.AsyncClient,
    use_cache: bool = True,
    replay_mode: bool = False,
) -> tuple[dict[str, Any], str]:
    """Fetch live Open-Meteo 72h forecast with circuit breaker, 15-min cache & replay fallback."""
    if replay_mode:
        data, _ = _load_static_fallback()
        return data, "replay_snapshot_cache"

    if use_cache:
        cached = await asyncio.to_thread(_read_cached_entry, lat, lon, redis_store=redis_store)
        if cached is not None:
            return cached

    allowed = await asyncio.to_thread(
        circuit_breaker.allow_request, "open_meteo", redis_store=redis_store
    )
    if not allowed:
        return _load_static_fallback()

    url = _open_meteo_url(lat, lon)
    try:
        async with async_client_cls(timeout=2.5) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            data = resp.json()
            if _valid_weather_payload(data):
                await asyncio.to_thread(
                    circuit_breaker.record_success, "open_meteo", redis_store=redis_store
                )
                if use_cache:
                    await asyncio.to_thread(
                        _write_cached_entry,
                        lat,
                        lon,
                        data,
                        "open_meteo_live",
                        redis_store=redis_store,
                    )
                return data, "open_meteo_live"
            await asyncio.to_thread(
                circuit_breaker.record_failure, "open_meteo", redis_store=redis_store
            )
    except Exception:
        await asyncio.to_thread(
            circuit_breaker.record_failure, "open_meteo", redis_store=redis_store
        )

    return _load_static_fallback()


def _fetch_open_meteo_sync_http(lat: float, lon: float) -> tuple[dict[str, Any], str]:
    url = _open_meteo_url(lat, lon)
    with httpx.Client(timeout=1.5) as client:
        resp = client.get(url)
        resp.raise_for_status()
        data = resp.json()
        if _valid_weather_payload(data):
            return data, "open_meteo_live"
    raise ValueError("Invalid Open-Meteo payload")


def get_weather_sync(
    lat: float = 20.4625,
    lon: float = 85.8830,
    redis_store: Any = None,
    replay_mode: bool = False,
) -> tuple[dict[str, Any], str]:
    """Synchronously resolve cached/live Open-Meteo weather with circuit breaker & replay fallback."""
    if replay_mode:
        data, _ = _load_static_fallback()
        return data, "replay_snapshot_cache"

    cached = _read_cached_entry(lat, lon, redis_store=redis_store)
    if cached is not None:
        return cached

    if not circuit_breaker.allow_request("open_meteo", redis_store=redis_store):
        return _load_static_fallback()

    try:
        data, source = _fetch_open_meteo_sync_http(lat, lon)
        circuit_breaker.record_success("open_meteo", redis_store=redis_store)
        _write_cached_entry(lat, lon, data, source, redis_store=redis_store)
        return data, source
    except Exception:
        circuit_breaker.record_failure("open_meteo", redis_store=redis_store)
        return _load_static_fallback()


def extract_weather_hazards(weather_data: dict[str, Any]) -> dict[str, float]:
    """Extract peak precipitation (mm) and wind gusts (km/h) over the 24-72h horizon."""
    hourly = weather_data.get("hourly") or {}
    precips = [float(v) for v in (hourly.get("precipitation") or [])[:48] if v is not None]
    gusts = [float(v) for v in (hourly.get("wind_gusts_10m") or [])[:48] if v is not None]
    return {
        "max_precip_mm": round(max(precips) if precips else 0.0, 2),
        "max_wind_gust_kmh": round(max(gusts) if gusts else 0.0, 1),
    }


def extract_current_conditions(
    weather_data: dict[str, Any],
    hour_of_day: float = 12.0,
) -> tuple[float, float]:
    """Extract current (ambient_temp_c, solar_w_m2) from Open-Meteo payload."""
    current = weather_data.get("current") or {}
    cur_t = current.get("temperature_2m")
    cur_s = current.get("shortwave_radiation")
    if cur_t is not None and cur_s is not None:
        t_val, s_val = float(cur_t), float(cur_s)
        if math.isfinite(t_val) and math.isfinite(s_val):
            return t_val, max(0.0, s_val)

    hourly = weather_data.get("hourly") or {}
    raw_temps = list((hourly.get("temperature_2m") or [])[:24])
    raw_solars = list((hourly.get("shortwave_radiation") or [])[:24])
    valid_temps = [float(v) for v in raw_temps if v is not None]
    valid_solars = [float(v) for v in raw_solars if v is not None]

    t_out = 38.0
    if raw_temps:
        raw_t = raw_temps[int(hour_of_day) % len(raw_temps)]
        if raw_t is not None:
            t_out = float(raw_t)
        elif valid_temps:
            t_out = valid_temps[int(hour_of_day) % len(valid_temps)]

    s_out = 750.0 if 8 <= hour_of_day <= 17 else 0.0
    if raw_solars:
        raw_s = raw_solars[int(hour_of_day) % len(raw_solars)]
        if raw_s is not None:
            s_out = float(raw_s)
        elif valid_solars:
            s_out = valid_solars[int(hour_of_day) % len(valid_solars)]
    return t_out, max(0.0, s_out)


def extract_window_peaks(
    weather_data: dict[str, Any],
    departure_window: str = "daytime",
) -> tuple[float, float]:
    """Extract peak (ambient_temp_c, solar_w_m2) over the 24h daytime or overnight window."""
    hourly = weather_data.get("hourly") or {}
    raw_times = (hourly.get("time") or [])[:24]
    raw_temps = (hourly.get("temperature_2m") or [])[:24]
    raw_solars = (hourly.get("shortwave_radiation") or [])[:24]

    paired: list[tuple[int, float | None, float | None]] = []
    n = max(len(raw_temps), len(raw_solars))
    for i in range(n):
        hr = i % 24
        if i < len(raw_times) and "T" in str(raw_times[i]):
            try:
                hr = int(str(raw_times[i]).split("T", 1)[1][:2])
            except ValueError:
                hr = i % 24
        t_val = float(raw_temps[i]) if i < len(raw_temps) and raw_temps[i] is not None else None
        s_val = float(raw_solars[i]) if i < len(raw_solars) and raw_solars[i] is not None else None
        paired.append((hr, t_val, s_val))

    if departure_window == "overnight":
        subset = [p for p in paired if p[0] >= 18 or p[0] <= 5]
    else:
        subset = [p for p in paired if 6 <= p[0] <= 17] or paired

    temps = [p[1] for p in subset if p[1] is not None]
    solars = [p[2] for p in subset if p[2] is not None]
    if not temps:
        temps = [p[1] for p in paired if p[1] is not None]
    if not solars:
        solars = [p[2] for p in paired if p[2] is not None]

    peak_t = max(temps) if temps else 42.0
    peak_s = max(solars) if solars else (0.0 if departure_window == "overnight" else 900.0)
    return round(peak_t, 1), round(max(0.0, peak_s), 1)
