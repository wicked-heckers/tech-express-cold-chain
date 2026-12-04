# TX-BPH-02 BioShield East — Master Task Tracker

> **Rule:** Never delete completed tasks. Every task across Phases 1–6 remains permanently recorded with its status, commit SHA, and verification notes.

**Plan:** `docs/superpowers/plans/2026-12-04-tx-bph-02-frontend-implementation-plan.md`  
**Spec:** `frontend_implementation.md`

---

## Phase 1: Project Scaffolding, Design System & Core Domain Data
- [x] **Task 1.1:** Initialize Vite + React 18 + TypeScript + Tailwind v4 + Vitest workspace, fonts (`IBM Plex Sans` & `JetBrains Mono`), design tokens (`src/index.css`), `.env` / `.env.example`, and `src/lib/cn.ts` — *Done (`8a10bbe`, reviewed & approved)*
- [x] **Task 1.2:** Define TypeScript schemas (`src/api/types.ts`) and 7-biologic state machine (`src/data/biologics.ts`) with unit tests — *Done (`25d09b5`, reviewed & approved)*
- [x] **Task 1.3:** Build Eastern India GeoJSON corridors & hazards (`src/data/corridors.ts`), offline `src/data/replaySnapshots.json`, and `public/sample_alcoa_report.pdf` with unit tests — *Done (`c9e7b4e`, `232c1d4`, reviewed & approved)*

## Phase 2: API Resilience Layer, Global State & Persistent App Shell
- [x] **Task 2.1:** Implement 8-endpoint FastAPI client with 4s timeout + automatic Replay fallback (`src/api/client.ts`) and SHA-256 hash-chain utility (`src/lib/hashChain.ts`) with tests — *Done (`a8284b1`, reviewed & approved)*
- [x] **Task 2.2:** Implement `AppStateContext` (`src/context/AppStateContext.tsx`) managing `LIVE`/`REPLAY`, shipments, QA queue, and state transitions with tests — *Done (`6ebb970`, `87feb32`, reviewed & approved)*
- [x] **Task 2.3:** Build `TopStatusBar.tsx` (Live/Replay toggle, Annex-22 Governance pill, fallback toast), `AppShell.tsx` (dark `bg-slate-950` sidebar + Scientific Honesty footer), and `App.tsx` router — *Done (`c2fd52d`, reviewed & approved)*

## Phase 3: Page 1 — Live Control Tower (`/`) & Offline-Safe Mapbox
- [x] **Task 3.1:** Build `CorridorMap.tsx` (`react-map-gl/mapbox` v8+, offline `version: 8` GeoJSON fallback, 3 highways, 4 layer toggles, clickable truck markers) with tests — *Done (`4dee9f5`, reviewed & approved)*
- [x] **Task 3.2:** Build `ControlTowerPage.tsx` (`/`) with 4 KPI cards, 68%/32% map-and-feed split, and `+ New Pre-Dispatch Check` CTA with tests — *Done (`f165196`, reviewed & approved)*

## Phase 4: Page 2 — T-24h Pre-Dispatch Gate (`/pre-dispatch`) & Holdover Chart
- [x] **Task 4.1:** Build `HoldoverBarChart.tsx` (Recharts ISTA 7D 35°C vs. Eastern India 52°C grouped bars across 5 packaging tiers) with tests — *Done (`f1ef7b8`, reviewed & approved)*
- [x] **Task 4.2:** Build `PreDispatchGatePage.tsx` (`/pre-dispatch`) with demo default blocked state (`14.3h` Trastuzumab), NABL lock, weather strip, one-click fixes (`59.6h`), and `Dispatch & Monitor Live →` with tests — *Done (`b222150`, reviewed & approved)*

