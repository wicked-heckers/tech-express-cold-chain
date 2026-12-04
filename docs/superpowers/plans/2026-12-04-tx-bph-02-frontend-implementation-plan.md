# TX-BPH-02 BioShield East Frontend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the complete, offline-resilient **TX-BPH-02 BioShield East** Biologic Cold Chain Failure Risk Prediction & Control Tower React/TypeScript frontend (4 core pages + 1 optional stretch page) inside a persistent clinical mission-control app shell.

**Architecture:** Single-page React 18 + TypeScript + Vite application using Tailwind CSS, `react-router-dom` v6+, `mapbox-gl` v3.5+ via `react-map-gl/mapbox` v8+, and `recharts`. Every backend and Open-Meteo call passes through a thin adapter (`src/api/client.ts`) with a 4-second timeout that automatically degrades to `REPLAY` mode (`src/data/replaySnapshots.json`) with a non-blocking toast and an inline zero-network Mapbox style fallback so the 5-minute judge demo never breaks offline.

**Tech Stack:** React 18+, TypeScript, Vite, Tailwind CSS (`clsx`, `tailwind-merge`), `react-router-dom`, `mapbox-gl`, `react-map-gl/mapbox`, `recharts`, `lucide-react`, `@types/geojson`, Vitest + React Testing Library (for automated verification).

**Spec:** [`frontend_implementation.md`](../../../frontend_implementation.md)

---

## Global Constraints

- **Zero Auth Friction:** Boot directly into `/` (no login/signup screen).
- **Deterministic GxP Framing:** Visibly separate preventive transit triage (Physics ODE + Static ML + ACI) from legally binding human QA batch disposition (Zero-Touch Release vs. Mandatory Quarantine Hold + ALCOA+ SHA-256 audit trail).
- **Clinical Mission-Control Aesthetic:** Light canvas (`bg-slate-50`, white cards `border-slate-200`) + dark slate nav (`bg-slate-950`); projector-safe high-contrast semantic colors: Emerald (`#059669`), Amber (`#D97706`), Crimson (`#DC2626`). Pair a technical grotesk display/UI font (e.g., `IBM Plex Sans` / `Plus Jakarta Sans`) with `JetBrains Mono` for telemetry, hashes, and countdowns (avoid generic Inter/Roboto defaults).
- **Mapbox v8 & GeoJSON Rules:** Always import from `'react-map-gl/mapbox'` (never `'react-map-gl'`), import `'mapbox-gl/dist/mapbox-gl.css'` once, and strictly use `[longitude, latitude]` coordinate order.
- **Hackathon Wi-Fi Fail-Safe:** 4-second fetch timeout on `LIVE` requests -> auto-switch to `REPLAY` mode + toast `"Network timeout — switched to Replay Snapshot"`, plus inline `version: 8` `#f1f5f9` Mapbox fallback style on `REPLAY` or `onError`.
- **Projector Viewport Fit:** All 4 core pages must render cleanly without cramped charts or horizontal overflow on `1280x720` and `1920x1080`.

## Review Focus

1. **Network drop mid-demo in `LIVE` mode:** Any timeout (>4s) or HTTP/network error in `src/api/client.ts` must automatically flip `AppStateContext.mode` to `'REPLAY'`, fire the non-blocking toast once (without toast spam on concurrent calls), and return deterministic replay data without throwing unhandled rejections.
2. **Mapbox token missing/invalid or offline at venue:** When `VITE_MAPBOX_TOKEN` is blank/placeholder, `mode === 'REPLAY'`, or Mapbox fires `onError`, `CorridorMap.tsx` must smoothly render the inline `version: 8` offline style with `OFFLINE_REGION_OUTLINE_GEOJSON`, keeping all 3 corridors, 4 layer toggles, and clickable truck markers interactive.
3. **Demo default state & one-click fix consistency on Page 2:** Opening `/pre-dispatch` must immediately show `Trastuzumab` + `NH-16` + `EPS + Conditioned Gel` + `Daytime (10:00 AM)` + `Valid NABL Probe` -> `DISPATCH BLOCKED (14.3h RTA < 18.0h Transit + 6.0h Buffer)`, and clicking `Upgrade to VIP + +5°C PCM` must recalculate live to `CLEARED FOR DISPATCH (59.6h RTA)` while an expired NABL toggle overrides with a crimson lock regardless of packaging.
4. **Red-Team state vs. USP MKT paradox on Page 3:** Stress Test #3 (`Inject Unconditioned Ice Pack`) must simultaneously show `USP <1079.2> MKT: 4.58°C (PASS)` and crimson `HARD FREEZE LOCKOUT (<0°C) — MANDATORY QUARANTINE`, and pushing to QA must auto-select that exact shipment in Lane 2 of `/qa-audit`.
5. **SHA-256 hash-chain integrity on Page 4:** Submitting `QaSignOffModal` in `REPLAY` mode must compute a genuine Web Crypto SHA-256 digest linking `prevHash` of the latest audit row, append `QA_ESIGNATURE`, flip status to `SIGNED & LOCKED`, and keep `CHAIN INTEGRITY VERIFIED` valid.

