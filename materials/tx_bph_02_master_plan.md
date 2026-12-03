# TX-BPH-02 — AI/ML & Backend Integration Master Plan

> **Source Context:** [tx_bph_02_ai_ml_backend_context.md](tx_bph_02_ai_ml_backend_context.md)  
> **Target Codebase:** `tx-bph-02-backend/`  
> **Related Audit & Tracker:** `docs/plans/audit.md`, `docs/plans/task.md`

---

## 1. Current State: How AI/ML Is Implemented & Where

`tx-bph-02-backend/` already implements a hardened 4-stage physics-informed AI/ML and ALCOA+ GxP pipeline:

| Layer / Stage | Module / File | Current Implementation |
|---|---|---|
| **Stage 1: Grey-Box Physics ODE & Tamper Classifier** | `tx-bph-02-backend/physics_rta.py` | • **2-node ODE (`solve_rta_two_node_ode`):** Models `T_air` + `T_core` with sol-air roof temperature (`compute_sol_air_temp`), packaging tiers (`EPS_GEL`, `VIP_PCM`, `ACTIVE_REEFER`), and PCM latent-heat buffer (`1.5–6.5°C`), integrating forward to `core_temp >= 8.0°C` to output scalar `rta_hours_mean`.<br>• **5-Regime Classifier (`classify_regime`):** Disambiguates `COMPRESSOR_KILL`, `DOOR_OPEN_OPS`, `PROBE_GAMING`, `LIGHT_TAMPER`, and `NOMINAL` (with GPS motion check `estimate_vehicle_moving`). |
| **Stage 2: Frozen LightGBM Residual Predictor** | `tx-bph-02-backend/ml_residual.py`<br>`tx-bph-02-backend/train_model.py`<br>`tx-bph-02-backend/models/residual_lgbm_v1.joblib` | • **SHA-256 verified frozen LightGBM (`FrozenResidualPredictor`):** Verified at startup/load via `BytesIO` against `residual_lgbm_v1.sha256` (no online weight updates per EU GMP Annex 22).<br>• Predicts **corridor delay (`delta_t_delay_hours`)** and **insulation aging multiplier (`delta_k_asset`)** from 8 features `[t_amb_c, solar_w_m2, hour_of_day, lat, lon, fan_amps, door_open, packaging_code]`.<br>• Computes leave-one-out feature attribution (`shap_reason`). |
| **Stage 3: Conformal Safety Margin** | `tx-bph-02-backend/aci_margin.py` | • **Stratified Mondrian Adaptive Conformal Inference (`MondrianACI`):** Maintains separate 60-sample error deques and adaptive `alpha_t` (~89.3% target coverage) for `ACTIVE_REEFER` and `PASSIVE_SHIPPER`, plus instantaneous heat-stress margin above `38°C`, outputting `rta_hours_low`. |
| **Stage 4: GxP Rule Engine & Multilingual Alerts** | `tx-bph-02-backend/rule_engine.py` | • **Molecule Profiles (`MOLECULE_PROFILES`):** `Trastuzumab`, `Adalimumab`, `Insulin Glargine`, `Bevacizumab`, `Rituximab`, `Pegfilgrastim`.<br>• **USP `<1079.2>` Time-Weighted MKT** (`compute_time_weighted_mkt`) vs. **Hard Freeze Lockout** (`core_temp < 0.0` or `SENSOR_FAULT <= -50.0` → permanent `QUARANTINE_LOCKOUT`).<br>• Generates English, Odia, and Hindi alerts (`build_multilingual_alert`) with NH-16 GDP rescue hubs. |
| **Orchestration, Storage & UI** | `tx-bph-02-backend/main.py`<br>`tx-bph-02-backend/database.py`<br>`tx-bph-02-backend/redis_store.py`<br>`tx-bph-02-backend/static/index.html` | • FastAPI pipeline (`_process_packet_sync` offloaded via `asyncio.to_thread`), chronological replay (`_recompute_chronological_state`), ALCOA+ SHA-256 chained `telemetry_logs`, PostgreSQL/SQLite + Redis Pub/Sub + WebSocket `/ws/live`, QP Annex 16 dossier sign-off, and single-screen HTML dashboard. |

