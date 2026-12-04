# TX-BPH-02 Frontend Implementation Blueprint
**Biologic Cold Chain Failure Risk Prediction & Control Tower (Eastern India)**

---

## 1. Objective & Core Engineering Principles
Build a high-impact, judge-proof frontend for our existing Python/FastAPI backend consisting of **4 core pages** (plus **1 optional stretch page**) inside a single persistent app shell.

* **Zero Auth Friction:** Skip login/signup screens completely. The app boots directly into `/` (Live Control Tower) to maximize 5-minute demo time.
* **Deterministic GxP Framing:** Visibly separate preventive transit triage (Physics ODE + Static ML + Adaptive Conformal Inference) from legally binding human QA batch disposition (Zero-Touch Release vs. Mandatory Quarantine Hold + ALCOA+ SHA-256 audit trail).
* **Hackathon Wi-Fi Fail-Safe:** Every backend and Open-Meteo call routes through a thin API adapter supporting `LIVE` and `REPLAY` modes, paired with a zero-network offline Mapbox style fallback so the demo never breaks if venue Wi-Fi drops.
* **Clinical Mission-Control Aesthetic:** Crisp light canvas (`bg-slate-50`, white cards with `border-slate-200`) paired with a dark slate navigation shell (`bg-slate-950`) so semantic status colors—Emerald (`#059669`), Amber (`#D97706`), and Crimson (`#DC2626`)—remain high-contrast on projectors.

---

## 2. Tech Stack, Dependencies & Environment Setup

### Core Stack
* **Framework:** React 18+ with TypeScript & Vite
* **Styling:** Tailwind CSS (`clsx`, `tailwind-merge`)
* **Routing:** `react-router-dom` (v6+)
* **Mapping:** `mapbox-gl` (v3.5+) + `react-map-gl` (v8+)
  * *Critical v8 Note:* Always import components from `'react-map-gl/mapbox'` (not `'react-map-gl'`) and import `'mapbox-gl/dist/mapbox-gl.css'` once at app entry or inside `CorridorMap.tsx`.
  * *Coordinate Order:* Mapbox and GeoJSON strictly use **`[longitude, latitude]`**.
* **Charts:** `recharts`
* **Icons:** `lucide-react`

### Installation
```bash
npm install react-router-dom mapbox-gl react-map-gl recharts lucide-react clsx tailwind-merge
npm install -D @types/geojson
```

### Environment Variables (`.env`)
```env
VITE_API_BASE_URL=http://localhost:8000
VITE_MAPBOX_TOKEN=pk.your_mapbox_public_token_here
```

---

## 3. Recommended Folder Structure

```text
src/
├── api/
│   ├── client.ts                # Fetch wrapper (4s timeout + automatic Replay fallback)
│   └── types.ts                 # TypeScript interfaces matching FastAPI Pydantic schemas
├── context/
│   └── AppStateContext.tsx      # mode ('LIVE'|'REPLAY'), shipments[], qaQueue[], activeShipmentId
├── data/
│   ├── corridors.ts             # Mapbox [lng, lat] GeoJSON routes, GDP hubs, potato stores, hazards
│   ├── biologics.ts             # 7-molecule TOR budgets, freeze lockouts, non-thermal flags
│   └── replaySnapshots.json     # Cached FastAPI + Open-Meteo responses for offline Replay mode
├── components/
│   ├── layout/
│   │   ├── AppShell.tsx         # Slim left sidebar + TopStatusBar + Scientific Honesty footer
│   │   └── TopStatusBar.tsx     # Live/Replay toggle + Annex-22 Model Governance pill
│   ├── map/
│   │   └── CorridorMap.tsx      # Mapbox GL map + 4 layer toggles + offline GeoJSON fallback
│   ├── charts/
│   │   ├── HoldoverBarChart.tsx   # Recharts: ISTA 7D (35°C) vs Eastern India Van (52°C)
│   │   ├── ThreeZoneTempChart.tsx # Recharts: Evap Air, Glycol Core, Rear Zone, Roof Sol-Air
│   │   └── AciCoverageChart.tsx   # Recharts: Static Split Conformal (54.0%) vs ACI (89.3%)
│   └── qa/
│       └── QaSignOffModal.tsx     # Human QA e-signature modal (EU Annex 16 / 21 CFR Part 11)
└── pages/
    ├── ControlTowerPage.tsx       # Page 1: /
    ├── PreDispatchGatePage.tsx    # Page 2: /pre-dispatch
    ├── ShipmentSimulatorPage.tsx  # Page 3: /shipments/:id
    ├── QaAuditPage.tsx            # Page 4: /qa-audit
    └── UnitEconomicsPage.tsx      # Page 5 (Optional Stretch): /analytics
```