---

## Complete Extracted Specification Summary (Reference Data)

### App Shell & Navigation (`src/components/layout/`)
- **Left Sidebar (`bg-slate-950`):** Header `TX-BPH-02 BioShield East`
  1. `/` — Live Control Tower
  2. `/pre-dispatch` — T-24h Pre-Dispatch Gate
  3. `/shipments/:id` — Red-Team Simulator *(links to `activeShipmentId`)*
  4. `/qa-audit` — QA & GxP Audit Trail
  5. `/analytics` — Unit Economics & ROI *(Optional Stretch)*
- **Top Status Bar:** `LIVE` / `REPLAY` toggle + `Physics ODE + Static ML v1.0 (Frozen)` pill with lock icon & EU GMP Draft Annex 22 tooltip.
- **Fixed Footer (Scientific Honesty Strip):** `"Two-node enthalpy physics + live Open-Meteo meteorology • Baselines triangulated from published Indian audits (Murhekar et al. Bull WHO) • ML residuals locked pending 60-day shadow pilot."`

### 7 Biologics State Machine (`src/data/biologics.ts`)
| Biologic Class | Nominal | Hard Freeze Lockout | Validated TOR Envelope | Non-Thermal Sensitivity Flags |
| :--- | :--- | :--- | :--- | :--- |
| Adalimumab | 2–8°C | < 0°C | Single period up to 14 days <= 25°C | Light-sensitive, agitation-sensitive |
| Trastuzumab | 2–8°C | < 0°C | Reconstituted single-dose <= 24h at 2–8°C | Avoid shaking (foaming/aggregation) |
| Rituximab | 2–8°C | < 0°C | Diluted bags 24h at 2–8°C + 24h RT | Severe shear/agitation particulate risk |
| Pegfilgrastim | 2–8°C | < 0°C | 48–72h at 20–25°C (brand-specific) | Do not shake, protect from light |
| Epoetin Alfa (EPO) | 2–8°C | < 0°C | 72h (3 days) at <= 25°C | Extreme shake sensitivity, PRCA risk |
| Insulin Glargine | 2–8°C | < 0°C | In-use up to 28 days at 15–30°C (discard > 37°C) | Direct sunlight / hot cabin hydrolysis |
| Public UIP Vaccines | 2–8°C | -0.5°C (HepB) / -3°C | WHO VVM2 / VVM7 / VVM14 / VVM30 | VVMs do NOT detect freezing; light-sensitive |

### FastAPI Integration Contract (`src/api/client.ts`)
| Function | Endpoint | Replay Fallback |
| :--- | :--- | :--- |
| `getShipments()` | `GET /api/shipments` | `replaySnapshots.shipments` |
| `evaluatePreDispatch(body)` | `POST /api/pre-dispatch/evaluate` | `replaySnapshots.preDispatch[key]` |
| `createShipment(body)` | `POST /api/shipments` | Mutates `AppStateContext` locally |
| `getShipmentDetail(id)` | `GET /api/shipments/{id}` | `replaySnapshots.shipmentDetails[id]` |
| `runStressTest(id, scenario)` | `POST /api/shipments/{id}/stress-test` | `replaySnapshots.stressTests[scenario]` |
| `getQaQueue()` | `GET /api/qa/queue` | `replaySnapshots.qaQueue` |
| `downloadAuditPdf(id)` | `GET /api/qa/{id}/report.pdf` | `/sample_alcoa_report.pdf` (in `public/`) |
| `submitQaSignOff(id, body)` | `POST /api/qa/{id}/sign-off` | Appends signed hash entry in context |

---

## Phase-Wise Implementation Roadmap

---

### Phase 1: Project Scaffolding, Design System & Core Domain Data

**Outcome:** Runnable Vite + React 18 + TypeScript + Tailwind CSS app with clinical mission-control design tokens, typed API schemas, all 7 biologic profiles, Eastern India GeoJSON corridors/hazards, offline replay snapshots, and sample ALCOA+ PDF.

