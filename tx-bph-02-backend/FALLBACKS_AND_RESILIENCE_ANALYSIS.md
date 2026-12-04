# TX-BPH-02 Backend Fallback & Resilience Analysis

This document analyzes every **implemented fallback** and **potential failure/fallback scenario** across the `tx-bph-02-backend` stack (`FastAPI` + `PostgreSQL` + `Redis` + `OSRM` + `Open-Meteo` + `Mapbox` + `LightGBM`).

---

## 1. Existing Implemented Fallbacks (Active in Code)

| Layer | Primary Path | Timeout / Trigger | Fallback Behavior | Status / Tag |
| :--- | :--- | :--- | :--- | :--- |
| **Weather Forecast** (`main.py`) | `OPEN_METEO_BASE_URL` live HTTP call | `2.5s` timeout or any HTTP/DNS error | Loads `data/nh16_weather_cache.json` (48h Odisha NH-16 forecast) | `weather_source: "nh16_weather_cache_fallback"` |
| **Road Routing & ETA** (`main.py`) | Tier 1: `OSRM_BASE_URL` | `OSRM_TIMEOUT_SECONDS` (`2.0s`) | Tier 2: Mapbox Directions API (`MAPBOX_ACCESS_TOKEN`) → Tier 3: Static NH-16 baseline (`10.5h`, `440.0 km`) | `mapbox_directions_fallback` / `nh16_static_baseline` |
| **Database** (`database.py`) | PostgreSQL (`DATABASE_URL`) | Connection error during `init_db()` in `ENV != "production"` | Falls back to local SQLite (`coldchain.db`, WAL mode) in dev; **fails closed** in `ENV=production` | Dev-safe / Prod-strict |
| **Redis State & Pub/Sub** (`redis_store.py`) | Redis (`REDIS_URL`) | `1.0s` connect/socket timeout | `MondrianACI` runs in-memory; WebSocket falls back to `ws_manager.broadcast_local()` | `redis_connected: false` |
| **Offline Cellular Dead-Zone** (`main.py`) | Live 3s `POST /telemetry` | Wi-Fi / 4G drop on NH-16 | ESP32 buffers in LittleFS and flushes via `POST /telemetry/batch` (sorted chronologically per `batch_id`, retroactive freeze lockout) | `is_offline_sync: true` |
| **GPS Movement Check** (`physics_rta.py`) | Consecutive `(lat, lon)` Haversine speed | First packet or `dt_hours <= 0` | `estimate_vehicle_moving()` defaults to `True` so first-packet `COMPRESSOR_KILL` isn't missed | Safe default |
| **Unknown Packaging** (`physics_rta.py`) | `PACKAGING_PARAMS[packaging_tier]` | Unrecognized tier in ODE solver | Falls back conservatively to `EPS_GEL` (passive worst-case, never `ACTIVE_REEFER`); API endpoints validate `EPS_GEL \| VIP_PCM \| ACTIVE_REEFER` | Fail-safe conservative |
| **Mapbox UI Map** (`static/index.html`) | Mapbox GL JS + `/config/public` | Offline browser or empty token | `initMap()` skips map render gracefully; all KPI, telemetry, alert, and dossier panels keep working | Non-blocking UI |

---

## 2. Fail-Closed Paths (Intentionally No Permissive Fallback)

These paths **must not** silently fall back in a GxP pharmaceutical environment:

1. **Frozen LightGBM Integrity (`ml_residual.py`):**
   - `load_and_verify()` checks `models/residual_lgbm_v1.joblib` against `models/residual_lgbm_v1.sha256`.
   - On mismatch or missing file, it raises `RuntimeError` / `FileNotFoundError` and blocks startup (EU GMP Draft Annex 22 compliance).
2. **Sub-Zero Hard Freeze (`rule_engine.py`):**
   - Any `core_temp < 0.0` (including DS18B20 disconnected sensor fault `-127.0°C`) permanently locks the batch to `QUARANTINED` (`QUARANTINE_LOCKOUT`), even if later readings warm back to `2–8°C`.
3. **Production Auth & Demo Lockout (`main.py`):**
   - When `ENV=production`, missing/invalid `X-Device-Key` returns `401`, and `ALLOW_DEMO_ENDPOINTS=false` returns `403` on `/demo/trigger/*`.

---

## 3. Potential Fallback Gaps & Failure Modes to Watch

| # | Scenario | What Happens Today | Recommended Production Mitigation |
| :--- | :--- | :--- | :--- |
| **G1** | **PostgreSQL drops mid-run** (after startup) | `get_session()` rolls back and returns HTTP `500`; `pool_pre_ping=True` recovers once Postgres returns | ESP32 keeps packets in LittleFS on non-200 HTTP response and replays via `POST /telemetry/batch` once DB recovers |
| **G2** | **Redis drops mid-run with `--workers 2`** | `_publish_ws()` falls back to `broadcast_local()`, so WS clients connected to the *other* Uvicorn worker miss live updates | Add a background reconnect loop in `_redis_ws_listener()`, or run `--workers 1` behind Nginx for single-node edge deployments |
| **G3** | **Public OSRM rate-limiting** (`router.project-osrm.org`) | `2.0s` timeout triggers Mapbox Directions fallback (`mapbox_directions_fallback`) | Self-host an Odisha/India OSRM container or promote Mapbox Directions as primary in high-volume production |
| **G4** | **Corrupted/missing `nh16_weather_cache.json`** | If Open-Meteo is offline *and* the JSON file is missing, `GET /pre-dispatch` raises `500` | Add an in-code hardcoded worst-case fallback (`42.0°C`, `900 W/m²`) inside `_fetch_nh16_weather()` |
| **G5** | **Disconnected probe sending `NaN` in Python / `core_temp = -127.0`** | `-127.0°C` safely locks `QUARANTINED`; `NaN` is rejected by JSON/Pydantic (`422`) and `evaluate_batch_state()` (`ValueError`) | Map `SENSOR_FAULT` alert explicitly when `core_temp <= -50.0` so QA distinguishes a broken wire from real ice slush |
| **G6** | **Batch ID not pre-registered before telemetry** | First telemetry packet auto-creates `batch_status` using the packet's `drug_name` and `packaging_tier` | Add a `POST /batches` dispatch manifest endpoint in production so ESP32 packets cannot accidentally set the wrong drug profile |