---

## 4. Persistent App Shell (Always Visible)

### 4.1 Slim Left Navigation Sidebar
* **Header:** `TX-BPH-02 BioShield East`
* **Routes (4 Core + 1 Stretch):**
  1. `/` — **Live Control Tower**
  2. `/pre-dispatch` — **T-24h Pre-Dispatch Gate**
  3. `/shipments/:id` — **Red-Team Simulator** *(links to currently active shipment)*
  4. `/qa-audit` — **QA & GxP Audit Trail**
  5. `/analytics` — **Unit Economics & ROI** *(Optional Stretch)*

### 4.2 Top Status Bar
* **Live / Replay Toggle:** Switches `AppStateContext.mode` between `LIVE` (FastAPI + Open-Meteo) and `REPLAY` (cached `replaySnapshots.json`). If any `LIVE` request fails or exceeds 4 seconds, automatically fall back to `REPLAY` and show a subtle non-blocking toast (`Network timeout — switched to Replay Snapshot`).
* **Model Governance Pill:** Always-visible badge reading `Physics ODE + Static ML v1.0 (Frozen)` with a lock icon and hover tooltip explaining **EU GMP Draft Annex 22** compliance (no online weight retraining; ACI adjusts operational alert intervals only).

### 4.3 Scientific Honesty Strip (Fixed Footer)
* Subtle `text-xs` bar across every screen:
  > *"Two-node enthalpy physics + live Open-Meteo meteorology • Baselines triangulated from published Indian audits (Murhekar et al. Bull WHO) • ML residuals locked pending 60-day shadow pilot."*

---

## 5. Page-by-Page Specifications

### Page 1: Live Control Tower (`/`)
**Goal:** Deliver a 5-second overview of Eastern India's live biologic transit network.

* **Top 4 KPI Cards:**
  1. `Active Shipments` (total count)
  2. `At-Risk (RTA < RTT)` (amber/red count)
  3. `Active Freeze / Tamper Locks` (crimson count)
  4. `Modeled Loss Prevented (₹)` (e.g., `₹26.40L / mo` residual loss vs. `₹93.59L` black-box ML)