#### Task 1.1: Initialize Vite + React + TypeScript + Tailwind Workspace
**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/index.css`, `.env.example`, `.env`
- Modify: none

- [ ] **Step 1: Scaffold Vite React-TS project and install runtime & test dependencies**
  Run inside `c:\Users\avani\OneDrive\Desktop\TechExxpress Frontend` (preserving `frontend_implementation.md`):
  ```bash
  npm create vite@latest . -- --template react-ts
  npm install react-router-dom mapbox-gl react-map-gl recharts lucide-react clsx tailwind-merge
  npm install -D @types/geojson tailwindcss @tailwindcss/vite vitest @testing-library/react @testing-library/jest-dom jsdom
  ```
- [ ] **Step 2: Configure environment variables and fonts**
  Create `.env.example` and `.env` with `VITE_API_BASE_URL=http://localhost:8000` and `VITE_MAPBOX_TOKEN=pk.your_mapbox_public_token_here`. Load `IBM Plex Sans` and `JetBrains Mono` in `index.html` with title `TX-BPH-02 BioShield East | Biologic Cold Chain Control Tower`.
- [ ] **Step 3: Define Tailwind v4 `@theme` design tokens & utility helper**
  Configure `src/index.css` with CSS variables (`--color-canvas: #f8fafc`, `--color-shell: #020617`, `--color-safe: #059669`, `--color-warn: #D97706`, `--color-lock: #DC2626`, `--font-sans`, `--font-mono`), plus `src/lib/cn.ts` (`clsx` + `tailwind-merge`). Configure `vitest` in `vite.config.ts`.
- [ ] **Step 4: Verify dev server & test runner boot cleanly**
  Run: `npm run build` and `npx vitest run` -> Expected: clean Vite build (exit 0) and Vitest runner ready.

#### Task 1.2: Define TypeScript Schemas (`src/api/types.ts`) & Biologics State Machine (`src/data/biologics.ts`)
**Files:**
- Create: `src/api/types.ts`, `src/data/biologics.ts`, `src/data/__tests__/biologics.test.ts`

**Interfaces:**
- Produces: `AppMode`, `ShipmentStatus` (`'SAFE' | 'WARNING' | 'LOCKED'`), `CorridorId` (`'NH-16' | 'NH-19' | 'NH-12-27'`), `PackagingTierId`, `DepartureWindow`, `StressScenarioId` (`'door_open' | 'compressor_kill' | 'ice_pack_freeze' | 'heatwave_shift' | 'reset'`), `ShipmentSummary`, `PreDispatchRequest`, `PreDispatchEvaluation`, `ShipmentDetail`, `TelemetryPoint`, `AuditHashEntry`, `QaDossier`, `QaSignOffRequest`, `BIOLOGICS`.

- [ ] **Step 1: Write failing test `src/data/__tests__/biologics.test.ts`**
  Assert all 7 biologics exist (`adalimumab`, `trastuzumab`, `rituximab`, `pegfilgrastim`, `epo`, `insulin_glargine`, `uip_vaccine`), `trastuzumab` has freeze lockout `< 0°C` (`freezeThresholdC: 0`), `uip_vaccine` has `-0.5°C (HepB) / -3°C` note, and non-thermal sensitivity flags are non-empty arrays.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run src/data/__tests__/biologics.test.ts` -> Expected: FAIL (module not found).
- [ ] **Step 3: Implement `src/api/types.ts` and `src/data/biologics.ts`**
  Populate exact values from Section 6 of `frontend_implementation.md`.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run src/data/__tests__/biologics.test.ts` -> Expected: PASS.

#### Task 1.3: Build Eastern India GeoJSON Corridors & Hazards (`src/data/corridors.ts`) and Replay Snapshots (`src/data/replaySnapshots.json`)
**Files:**
- Create: `src/data/corridors.ts`, `src/data/replaySnapshots.json`, `public/sample_alcoa_report.pdf`, `src/data/__tests__/corridorsAndSnapshots.test.ts`

**Interfaces:**
- Produces: `CORRIDOR_ROUTES_GEOJSON`, `GDP_COLD_ROOMS_GEOJSON`, `BLACKLISTED_POTATO_STORES_GEOJSON`, `FOUR_G_DEAD_ZONES_GEOJSON`, `IMD_HEAT_CYCLONE_GEOJSON`, `OFFLINE_REGION_OUTLINE_GEOJSON`, `OFFLINE_MAP_STYLE`, and typed `replaySnapshots.json`.

