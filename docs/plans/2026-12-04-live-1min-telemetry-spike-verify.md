# TX-BPH-02 1-Minute Live Telemetry, Spike Detection, Drug Life-Expectancy & Public Batch Verification Implementation Plan

> **For Antigravity:** Execute task-by-task in single-flow mode, updating `docs/plans/task.md` after each verified task.

**Goal:** Upgrade TX-BPH-02 with 1-minute hardware telemetry ingestion, real-time spike/change detection & contiguous `<ReferenceArea>` segment highlighting, a dynamic 6-biologic Life-Expectancy (TOR) state machine + cross-drug counterfactual comparator, a public `/verify` batch/lot verification portal, and a standalone 1-minute hardware simulation feeder script.

**Architecture:** Extend the existing FastAPI + SQLAlchemy 2.0 (`psycopg` / SQLite test fallback) + Redis + React 19 + Recharts platform cleanly by adding `drugs_catalog` and `excursion_segments` tables, dedicated `spike_detector.py` and `drug_life_engine.py` modules, `/api/v1/*` telemetry/simulator/public-verify/audit-PDF endpoints, `scripts/hardware_sim_1min.py`, an enhanced `/shipments/:id` Spike-Highlight & 6-Drug Comparator Studio, and a public `/verify` route—while keeping all existing `/api/*`, `/telemetry`, and legacy tests 100% backward-compatible.

**Tech Stack:** Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2.0, PostgreSQL 16 + SQLite, Redis 7 (memory fallback), NumPy, ReportLab, React 19, TypeScript, Vite, Tailwind CSS v4, Recharts, Lucide React, Pytest, Vitest.

---

### Task 1 (`TASK-045`): Drugs Catalog, Excursion Segments Schema & Seed Data

**Files:**
- Modify: `tx-bph-02-backend/database.py`
- Modify: `tx-bph-02-backend/tests/test_backend.py`

**Details:**
1. Add `drugs_catalog` table (`drug_id` PK, `display_name`, `brand_ref`, `nominal_min_c`, `nominal_max_c`, `hard_freeze_lockout_c`, `tor_policy`, `tor_max_c`, `ceiling_lockout_c`, `tor_budget_minutes`, `allow_re_refrigeration`, `requires_formulation_check`, `shake_sensitive`, `light_sensitive`, `agitation_shock_limit_g`, `agitation_rms_limit_g`, `max_tilt_deg`, `max_lux`, `label_reference_note`, `is_custom_formulation`).
2. Add `excursion_segments` table (`segment_id` PK, `batch_id` indexed, `segment_type`, `severity`, `start_ts_utc`, `end_ts_utc`, `duration_minutes`, `start_temp_c`, `peak_temp_c`, `min_temp_c`, `max_rate_c_per_min`, `peak_shock_g`, `tor_minutes_deducted`, `summary_reason`, `chart_color_hex`, `is_active`).
3. Extend `telemetry_logs`, `batch_status`, and `batches_manifest` via `_ensure_migrations` with non-breaking additive columns (`delta_core_1m`, `delta_air_1m`, `rolling_slope_5m`, `z_score_15m`, `air_core_spread_c`, `anomaly_type`, `tor_minutes_deducted`, `vibration_rms_g`, `max_tilt_deg`, `speed_kmh`, `ambient_c`, `comm_link`; `lot_number`, `carton_qr_code`, `formulation_brand`, `tor_budget_minutes`, `tor_consumed_minutes`, `tor_clock_started_utc`, `projected_expiry_utc`, `freeze_locked`, `ceiling_breached`, `agitation_locked`, `tamper_flag_count`, `usability_verdict`).
4. Seed `drugs_catalog` with the exact 6 clinical profiles (`trastuzumab` `FORMULATION_DEPENDENT` `0` min default, `adalimumab` `SINGLE_PERIOD_TOR` `20160` min `allow_re_refrigeration=False`, `insulin_glargine` `CONDITIONAL_TOR` `40320` min `30.0°C` / `37.0°C` ceiling, `bevacizumab` `STRICT_NO_RT_ASSUMPTION` `0` min, `rituximab` `STRICT_2_TO_8_UNOPENED` `0` min, `pegfilgrastim` `CUMULATIVE_TOR` `2880` min / 48h) plus realistic seeded v1 demo shipments (`LOT-ADA-TOR-OK`, `LOT-BEV-BREACH-01`, `LOT-INS-FREEZE-02`, `LOT-PEG-BUMP-03`) with multi-hour 1-minute telemetry & segments.

