import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { AppMode } from './api/types';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { AppShell } from './components/layout/AppShell';
import { AppStateProvider } from './context/AppStateContext';
import { ControlTowerPage } from './pages/ControlTowerPage';
import { PreDispatchGatePage } from './pages/PreDispatchGatePage';
import { PublicVerifyPage } from './pages/PublicVerifyPage';
import { QaAuditPage } from './pages/QaAuditPage';
import { ShipmentSimulatorPage } from './pages/ShipmentSimulatorPage';
import { UnitEconomicsPage } from './pages/UnitEconomicsPage';

/**
 * Application route tree wrapped inside the persistent {@link AppShell}.
 * Exported separately so tests can mount it inside a `MemoryRouter`.
 */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<ControlTowerPage />} />
        <Route path="/pre-dispatch" element={<PreDispatchGatePage />} />
        <Route path="/shipments/:id" element={<ShipmentSimulatorPage />} />
        <Route path="/qa-audit" element={<QaAuditPage />} />
        <Route path="/analytics" element={<UnitEconomicsPage />} />
        <Route path="/verify" element={<PublicVerifyPage />} />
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
    <ErrorBoundary>
      <AppStateProvider initialMode={initialMode}>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </AppStateProvider>
    </ErrorBoundary>
  );
}

export default App;