- [ ] **Step 1: Write failing test `src/data/__tests__/corridorsAndSnapshots.test.ts`**
  Assert all GeoJSON coordinates follow `[lng, lat]` bounds (`lng` between `83` and `93`, `lat` between `18` and `28`), all 3 lanes (`NH-16`, `NH-19`, `NH-12/NH-27`) are present, `replaySnapshots.json` includes default `preDispatch` key (`trastuzumab|NH-16|eps_conditioned_gel|daytime|valid`), upgraded key (`trastuzumab|NH-16|vip_pcm_5c|daytime|valid` -> `59.6h` RTA), all 4 `stressTests` keys, `shipments`, `shipmentDetails`, and `qaQueue` with valid linked SHA-256 chain entries.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run src/data/__tests__/corridorsAndSnapshots.test.ts` -> Expected: FAIL.
- [ ] **Step 3: Implement `src/data/corridors.ts`, `src/data/replaySnapshots.json`, and valid minimal PDF `public/sample_alcoa_report.pdf`**
  Include exact cities/hubs from spec:
  - Lane A (NH-16): Kolkata -> Balasore -> Cuttack/Bhubaneswar -> Berhampur
  - Lane B (NH-19): Kolkata -> Dhanbad -> Gaya -> Patna (+ Ranchi spur)
  - Lane C (NH-12/NH-27): Kolkata -> Malda -> Kishanganj -> Siliguri -> Guwahati
  - GDP Cold Rooms: Kolkata, Cuttack, Bhubaneswar, Patna, Ranchi, Siliguri CFAs + Tata Medical Center & AHPGIC
  - Blacklisted Potato Stores: Hooghly/WB clusters (2–4°C, 90–95% RH tuber storage GDP violation)
  - 4G Dead Zones: Kandhamal & Koraput–Malkangiri polygons (1,789 Odisha villages without 4G)
  - IMD Heat/Cyclone: 46.2°C Jharsuguda–Boudh–Bolangir heat belt + NH-16 Bahuda River Cyclone Arnab flood zone.
  - Holdover benchmark data (`ISTA 7D 35°C` vs `Eastern India Van 52°C` across all 5 packaging tiers, VIP + `+5°C PCM` at `59.6h`).
  - Driver alerts in Odia, Bengali, and Hindi for NH-16 compressor failure & Cuttack Pharma CFA (18 km) diversion.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run src/data/__tests__/corridorsAndSnapshots.test.ts` -> Expected: PASS.

---

### Phase 2: API Resilience Layer, Global State & Persistent App Shell

**Outcome:** Fault-tolerant `LIVE`/`REPLAY` API client with 4s timeout fallback, global `AppStateContext`, SHA-256 helper, persistent `AppShell` (dark sidebar + `TopStatusBar` + Annex-22 governance pill + Scientific Honesty footer), and all 5 routes wired.

#### Task 2.1: Implement API Client (`src/api/client.ts`) & SHA-256 Utility (`src/lib/hashChain.ts`)
**Files:**
- Create: `src/api/client.ts`, `src/lib/hashChain.ts`, `src/api/__tests__/client.test.ts`

**Interfaces:**
- Consumes: `src/api/types.ts`, `src/data/replaySnapshots.json`
- Produces: `apiClient` (`getShipments`, `evaluatePreDispatch`, `createShipment`, `getShipmentDetail`, `runStressTest`, `getQaQueue`, `downloadAuditPdf`, `submitQaSignOff`, `configureApiClient`), `computeSha256Hex(payload: string): Promise<string>`, `buildSignedAuditEntry(...)`.

- [ ] **Step 1: Write failing test `src/api/__tests__/client.test.ts`**
  Test: (a) in `REPLAY` mode, `getShipments()` returns snapshot data without calling `fetch`; (b) in `LIVE` mode, if `fetch` rejects or exceeds 4000ms (using fake timers), client invokes `onAutoFallbackToReplay` callback (`"Network timeout — switched to Replay Snapshot"`) and returns snapshot data cleanly; (c) `computeSha256Hex` produces a 64-char hex digest.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run src/api/__tests__/client.test.ts` -> Expected: FAIL.
- [ ] **Step 3: Implement `src/lib/hashChain.ts` (Web Crypto `crypto.subtle.digest('SHA-256', ...)` with deterministic fallback for non-secure test contexts) and `src/api/client.ts`**
  Implement all 8 FastAPI contract methods with `AbortController` 4000ms timeout and single-flight fallback notification.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run src/api/__tests__/client.test.ts` -> Expected: PASS.

#### Task 2.2: Implement `AppStateContext` (`src/context/AppStateContext.tsx`)
**Files:**
- Create: `src/context/AppStateContext.tsx`, `src/context/__tests__/AppStateContext.test.tsx`