**Verification:** `pytest tests/test_backend.py -k "drugs_catalog or excursion_segments" -v`

---

### Task 2 (`TASK-046`): Real-Time 1-Minute Spike Detector & Drug Life-Expectancy Engine

**Files:**
- Create: `tx-bph-02-backend/spike_detector.py`
- Create: `tx-bph-02-backend/drug_life_engine.py`
- Modify: `tx-bph-02-backend/tests/test_backend.py`

**Details:**
1. `spike_detector.py`:
   - `compute_tick_metrics(current_row, recent_valid_rows)` using NumPy/Python OLS for 5-min slope, 15-min rolling z-score (`sigma >= 0.15`), `delta_core_1m`, `delta_air_1m`, and `air_core_spread_c`.
   - `classify_1m_anomaly(...)` implementing priority order: `SENSOR_GLITCH_FILTERED` (`85.0°C` / `-127.0°C` / outside `[-45, 110]°C`), `FREEZE_CRITICAL` (`<= 0°C`), `CEILING_BREACH`, `COMPRESSOR_KILL_SPIKE`, `PROBE_GAMING_TAMPER`, `BENIGN_DOOR_SPIKE` (alarm suppressed), `TOR_BURN_ACTIVE`, `RAPID_TEMP_SPIKE` / `RAPID_TEMP_DROP` (inside 2–8°C on `|delta_core| >= 0.6` or `|slope_5m| >= 0.35` or `|z| >= 3.0`), `IMU_ROAD_BUMP`, `OFFLINE_DATA_GAP` (`dt > 3.0m`), `NONE`.
   - `rebuild_excursion_segments(rows, drug_profile)` merging contiguous ticks into `excursion_segments` cleanly even after out-of-order offline flash backfill.
2. `drug_life_engine.py`:
   - `evaluate_drug_timeline(rows, drug_profile)` enforcing `SINGLE_PERIOD_TOR` (`Adalimumab` 14d non-resettable warm clock after ≥2 min `>8°C`), `CUMULATIVE_TOR` (`Pegfilgrastim` 48h), `CONDITIONAL_TOR` (`Insulin Glargine` 28d@30°C, >37°C hard discard), `STRICT_NO_RT_ASSUMPTION` / `STRICT_2_TO_8_UNOPENED` / `FORMULATION_DEPENDENT` (`0` min default, `VERIFY_FORMULATION_LABEL` for `trastuzumab`), `freeze_locked` irreversibility, IMU agitation lock, and USP `<1079.2>` MKT comparator (`mkt_falsely_passes_freeze`).
   - `evaluate_all_drugs_counterfactual(rows, drugs_catalog)` running the identical 1-minute telemetry stream across all catalog drugs.

**Verification:** `pytest tests/test_backend.py -k "spike_detector or drug_life" -v`

---

### Task 3 (`TASK-047`): `/api/v1` Endpoints, 1-Min Ingestion, Simulator Controls, Verify & PDF

**Files:**
- Create: `tx-bph-02-backend/api_v1.py`
- Modify: `tx-bph-02-backend/pdf_generator.py`
- Modify: `tx-bph-02-backend/main.py`
- Modify: `tx-bph-02-backend/tests/test_backend.py`

