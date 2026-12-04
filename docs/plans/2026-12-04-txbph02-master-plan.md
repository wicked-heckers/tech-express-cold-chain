# TX-BPH-02 Master Implementation Plan

> **For Antigravity:** Follow strict single-flow execution (`docs/plans/task.md`), TDD (`RED -> GREEN -> REFACTOR`), and verification-before-completion for each sequential task.

**Goal:** Close all 8 specification gaps in `tx-bph-02-backend` so the backend strictly satisfies `backendplan.md`, `Eastern India Biologics Cold Chain.md`, and `short explanation.md` while keeping the React frontend (`src/`) and all existing tests green.

**Architecture:** Modular extensions inside `tx-bph-02-backend/` preserving the existing 4-stage pipeline, SQLAlchemy PostgreSQL/SQLite portability, Redis/in-memory fallback, and `/api/*` + legacy endpoints.

**Tech Stack:** Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2.0, NumPy, LightGBM (frozen), Redis, ReportLab, Pytest, Docker Compose.

---

### TASK-020: Fixed-Step RK4 Two-Node Physics ODE & Counterfactual Engine
- **Files:** `tx-bph-02-backend/physics_rta.py`, `tx-bph-02-backend/tests/test_backend.py`
- **Deliverables:**
  1. Replace Euler integration with fixed-step RK4 (`dt = 60s`).
  2. Separate **Mode 1 Passive Shippers** (coolant enthalpy $H$ with piecewise phase-change $T_{\text{pcm}}(H)$ + non-AC cabin forcing $T_{\text{van}} = T_{\text{amb}} + 6.0 \cdot \min(I/950, 1.2)$) from **Mode 2 Active 14-ft Reefer** ($\alpha_{\text{roof}}=0.45, h_o=20$ when reefer, vs dark/parcel roof).
  3. Compute dual outputs on `PhysicsResult`: `rta_hours_mean` (nominal) AND `rta_counterfactual_hours` (compressor killed now, $\dot{Q}_{\text{comp}}=0$, exposing the ~3–6h rescue lead window), plus `physics_residual_c_hr` and `compute_physics_residual(...)`.

### TASK-021: Ingestion Resilience — Idempotency, RTC Clock-Skew, 3-Zone Probe, Hardware Sentinels & Hysteresis
- **Files:** `tx-bph-02-backend/database.py`, `tx-bph-02-backend/physics_rta.py`, `tx-bph-02-backend/redis_store.py`, `tx-bph-02-backend/main.py`, `tx-bph-02-backend/rule_engine.py`, `tx-bph-02-backend/tests/test_backend.py`
- **Deliverables:**
  1. Add `idempotency_key`, `device_ts_raw`, `clock_skew_flag`, `rear_temp`, `shock_g`, `light_lux`, `is_valid_reading`, `source_mode` columns (with additive SQLite/Postgres migration in `_ensure_migrations`).
  2. Short-circuit duplicate `idempotency_key` or `Idempotency-Key` header without mutating TOR, ACI, or hash chain (`duplicate_ignored: True`).
  3. RTC clock-skew gate: preserve `device_ts_raw`, substitute server `received_ts_utc` when timestamp precedes `2020-01-01`/dispatch-5m or leads server UTC by >2m (`clock_skew_flag=True`).
  4. DS18B20 sentinel filter (`85.0°C` >25°C jump, `-127.0°C`, outside `[-45, 110]`): store audit row with `is_valid_reading=False` and fire `SENSOR_FAULT_FILTERED` without corrupting freeze/TOR on transient probe spike; allow valid readings when single `rear_temp` is missing (`DEGRADED_SPATIAL_COVERAGE`).
  5. Add 3-zone spatial tamper check (`abs(rear_temp - air_temp) > 8.0`), non-thermal `shock_g > 3.5` / `light_lux > 500` checks, `MECHANICAL_COP_FAULT` (`fan_amps > 18.0` & residual > +2.5°C/hr), and Redis hysteresis windows (`ship:{id}:fault_window`) distinguishing benign <=20m dock door open from >20m sustained door violation.

### TASK-022: ALCOA+ DB Immutability Trigger, NABL Sensor Registry Lock, Fail-Closed Disposition & Dynamic LSFO
- **Files:** `tx-bph-02-backend/database.py`, `tx-bph-02-backend/rule_engine.py`, `tx-bph-02-backend/api_frontend.py`, `tx-bph-02-backend/main.py`, `tx-bph-02-backend/tests/test_backend.py`
- **Deliverables:**
  1. Add PostgreSQL (`trg_telemetry_immutable`) and SQLite triggers forbidding `UPDATE`/`DELETE` on `telemetry_logs`.
  2. Add `sensors_registry` table & idempotent seeders with NABL expiry check (`<= NOW() + 48h` blocked); enforce NABL check on `POST /api/shipments` (returns `422` when `nablValid=False`).
  3. Implement fail-closed 7-invariant `evaluate_arrival_disposition()` requiring `freeze_locked == False`, `tor_consumed_min == 0`, `tamper_flag_count == 0`, `max_gap_minutes <= 15`, `nabl_valid == True`, `chain_valid == True`, `non_thermal_excursions == 0` for `ZERO_TOUCH`.
  4. Enforce Dynamic LSFO boundary in QA sign-off (`freeze_locked == False`, `0 < tor_consumed <= budget`, `remaining_budget_ratio < 0.75` -> `LSFO_PRIORITY_HIGH` urban oncology center) and allow >=20 char justification check on `/audit-dossier/{id}/sign` & `/api/qa/{id}/sign-off`.