**Interfaces:**
- Consumes: `src/api/client.ts`, `src/api/types.ts`
- Produces: `AppStateProvider`, `useAppState()` exposing `{ mode, setMode, shipments, qaQueue, activeShipmentId, setActiveShipmentId, dispatchNewShipment, escalateToQa, signOffQaBatch, toastMessage, dismissToast }`.

- [ ] **Step 1: Write failing test `src/context/__tests__/AppStateContext.test.tsx`**
  Assert initial hydration loads `shipments` and `qaQueue`, `dispatchNewShipment` appends a new shipment and updates `activeShipmentId`, `escalateToQa` moves/upserts a shipment into `Lane 2 (Mandatory Quarantine Hold)`, and `signOffQaBatch` appends a `QA_ESIGNATURE` hash-chain entry and flips status to `'SIGNED & LOCKED'`.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run src/context/__tests__/AppStateContext.test.tsx` -> Expected: FAIL.
- [ ] **Step 3: Implement `src/context/AppStateContext.tsx`**
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run src/context/__tests__/AppStateContext.test.tsx` -> Expected: PASS.

#### Task 2.3: Build Persistent App Shell, Top Status Bar & Router (`src/App.tsx`)
**Files:**
- Create: `src/components/layout/TopStatusBar.tsx`, `src/components/layout/AppShell.tsx`, `src/components/layout/__tests__/AppShell.test.tsx`
- Modify: `src/App.tsx`, `src/main.tsx`

**Interfaces:**
- Consumes: `useAppState()`
- Produces: `<AppShell>`, `<TopStatusBar>`, route shells for `/`, `/pre-dispatch`, `/shipments/:id`, `/qa-audit`, `/analytics`.

- [ ] **Step 1: Write failing test `src/components/layout/__tests__/AppShell.test.tsx`**
  Assert sidebar renders `TX-BPH-02 BioShield East` and all 5 links (`/`, `/pre-dispatch`, `/shipments/<activeId>`, `/qa-audit`, `/analytics`), `TopStatusBar` renders `LIVE`/`REPLAY` toggle and `Physics ODE + Static ML v1.0 (Frozen)` badge with Annex 22 tooltip text, and footer displays exact `"Two-node enthalpy physics + live Open-Meteo meteorology • Baselines triangulated from published Indian audits (Murhekar et al. Bull WHO) • ML residuals locked pending 60-day shadow pilot."` copy.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run src/components/layout/__tests__/AppShell.test.tsx` -> Expected: FAIL.
- [ ] **Step 3: Implement `TopStatusBar.tsx`, `AppShell.tsx`, and wire `BrowserRouter` in `src/App.tsx`**
  Boot directly to `/` with zero auth gate; include non-blocking toast banner for `"Network timeout — switched to Replay Snapshot"`.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run src/components/layout/__tests__/AppShell.test.tsx` -> Expected: PASS.

---

### Phase 3: Page 1 — Live Control Tower (`/`) & Offline-Safe Mapbox

**Outcome:** Fully interactive Eastern India Control Tower with 4 KPI cards, 68%/32% map-and-feed split, 3 GeoJSON corridors, 4 layer toggles, clickable status markers, and zero-network Mapbox fallback.

#### Task 3.1: Build `CorridorMap.tsx` with Offline Fallback & 4 Floating Layer Toggles
**Files:**
- Create: `src/components/map/CorridorMap.tsx`, `src/components/map/__tests__/CorridorMap.test.tsx`

**Interfaces:**
- Consumes: `src/data/corridors.ts`, `Shipments[]`, `mode`, `onSelectShipment(id)`
- Produces: `<CorridorMap shipments={...} mode={...} onSelectShipment={...} />`

- [ ] **Step 1: Write failing test `src/components/map/__tests__/CorridorMap.test.tsx`**
  Mock `react-map-gl/mapbox` cleanly to verify: initial viewState `{ longitude: 86.8, latitude: 22.8, zoom: 5.5 }`, style switches to `OFFLINE_MAP_STYLE` when `mode === 'REPLAY'` or token is placeholder, all 4 floating layer toggle checkboxes (`GDP Cold Rooms`, `Blacklisted Potato Stores`, `4G Dead Zones`, `IMD Heat/Cyclone`) toggle visibility state, and clicking a truck marker invokes `onSelectShipment(id)`.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run src/components/map/__tests__/CorridorMap.test.tsx` -> Expected: FAIL.
- [ ] **Step 3: Implement `src/components/map/CorridorMap.tsx`**
  Import from `'react-map-gl/mapbox'` and `'mapbox-gl/dist/mapbox-gl.css'`. Render `Source` + `Layer` for the 3 highways, `OFFLINE_REGION_OUTLINE_GEOJSON`, toggleable hazard/facility layers, interactive popups (explaining potato store GDP violation, Kandhamal/Koraput 4G dead zones, 46.2°C heat belt, Bahuda River Cyclone Arnab), and Emerald/Amber/pulsing-Crimson truck markers.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run src/components/map/__tests__/CorridorMap.test.tsx` -> Expected: PASS.