**Details:**
1. Implement `api_v1.py` router (`/api/v1/...`) with Pydantic v2 strict models (`extra="forbid"`, finite float validators rejecting `NaN`/`Inf`):
   - `GET /api/v1/drugs`, `POST /api/v1/drugs/formulations`
   - `GET /api/v1/shipments`, `POST /api/v1/shipments`
   - `POST /api/v1/telemetry/ingest` (shared ingestion + advisory lock + idempotency + clock-skew + glitch filter + spike detection + TOR + WS broadcast)
   - `GET /api/v1/shipments/{shipment_id}/dashboard`
   - `GET /api/v1/shipments/{shipment_id}/evaluate-all-drugs`
   - `POST /api/v1/simulator/control` (`start`/`stop`, `speed`: `1x` | `10x` | `60x`) & `POST /api/v1/simulator/inject/{scenario}` (`thermal_spike_compressor_kill`, `silent_freeze_minus_2_5c`, `benign_door_open_15m`, `tor_burn_room_temp_22c`, `road_bump_imu_6_2g`, `offline_lora_flash_backfill`)
   - `GET /api/v1/qa/queues`, `POST /api/v1/qa/{shipment_id}/signoff`, `GET /api/v1/shipments/{shipment_id}/verify-chain`, `GET /api/v1/shipments/{shipment_id}/audit-pdf` (ReportLab PDF with Highlighted Spikes & Change Events table + `X-Audit-SHA256`)
   - `GET /api/v1/public/verify/{lot_or_shipment_id}` (sanitized public batch/lot verification handling split legs, redacting live GPS/driver PII, running live SHA-256 verification)
2. Wire `WS /ws/telemetry/{shipment_id}` and background 1-minute simulator emitter task inside `main.py`.
3. Update `mqtt_worker.py` to accept `txbph02/v1/{device_id}/telemetry` rich 1-minute JSON payloads as well as legacy payloads.

**Verification:** Full `pytest -v` covering all acceptance tests in `live data.md` Section 6 (idempotency, 2h `-2.5°C` MKT lie, 3h `18°C` 6-drug split, out-of-order flash backfill, `6.2G` IMU pothole, ReportLab PDF `X-Audit-SHA256`, public `/verify`).

---

### Task 4 (`TASK-048`): Standalone 1-Minute Hardware Telemetry Simulation Feeder Script

**Files:**
- Create: `tx-bph-02-backend/scripts/hardware_sim_1min.py`
- Modify: `tx-bph-02-backend/tests/test_backend.py`

**Details:**
1. Build an async Python CLI feeder (`python scripts/hardware_sim_1min.py`) supporting:
   - `--base-url http://localhost:8080`, `--shipment-id`, `--speed 1x|10x|60x`, `--ticks`, `--scenario nominal|tor_burn|freeze_trap|compressor_kill|benign_door_open|road_bump|flash_backfill|all_scenarios`, `--mqtt-host` (optional MQTT publish alongside HTTP `/api/v1/telemetry/ingest`).
   - Realistic ESP32 + glycol core / evaporator air / rear door / ambient thermal dynamics, compressor CT clamp, door reed, light lux, 6-axis IMU (`peak_shock_g`, `vibration_rms_g`, `max_tilt_deg`), GPS along NH-16/NH-19/Siliguri, and comm link cycling (`4G`, `2G`, `LORA_IN865`, `FLASH_BACKFILL`).
   - Can also run a `--one-shot` / `--batch-demo` mode to seed realistic multi-hour history on demand.

**Verification:** Execute `python scripts/hardware_sim_1min.py --ticks 10 --speed 60x --scenario all_scenarios` against the running backend and verify live ingestion & spike segments.

---

### Task 5 (`TASK-049`): Frontend Types, API Client & TopStatusBar 1-Min Pulse

**Files:**
- Modify: `src/api/types.ts`
- Modify: `src/api/client.ts`
- Modify: `src/components/layout/TopStatusBar.tsx`
- Modify: `src/components/layout/AppShell.tsx`

**Details:**
1. Add TypeScript interfaces for `DrugCatalogEntry`, `ExcursionSegment`, `Telemetry1mPoint`, `LifeExpectancySummary`, `MktVsEngineComparator`, `ShipmentDashboardV1`, `AllDrugsEvaluationRow`, `PublicVerifyResponse`, and simulator controls.
2. Add typed API client functions (`getV1Drugs`, `addCustomDrugFormulation`, `getV1Shipments`, `getV1ShipmentDashboard`, `evaluateAllDrugs`, `controlSimulator`, `injectSimulatorScenario`, `verifyPublicBatch`, `downloadV1AuditPdf`) with graceful offline/replay fallback support.
3. Add 1-minute live telemetry countdown pulse (`Next packet in XXs`) + `1x / 10x / 60x` simulator speed controls in `TopStatusBar.tsx` and `/verify` navigation link in `AppShell.tsx`.

