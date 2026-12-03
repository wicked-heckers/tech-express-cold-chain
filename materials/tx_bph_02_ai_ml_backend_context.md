# TX-BPH-02 — Smart Pharmaceutical Cold-Chain Transport Monitor
## Master Context & AI/ML Implementation Plan (For Antigravity)

### 1. Project Overview & Hackathon Context
- **Project ID:** `TX-BPH-02`
- **Location / Environment:** 24-Hour Hackathon in Bhubaneswar, Odisha, India (extreme summer heatwave simulation up to $46^\circ\text{C}$).
- **Goal:** Build a real-time, physics-informed IoT + AI/ML pharmaceutical cold-chain monitoring system capable of detecting compressor sabotage, suppressing false door-opening alarms, surviving cellular dead zones via edge buffering, enforcing strict GxP freeze/heat quarantine rules, and assessing pre-dispatch route weather risk.
- **Current Focus:** **AI/ML, FastAPI Backend, and Dashboard Integration** (Hardware Node 1 is complete and verified; Node 2 hardware pinout and JSON contract are locked in below).

---

### 2. Verified Hardware Architecture & Telemetry Contract

#### A. Node 1: Cargo Box Sensor Node (Completed & Verified)
- **Hardware:** ESP32 DevKit V1 (`esp32` core `v3.3.13`, `Huge APP` partition) mounted inside an insulated Thermocol cooler box, powered by a 5V USB power bank (100% wireless).
- **Sensors:**
  - `DS18B20 #1` (GPIO 4): Bare air temperature inside cooler ($^\circ\text{C}$).
  - `DS18B20 #2` (GPIO 4): Submerged in a sealed vial of **55% glycerin + 45% water** (liquid biologic thermal inertia proxy; does not freeze at $0^\circ\text{C}$).
  - `HW-072 LDR Module` (GPIO 19, digital read): Hardware-calibrated via trimmer potentiometer (`1` = bright / lid open, `0` = dark / lid closed).
- **BLE Broadcast (`TX-BPH-02-CARGO`):**
  - Service UUID: `4fafc201-1fb5-459e-8fcc-c5c9c331914b`
  - Characteristic UUID: `beb5483e-36e1-4688-b7f5-ea07361b26a8` (Notify every 2s)
  - Raw Node 1 JSON:
    ```json
    {
      "seq": 1,
      "air": 4.25,
      "core": 3.80,
      "ldr": 0,
      "lite": 0
    }
    ```

#### B. Node 2: Cabin Gateway & Compressor Simulator (Pinout & Schema Locked)
- **Hardware:** ESP32 DevKit V1 connected via USB to laptop, scanning Node 1 via BLE, reading cabin/reefer sensors, buffering to `LittleFS` during Wi-Fi dropouts, and POSTing JSON to FastAPI over HTTP.
- **Cabin Sensors:**
  - `ACS712-05B` Current Sensor (`GPIO 34` via `10kΩ/20kΩ` divider): Measures 12V cooling fan current (`~0.25–0.35 A` when ON, `0.00 A` when SPST sabotage switch is flipped OFF).
  - `NO Magnetic Reed Switch` (`GPIO 27`, `INPUT_PULLUP`): Detects cooler lid open/close state. Because it is Normally Open (NO) and can fail silently if disconnected, the backend MUST cross-check reed state against Node 1's `lite` (LDR) flag and sudden `air` temperature jumps.
  - `Active Piezo Buzzer` (`GPIO 26`): Triggers local cabin audible alarm on compressor shutoff, tamper, or freeze excursion.

#### C. Unified Telemetry JSON Payload (`POST /api/telemetry`)
Node 2 sends the following JSON object (single packet when online, or batch array via `POST /api/telemetry/batch` when flushing `LittleFS` after a dead-zone outage):

```json
{
  "device_id": "TX-BPH-02-GATEWAY",
  "batch_id": "BATCH-OD-2026-001",
  "drug_type": "TRASTUZUMAB",
  "timestamp_ms": 1733280000000,
  "offline_buffered": false,
  "seq": 42,
  "air_temp_c": 5.10,
  "core_temp_c": 3.85,
  "ldr_raw": 0,
  "lite_open": 0,
  "reed_closed": 1,
  "compressor_current_a": 0.29,
  "compressor_on": true,
  "ambient_temp_c": 36.5
}
```

---

### 3. Five-Layer Physics-Informed AI/ML & Compliance Architecture

Build the Python backend (`FastAPI`) around these 5 modular, low-latency engines:

#### Layer 1: Two-Node Grey-Box Physics ODE (Remaining Thermal Autonomy — RTA)
- **Purpose:** Predicts exact future core medicine temperature and computes **Remaining Thermal Autonomy (RTA)** (minutes remaining until `core_temp_c` hits the **$8.0^\circ\text{C}$** spoilage threshold) when the compressor shuts off or ambient heat spikes—without needing massive historical fleet training data.
- **Mathematical Formulation (Euler / RK4 Forward Integration at $\Delta t = 1\text{ s}$):**
  $$\frac{dT_{\text{air}}}{dt} = \frac{T_{\text{amb}} - T_{\text{air}}}{R_{\text{wall}} \cdot C_{\text{air}}} - \frac{T_{\text{air}} - T_{\text{core}}}{R_{\text{vial}} \cdot C_{\text{air}}} - \frac{\dot{Q}_{\text{cool}}(I_{\text{comp}})}{C_{\text{air}}}$$
  $$\frac{dT_{\text{core}}}{dt} = \frac{T_{\text{air}} - T_{\text{core}}}{R_{\text{vial}} \cdot C_{\text{core}}}$$
- **Online Parameter Calibration:** Dynamically refine effective $R_{\text{wall}}$ and $R_{\text{vial}}$ using rolling least-squares / exponential smoothing from live `(air_temp_c, core_temp_c)` deltas during transit.
- **Output:** `rta_minutes` (e.g., `98.5` mins), `projected_trajectory` (array of `(t_min, core_temp_c)` for dashboard plotting), and `urgency_level`.

#### Layer 2: LightGBM Quantile Regression (`P10 / P50 / P90`)
- **Purpose:** Captures **unmodeled thermal residuals** (humidity latent heat, urban traffic idling, solar roof radiation) on top of the baseline physics ODE for route planning.
- **Implementation:**
  - Generate a physics-perturbed synthetic calibration/training dataset (e.g., 2,000 simulated Odisha freight trips varying ambient temp $25^\circ\text{C}\text{–}48^\circ\text{C}$, relative humidity $30\%\text{–}95\%$, transit duration $1\text{–}12\text{ hrs}$, traffic idling factor, and insulation grade `EPS_STANDARD` vs. `VIP_INSULATED`).
  - Train three lightweight `lightgbm.LGBMRegressor(objective='quantile', alpha=q)` models for `q in [0.10, 0.50, 0.90]` predicting arrival core temperature residual $\Delta T_{\text{resid}} = T_{\text{actual}} - T_{\text{ODE}}$.

#### Layer 3: Split Conformal Quantile Regression (CQR) — Pre-Dispatch Risk Guard
- **Purpose:** Wraps LightGBM's `P10` and `P90` quantile predictions with distribution-free statistical coverage guarantees ($\alpha = 0.10 \rightarrow 90\%$ coverage).
- **Calibration Step:** Compute nonconformity scores $E_i = \max(\hat{q}_{0.10}(X_i) - Y_i,\; Y_i - \hat{q}_{0.90}(X_i))$ on a held-out calibration split and take the $(1-\alpha)$ empirical quantile $Q_{1-\alpha}(E)$.
- **Prediction Interval:**
  $$C(X_{\text{new}}) = \left[\hat{q}_{0.10}(X_{\text{new}}) - Q_{1-\alpha}(E),\;\; \hat{q}_{0.90}(X_{\text{new}}) + Q_{1-\alpha}(E)\right]$$
- **Pre-Dispatch Decision Logic:** If upper conformal bound $> 8.0^\circ\text{C}$ (e.g., during a simulated **$46^\circ\text{C}$ Odisha heatwave** with `EPS_STANDARD`), return `DISPATCH_BLOCKED` with actionable mitigations (`UPGRADE_TO_VIP_BOX` or `SHIFT_TO_NIGHT_TRANSIT`).

#### Layer 4: Multi-Sensor Fusion & Tamper/Sabotage Classifier
Contextual rule + anomaly state machine fusing all 5 telemetry streams:
1. **`COMPRESSOR_SABOTAGE` (CRITICAL):** `compressor_current_a < 0.08` AND `reed_closed == 1` $\rightarrow$ Driver turned off reefer unit to save diesel while lid is shut. Triggers immediate RTA countdown + bilingual Odia/Hindi driver/supervisor alert payload.
2. **`BENIGN_INSPECTION_SUPPRESSED` (INFO):** (`reed_closed == 0` OR `lite_open == 1`) AND `air_temp_c` spikes $> 8^\circ\text{C}$ for $< 120\text{ s}$ WHILE `core_temp_c` remains within $[2.0^\circ\text{C}, 8.0^\circ\text{C}]$ $\rightarrow$ Suppresses false spoilage alarm during brief loading checks.
3. **`TAMPER_OR_REED_BYPASS` (HIGH):** `reed_closed == 1` AND `lite_open == 1` $\rightarrow$ Catches lid pry-open tamper or silent disconnect/bypass on the Normally Open (NO) magnetic reed switch.
4. **`PHOTODEGRADATION_EXPOSURE` (WARNING):** Cumulative seconds where `lite_open == 1` exceeds drug-specific light budget.