#### Task 3.2: Build `ControlTowerPage.tsx` (`/`)
**Files:**
- Create: `src/pages/ControlTowerPage.tsx`, `src/pages/__tests__/ControlTowerPage.test.tsx`
- Modify: `src/App.tsx`

- [ ] **Step 1: Write failing test `src/pages/__tests__/ControlTowerPage.test.tsx`**
  Assert 4 KPI cards render (`Active Shipments`, `At-Risk (RTA < RTT)`, `Active Freeze / Tamper Locks`, `Modeled Loss Prevented (₹)` showing `₹26.40L / mo` vs `₹93.59L`), `+ New Pre-Dispatch Check` navigates to `/pre-dispatch`, and clicking a shipment row navigates to `/shipments/:id`.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run src/pages/__tests__/ControlTowerPage.test.tsx` -> Expected: FAIL.
- [ ] **Step 3: Implement `src/pages/ControlTowerPage.tsx` and connect `/` route in `src/App.tsx`**
  Use responsive `grid-cols-12` (`lg:col-span-8` ~68% map, `lg:col-span-4` ~32% scrollable Live Shipment Feed with `RTA / RTT` countdown badges and status pills) sized for 1280×720 and 1920×1080 projectors.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run src/pages/__tests__/ControlTowerPage.test.tsx` -> Expected: PASS.

---

### Phase 4: Page 2 — T-24h Pre-Dispatch Gate (`/pre-dispatch`) & Holdover Chart

**Outcome:** Pre-dispatch risk gate pre-loaded in demo-ready blocked state (`Trastuzumab + NH-16 + EPS + Conditioned Gel -> 14.3h RTA`), with NABL lock check, Open-Meteo route weather strip, ISTA 7D vs. 52°C van holdover chart, and one-click fixes that flip to green (`59.6h RTA`) and dispatch live.

#### Task 4.1: Build `HoldoverBarChart.tsx`
**Files:**
- Create: `src/components/charts/HoldoverBarChart.tsx`, `src/components/charts/__tests__/HoldoverBarChart.test.tsx`

- [ ] **Step 1: Write failing test `src/components/charts/__tests__/HoldoverBarChart.test.tsx`**
  Assert grouped chart data includes `ISTA 7D Summer (35°C)` and `Eastern India Van (52°C)` series across all 5 packaging tiers, highlights the selected packaging tier, and displays the `34.5%–38.4%` collapse callout and `59.6h` VIP + `+5°C PCM` survival annotation.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run src/components/charts/__tests__/HoldoverBarChart.test.tsx` -> Expected: FAIL.
- [ ] **Step 3: Implement `src/components/charts/HoldoverBarChart.tsx` using Recharts `BarChart` + `ResponsiveContainer`**
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run src/components/charts/__tests__/HoldoverBarChart.test.tsx` -> Expected: PASS.

#### Task 4.2: Build `PreDispatchGatePage.tsx` (`/pre-dispatch`)
**Files:**
- Create: `src/pages/PreDispatchGatePage.tsx`, `src/pages/__tests__/PreDispatchGatePage.test.tsx`
- Modify: `src/App.tsx`

- [ ] **Step 1: Write failing test `src/pages/__tests__/PreDispatchGatePage.test.tsx`**
  Assert: (a) initial render selects `Trastuzumab`, `NH-16`, `EPS + Conditioned Gel`, `Daytime`, valid NABL probe and shows `DISPATCH BLOCKED` with `14.3h` RTA vs `18.0h` Transit + `6.0h` Buffer; (b) toggling `Sensor NABL Lock` to expired triggers crimson ISO 17025 / NABL cryptographic lock banner and disables dispatch; (c) clicking `Upgrade to VIP + +5°C PCM` flips banner to `CLEARED FOR DISPATCH` (`59.6h RTA`) and enables `Dispatch & Monitor Live →`; (d) clicking `Dispatch & Monitor Live →` calls `createShipment` and routes to `/shipments/:newId`.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run src/pages/__tests__/PreDispatchGatePage.test.tsx` -> Expected: FAIL.
- [ ] **Step 3: Implement `src/pages/PreDispatchGatePage.tsx` and connect `/pre-dispatch` route in `src/App.tsx`**
  Include molecule freeze lockout & non-thermal sensitivity chips, Live Route Weather Strip (peak ambient °C, shortwave irradiance `W/m²`, IMD flags), Gate Verdict Banner (`RTA_low` vs `RTT_high + 6h`), `HoldoverBarChart`, and both one-click fix buttons (`Upgrade to VIP + +5°C PCM`, `Shift to 9:00 PM Departure`).
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run src/pages/__tests__/PreDispatchGatePage.test.tsx` -> Expected: PASS.