* **Center/Left (68% width) — Interactive Mapbox Corridor Map (`CorridorMap.tsx`):**
  * **Viewport:** `{ longitude: 86.8, latitude: 22.8, zoom: 5.5 }`, basemap `mapbox://styles/mapbox/light-v11`.
  * **Offline Fallback:** When `mode === 'REPLAY'` or Mapbox fires `onError`, switch to an inline zero-network style (`version: 8`, `#f1f5f9` background) rendering `OFFLINE_REGION_OUTLINE_GEOJSON` so all corridors, hazards, and markers remain interactive.
  * **3 Highlighted GeoJSON Corridors:**
    * **Lane A (NH-16):** Kolkata $\rightarrow$ Balasore $\rightarrow$ Cuttack/Bhubaneswar $\rightarrow$ Berhampur
    * **Lane B (NH-19):** Kolkata $\rightarrow$ Dhanbad $\rightarrow$ Gaya $\rightarrow$ Patna (+ Ranchi spur)
    * **Lane C (NH-12/NH-27):** Kolkata $\rightarrow$ Malda $\rightarrow$ Kishanganj $\rightarrow$ Siliguri $\rightarrow$ Guwahati
  * **Clickable Truck Markers:** Color-coded Green (`SAFE`), Amber (`WARNING`), or pulsing Red (`LOCKED`). Clicking navigates to `/shipments/:id`.
  * **4 Floating Layer Toggles:**
    * `GDP Cold Rooms` (emerald shield pins: Kolkata, Cuttack, Bhubaneswar, Patna, Ranchi, Siliguri CFAs + Tata Medical Center & AHPGIC)
    * `Blacklisted Potato Stores` (gray X pins in Hooghly/WB; popup explains unvalidated 2–4°C, 90–95% RH tuber storage = GDP violation)
    * `4G Dead Zones` (amber polygons over Kandhamal & Koraput–Malkangiri; Odisha's 1,789 villages without 4G)
    * `IMD Heat/Cyclone` (red polygons over 46.2°C Jharsuguda–Boudh–Bolangir heat belt + NH-16 Bahuda River Cyclone Arnab flood zone)
* **Right Panel (32% width) — Live Shipment Feed:**
  * Primary CTA at top: `+ New Pre-Dispatch Check` $\rightarrow$ `/pre-dispatch`.
  * Scrollable list of active shipments with Drug, Corridor, live `RTA / RTT` countdown badge, and status pill. Clicking opens `/shipments/:id`.

---

### Page 2: T-24h Pre-Dispatch Gate (`/pre-dispatch`)
**Goal:** Prove the system prevents bad shipments before they leave the warehouse.

* **Demo-Ready Default State:** Pre-select `Trastuzumab` + `NH-16` + `40mm EPS + Conditioned Gel` + `Daytime (10:00 AM)` + `Valid NABL Probe` so the gate immediately renders **DISPATCH BLOCKED (`14.3h RTA < 18.0h Transit + 6.0h Buffer`)**.
* **Left Panel — Dispatch Configurator:**
  * `Biologic Drug` dropdown: Adalimumab, Trastuzumab, Rituximab, Pegfilgrastim, Epoetin Alfa (EPO), Insulin Glargine, Public UIP Vaccine. Display molecule freeze lockout and non-thermal sensitivity chips below.
  * `Route Corridor` dropdown: NH-16, NH-19, NH-12/NH-27.
  * `Packaging Tier` dropdown: `EPS + Unconditioned Ice`, `EPS + Conditioned Gel`, `PU + +5°C PCM`, `VIP + +5°C PCM`, `14-ft Active Reefer`.
  * `Departure Window` toggle: `Daytime (Peak Sol-Air)` vs. `Overnight (9:00 PM)`.
  * `Sensor NABL Lock` toggle: Simulates scanning an expired ISO 17025 / NABL calibration cert—immediately blocks pairing with a crimson cryptographic lock banner.
* **Right Panel — Live Risk Verdict:**
  * **Live Route Weather Strip:** Peak ambient °C, shortwave solar irradiance ($\text{W/m}^2$), and IMD heatwave/cyclone flags fetched from Open-Meteo/FastAPI.
  * **Gate Verdict Banner:** Full-width Red `DISPATCH BLOCKED` or Green `CLEARED FOR DISPATCH`, explicitly comparing $\text{RTA}_{\text{low}}$ vs. $\text{RTT}_{\text{high}} + 6\text{h}$.
  * **Holdover Comparison Bar Chart (`HoldoverBarChart.tsx`):** Recharts grouped bar chart contrasting **ISTA 7D Summer (35°C)** vs. **Eastern India Summer Van (52°C)** across packaging tiers (showing the 34.5%–38.4% holdover collapse and VIP + $+5^{\circ}\text{C}$ PCM surviving `59.6h`).
  * **One-Click Fix Buttons (when blocked):** `Upgrade to VIP + +5°C PCM` and `Shift to 9:00 PM Departure`. Clicking recalculates live, flips the banner to Green (`59.6h RTA`), and enables `Dispatch & Monitor Live →`, which adds the shipment to `AppStateContext` and navigates to `/shipments/:newId`.

---

### Page 3: Shipment Deep-Dive & Red-Team Simulator (`/shipments/:id`)
**Goal:** Centerpiece interactive screen to stress-test failures live in front of judges.

* **Top Action Bar — 4 Numbered Red-Team Stress Buttons (+ Reset):**
  1. `1. Open Dock Door (15 Min)` $\rightarrow$ Bare air spikes to `19.03°C`, Glycol Core peaks safely at `4.99°C`; banner shows **OPS ALERT: Close Door (Core Alarm Suppressed)**.
  2. `2. Kill Compressor on NH-16` $\rightarrow$ CT current drops to `0.0 A` while moving; Physics Residual hits `+12.0°C/hr`; core lead time `3.5–4.0h`; fires Odia/Bengali driver alert + Cuttack CFA rescue diversion.
  3. `3. Inject Unconditioned Ice Pack` $\rightarrow$ Core drops to `-2.5°C` for 2h; activates crimson **HARD FREEZE LOCKOUT** while USP MKT reads `4.58°C (PASS)`.
  4. `4. Simulate 46°C Heatwave Shift` $\rightarrow$ Updates ACI mini-chart (Static Conformal `54.0%` vs. ACI `89.3%`) and widens RTA uncertainty interval.
  * `Reset Nominal` button restores clean baseline telemetry.
* **Main Chart (`ThreeZoneTempChart.tsx`):**
  * Recharts `ComposedChart` plotting `Evaporator Air`, `Mid-Pallet Glycol Core` (thick line), `Rear Door Zone`, and an optional toggle for `Roof Sol-Air` (66.4°C).
  * Shaded green `<ReferenceArea y1={2} y2={8} />` safe band + dashed crimson `<ReferenceLine y={0} label="0°C Hard Freeze Lockout" />`.
* **"Why MKT Lies" Split Card:**
  * *Left (Legacy):* `USP <1079.2> MKT: 4.58°C` with green `PASS (≤8°C)` badge + note on Arrhenius freeze-blindness.
  * *Right (TX-BPH-02):* `HARD FREEZE LOCKOUT (<0°C) — MANDATORY QUARANTINE` (crimson) when freeze stress is active.
* **Anti-Tamper & Stability Telemetry Strip (5 Compact Cards):**
  1. `Compressor Current (A)` (`11.2 A` normal / `0.0 A` sabotage / `>18 A` condenser fouling)
  2. `Door / Light State` (`CLOSED / DARK` vs. `OPEN / LIGHT`)
  3. `Physics Residual (°C/hr)` (`~0.0` normal vs. `+12.0` tamper spike)
  4. `Offline Flash Sync` (`142/142 Dead-Zone Records Synced • 0 Gaps`)
  5. `Molecule TOR Budget` (progress bar showing exact `% TOR Remaining`)
* **Bottom Split — Rescue & Uncertainty Drawer:**
  * *Left — Driver Alert & GDP Diversion Preview:* Language tabs (`Odia` / `Bengali` / `Hindi`) showing auto-drafted WhatsApp + IVR call alert and nearest verified GDP cold room (e.g., *Cuttack Pharma CFA — 18 km • Potato stores excluded*).
  * *Right — ACI Coverage Mini-Chart (`AciCoverageChart.tsx`):* Compares Static Split Conformal (`54.0%`) vs. Adaptive Conformal Inference (`89.3%`, $\gamma = 0.03$) during Stress Test #4.
  * Bottom-right CTA: `Open QA Quarantine Dossier →` (pushes shipment into QA Lane 2 and routes to `/qa-audit`).

---

### Page 4: QA Disposition & GxP Audit Trail (`/qa-audit`)
**Goal:** Demonstrate strict legal separation between AI transit triage and human QA/QP batch sign-off.

* **Two-Lane Queue Tabs:**
  * `Lane 1 — Deterministic Zero-Touch Released`: Clean runs (0 breaches, valid NABL cert, 0 data gaps).
  * `Lane 2 — Mandatory Quarantine Hold`: Flagged shipments awaiting human QA action (auto-selects shipment coming from Page 3).
* **Batch Dossier Panel:**
  * Displays Drug & Lot ID, Sensor NABL ID & Expiry, Freeze Lockout Status, `% TOR Consumed`, and `USP MKT` explicitly tagged `Secondary Audit Metric Only`.
  * **Dynamic LSFO Routing Badge:**
    * Warm excursion within validated TOR (e.g., Adalimumab within 14d $\le 25^{\circ}\text{C}$): *"Within Validated TOR $\rightarrow$ Prioritize LSFO Dispatch to Tata Medical Center Kolkata / AHPGIC Cuttack"*.
    * Hard Freeze Lockout: *"IRREVERSIBLE FREEZE DAMAGE $\rightarrow$ Reject & Destroy (LSFO Ineligible)"*.
* **Tamper-Evident SHA-256 Hash Chain Table:**
  * Header badge: Emerald `CHAIN INTEGRITY VERIFIED`.
  * Columns: `Timestamp (IST)`, `Event Type`, `Summary`, `Prev Hash`, `SHA-256 Hash` (monospace truncated).
* **QA Action Bar:**
  * `Download ALCOA+ Audit PDF`: Fetches FastAPI ReportLab PDF blob (`GET /api/qa/{id}/report.pdf`) and triggers browser download.
  * `Human QA Electronic Sign-Off`: Opens `QaSignOffModal` requiring `QA Officer Name`, `Disposition Radio (Approve w/ LSFO / Reject & Destroy)`, and `Mandatory Justification Note`. Submitting appends a new hash-chained `QA_ESIGNATURE` row and updates batch status to `SIGNED & LOCKED`.

---

### Page 5 (Optional Stretch): Unit Economics & ROI (`/analytics`)
*Build only after Pages 1–4 are fully wired and verified.*
* **4-Tier Shipment Cost Switcher:** Tabs for Tier 1 (`Oncology mAbs • ₹30L+ • ₹350/trip`), Tier 2 (`Specialty Parcels • ₹3L • ₹300/trip`), Tier 3 (`Insulin/EPO • ₹60k • ₹180/trip`), and Tier 4 (`Public UIP Vaccines • ₹25k • ₹120/trip`) comparing against `₹6,000` global trackers (`-0.6x to -0.8x` ROI), modeled ROI (`11.5x–221.9x`), and `% of CFA 2% commission`.
* **Alert Fatigue Comparison Bar Chart:** Bare air-probe alerting (`386 alerts/mo`, `85.2% false`) vs. Hybrid Physics + Conformal triage (`83 alerts/mo`, `66.2% precision`, `78.5%` reduction).

---

## 6. Molecule State Machine Reference (`src/data/biologics.ts`)

| Biologic Class | Nominal | Hard Freeze Lockout | Validated TOR Envelope | Non-Thermal Sensitivity Flags |
| :--- | :--- | :--- | :--- | :--- |
| **Adalimumab** | $2\text{–}8^{\circ}\text{C}$ | $<0^{\circ}\text{C}$ | Single period up to 14 days $\le 25^{\circ}\text{C}$ | Light-sensitive, agitation-sensitive |
| **Trastuzumab** | $2\text{–}8^{\circ}\text{C}$ | $<0^{\circ}\text{C}$ | Reconstituted single-dose $\le 24\text{h}$ at $2\text{–}8^{\circ}\text{C}$ | Avoid shaking (foaming/aggregation) |
| **Rituximab** | $2\text{–}8^{\circ}\text{C}$ | $<0^{\circ}\text{C}$ | Diluted bags $24\text{h}$ at $2\text{–}8^{\circ}\text{C}$ + $24\text{h}$ RT | Severe shear/agitation particulate risk |
| **Pegfilgrastim** | $2\text{–}8^{\circ}\text{C}$ | $<0^{\circ}\text{C}$ | $48\text{–}72\text{h}$ at $20\text{–}25^{\circ}\text{C}$ (brand-specific) | Do not shake, protect from light |
| **Epoetin Alfa (EPO)** | $2\text{–}8^{\circ}\text{C}$ | $<0^{\circ}\text{C}$ | $72\text{h}$ (3 days) at $\le 25^{\circ}\text{C}$ | Extreme shake sensitivity, PRCA risk |
| **Insulin Glargine** | $2\text{–}8^{\circ}\text{C}$ | $<0^{\circ}\text{C}$ | In-use up to 28 days at $15\text{–}30^{\circ}\text{C}$ (discard $>37^{\circ}\text{C}$) | Direct sunlight / hot cabin hydrolysis |
| **Public UIP Vaccines** | $2\text{–}8^{\circ}\text{C}$ | $-0.5^{\circ}\text{C}$ (HepB) / $-3^{\circ}\text{C}$ | WHO VVM2 / VVM7 / VVM14 / VVM30 | VVMs do NOT detect freezing; light-sensitive |

---

## 7. FastAPI Integration Contract (`src/api/client.ts`)

| Frontend Function | FastAPI Endpoint | Replay Fallback |
| :--- | :--- | :--- |
| `getShipments()` | `GET /api/shipments` | `replaySnapshots.shipments` |
| `evaluatePreDispatch(body)` | `POST /api/pre-dispatch/evaluate` | `replaySnapshots.preDispatch[key]` |
| `createShipment(body)` | `POST /api/shipments` | Mutates `AppStateContext` locally |
| `getShipmentDetail(id)` | `GET /api/shipments/{id}` | `replaySnapshots.shipmentDetails[id]` |
| `runStressTest(id, scenario)` | `POST /api/shipments/{id}/stress-test` | `replaySnapshots.stressTests[scenario]` |
| `getQaQueue()` | `GET /api/qa/queue` | `replaySnapshots.qaQueue` |
| `downloadAuditPdf(id)` | `GET /api/qa/{id}/report.pdf` | Static sample PDF in `/public/sample_alcoa_report.pdf` |
| `submitQaSignOff(id, body)` | `POST /api/qa/{id}/sign-off` | Appends signed hash entry in context |

---

## 8. Exact 5-Minute Judge Demo Flow & Verification Checklist

```text
[Page 1: Control Tower]
   │  Click "+ New Pre-Dispatch Check"
   ▼
[Page 2: T-24h Pre-Dispatch Gate]
   │  Default: Trastuzumab + NH-16 + EPS Box ──► RED: BLOCKED (14.3h RTA < 18h Transit + 6h)
   │  Click "Upgrade to VIP + +5°C PCM"      ──► GREEN: CLEARED (59.6h RTA)
   │  Click "Dispatch & Monitor Live"
   ▼
[Page 3: Shipment Deep-Dive & Red-Team Simulator]
   │  1. Click "15-Min Door Open"            ──► Air spikes to 19.03°C, Core stays 4.99°C (Suppressed)
   │  2. Click "Kill Compressor on NH-16"    ──► CT drops to 0A, Odia WhatsApp alert + Cuttack CFA rescue
   │  3. Click "Unconditioned Ice Pack"      ──► USP MKT 4.58°C (PASS) vs Hard Freeze Lockout (RED)
   │  4. Click "46°C Heatwave Shift"         ──► Static 54.0% vs ACI recovering 89.3% coverage
   │  Click "Open QA Quarantine Dossier"
   ▼
[Page 4: QA Disposition & GxP Audit Trail]
   │  Inspect SHA-256 hash chain + Dynamic LSFO tag
   │  Click "Download ALCOA+ Audit PDF" + "Human QA Sign-Off" ──► Status flips to SIGNED & LOCKED
```

### Pre-Demo Verification
- [ ] Confirm `LIVE` mode connects cleanly to FastAPI + Open-Meteo.
- [ ] Disconnect Wi-Fi and verify `REPLAY` mode renders Mapbox offline GeoJSON, all 4 stress tests, and QA sign-off with zero console errors.
- [ ] Verify all 4 pages fit cleanly on a 1280×720 or 1920×1080 projector screen without cramped charts.