import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom';
import type { AppMode } from './api/types';
import { AppShell } from './components/layout/AppShell';
import { AppStateProvider } from './context/AppStateContext';

interface RoutePlaceholderProps {
  eyebrow: string;
  title: string;
  description: string;
}

function RoutePlaceholder({ eyebrow, title, description }: RoutePlaceholderProps) {
  return (
    <section className="max-w-4xl rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
      <p className="text-xs font-mono uppercase tracking-wider text-emerald-700">
        {eyebrow}
      </p>
      <h1 className="mt-1 text-xl font-semibold tracking-tight text-slate-950">
        {title}
      </h1>
      <p className="mt-2 text-sm text-slate-600">{description}</p>
    </section>
  );
}

function SimulatorPlaceholder() {
  const { id } = useParams<{ id: string }>();
  return (
    <RoutePlaceholder
      eyebrow={`Shipment Telemetry :: ${id ?? 'SHP-NH16-001'}`}
      title="Red-Team Simulator"
      description="Two-node enthalpy twin, anti-tamper hardware signals, and fault-injection stress controls mount here."
    />
  );
}

/**
 * Application route tree wrapped inside the persistent {@link AppShell}.
 * Exported separately so tests can mount it inside a `MemoryRouter`.
 */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route
          path="/"
          element={
            <RoutePlaceholder
              eyebrow="Eastern India Corridor Telemetry"
              title="Live Control Tower"
              description="Active biologic corridor map, KPI ribbon, and live NH-16 / NH-19 / NH-12-27 shipment queue mount here."
            />
          }
        />
        <Route
          path="/pre-dispatch"
          element={
            <RoutePlaceholder
              eyebrow="Thermal Gatekeeper"
              title="T-24h Pre-Dispatch Gate"
              description="Packaging tier selector, 24-hour Open-Meteo departure heat-load forecast, and dispatch release gate mount here."
            />
          }
        />
        <Route path="/shipments/:id" element={<SimulatorPlaceholder />} />
        <Route
          path="/qa-audit"
          element={
            <RoutePlaceholder
              eyebrow="EU Annex 16 / 21 CFR Part 11"
              title="QA Disposition & GxP Audit Trail"
              description="Lane 1 zero-touch release queue, Lane 2 mandatory quarantine holds, and SHA-256 ALCOA+ audit chain mount here."
            />
          }
        />
        <Route
          path="/analytics"
          element={
            <RoutePlaceholder
              eyebrow="Clinical & Financial Governance"
              title="Unit Economics & ROI"
              description="Modeled spoilage prevention, residual loss vs. black-box ML benchmarks, and corridor unit economics mount here."
            />
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

/** Props for {@link App}. */
export interface AppProps {
  /** Optional starting telemetry mode (`'LIVE'` or `'REPLAY'`). */
  initialMode?: AppMode;
}

/**
 * Root application component providing global control-tower state and routing.
 */
export function App({ initialMode = 'LIVE' }: AppProps) {
  return (
    <AppStateProvider initialMode={initialMode}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AppStateProvider>
  );
}

export default App;