---

### Phase 5: Page 3 — Red-Team Simulator (`/shipments/:id`) & Page 4 — QA Audit Trail (`/qa-audit`)

**Outcome:** Interactive live stress-testing screen demonstrating thermal inertia, compressor tamper detection, USP MKT freeze-blindness, and ACI coverage recovery, seamlessly escalating into the ALCOA+ SHA-256 human QA sign-off dossier.

#### Task 5.1: Build `ThreeZoneTempChart.tsx` and `AciCoverageChart.tsx`
**Files:**
- Create: `src/components/charts/ThreeZoneTempChart.tsx`, `src/components/charts/AciCoverageChart.tsx`, `src/components/charts/__tests__/SimulatorCharts.test.tsx`

- [ ] **Step 1: Write failing test `src/components/charts/__tests__/SimulatorCharts.test.tsx`**
  Assert `ThreeZoneTempChart` renders series for `Evaporator Air`, `Mid-Pallet Glycol Core`, `Rear Door Zone`, toggles `Roof Sol-Air` (66.4°C) when checkbox enabled, and includes `2–8°C` safe band and `0°C Hard Freeze Lockout` reference markers; assert `AciCoverageChart` displays `54.0%` Static Split Conformal vs `89.3%` ACI ($\gamma = 0.03$).
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run src/components/charts/__tests__/SimulatorCharts.test.tsx` -> Expected: FAIL.
- [ ] **Step 3: Implement `ThreeZoneTempChart.tsx` (`ComposedChart`) and `AciCoverageChart.tsx`**
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run src/components/charts/__tests__/SimulatorCharts.test.tsx` -> Expected: PASS.

#### Task 5.2: Build `ShipmentSimulatorPage.tsx` (`/shipments/:id`)
**Files:**
- Create: `src/pages/ShipmentSimulatorPage.tsx`, `src/pages/__tests__/ShipmentSimulatorPage.test.tsx`
- Modify: `src/App.tsx`

- [ ] **Step 1: Write failing test `src/pages/__tests__/ShipmentSimulatorPage.test.tsx`**
  Assert all 4 stress buttons + `Reset Nominal` work sequentially:
  1. `1. Open Dock Door (15 Min)` -> Air `19.03°C`, Core `4.99°C`, banner `OPS ALERT: Close Door (Core Alarm Suppressed)`
  2. `2. Kill Compressor on NH-16` -> CT `0.0 A`, Physics Residual `+12.0°C/hr`, Odia/Bengali/Hindi driver alert preview + `Cuttack Pharma CFA` (18 km) rescue card
  3. `3. Inject Unconditioned Ice Pack` -> Core `-2.5°C`, USP MKT `4.58°C (PASS)` paired with crimson `HARD FREEZE LOCKOUT (<0°C) — MANDATORY QUARANTINE`
  4. `4. Simulate 46°C Heatwave Shift` -> updates ACI chart (`54.0%` -> `89.3%`) and widens RTA uncertainty interval
  And clicking `Open QA Quarantine Dossier →` pushes shipment into QA Lane 2 and navigates to `/qa-audit`.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run src/pages/__tests__/ShipmentSimulatorPage.test.tsx` -> Expected: FAIL.
- [ ] **Step 3: Implement `src/pages/ShipmentSimulatorPage.tsx` and connect `/shipments/:id` route in `src/App.tsx`**
  Include `"Why MKT Lies"` split card, 5-card Anti-Tamper & Stability Telemetry Strip (`Compressor Current`, `Door / Light State`, `Physics Residual`, `Offline Flash Sync` `142/142 Dead-Zone Records Synced • 0 Gaps`, `Molecule TOR Budget` progress bar), and Rescue & Uncertainty Drawer.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run src/pages/__tests__/ShipmentSimulatorPage.test.tsx` -> Expected: PASS.

#### Task 5.3: Build `QaSignOffModal.tsx` and `QaAuditPage.tsx` (`/qa-audit`)
**Files:**
- Create: `src/components/qa/QaSignOffModal.tsx`, `src/pages/QaAuditPage.tsx`, `src/pages/__tests__/QaAuditPage.test.tsx`
- Modify: `src/App.tsx`

