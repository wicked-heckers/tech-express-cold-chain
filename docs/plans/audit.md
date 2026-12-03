# TX-BPH-02 Cold-Chain Codebase Audit Report

**Audit Date:** 2026-12-04  
**Repository:** `tech-express-cold-chain` (`HEAD` commit `323e2d7`)  
**Scope:** Complete static review, runtime physics/rule-engine verification, and frontend quality scan across `tx-bph-02-backend/` (`config.py`, `main.py`, `database.py`, `redis_store.py`, `physics_rta.py`, `ml_residual.py`, `aci_margin.py`, `rule_engine.py`, `train_model.py`, `static/index.html`, `tests/test_backend.py`, `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `requirements.txt`, `data/nh16_weather_cache.json`, `models/residual_lgbm_v1.*`, `FALLBACKS_AND_RESILIENCE_ANALYSIS.md`).

---

## 1. Executive Summary & Verification Scope

### What Was Directly Verified
- **Full Source Inspection:** All 19 text/config/code/data/test files in `tech-express-cold-chain/` were read in full.
- **Python Syntax Compilation:** `python3 -m py_compile *.py tests/*.py` exited `0` (`py_compile OK`).
- **Frozen Model Checksum:** `shasum -a 256 models/residual_lgbm_v1.joblib` returned `9b3b2c057fa4ac6f9668540d66d6a1b7f474daef5d9d902ed3ad37a2797d3304`, matching `models/residual_lgbm_v1.sha256`.
- **Direct Stdlib Execution (`physics_rta.py`, `rule_engine.py`):** Verified 6 concrete logic/math defects via `python3 -c` reproductions (outputs recorded below).
- **Frontend Mechanical Audit:** Executed `impeccable detect --json tx-bph-02-backend/static/index.html`, which reported 1 automated WCAG AA contrast failure (`#ef4444` on `#1d2a38` = `3.9:1 < 4.5:1`).

### What Could Not Be Executed
- **`pytest` Test Suite & Linting/Type Checks:** Active Python (`3.13.16`) does not have `pytest`, `fastapi`, `sqlalchemy`, `lightgbm`, `redis`, `numpy`, `joblib`, `httpx`, `ruff`, `mypy`, or `bandit` installed, and no `.venv` exists in `tx-bph-02-backend/`. Therefore, `tests/test_backend.py`, PostgreSQL/Redis integration, and Docker Compose runtime were **not** executed.

### Findings Summary

| Severity | Count | Key Themes |
|---|---:|---|
| **Critical** | 3 | Unauthenticated clinical/QP/manifest endpoints; incomplete QP dossier hashing & missing re-verification; out-of-order offline replay corrupting telemetry/TOR state |
| **High** | 12 | Stored XSS in dashboard; CORS `allow_origins=["*"]` + `allow_credentials=True`; hardcoded DB/Redis secrets & unauthenticated Redis; SQLite hash-chain race; `LIGHT_TAMPER` silently dropped; `LOW_RTA_RESCUE` dead code; fixed `dt_min=0.05` undercounting TOR; `MondrianACI` multi-worker split-brain & synthetic feedback loop; blocking sync I/O on async event loop; `demo_ambient_override_c` split-brain & Redis sync reconnect gap |
| **Medium** | 10 | Physics ODE thermostat clamping & cold-ambient bug; `DOOR_OPEN_OPS` blind spot (`air_temp <= 12C`); silent `Trastuzumab` coercion on unknown drugs; fake `shap_reason` rules; Open-Meteo `null`/empty crash in `/pre-dispatch`; missing `String(64)` & GPS bounds validation; `.dockerignore` leaking `.env`; non-root container & lockfile gaps; `test_backend.py` coverage gaps |
| **Low** | 4 | Euclidean distance in `nearest_gdp_hub`; `init_db()` multi-worker race & missing migrations; `sessionmaker` per call; stale `/health` DB/Redis accuracy |

---

## 2. Critical Findings

### [CRIT-01] Unauthenticated Administrative, Clinical, and QP Sign-Off Endpoints in Production
- **Locations:**
  - `tx-bph-02-backend/main.py:396-408` (`POST /batches`)
  - `tx-bph-02-backend/main.py:874-897` (`GET /audit-dossier/{batch_id}`, `POST /audit-dossier/{batch_id}/sign`)
  - `tx-bph-02-backend/main.py:547-646` (`GET /pre-dispatch`)
  - `tx-bph-02-backend/main.py:900-908` (`WS /ws/live`)
- **Finding:** `verify_device_key` (`main.py:151-155`) is enforced only on `POST /telemetry` and `POST /telemetry/batch`. In `ENV=production`, any unauthenticated network client can:
  1. Register or overwrite pre-dispatch manifests via `POST /batches` (`on_conflict_do_update` in `database.py:487-495`), poisoning `drug_name` and `packaging_tier` for uninitialized batches.
  2. Forge an "immutable EU GMP Annex 16 QP electronic signature" (`decision="RELEASED"`, arbitrary `qp_name` and `qp_license_id`) via `POST /audit-dossier/{batch_id}/sign`, overriding prior `QUARANTINED` sign-offs because `get_latest_qp_signoff` (`database.py:455-463`) reads the newest row.
  3. Read full batch telemetry summaries, alerts, GPS coordinates, and QP license IDs via `GET /audit-dossier/{batch_id}` and `WS /ws/live`.
- **Impact:** Violates EU GMP Annex 16 / ALCOA+ attributability and allows unauthorized release of quarantined biologics.
- **Remediation:** Enforce separate role-based authentication (e.g., JWT/OIDC or distinct `X-QA-Key` / `X-Admin-Key` + cryptographic QP signing credentials, and WebSocket auth handshake) on `/batches`, `/audit-dossier/*`, `/pre-dispatch`, and `/ws/live`; forbid `RELEASED` sign-off on `QUARANTINE_LOCKOUT` batches unless an explicit deviation override workflow is used.

### [CRIT-02] QP Sign-Off Hashes Only `alcoa_hash_chain` Metadata and Never Verifies Signature Freshness
- **Locations:**
  - `tx-bph-02-backend/main.py:884-886` (`sign_audit_dossier`)
  - `tx-bph-02-backend/main.py:821-842` (`_build_audit_dossier`)
  - `tx-bph-02-backend/database.py:60-90` (`batch_status`, `alerts_log`)
- **Finding:** `sign_audit_dossier` computes `dossier_sha256` exclusively over `dossier["alcoa_hash_chain"]` (`{"valid", "total_records", "verified_records", "broken_at_id", "head_hash"}`). It omits `batch_summary` (`status`, `release_lane`, `tor_remaining_min`, `rolling_mkt_c`), `alerts_history`, `usp_mkt_vs_biological_rules`, and `frozen_ml_integrity`. Neither `batch_status` nor `alerts_log` has a hash chain, and `_build_audit_dossier` never checks whether `latest_signoff["dossier_sha256"]` still matches the current dossier state.
- **Impact:** Direct DB edits to `batch_status` or `alerts_log` are undetected, and new excursions arriving *after* a QP signs `"RELEASED"` leave the old QP certification active without flagging it as stale/invalidated.
- **Remediation:** Canonicalize and hash the full immutable dossier payload (`batch_summary`, `alcoa_hash_chain`, `usp_mkt_vs_biological_rules`, `alerts_history`, `frozen_ml_integrity`), verify `dossier_sha256` on every `GET /audit-dossier/{batch_id}` read, and expose `signature_valid_for_current_state: bool`.

### [CRIT-03] Out-of-Order Offline Replay (`POST /telemetry/batch`) Corrupts Chronology, Movement Detection, and `batch_status`
- **Locations:**
  - `tx-bph-02-backend/main.py:426-464` (`ingest_telemetry_batch`)
  - `tx-bph-02-backend/main.py:235-251` (`_process_packet_sync` GPS `dt_hours`)
  - `tx-bph-02-backend/database.py:204-274` (`get_last_telemetry_point`, `insert_telemetry_record`)
- **Finding:** If a vehicle connects briefly and sends a live packet at `T+30m` via `POST /telemetry`, then later flushes its LittleFS offline queue (`T+05m..T+25m`) via `POST /telemetry/batch`:
  1. `insert_telemetry_record` appends the older `T+05m..T+25m` packets to the tail of `id` order, so `telemetry_logs.id` order diverges from `timestamp` order.
  2. `dt_hours = max(0.0, (ts_dt - prev_dt).total_seconds() / 3600.0)` (`main.py:241`) evaluates to `0.0` against the `T+30m` `last_pt`, causing `estimate_vehicle_moving()` (`physics_rta.py:69-70`) to return `default_moving=True` even when stationary.
  3. The first packet in the batch uses `delta_min = 0.05` instead of the true gap, and subsequent packets cap `delta_min` at `60.0` (`main.py:441`), undercounting multi-hour offline excursions.
  4. `upsert_batch_status` overwrites `batch_status.rta_hours_mean`, `rta_hours_low`, and `rolling_mkt_c` with the stale `T+25m` values instead of recomputing chronological state up to `T+30m`.
- **Impact:** Incorrect `TOR`, `RTA`, `MKT`, and `regime_class` whenever live and LittleFS-buffered packets arrive out of chronological order.
- **Remediation:** Track `latest_packet_timestamp` in `batch_status`, reject or flag out-of-order live packets, and when historical offline packets arrive earlier than `latest_packet_timestamp`, recompute batch state (`TOR`, `MKT`, `RTA`, `status`) in chronological `timestamp` order while preserving append-only ingestion audit linkage.

---

## 3. High-Severity Findings

### [HIGH-01] Stored/Live XSS in Operator Dashboard (`static/index.html`)
- **Location:** `tx-bph-02-backend/static/index.html:309-316` (`renderAlerts`), `tx-bph-02-backend/main.py:161`
- **Finding:** `renderAlerts` injects `a.alert_type`, `a.shap_reason`, `a.message_en`, `a.message_od`, and `a.message_hi` directly into `box.innerHTML` without HTML escaping. `TelemetryPacket.batch_id` (`main.py:161`) accepts arbitrary strings (e.g., `<img src=x onerror=...>`), which are embedded verbatim into alert messages and broadcast to all connected browsers via `/ws/live`.
- **Remediation:** Construct DOM nodes using `document.createElement` + `textContent` (or escape HTML entities) in `renderAlerts`, and restrict `batch_id` / `drug_name` via strict regex patterns in Pydantic.

### [HIGH-02] CORS `allow_origins=["*"]` Combined with `allow_credentials=True`
- **Location:** `tx-bph-02-backend/main.py:141-148`, `tx-bph-02-backend/config.py:23`
- **Finding:** Default `cors_allow_origins = "*"` with `allow_credentials=True`, `allow_methods=["*"]`, and `allow_headers=["*"]` violates CORS best practices and expands cross-origin attack surface.
- **Remediation:** Set `allow_credentials=False` when `origins == ["*"]` (or reject `"*"` in `ENV=production`), and restrict `allow_methods` and `allow_headers` explicitly.

### [HIGH-03] Hardcoded Secrets, Unauthenticated Redis, and Timing-Unsafe Key Check
- **Locations:**
  - `tx-bph-02-backend/docker-compose.yml:6-8,20-23,36`
  - `tx-bph-02-backend/config.py:22`
  - `tx-bph-02-backend/main.py:154`
- **Finding:**
  1. `docker-compose.yml` hardcodes `POSTGRES_PASSWORD: coldchain_secret`, runs Redis with no password (`--requirepass`), and binds both `5433:5432` and `6380:6379` on all host interfaces (`0.0.0.0`).
  2. `config.py:22` ships a non-empty default `device_api_key = "tx-bph-02-dev-key"`. In `ENV=production`, forgetting to set `DEVICE_API_KEY` silently falls back to this public key.
  3. `verify_device_key` uses `x_device_key != cur.device_api_key` rather than constant-time `secrets.compare_digest`.
- **Remediation:** Fail startup in `ENV=production` if `device_api_key` is empty or matches dev/example defaults; use `secrets.compare_digest`; require Redis auth and bind Compose DB/Redis ports to `127.0.0.1` (or internal Compose network only).

### [HIGH-04] `joblib.load()` File-Path TOCTOU Window & Root Container Execution
- **Locations:** `tx-bph-02-backend/ml_residual.py:55-66`, `tx-bph-02-backend/Dockerfile:1-16`
- **Finding:** `load_and_verify()` hashes `self.model_path.read_bytes()` then passes `self.model_path` (path, not bytes) to `joblib.load()`, leaving a TOCTOU window on mutable filesystems. Additionally, `Dockerfile` runs Uvicorn as `root`.
- **Remediation:** Hash `model_bytes = self.model_path.read_bytes()` and load from `io.BytesIO(model_bytes)` after SHA-256 verification; add a non-root `USER` in `Dockerfile`.

### [HIGH-05] SQLite ALCOA+ Hash-Chain Fork Under Concurrency
- **Location:** `tx-bph-02-backend/database.py:222-247`
- **Finding:** While the docstring states *"Uses row-level locking on PostgreSQL (or immediate lock on SQLite) to prevent chain forks"*, the `else:` branch for SQLite issues a normal `SELECT` in SQLite's default `DEFERRED` transaction mode. Concurrent writers on SQLite read the same `prev_hash` before either writes, forking the hash chain.
- **Remediation:** Issue `BEGIN IMMEDIATE` (or acquire an in-process per-`batch_id` lock for SQLite) before reading `prev_hash` in `insert_telemetry_record`.

### [HIGH-06] PostgreSQL Lost-Update Race on `batch_status` (`tor_remaining_min`) & `aci_engine`
- **Location:** `tx-bph-02-backend/main.py:220-322`
- **Finding:** `_process_packet_sync` reads `get_batch_status(session, packet.batch_id)` *without* `pg_advisory_xact_lock` or `SELECT ... FOR UPDATE`, computes ML/Physics/ACI/TOR outside any lock, and only acquires `pg_advisory_xact_lock` later inside `insert_telemetry_record`. Two concurrent packets for the same batch will both compute TOR from the same stale `prev_state`, causing a lost TOR deduction.
- **Remediation:** Acquire the batch advisory lock (PostgreSQL) or batch mutex at the very start of the transaction in `_process_packet_sync`, before reading `prev_state` and `last_pt`.

### [HIGH-07] `LIGHT_TAMPER` Regime Silently Dropped by Stage 4 Rule Engine
- **Locations:** `tx-bph-02-backend/physics_rta.py:114-115`, `tx-bph-02-backend/rule_engine.py:413-474`
- **Verified Reproduction Output:**
  `1_LIGHT_TAMPER: LIGHT_TAMPER SAFE ZERO_TOUCH 0`
- **Finding:** `classify_regime` returns `"LIGHT_TAMPER"` when `light_exposed == 1 and door_open == 0`, but `evaluate_batch_state` only checks `COMPRESSOR_KILL`, `PROBE_GAMING`, and `DOOR_OPEN_OPS`. Thus `LIGHT_TAMPER` produces zero alerts, leaves `status="SAFE"`, and leaves `release_lane="ZERO_TOUCH"`.
- **Remediation:** Handle `LIGHT_TAMPER` in `evaluate_batch_state` (escalate `SAFE` -> `WARNING`, `ZERO_TOUCH` -> `HUMAN_QA_HOLD`, create/resolve a multilingual `LIGHT_TAMPER` alert).

### [HIGH-08] `LOW_RTA_RESCUE` Alert Is Unreachable Dead Code for `core_temp <= 8.0C`
- **Locations:** `tx-bph-02-backend/rule_engine.py:261-281, 396-412`
- **Verified Reproduction Output:**
  `3_LOW_RTA: WARNING HIGH_TURNOVER_URBAN 0` (at `core_temp=7.5`, `rta_hours_low=2.0h`)
- **Finding:** When `core_temp <= 8.0` and `rta_hours_low < 6.0`, `evaluate_batch_state` sets `status = "WARNING"` and `lsfo_priority = "HIGH_TURNOVER_URBAN"`, yet never emits the `LOW_RTA_RESCUE` multilingual alert (`build_multilingual_alert` line 261).
- **Remediation:** Emit `LOW_RTA_RESCUE` when `status != "QUARANTINED"` and `rta_hours_low < 6.0` (when `TOR_EXCURSION_ACTIVE` is not already active), and resolve it when `rta_hours_low >= 6.0`.

### [HIGH-09] Fixed `dt_min = 0.05` on Live `POST /telemetry` Undercounts TOR Exposure
- **Location:** `tx-bph-02-backend/main.py:414` (`ingest_telemetry`)
- **Finding:** `POST /telemetry` hardcodes `dt_min=0.05` (3 seconds). If an edge node reports every 60s or 5m (or drops packets intermittently) while `core_temp > 8.0°C`, TOR deducts only `0.05` min per packet instead of actual elapsed time since `last_pt`.
- **Remediation:** Compute `dt_min` from `(ts_dt - prev_dt).total_seconds() / 60.0` (bounded sensibly with a stale-gap warning/policy) in `_process_packet_sync` rather than hardcoding `0.05`.

### [HIGH-10] `MondrianACI` Multi-Worker Split-Brain, Synthetic Error Flooding, and Uncalibrated `pre_dispatch`
- **Locations:**
  - `tx-bph-02-backend/aci_margin.py:52-101`
  - `tx-bph-02-backend/main.py:54, 280-286, 600-606`
  - `tx-bph-02-backend/redis_store.py:68-79`
  - `tx-bph-02-backend/Dockerfile:16`
- **Finding:**
  1. `Dockerfile` runs `--workers 2`, giving each worker an independent in-memory `aci_engine`. `save_aci_state` blindly overwrites `txbph02:aci_state` in Redis without reloading or merging, losing the other worker's updates.
  2. `main.py:280` never supplies `observed_error_hours`; `aci_margin.py:73-75` fabricates `e_t = 0.8 + max(0.0, (t_amb_c - 38.0) * 0.45)`. Every 3s packet during a 46°C heatwave pushes `4.4` into the 60-sample window, saturating the calibration deque in 3 minutes.
  3. `pre_dispatch_gate` (`main.py:600`) constructs a throwaway `MondrianACI()`, ignoring any persisted Redis state.
- **Remediation:** Store/update ACI state atomically in Redis (Lua script / `WATCH` or single worker / per-batch calibration), feed real observed forecast residuals when available (and decouple synthetic heat stress from permanent calibration window pollution), and read shared ACI state in `/pre-dispatch`.

### [HIGH-11] Synchronous Blocking DB, ML, ODE, and Redis Calls Inside `async def` Endpoints
- **Location:** `tx-bph-02-backend/main.py:411-464` (`ingest_telemetry`, `ingest_telemetry_batch`)
- **Finding:** Both `async def` telemetry endpoints invoke `_process_packet_sync(...)` directly on the asyncio event loop, blocking WebSocket broadcasts, `/health`, and `/pre-dispatch` during PostgreSQL/SQLite I/O, LightGBM inference, ODE loops, and sync Redis calls.
- **Remediation:** Change routes to `def` (or wrap `_process_packet_sync` in `await asyncio.to_thread(...)` with proper thread-safe locking around shared state).

### [HIGH-12] Multi-Worker `demo_ambient_override_c` Split-Brain & Non-Recovering Sync Redis Client
- **Locations:** `tx-bph-02-backend/main.py:56, 656, 756`, `tx-bph-02-backend/redis_store.py:68-109`
- **Finding:**
  1. `demo_ambient_override_c` is an in-process global variable; with `--workers 2`, triggering `heatwave_46c` or `reset_batch` only updates one worker.
  2. In `redis_store.py:70-71`, if Redis is unavailable at startup (`self._sync_client is None`), `save_aci_state()` immediately returns and **never attempts to reconnect** later, even if Redis comes back online.
  3. In `redis_store.py:100-109`, `publish_ws_event` swallows exceptions without clearing `self._async_client = None`.
- **Remediation:** Store `demo_ambient_override_c` in Redis (with local fallback) or run 1 worker per container; add throttled reconnect logic to `save_aci_state()` and invalidate `_sync_client` / `_async_client` on connection errors.

---

## 4. Medium-Severity Findings

### [MED-01] Physics ODE Thermostat Cutoff Clamping & Cold-Ambient Bug
- **Location:** `tx-bph-02-backend/physics_rta.py:160-180`
- **Verified Reproduction Output:**
  `5_COLD_AMBIENT_RTA: 96.0` (at `t_amb_c=-5.0`, `air_temp=2.0`, `fan_amps=1.15`)
- **Finding:**
  1. Line 167 sets `q_net_air = max(0.0, q_wall - q_pack + door_infiltration_w)` when `t_air <= 3.5`. In cold ambient (`-5°C`), `q_wall < 0` is clamped to `0.0`, artificially preventing sub-zero cooling instead of simply turning `cooling_w` off (`q_wall - q_pack + door_infiltration_w`).
  2. Coarse `dt_sec = 300.0` with a hard cutoff at `3.5°C` causes bang-bang air-temperature oscillation (~2.8°C to ~4.8°C) in warm ambient.
  3. PCM buffer (`lines 172-177`) absorbs 75% of `q_pack` at all core temperatures rather than plateauing near the PCM melting band (`2–6°C`).

### [MED-02] `DOOR_OPEN_OPS` Blind Spot When `air_temp <= 12.0C`
- **Location:** `tx-bph-02-backend/physics_rta.py:108-117`
- **Verified Reproduction Output:**
  `2_DOOR_OPEN_LOW_AIR: NOMINAL` (for `door_open=1, air_temp=10.0, core_temp=5.0, light_exposed=1`)
- **Finding:** When `door_open == 1` and `air_temp <= 12.0` (or `core_temp >= 8.0`), `classify_regime` skips `DOOR_OPEN_OPS`, `PROBE_GAMING`, and `LIGHT_TAMPER`, returning `NOMINAL`.

### [MED-03] `TOR_EXCURSION_ACTIVE` Alert Not Resolved Upon `TOR_EXHAUSTED_LOCKOUT`
- **Location:** `tx-bph-02-backend/rule_engine.py:358-375`
- **Verified Reproduction Output:**
  `STEP2: QUARANTINED 0.0 ['TOR_EXHAUSTED_LOCKOUT'] ['COMPRESSOR_KILL', 'PROBE_GAMING', 'DOOR_OPEN_OPS']`
- **Finding:** When `TOR` hits `0.0` or `core_temp > max_tor_temp_c`, `TOR_EXHAUSTED_LOCKOUT` is raised while `TOR_EXCURSION_ACTIVE` remains `is_active = 1` permanently in `alerts_log`. Also `COMPRESSOR_KILL` / `DOOR_OPEN_OPS` alerts continue to be raised on already-quarantined batches.

### [MED-04] Silent Coercion of Unknown `drug_name` to `Trastuzumab` & Inconsistent `packaging_tier` Fallback
- **Locations:** `tx-bph-02-backend/rule_engine.py:102-107, 477`, `tx-bph-02-backend/ml_residual.py:91`, `tx-bph-02-backend/physics_rta.py:139`
- **Verified Reproduction Output:**
  `4_UNKNOWN_DRUG: Trastuzumab 1440.0`
- **Finding:** `get_molecule_profile("UnknownBiologic")` silently returns `Trastuzumab` (1440 min TOR), and `evaluate_batch_state` overwrites `batch_status["drug_name"]` to `"Trastuzumab"`. Meanwhile, `ml_residual.py:91` defaults unknown `packaging_tier` to `2.0` (`ACTIVE_REEFER`), while `physics_rta.py:139` defaults to `EPS_GEL`.

### [MED-05] `shap_reason` Is Hardcoded Heuristic Rules, Not TreeSHAP
- **Location:** `tx-bph-02-backend/ml_residual.py:102-118`
- **Finding:** Although exposed as `shap_reason` across API responses, alerts, and audit dossiers, no SHAP values are computed; `predict()` uses 4 static thresholds (`t_amb_c >= 40`, `solar_w_m2 >= 600`, `door_open == 1`, `pkg_code == 0.0`), ignoring `hour_of_day`, `lat`, `lon`, and `fan_amps`.

### [MED-06] `/pre-dispatch` Crashes on Open-Meteo `null`/Empty Arrays & Recommends `VIP_PCM` to `VIP_PCM`
- **Location:** `tx-bph-02-backend/main.py:480, 570-575, 617-623`
- **Finding:** `_fetch_nh16_weather` only checks `"hourly" in data and "temperature_2m" in data["hourly"]`. If `shortwave_radiation` is missing, lists are empty, or elements are `None`, `max(temps)` / `max(solars)` raises `TypeError`/`ValueError` (HTTP 500). Also, when `packaging == "VIP_PCM"` (or `ACTIVE_REEFER`) fails the dispatch gate, line 618 still outputs `"Upgrade to 60-hour VIP_PCM shipper"`.

### [MED-07] Missing Pydantic String Lengths, GPS Range Bounds, and Physical Temp Bounds
- **Location:** `tx-bph-02-backend/main.py:158-194, 553-556`, `tx-bph-02-backend/database.py:44-114`
- **Finding:** `batch_id`, `drug_name`, `qp_name`, `qp_license_id`, `origin`, and `destination` lack `max_length` constraints matching DB `String(64)`/`String(128)` columns, risking unhandled DB truncation `500` errors on PostgreSQL. `lat`/`lon` lack `[-90, 90]` / `[-180, 180]` bounds, and `core_temp <= -273.15` triggers an unhandled `ValueError` in `compute_usp_mkt` (HTTP 500).

### [MED-08] `.dockerignore` Does Not Exclude `.env` & Dependencies Lack Lockfile
- **Locations:** `tx-bph-02-backend/.dockerignore:1-8`, `tx-bph-02-backend/requirements.txt:1-16`
- **Finding:** `.dockerignore` excludes `.venv` and `*.db`, but omits `.env` and `.env.*` (and `tests/`), so `COPY . .` in `Dockerfile:12` bakes local `.env` secrets into the image. `requirements.txt` uses open `>=` ranges without a pinned lockfile, risking `joblib`/`lightgbm`/`scikit-learn`/`numpy` binary incompatibility.

### [MED-09] Test Suite Coverage & Isolation Gaps
- **Location:** `tx-bph-02-backend/tests/test_backend.py:1-475`
- **Finding:**
  - Tests share global `main.aci_engine` and `main.demo_ambient_override_c` without fixture reset.
  - `/pre-dispatch` test makes live outbound HTTP calls (`open-meteo.com`, `router.project-osrm.org`) instead of mocking `httpx`.
  - Zero tests for `redis_store.py`, PostgreSQL dialect paths, concurrency/SQLite locking, `LIGHT_TAMPER` end-to-end, `LOW_RTA_RESCUE`, alert resolution (`resolve_alert`), freeze-proximity (`0..2C`), out-of-order replay after live telemetry, or valid `X-Device-Key` acceptance in production.

### [MED-10] Rolling MKT Unweighted Window Covers Only ~6 Minutes at 3s Cadence
- **Location:** `tx-bph-02-backend/main.py:295-302`, `tx-bph-02-backend/rule_engine.py:110-123`
- **Finding:** `compute_usp_mkt` averages the last 120 raw readings equally without time-interval (`dt`) weighting. At 3s telemetry cadence, 120 samples represent only 6 minutes rather than cumulative transit exposure, and irregular offline intervals skew the mean.

---

## 5. Low-Severity Findings

1. **`nearest_gdp_hub` Uses Euclidean Degree Distance (`rule_engine.py:126-131`):** Ignores `cos(lat)` scaling instead of reusing `haversine_km` from `physics_rta.py:50`.
2. **`init_db()` Multi-Worker Race & No Schema Migrations (`database.py:167-179`, `Dockerfile:16`):** Two Uvicorn workers execute `metadata.create_all(engine)` concurrently on startup; no Alembic migration history exists for `pgdata` schema evolution.
3. **`sessionmaker` Instantiated on Every Request (`database.py:155`):** `get_session()` rebuilds `sessionmaker(bind=engine, ...)` per call instead of caching it with the engine.
4. **`/health` Does Not Probe DB or Refresh Redis Status (`main.py:383-393`):** Returns `{"status": "ok"}` even if PostgreSQL is unreachable, and reads cached `redis_store.available` without pinging Redis.

---

## 6. Frontend Technical Audit (`static/index.html`) — Impeccable 5-Dimension Rubric

| # | Dimension | Score (0–4) | Key Finding |
|---|---|:---:|---|
| 1 | Accessibility | **1** | **Verified detector failure:** `.pill.bad` `#ef4444` on `#1d2a38` = `3.9:1` (< 4.5:1 WCAG AA); all `<label>` elements lack `for` attributes; `<label>` misused for static KPI titles; no `<main>` landmark, `aria-live` regions, or `:focus-visible` styles |
| 2 | Performance | **2** | Mapbox GL JS/CSS (`~250KB+`) loaded render-blockingly in `<head>` even when `mapbox_access_token` is empty |
| 3 | Theming | **2** | CSS variables exist in `:root`, but 10+ button/pill/input/card hex colors are hard-coded; missing `color-scheme: dark` |
| 4 | Responsive Design | **2** | `.grid` uses `minmax(340px, 1fr)` with `18px` body padding (`376px` min width -> horizontal overflow on 320–360px phones); `.kpi-grid` locked at 3 columns; buttons ~30px tall (< 44px touch target) |
| 5 | Implementation Integrity | **1** | **Stored XSS** in `renderAlerts()` (`innerHTML`); **"Approve & Sign Report (QA)" button hardcodes `decision: "QUARANTINED"` and `Dr. S. Mohanty`** (`lines 433-436`); zero `res.ok` / `try-catch` error handling on `fetch()`; WebSocket overwrites KPI cards across batches |
| **Total** | | **8/20** | **Poor (major overhaul needed before production operator use)** |

### Frontend Positive Findings
- Clean semantic status color tokens (`--safe`, `--warn`, `--danger`), concise card layout, graceful Mapbox skip when no token is configured (`initMap()`), and practical multilingual alert preview (EN/OD/HI).

### Frontend Recommended Actions
1. **[P0] `/impeccable harden`:** Fix XSS in `renderAlerts()`, add `res.ok` / `try-catch` handling, replace hardcoded QP sign-off identity/decision with real inputs, and filter WebSocket updates by active `#batch-id`.
2. **[P1] `/impeccable audit` & `/impeccable polish`:** Fix `.pill.bad` contrast (`>= 4.5:1`), add `<label for>` associations, `<main>`, `aria-live`, `:focus-visible`, and `color-scheme: dark`.
3. **[P1] `/impeccable adapt`:** Lower `.grid` `minmax()` (e.g., `min(100%, 340px)`), stack `.kpi-grid` on `< 480px`, and enlarge touch targets (`>= 44px`).
4. **[P2] `/impeccable optimize`:** Lazy-load Mapbox GL JS/CSS only after `/config/public` returns a non-empty token.

---

## 7. Prioritized Remediation Roadmap

See [task.md](file:///Users/rohitjain/Developer/cold%20chain/tech-express-cold-chain/docs/plans/task.md) for the live execution tracker and task history ledger.
