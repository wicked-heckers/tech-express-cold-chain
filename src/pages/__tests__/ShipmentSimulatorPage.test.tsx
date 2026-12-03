import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { cloneElement, isValidElement, type ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppStateProvider, useAppState } from '../../context/AppStateContext';
import { ShipmentSimulatorPage } from '../ShipmentSimulatorPage';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({
      children,
      height,
    }: {
      children?: ReactNode;
      height?: number;
    }) => (
      <div
        data-testid="responsive-container"
        style={{ width: 760, height: typeof height === 'number' ? height : 260 }}
      >
        {isValidElement(children)
          ? cloneElement(
              children as React.ReactElement<{ width?: number; height?: number }>,
              {
                width: 760,
                height: typeof height === 'number' ? height : 260,
              },
            )
          : children}
      </div>
    ),
  };
});

function StateProbe() {
  const { activeShipmentId, isLoading, qaQueue } = useAppState();
  const activeDossier = qaQueue.find(
    (item) => item.shipmentId === activeShipmentId,
  );
  return (
    <div data-testid="simulator-state-probe">
      <span data-testid="probe-loading">{isLoading ? 'loading' : 'ready'}</span>
      <span data-testid="probe-active-shipment">{activeShipmentId}</span>
      <span data-testid="probe-qa-lane">{activeDossier?.lane ?? 'none'}</span>
      <span data-testid="probe-qa-freeze">
        {activeDossier ? String(activeDossier.freezeLocked) : 'none'}
      </span>
    </div>
  );
}

function QaAuditSpy() {
  const { activeShipmentId, qaQueue } = useAppState();
  const escalated = qaQueue.find(
    (item) => item.shipmentId === activeShipmentId,
  );
  return (
    <div data-testid="qa-audit-destination">
      <span>QA Destination for {activeShipmentId}</span>
      <span>QA Status: {escalated?.status ?? 'missing'}</span>
      <span>QA Lane: {escalated?.lane ?? 'missing'}</span>
    </div>
  );
}

async function renderSimulator(initialPath = '/shipments/SHP-NH16-001') {
  render(
    <AppStateProvider initialMode="REPLAY">
      <MemoryRouter initialEntries={[initialPath]}>
        <StateProbe />
        <Routes>
          <Route path="/shipments/:id" element={<ShipmentSimulatorPage />} />
          <Route path="/qa-audit" element={<QaAuditSpy />} />
        </Routes>
      </MemoryRouter>
    </AppStateProvider>,
  );

  await waitFor(() => {
    expect(screen.getByTestId('probe-loading')).toHaveTextContent('ready');
    expect(screen.getByTestId('simulator-header')).toBeInTheDocument();
  });
}