- [ ] **Step 1: Write failing test `src/pages/__tests__/QaAuditPage.test.tsx`**
  Assert: (a) renders Lane 1 (`Deterministic Zero-Touch Released`) and Lane 2 (`Mandatory Quarantine Hold`), auto-selecting an escalated shipment; (b) displays `USP MKT` tagged `Secondary Audit Metric Only` and Dynamic LSFO Routing Badge (both warm-TOR LSFO eligible to Tata Medical Center Kolkata / AHPGIC Cuttack vs Hard Freeze Lockout `IRREVERSIBLE FREEZE DAMAGE → Reject & Destroy (LSFO Ineligible)`); (c) displays `CHAIN INTEGRITY VERIFIED` and SHA-256 hash chain table; (d) submitting `QaSignOffModal` with QA Officer Name, Disposition, and Justification appends a `QA_ESIGNATURE` row chained to previous hash and updates batch status to `SIGNED & LOCKED`.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run src/pages/__tests__/QaAuditPage.test.tsx` -> Expected: FAIL.
- [ ] **Step 3: Implement `QaSignOffModal.tsx` (EU Annex 16 / 21 CFR Part 11 validation) and `QaAuditPage.tsx` (with ALCOA+ PDF blob/static download), and connect `/qa-audit` route in `src/App.tsx`**
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run src/pages/__tests__/QaAuditPage.test.tsx` -> Expected: PASS.

---

### Phase 6: Page 5 Stretch (`/analytics`) & End-to-End Demo Verification

**Outcome:** Optional Unit Economics & ROI page completed, full test suite + TypeScript production build green, and the 5-minute judge demo flow verified end-to-end in both `REPLAY` (offline) and `LIVE` modes at `1280×720` and `1920×1080`.

#### Task 6.1: Build `UnitEconomicsPage.tsx` (`/analytics`)
**Files:**
- Create: `src/pages/UnitEconomicsPage.tsx`, `src/pages/__tests__/UnitEconomicsPage.test.tsx`
- Modify: `src/App.tsx`

- [ ] **Step 1: Write failing test `src/pages/__tests__/UnitEconomicsPage.test.tsx`**
  Assert all 4 cost tiers switch cleanly (`Oncology mAbs • ₹30L+ • ₹350/trip`, `Specialty Parcels • ₹3L • ₹300/trip`, `Insulin/EPO • ₹60k • ₹180/trip`, `Public UIP Vaccines • ₹25k • ₹120/trip`), ROI vs `₹6,000` global trackers (`-0.6x to -0.8x` vs `11.5x–221.9x`), and Alert Fatigue Comparison Bar Chart (`386 alerts/mo`, `85.2% false` vs `83 alerts/mo`, `66.2% precision`, `78.5%` reduction).
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run src/pages/__tests__/UnitEconomicsPage.test.tsx` -> Expected: FAIL.
- [ ] **Step 3: Implement `src/pages/UnitEconomicsPage.tsx` and connect `/analytics` route in `src/App.tsx`**
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run src/pages/__tests__/UnitEconomicsPage.test.tsx` -> Expected: PASS.

#### Task 6.2: Full Build, Suite & Visual Browser Demo Verification
**Files:**
- Verify only (fix any lint/type/layout issues surfaced)

- [ ] **Step 1: Run full TypeScript check, Vitest suite, and Vite production build**
  Run:
  ```bash
  npx tsc --noEmit
  npx vitest run
  npm run build
  ```
  Expected: 0 TypeScript errors, 100% Vitest tests passing, clean production bundle.
- [ ] **Step 2: Run 5-Minute Judge Demo Flow in headless/live browser (`1280×720` & `1920×1080`, `REPLAY` offline + `LIVE` fallback)**
  Walk through Section 8 checklist from `frontend_implementation.md`:
  1. `/` Control Tower: KPI cards, offline Mapbox layers & truck click, `+ New Pre-Dispatch Check`
  2. `/pre-dispatch`: Default Trastuzumab blocked (`14.3h`) -> `Upgrade to VIP + +5°C PCM` (`59.6h`) -> `Dispatch & Monitor Live`
  3. `/shipments/:id`: Stress Tests 1 -> 2 -> 3 -> 4 + `Open QA Quarantine Dossier`
  4. `/qa-audit`: SHA-256 hash chain + Dynamic LSFO tag + ALCOA+ PDF download + `Human QA Sign-Off` -> `SIGNED & LOCKED`
  5. `/analytics`: 4-tier ROI switcher & Alert Fatigue chart
  6. Confirm zero console errors and zero cramped/clipped charts at `1280×720` and `1920×1080`.