### TASK-023: Eastern India GDP Cold-Rooms Directory, Agri-Potato Exclusion, Rural Rescue Desert & Corridor Persistence
- **Files:** `tx-bph-02-backend/database.py`, `tx-bph-02-backend/rule_engine.py`, `tx-bph-02-backend/api_frontend.py`, `tx-bph-02-backend/main.py`, `tx-bph-02-backend/tests/test_backend.py`
- **Deliverables:**
  1. Add `cold_rooms_directory` table seeded across **NH-16** (Kolkata, Balasore, Cuttack, Bhubaneswar), **NH-19** (Dhanbad, Gaya, Patna, Ranchi), **NH-12-27** (Siliguri, Guwahati), PLUS blacklisted `AGRI_POTATO_STORE` nodes (Hooghly, Burdwan, Nalanda).
  2. Persist `corridor_id` in `batches_manifest` so `NH-19` & `NH-12-27` shipments stay on their true corridor instead of defaulting to `NH-16`.
  3. Implement `query_rescue_nodes()` (strictly `is_gdp_licensed=True AND compliance_status='ACTIVE'`) + `GET /rescue-nodes/{batch_id}` + `GET /api/shipments/{id}/rescue-nodes` reporting `verified_gdp_nodes`, `excluded_agri_count`, `1.28x` circuity road distance, and `rural_rescue_desert: True` + parametric insurance dual-trigger evidence bundle when no verified hub exists within `rta_low_hours` / radius.
  4. Add Bengali localized strings alongside Odia/Hindi/English in `build_multilingual_alert`.

### TASK-024: Circuit Breaker, Expanded Open-Meteo (Precip/Wind/3d) & Day-1 Physics-Only / Replay Mode Controls
- **Files:** `tx-bph-02-backend/config.py`, `tx-bph-02-backend/weather_service.py`, `tx-bph-02-backend/ml_residual.py`, `tx-bph-02-backend/main.py`, `tx-bph-02-backend/api_frontend.py`, `tx-bph-02-backend/tests/test_backend.py`
- **Deliverables:**
  1. Add `AsyncCircuitBreaker` (`CLOSED`/`OPEN`/`HALF_OPEN`) with Redis/memory state (`cb:{provider}:state`) protecting Open-Meteo and OSRM.
  2. Request `temperature_2m,shortwave_radiation,precipitation,wind_gusts_10m` with `forecast_days=3` and multi-waypoint support.
  3. Add `ml_residual_enabled: bool = True` and `replay_mode: bool = False` in `config.py` + runtime override in `redis_store.py`, exposing `POST /api/system/replay-mode` & `GET /api/system/status` (Day-1 Physics-Only returns static corridor priors + `delta_k_asset=1.0`, explicit governance mode in `/health` and `/audit-dossier/{id}`).

### TASK-025: Dead-Reckoning Watchdog, Optional MQTT Worker & Hardened WebSocket Broadcast
- **Files:** `tx-bph-02-backend/watchdog.py`, `tx-bph-02-backend/mqtt_worker.py`, `tx-bph-02-backend/config.py`, `tx-bph-02-backend/database.py`, `tx-bph-02-backend/main.py`, `tx-bph-02-backend/tests/test_backend.py`
- **Deliverables:**
  1. Track `max_gap_minutes` & `status` dead-reckoning transitions in `batch_status`.
  2. Implement `watchdog.py` (`check_dead_reckoning_once` + periodic loop): queries in-transit batches silent `> 15 min`, advances thermal physics using cached Open-Meteo weather, logs synthetic `DEAD_RECKONING` / fires `COMM_LOSS` alerts.
  3. Implement optional `mqtt_worker.py` (`MQTT_ENABLED=false` default, `txbph02/v1/+/telemetry` handler feeding `_process_packet_sync`).
  4. Upgrade `ConnectionManager.broadcast_local` to `asyncio.gather(..., return_exceptions=True)` with `2.0s` `asyncio.wait_for` timeout.

### TASK-026: ReportLab Vector ALCOA+ Audit PDF + Live Telemetry Residual & ACI Sync
- **Files:** `tx-bph-02-backend/requirements.txt`, `tx-bph-02-backend/pdf_generator.py`, `tx-bph-02-backend/api_frontend.py`, `tx-bph-02-backend/main.py`, `tx-bph-02-backend/tests/test_backend.py`
- **Deliverables:**
  1. Add `reportlab>=4.2.0` to `requirements.txt` and build `pdf_generator.py` streaming via `io.BytesIO()` with header banner, NABL sensor verification, thermal stability summary, *"Secondary Audit Artifact — Does Not Override Freeze Lockout"* MKT banner, vector `Drawing`/`LinePlot`, hash-chain table, QP signature block, and `X-Audit-SHA256` header on `/api/qa/{id}/report.pdf` and `/audit-dossier/{id}/pdf`.
  2. Wire real computed `physicsResidualCPerHr`, live `aci_engine` state & `heatwaveActive`, Bengali/Odia/Hindi alerts, real `nearestGdpHub` & distance, and corridor ID into `api_frontend.py` `_build_detail` and `_build_qa_dossier`.

### TASK-027: Full Verification, Pre-Demo Checklist Verification, Docker Rebuild & GitHub Push
- **Files:** `tx-bph-02-backend/tests/test_backend.py`, `docs/plans/task.md`
- **Deliverables:**
  1. Automated integration tests covering all 5 Pre-Demo Verification scenarios (`freeze_mkt_trap`, `door_open_15m`, `compressor_kill` + zero potato stores, offline backfill replay + intact hash chain, `REPLAY_MODE=true` zero-network gate).
  2. Rebuild Docker Compose stack cleanly, verify all `pytest -v`, `npm run typecheck`, `npm run test:run`, `npm run build`, `impeccable detect --json src/`, live curl verification, update `docs/plans/task.md`, and push `main` to GitHub.