---

## 2. Gaps Between Existing Backend & Node 1 / Node 2 Hardware Spec

1. **Telemetry Contract & Endpoint Paths (`main.py` vs. Node 2):**
   - Existing backend expects `POST /telemetry` and `POST /telemetry/batch` with `{batch_id, timestamp (ISO), air_temp, core_temp, fan_amps, door_open, light_exposed, lat, lon, ...}`.
   - `tx_bph_02_ai_ml_backend_context.md` specifies `POST /api/telemetry` and `POST /api/telemetry/batch` from Node 2 ESP32 with `{device_id, batch_id, drug_type, timestamp_ms, offline_buffered, seq, air_temp_c, core_temp_c, ldr_raw, lite_open, reed_closed, compressor_current_a, compressor_on, ambient_temp_c}` (no GPS `lat/lon`, inverted `reed_closed` vs `door_open`, uppercase `drug_type` e.g. `TRASTUZUMAB`).
   - Node 2 also requires **`trigger_buzzer: bool`** and **`alert_level: str`** in the `POST` response to drive GPIO 26.
2. **Physics ODE Enhancements (`physics_rta.py`):**
   - `solve_rta_two_node_ode` returns only scalar `rta_hours_mean`—it does not yet return `rta_minutes`, `urgency_level`, or `projected_trajectory` (`[(t_min, core_temp_c), ...]`) for live dashboard plotting.
   - Online rolling calibration of effective `ua_wall` / `ua_pack` from live `(air_temp, core_temp)` deltas is not yet implemented.
3. **Sensor Fusion & Demo Edge Cases (`physics_rta.py`, `rule_engine.py`):**
   - **Stationary Bench Demo `COMPRESSOR_KILL`:** `classify_regime` suppresses `COMPRESSOR_KILL` when `vehicle_moving == False`. When Node 2 sends static/default coordinates during a bench demo, repeated packets with `dt_hours >= 1/60` set `vehicle_moving = False` and miss Act 2 (`COMPRESSOR_KILL`).
   - **Benign Door-Open Suppression (`BENIGN_INSPECTION_SUPPRESSED`):** `door_open == 1` currently triggers `DOOR_OPEN_OPS` immediately without distinguishing `< 120s` loading checks (core still `2–8°C`) from prolonged door-open excursions.
   - **Photodegradation Exposure (`PHOTODEGRADATION_EXPOSURE`):** Cumulative seconds with `lite_open == 1` are not yet accumulated per batch.
   - **Freeze Boundary:** `rule_engine.py` checks `core_temp < 0.0`, while `tx_bph_02_ai_ml_backend_context.md` specifies `core_temp_c <= 0.0`.
4. **Pre-Dispatch & ML Alignment (`ml_residual.py` vs. Context Spec):**
   - Existing backend uses **LightGBM delay/aging + Mondrian ACI on RTA** at `GET /pre-dispatch` (`rta_hours_low < rtt_high + 6.0h`).
   - `tx_bph_02_ai_ml_backend_context.md` also describes **LightGBM P10/P50/P90 quantile regressors + Split CQR** on arrival core temperature residuals (`POST /api/pre-dispatch/evaluate`).
5. **Missing `/api/*` Routes for Dashboard & Demo Reset:**
   - `GET /api/dashboard/state`, `POST /api/pre-dispatch/evaluate`, and `POST /api/demo/reset` are not yet exposed (currently `/audit-dossier/{batch_id}`, `/pre-dispatch`, `/demo/trigger/reset_batch`).

---

## 3. Master Implementation Plan

### Phase 1: Hardware-Compatible API & Node 2 Adapter Layer (`main.py`, `database.py`)
- Add `Node2TelemetryPacket` schema and `/api/*` routes (`/api/telemetry`, `/api/telemetry/batch`, `/api/dashboard/state`, `/api/pre-dispatch/evaluate`, `/api/demo/reset`) **alongside** existing `/telemetry`, `/pre-dispatch`, and `/audit-dossier/*` routes so all existing tests remain green.
- Map Node 2 fields cleanly:
  - `air_temp_c` → `air_temp`, `core_temp_c` → `core_temp`
  - `compressor_current_a` → `fan_amps`
  - `reed_closed == 0` → `door_open = 1` (`reed_closed == 1` → `door_open = 0`)
  - `lite_open` → `light_exposed`
  - `timestamp_ms` → ISO-8601 UTC string
  - `drug_type` normalization (`TRASTUZUMAB` → `Trastuzumab`, `INSULIN_GLARGINE` → `Insulin Glargine`, `ADALIMUMAB` → `Adalimumab`)
  - Default NH-16 coordinates when GPS is omitted (`lat=20.4625, lon=85.8830`)