describe('ShipmentSimulatorPage', () => {
  it('loads shipment telemetry, syncs activeShipmentId, and renders baseline cards and charts', async () => {
    await renderSimulator('/shipments/SHP-NH16-001');

    expect(screen.getByTestId('probe-active-shipment')).toHaveTextContent(
      'SHP-NH16-001',
    );

    const header = screen.getByTestId('simulator-header');
    expect(within(header).getByText('SHP-NH16-001')).toBeInTheDocument();
    expect(within(header).getByText('LOT-TRS-2026-881')).toBeInTheDocument();
    expect(within(header).getByText('Trastuzumab')).toBeInTheDocument();
    expect(within(header).getByText('NH-16')).toBeInTheDocument();
    expect(
      within(header).getByText(/Kolkata Central Pharma CFA → AHPGIC Cuttack/),
    ).toBeInTheDocument();
    expect(within(header).getByText('WARNING')).toBeInTheDocument();
    expect(
      within(header).getByText(/RTA 14\.3h \/ RTT 18\.0h/),
    ).toBeInTheDocument();

    const mktCard = screen.getByTestId('why-mkt-lies-card');
    expect(within(mktCard).getByText('Why MKT Lies')).toBeInTheDocument();
    expect(
      within(mktCard).getByText(/USP <1079\.2> MKT: 4\.70°C/),
    ).toBeInTheDocument();
    expect(within(mktCard).getByText('PASS (≤8°C)')).toBeInTheDocument();
    expect(
      within(mktCard).getByText('NO FREEZE BREACH — PHYSICS GUARD ACTIVE'),
    ).toBeInTheDocument();

    const strip = screen.getByTestId('anti-tamper-strip');
    expect(within(strip).getByText('11.2 A')).toBeInTheDocument();
    expect(within(strip).getByText('CLOSED / DARK')).toBeInTheDocument();
    expect(within(strip).getByText('+0.9°C/hr')).toBeInTheDocument();
    expect(
      within(strip).getByText(
        /142\/142 Dead-Zone Records Synced • 0 Gaps/,
      ),
    ).toBeInTheDocument();
    expect(within(strip).getByText(/88% TOR Remaining/)).toBeInTheDocument();

    expect(
      screen.getByRole('region', {
        name: /Three-Zone Thermal Telemetry Chart/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('region', {
        name: /Adaptive Conformal Inference Coverage Comparison/i,
      }),
    ).toBeInTheDocument();
  });

  it('executes Stress Tests 1, 2, 3, 4, and Reset Nominal sequentially with exact telemetry & multilingual alerts', async () => {
    await renderSimulator('/shipments/SHP-NH16-001');

    // 1. Open Dock Door (15 Min)
    const doorBtn = screen.getByRole('button', {
      name: /1\. Open Dock Door \(15 Min\)/i,
    });
    fireEvent.click(doorBtn);

    await waitFor(() => {
      expect(
        screen.getByText('OPS ALERT: Close Door (Core Alarm Suppressed)'),
      ).toBeInTheDocument();
    });
    expect(doorBtn).toHaveAttribute('aria-pressed', 'true');
    const opsBanner1 = screen.getByTestId('ops-banner');
    expect(within(opsBanner1).getByText(/19\.03°C/)).toBeInTheDocument();
    expect(within(opsBanner1).getByText(/4\.99°C/)).toBeInTheDocument();

    const strip1 = screen.getByTestId('anti-tamper-strip');
    expect(within(strip1).getByText('OPEN / LIGHT')).toBeInTheDocument();
    expect(within(strip1).getByText('+2.1°C/hr')).toBeInTheDocument();
    expect(within(strip1).getByText(/87% TOR Remaining/)).toBeInTheDocument();

    // 2. Kill Compressor on NH-16
    const killBtn = screen.getByRole('button', {
      name: /2\. Kill Compressor on NH-16/i,
    });
    fireEvent.click(killBtn);

    await waitFor(() => {
      expect(
        screen.getByText(
          'COMPRESSOR FAILURE — DIVERT TO CUTTACK PHARMA CFA (18 KM)',
        ),
      ).toBeInTheDocument();
    });
    expect(killBtn).toHaveAttribute('aria-pressed', 'true');
    expect(doorBtn).toHaveAttribute('aria-pressed', 'false');

    const strip2 = screen.getByTestId('anti-tamper-strip');
    expect(within(strip2).getByText('0.0 A')).toBeInTheDocument();
    expect(within(strip2).getByText('+12.0°C/hr')).toBeInTheDocument();
    expect(screen.getByTestId('ops-banner')).toHaveTextContent('3.5–4.0h');

    // Verify Odia / Bengali / Hindi tabs and Cuttack Pharma CFA rescue diversion
    const rescueCard = screen.getByTestId('driver-rescue-card');
    expect(
      within(rescueCard).getByText(/Cuttack Pharma CFA — 18 km/),
    ).toBeInTheDocument();

    const odiaTab = within(rescueCard).getByRole('tab', { name: 'Odia' });
    const bengaliTab = within(rescueCard).getByRole('tab', { name: 'Bengali' });
    const hindiTab = within(rescueCard).getByRole('tab', { name: 'Hindi' });

    expect(odiaTab).toHaveAttribute('aria-selected', 'true');
    expect(within(rescueCard).getByRole('tabpanel')).toHaveTextContent(
      'କଟକ ଫାର୍ମା CFA',
    );

    fireEvent.click(bengaliTab);
    expect(bengaliTab).toHaveAttribute('aria-selected', 'true');
    expect(within(rescueCard).getByRole('tabpanel')).toHaveTextContent(
      'কটক ফার্মা CFA',
    );

    fireEvent.click(hindiTab);
    expect(hindiTab).toHaveAttribute('aria-selected', 'true');
    expect(within(rescueCard).getByRole('tabpanel')).toHaveTextContent(
      'कटक फार्मा CFA',
    );

    // 3. Inject Unconditioned Ice Pack
    const freezeBtn = screen.getByRole('button', {
      name: /3\. Inject Unconditioned Ice Pack/i,
    });
    fireEvent.click(freezeBtn);

    await waitFor(() => {
      expect(
        screen.getAllByText(
          'HARD FREEZE LOCKOUT (<0°C) — MANDATORY QUARANTINE',
        ).length,
      ).toBeGreaterThanOrEqual(2);
    });
    expect(freezeBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('simulator-header')).toHaveTextContent('LOCKED');
    expect(screen.getByTestId('ops-banner')).toHaveTextContent('-2.5°C');

    const mktCard3 = screen.getByTestId('why-mkt-lies-card');
    expect(
      within(mktCard3).getByText(/USP <1079\.2> MKT: 4\.58°C/),
    ).toBeInTheDocument();
    expect(within(mktCard3).getByText('PASS (≤8°C)')).toBeInTheDocument();
    expect(
      within(mktCard3).getByText(
        'HARD FREEZE LOCKOUT (<0°C) — MANDATORY QUARANTINE',
      ),
    ).toBeInTheDocument();

    // 4. Simulate 46°C Heatwave Shift
    const heatwaveBtn = screen.getByRole('button', {
      name: /4\. Simulate 46°C Heatwave Shift/i,
    });
    fireEvent.click(heatwaveBtn);

    await waitFor(() => {
      expect(
        screen.getByText(
          'ACI ADAPTATION: 46°C AMBIENT HEATWAVE SHIFT ACTIVE',
        ),
      ).toBeInTheDocument();
    });
    expect(heatwaveBtn).toHaveAttribute('aria-pressed', 'true');

    const aciSection = screen.getByRole('region', {
      name: /Adaptive Conformal Inference Coverage Comparison/i,
    });
    expect(within(aciSection).getByText('54.0%')).toBeInTheDocument();
    expect(within(aciSection).getByText('89.3%')).toBeInTheDocument();
    expect(within(aciSection).getByText(/γ = 0\.03/)).toBeInTheDocument();
    expect(within(aciSection).getByText('[11.4h, 17.8h]')).toBeInTheDocument();

    // Reset Nominal
    const resetBtn = screen.getByRole('button', { name: /Reset Nominal/i });
    fireEvent.click(resetBtn);

    await waitFor(() => {
      expect(
        screen.getByText('NOMINAL COLD-CHAIN OPERATION'),
      ).toBeInTheDocument();
    });
    expect(resetBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('simulator-header')).toHaveTextContent('SAFE');

    const stripReset = screen.getByTestId('anti-tamper-strip');
    expect(within(stripReset).getByText('11.2 A')).toBeInTheDocument();
    expect(within(stripReset).getByText('CLOSED / DARK')).toBeInTheDocument();
    expect(within(stripReset).getByText('+0.4°C/hr')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('why-mkt-lies-card')).getByText(
        'NO FREEZE BREACH — PHYSICS GUARD ACTIVE',
      ),
    ).toBeInTheDocument();
  });

  it('escalates freeze-locked shipment to QA Quarantine Dossier and navigates to /qa-audit', async () => {
    await renderSimulator('/shipments/SHP-NH16-001');

    fireEvent.click(
      screen.getByRole('button', {
        name: /3\. Inject Unconditioned Ice Pack/i,
      }),
    );

    await waitFor(() => {
      expect(
        within(screen.getByTestId('why-mkt-lies-card')).getByText(
          'HARD FREEZE LOCKOUT (<0°C) — MANDATORY QUARANTINE',
        ),
      ).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole('button', {
        name: /Open QA Quarantine Dossier →/i,
      }),
    );

    await waitFor(() => {
      expect(screen.getByTestId('qa-audit-destination')).toBeInTheDocument();
    });

    expect(screen.getByTestId('qa-audit-destination')).toHaveTextContent(
      'QA Destination for SHP-NH16-001',
    );
    expect(screen.getByTestId('qa-audit-destination')).toHaveTextContent(
      'QA Status: PENDING_QA',
    );
    expect(screen.getByTestId('qa-audit-destination')).toHaveTextContent(
      'QA Lane: MANDATORY_QUARANTINE_HOLD',
    );
    expect(screen.getByTestId('probe-qa-freeze')).toHaveTextContent('true');
  });

  it('loads another shipment by route id (SHP-NH19-002)', async () => {
    await renderSimulator('/shipments/SHP-NH19-002');

    expect(screen.getByTestId('probe-active-shipment')).toHaveTextContent(
      'SHP-NH19-002',
    );
    const header = screen.getByTestId('simulator-header');
    expect(within(header).getByText('SHP-NH19-002')).toBeInTheDocument();
    expect(within(header).getByText('Adalimumab')).toBeInTheDocument();
    expect(within(header).getByText('NH-19')).toBeInTheDocument();
  });
});