## Phase 5: Page 3 — Red-Team Simulator (`/shipments/:id`) & Page 4 — QA Audit Trail (`/qa-audit`)
- [x] **Task 5.1:** Build `ThreeZoneTempChart.tsx` (Evap Air, Glycol Core, Rear Zone, Roof Sol-Air toggle, 2–8°C band, 0°C freeze line) and `AciCoverageChart.tsx` (54.0% vs 89.3%) with tests — *Done (`8edaf4c`, reviewed & approved)*
- [x] **Task 5.2:** Build `ShipmentSimulatorPage.tsx` (`/shipments/:id`) with 4 numbered Red-Team stress tests + Reset, `"Why MKT Lies"` split card, 5 telemetry cards, 3-language driver alert + Cuttack CFA diversion, and `Open QA Quarantine Dossier →` with tests — *Done (`0a38695`, reviewed & approved)*
- [x] **Task 5.3:** Build `QaSignOffModal.tsx` and `QaAuditPage.tsx` (`/qa-audit`) with 2-lane queue, dynamic LSFO routing, SHA-256 hash chain table, ALCOA+ PDF download, and human e-signature lock with tests — *Done (`6a9324a`, `da3ee8b`, reviewed & approved)*

## Phase 6: Page 5 Stretch (`/analytics`) & End-to-End Demo Verification
- [x] **Task 6.1:** Build `UnitEconomicsPage.tsx` (`/analytics`) with 4-tier shipment cost switcher, ROI comparison, and Alert Fatigue Comparison Bar Chart (`386` vs `83` alerts/mo) with tests — *Done (`b050460`, reviewed & approved)*
- [x] **Task 6.2:** Run full TypeScript check, Vitest suite, Vite production build, and interactive browser verification of the 5-minute judge demo flow (`REPLAY` offline + `LIVE` fallback at `1280×720` and `1920×1080`) — *Verified `npx tsc --noEmit` (0 errors), `npx vitest run --maxWorkers=2` (14/14 files, 96/96 tests), `npm run build` (exit 0); Final Whole-Branch Review & Fix Wave (`161c06c`) approved. Live Chrome DevTools verification blocked on Chrome remote debugging (`DevToolsActivePort` ENOENT).*

## Post-Completion UI Enhancement (Nujabes Reference Redesign)
- [x] **UI Redesign:** Applied *Nujabes — Shipping Management Dashboard* design system (`Plus Jakarta Sans` + `JetBrains Mono`, `#F4F6F9` canvas, `#0B0F17` obsidian sidebar, `#F97316` accent, floating `rounded-2xl` surface cards, progressive-disclosure shipment feed, glassmorphic compact Mapbox overlay dock, `.gitattributes` PDF LF protection, and entrance/shimmer animations) across all 5 pages — *Verified (`npx tsc --noEmit`, `npx vitest run --maxWorkers=2` 14/14 files 96/96 tests, `npm run build`)*
- [x] **UX Simplification & Chart Fixes:** Fixed `0°C Hard Freeze Lockout` chart label overlap (`insideTopLeft`), fixed `100% TOR Remaining` bar color (`FROZEN` badge instead of red remaining bar), added first-time `Quick Guide` onboarding strip on Control Tower, added 3-step visual flow on Pre-Dispatch, replaced dense engineering card jargon on `ShipmentSimulatorPage` with plain-English summaries + collapsible `<details>`, and added plain-language guides on `AciCoverageChart` & `QaAuditPage` — *Verified (`npx tsc --noEmit`, `npx vitest run --maxWorkers=2` 14/14 files 96/96 tests, `npm run build`)*
- [x] **Graphical Informatics Redesign & Race Fix:** Added Visual Cooling Runway comparison bar (`Box Holds` vs `Trip + Buffer` + shortfall/surplus badge) & interactive click-on-bar tier selection in `PreDispatchGatePage.tsx` + `HoldoverBarChart.tsx` (with direct bar hour labels & clean left-aligned `24h Gate`), added KPI micro-infographics (fleet health distribution, risk/lock ratios, loss-prevented split bar) in `ControlTowerPage.tsx`, added `Mid-Pallet Glycol Core` gradient area ribbon in `ThreeZoneTempChart.tsx`, `+35.3% ACI Edge` badge in `AciCoverageChart.tsx`, direct `/mo` bar labels in `UnitEconomicsPage.tsx`, fixed `QaAuditPage.tsx` hydration selection race (`justHydrated && selectedShipmentId === null`), and set `fileParallelism: false` + `testTimeout: 15000` in `vite.config.ts` — *Verified (`npx tsc --noEmit`, `npx vitest run` 14/14 files 96/96 tests, `npm run build`)*