- Return `trigger_buzzer: bool` and `alert_level: str` on telemetry responses (`True` on `COMPRESSOR_KILL`/`COMPRESSOR_SABOTAGE`, `LIGHT_TAMPER`/`TAMPER_OR_REED_BYPASS`, `PROBE_GAMING`, `HARD_FREEZE_LOCKOUT`, `TOR_EXHAUSTED_LOCKOUT`, or `rta_minutes < 30`).

### Phase 2: Physics ODE Trajectory & Online Calibration (`physics_rta.py`)
- Add `project_rta_trajectory(...)` (while keeping `solve_rta_two_node_ode` backward-compatible) to output:
  - `rta_minutes`
  - `urgency_level` (`NOMINAL`, `ELEVATED`, `CRITICAL`, `EXCURSION`)
  - `projected_trajectory` (`[{"t_min": ..., "core_temp_c": ..., "air_temp_c": ...}, ...]`)
- Add bounded online exponential-smoothing calibration of effective `ua_wall` / `ua_pack` from consecutive `(air_temp, core_temp, dt)` observations.

### Phase 3: Layer 2/3 Pre-Dispatch ML Alignment (`train_model.py`, `ml_residual.py`, `aci_margin.py`)
- Preserve the existing **SHA-256 verified frozen LightGBM + Mondrian ACI** pipeline (EU GMP Annex 22 + conformal coverage).
- Add **LightGBM P10/P50/P90 Quantile + Split CQR** arrival-temperature residual models (frozen with SHA-256 verification) to power `POST /api/pre-dispatch/evaluate` with both `rta_hours_low` and `conformal_temp_interval_c = [low, high]` for the `46°C` heatwave simulation.

### Phase 4: Sensor Fusion & GxP Compliance Refinements (`physics_rta.py`, `rule_engine.py`, `database.py`)
- Fix stationary bench-demo `COMPRESSOR_KILL`: only suppress via `vehicle_moving == False` when real GPS movement is actively tracked, so stationary bench demos still trigger `COMPRESSOR_KILL` when `fan_amps < 0.08` and `door_open == 0`.
- Track per-batch `door_open_duration_s` and `cumulative_light_sec` in `batch_status` (additive SQLite/PostgreSQL migration) to support `BENIGN_INSPECTION_SUPPRESSED` (`< 120s` lid check while `core_temp` stays `2–8°C`) and `PHOTODEGRADATION_EXPOSURE`.
- Align freeze boundary check (`core_temp <= 0.0`).

### Phase 5: Dashboard UI & End-to-End Verification (`static/index.html`, `tests/test_backend.py`)
- Add live **Air vs. Core + Projected RTA Trajectory** chart, `RTA` countdown gauge, and `POST /api/pre-dispatch/evaluate` `46°C` heatwave simulator panel in `static/index.html`.
- Expand `tests/test_backend.py` to test all **4 Hackathon Demo Acts** across both `/telemetry` and Node 2 `/api/telemetry` + `/api/telemetry/batch` payloads, and verify the full test suite passes.

---

## 4. Open Decisions Before Execution

1. **ML Strategy for Pre-Dispatch:** Keep the existing Frozen LightGBM (delay/aging) + Mondrian ACI and *extend* with Split CQR quantile intervals for `/api/pre-dispatch/evaluate`, or replace the existing delay/aging models?
2. **Freeze & TOR Thresholds:** Keep regulatory TOR budgets (`Trastuzumab = 1440 min`, `Adalimumab = 20160 min`, `Insulin Glargine = 40320 min`) or switch to the demo-scaled `60 / 90 / 120 min` budgets from `tx_bph_02_ai_ml_backend_context.md`?