#### Layer 5: Drug-Specific GxP Stability & Instant Freeze Lockout
- **Drug Profiles Database:**
  - `INSULIN_GLARGINE`: Safe $[2.0^\circ\text{C}, 8.0^\circ\text{C}]$, TOR budget above $8^\circ\text{C}$ = `120 min`, Freeze threshold = `0.0°C`.
  - `TRASTUZUMAB`: Safe $[2.0^\circ\text{C}, 8.0^\circ\text{C}]$, TOR budget above $8^\circ\text{C}$ = `60 min`, Freeze threshold = `0.0°C`.
  - `ADALIMUMAB`: Safe $[2.0^\circ\text{C}, 8.0^\circ\text{C}]$, TOR budget above $8^\circ\text{C}$ = `90 min`, Freeze threshold = `0.0°C`.
- **Instant Sub-Zero Freeze Lockout:**
  - Calculates standard Mean Kinetic Temperature (MKT) alongside instantaneous core temperature.
  - **Hard GxP Rule:** If `core_temp_c <= 0.0` for even **1 telemetry sample** (including samples replayed from `LittleFS` after a dead-zone), permanently set `batch_status = "QUARANTINE_FREEZE_DENATURED"` (cannot be auto-cleared even if MKT looks normal).

---

### 4. Required FastAPI Endpoints & Data Flow

1. `POST /api/telemetry` — Ingests real-time JSON packet from Node 2, runs Sensor Fusion + GxP Ledger + Physics ODE RTA update, stores state in memory/SQLite, and returns actuator flags (`trigger_buzzer: bool`, `alert_level: str`).
2. `POST /api/telemetry/batch` — Ingests chronological array of offline-buffered packets when Node 2 reconnects after a cellular dead zone, replays them sequentially through the GxP Freeze Lockout & TOR ledger so historical sub-zero excursions are caught immediately.
3. `GET /api/dashboard/state` — Serves live telemetry history, current RTA countdown, conformal trajectory, active fusion alerts (with English + Odia + Hindi alert strings), MKT vs. Instant Freeze status, and batch quarantine badge.
4. `POST /api/pre-dispatch/evaluate` — Accepts `{origin, destination, ambient_temp_override, humidity, duration_hours, insulation_grade, drug_type}`, runs Physics ODE + LightGBM Quantile + Split CQR, and returns Go/No-Go decision, conformal temperature intervals, and mitigation recommendations.
5. `POST /api/demo/reset` — Resets batch quarantine/TOR state between live judging runs.

---

### 5. Mapping to the 4 Live Hackathon Demo Acts

| Demo Act | Live Physical Action | Expected AI/ML & Backend Behavior |
| :--- | :--- | :--- |
| **Act 1: Wireless & False-Alarm Suppression** | Open cooler lid for 15s (`lite_open=1`, `reed_closed=0`). `air_temp_c` rises; `core_temp_c` stays ~$4^\circ\text{C}$. | Fusion classifier logs `BENIGN_INSPECTION_SUPPRESSED`; suppresses spoilage alarm because glycerin core thermal inertia protects vials. |
| **Act 2: AC Shutoff Sabotage** | Close lid; flip SPST toggle switch OFF. Fan stops (`compressor_current_a = 0.0`). | Detects `COMPRESSOR_SABOTAGE`, fires `trigger_buzzer: true`, starts live Grey-Box Physics **RTA countdown**, generates Odia/Hindi alert. |
| **Act 3: Offline Dead-Zone & Freeze Trap** | Turn Wi-Fi hotspot OFF; dip core probe in ice-salt slush ($< 0^\circ\text{C}$); turn hotspot ON. | Node 2 flushes `LittleFS` batch to `/api/telemetry/batch`; backend detects sub-zero dip and permanently locks batch in `QUARANTINE_FREEZE_DENATURED` despite normal MKT. |
| **Act 4: Pre-Dispatch Weather Risk** | Trigger **$46^\circ\text{C}$ Odisha Heatwave** simulation on dashboard for `EPS_STANDARD` box. | LightGBM + Split CQR widens upper safety bound past $8^\circ\text{C}$, blocks dispatch, and recommends `VIP_INSULATED` or night routing. |

---

### 6. Implementation Order in Antigravity
1. **Step 1 — ML Training & Conformal Calibration (`ml_engine.py`):** Write the Grey-Box Physics ODE simulator, generate synthetic Odisha transit residuals, train the `LightGBM` `P10/P50/P90` quantile regressors, and compute the Split Conformal calibration offset $Q_{1-\alpha}$.
2. **Step 2 — FastAPI Backend (`main.py` & `schemas.py`):** Implement all 5 endpoints, SQLite/in-memory state store, Multi-Sensor Fusion state machine (including NO reed + LDR cross-check), GxP TOR/Freeze lockout, and bilingual alert generator.
3. **Step 3 — Interactive Command Dashboard (`index.html` or React):** Build a clean single-screen operator dashboard showing real-time Air vs. Core temperature charts, RTA countdown gauge, Compressor/Door/LDR status pills, Batch Quarantine banner, and the Pre-Dispatch $46^\circ\text{C}$ Heatwave Simulator.
4. **Step 4 — End-to-End Mock & Hardware Verification:** Run an automated test script simulating all 4 Demo Acts against `/api/telemetry` and `/api/telemetry/batch`, then connect Node 2 ESP32.