**Verification:** `npm run typecheck`

---

### Task 6 (`TASK-050`): Highlighted 1-Minute Telemetry Chart, Spike Timeline & 6-Drug Comparator Studio (`/shipments/:id`)

**Files:**
- Modify: `src/components/charts/ThreeZoneTempChart.tsx`
- Create: `src/components/telemetry/DrugLifeExpectancyStrip.tsx`
- Create: `src/components/telemetry/SpikeTimelineDrawer.tsx`
- Create: `src/components/telemetry/AllDrugsComparator.tsx`
- Modify: `src/pages/ShipmentSimulatorPage.tsx`
- Modify: `src/pages/__tests__/ShipmentSimulatorPage.test.tsx`

**Details:**
1. Enhance `ThreeZoneTempChart.tsx` to accept optional `highlightedSegments?: ExcursionSegment[]`, `torMaxTempC?: number`, `selectedSegmentId?: number | null`, and `onSelectSegment` — rendering Recharts `<ReferenceArea>` vertical bands color-coded by segment type (Crimson freeze/ceiling, Amber TOR burn, Orange rapid `dT/dt` spike, Blue dashed benign door open, Violet IMU shock, Slate offline gap) and enriched tooltip showing `deltaCore1m`, `rollingSlope5m`, `ctAmps`, `peakShockG`, and `anomalyType`.
2. Add `DrugLifeExpectancyStrip`, `SpikeTimelineDrawer` (clickable jump/highlight), and `AllDrugsComparator` ("Same Telemetry Across All 6 Drugs" + "Why MKT Lies" + 1-min hardware simulator injector controls + Trastuzumab formulation selector) to `ShipmentSimulatorPage.tsx` while keeping all existing test selectors and behaviors intact.

**Verification:** `npm run test:run -- src/pages/__tests__/ShipmentSimulatorPage.test.tsx`

---

### Task 7 (`TASK-051`): Public Batch Verification Portal (`/verify`) & Tests

**Files:**
- Create: `src/pages/PublicVerifyPage.tsx`
- Create: `src/pages/__tests__/PublicVerifyPage.test.tsx`
- Modify: `src/App.tsx`
- Modify: `src/App.test.tsx`

**Details:**
1. Create `/verify` mobile-first public batch verification route (`PublicVerifyPage.tsx`) supporting Lot/Shipment input, QR scan/file fallback, quick-fill demo chips (`LOT-ADA-TOR-OK`, `LOT-BEV-BREACH-01`, `LOT-INS-FREEZE-02`, `LOT-PEG-BUMP-03`), Traffic-Light verdict banner, 4 integrity tiles (Thermal/TOR, Freeze Lock, Road Bump IMU, SHA-256 Chain), and multi-leg corridor breakdown with zero PII/GPS leak.
2. Add Vitest unit/integration tests for `PublicVerifyPage` and `/verify` routing.

**Verification:** `npm run typecheck && npm run test:run && npm run build`

---

### Task 8 (`TASK-052`): Full-Stack Docker Rebuild, Simulation Feeder Run & End-to-End Verification

**Files:**
- Modify: `docs/plans/task.md`
- Modify: `README.md` (document `/api/v1`, `/verify`, and `scripts/hardware_sim_1min.py`)

**Details:**
1. Rebuild & restart Docker Compose stack (`txbph02-backend`, `txbph02-postgres`, `txbph02-redis`).
2. Run full `pytest -v` inside Docker and `npm run typecheck && npm run test:run && npm run build`.
3. Run `scripts/hardware_sim_1min.py` against live backend and verify `/api/v1/shipments`, `/api/v1/shipments/{id}/dashboard`, `/api/v1/shipments/{id}/evaluate-all-drugs`, `/api/v1/public/verify/LOT-ADA-TOR-OK`, and `/api/v1/shipments/{id}/audit-pdf` return `200 OK`.
