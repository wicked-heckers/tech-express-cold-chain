import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { CorridorMapProps } from '../../components/map/CorridorMap';
import { AppStateProvider, useAppState } from '../../context/AppStateContext';
import { ControlTowerPage } from '../ControlTowerPage';

vi.mock('../../components/map/CorridorMap', () => ({
  CorridorMap: ({
    shipments,
    mode,
    selectedShipmentId,
    onSelectShipment,
  }: CorridorMapProps) => (
    <div
      data-testid="mock-corridor-map"
      data-mode={mode}
      data-selected-shipment-id={selectedShipmentId ?? ''}
      data-shipment-count={shipments.length}
    >
      {shipments.map((shipment) => (
        <button
          key={shipment.id}
          type="button"
          data-testid={`map-marker-${shipment.id}`}
          onClick={() => onSelectShipment(shipment.id)}
        >
          Map Marker {shipment.id}
        </button>
      ))}
    </div>
  ),
}));

function StateProbe() {
  const { activeShipmentId, isLoading } = useAppState();
  const location = useLocation();
  return (
    <div data-testid="test-probe">
      <span data-testid="probe-loading">{isLoading ? 'loading' : 'ready'}</span>
      <span data-testid="probe-active-shipment">{activeShipmentId}</span>
      <span data-testid="probe-pathname">{location.pathname}</span>
    </div>
  );
}

function ShipmentDestinationSpy() {
  const { id } = useParams<{ id: string }>();
  const { activeShipmentId } = useAppState();
  return (
    <div data-testid="shipment-route-destination">
      <span>Route Shipment: {id}</span>
      <span>Active Context: {activeShipmentId}</span>
    </div>
  );
}

async function renderControlTower(initialPath = '/') {
  render(
    <AppStateProvider initialMode="REPLAY">
      <MemoryRouter initialEntries={[initialPath]}>
        <StateProbe />
        <Routes>
          <Route path="/" element={<ControlTowerPage />} />
          <Route
            path="/pre-dispatch"
            element={
              <div data-testid="pre-dispatch-destination">Pre-Dispatch Route</div>
            }
          />
          <Route
            path="/shipments/:id"
            element={<ShipmentDestinationSpy />}
          />
        </Routes>
      </MemoryRouter>
    </AppStateProvider>,
  );

  await waitFor(() => {
    expect(screen.getByTestId('probe-loading')).toHaveTextContent('ready');
  });
}

describe('ControlTowerPage', () => {
  it('renders all 4 KPI card titles and values from AppStateContext', async () => {
    await renderControlTower();

    const kpiRegion = screen.getByRole('region', {
      name: /Network KPI overview/i,
    });

    expect(within(kpiRegion).getByText('Active Shipments')).toBeInTheDocument();
    expect(within(kpiRegion).getByText('6')).toBeInTheDocument();

    expect(
      within(kpiRegion).getByText('At-Risk (RTA < RTT)'),
    ).toBeInTheDocument();
    expect(within(kpiRegion).getByText('2')).toBeInTheDocument();

    expect(
      within(kpiRegion).getByText('Active Freeze / Tamper Locks'),
    ).toBeInTheDocument();
    expect(within(kpiRegion).getByText('1')).toBeInTheDocument();

    expect(
      within(kpiRegion).getByText('Modeled Loss Prevented (₹)'),
    ).toBeInTheDocument();
    expect(within(kpiRegion).getByText('₹26.40L / mo')).toBeInTheDocument();
    expect(within(kpiRegion).getByText(/₹93\.59L/)).toBeInTheDocument();
  });

  it('navigates to /pre-dispatch when clicking + New Pre-Dispatch Check', async () => {
    await renderControlTower();

    const ctaButton = screen.getByRole('button', {
      name: /\+ New Pre-Dispatch Check/i,
    });
    fireEvent.click(ctaButton);

    expect(screen.getByTestId('pre-dispatch-destination')).toBeInTheDocument();
    expect(screen.getByTestId('probe-pathname')).toHaveTextContent(
      '/pre-dispatch',
    );
  });

  it('navigates to /shipments/:id and updates activeShipmentId when clicking a shipment card in the feed', async () => {
    await renderControlTower();

    const feedRegion = screen.getByRole('region', {
      name: /Live Shipment Feed/i,
    });

    const targetCard = within(feedRegion).getByRole('button', {
      name: /SHP-NH19-002/i,
    });
    expect(within(targetCard).getByText('LOT-ADA-2026-411')).toBeInTheDocument();
    expect(within(targetCard).getByText('Adalimumab')).toBeInTheDocument();
    expect(within(targetCard).getByText('NH-19')).toBeInTheDocument();
    expect(
      within(targetCard).getByText(/Kolkata Central Pharma CFA → Patna Pharma CFA/i),
    ).toBeInTheDocument();
    expect(within(targetCard).getByText(/48\.5h \/ 14\.0h/)).toBeInTheDocument();
    expect(within(targetCard).getByText('SAFE')).toBeInTheDocument();

    fireEvent.click(targetCard);

    expect(
      screen.getByTestId('shipment-route-destination'),
    ).toHaveTextContent('Route Shipment: SHP-NH19-002');
    expect(
      screen.getByTestId('shipment-route-destination'),
    ).toHaveTextContent('Active Context: SHP-NH19-002');
    expect(screen.getByTestId('probe-pathname')).toHaveTextContent(
      '/shipments/SHP-NH19-002',
    );
  });

  it('navigates to /shipments/:id and updates activeShipmentId when clicking a map marker', async () => {
    await renderControlTower();

    const markerButton = screen.getByTestId('map-marker-SHP-NH16-004');
    fireEvent.click(markerButton);

    expect(
      screen.getByTestId('shipment-route-destination'),
    ).toHaveTextContent('Route Shipment: SHP-NH16-004');
    expect(
      screen.getByTestId('shipment-route-destination'),
    ).toHaveTextContent('Active Context: SHP-NH16-004');
  });

  it('filters the live shipment feed using quick filter pills (All, Locked, At-Risk, Safe)', async () => {
    await renderControlTower();

    const feedRegion = screen.getByRole('region', {
      name: /Live Shipment Feed/i,
    });

    expect(
      within(feedRegion).getByRole('button', { name: /SHP-NH16-001/i }),
    ).toBeInTheDocument();
    expect(
      within(feedRegion).getByRole('button', { name: /SHP-NH16-004/i }),
    ).toBeInTheDocument();

    fireEvent.click(within(feedRegion).getByRole('button', { name: /^Locked/i }));
    expect(
      within(feedRegion).getByRole('button', { name: /SHP-NH16-004/i }),
    ).toBeInTheDocument();
    expect(
      within(feedRegion).queryByRole('button', { name: /SHP-NH16-001/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(feedRegion).getByRole('button', { name: /^At-Risk/i }));
    expect(
      within(feedRegion).getByRole('button', { name: /SHP-NH16-001/i }),
    ).toBeInTheDocument();
    expect(
      within(feedRegion).queryByRole('button', { name: /SHP-NH16-004/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(feedRegion).getByRole('button', { name: /^Safe/i }));
    expect(
      within(feedRegion).getByRole('button', { name: /SHP-NH19-002/i }),
    ).toBeInTheDocument();
    expect(
      within(feedRegion).queryByRole('button', { name: /SHP-NH16-001/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(feedRegion).getByRole('button', { name: /^All/i }));
    expect(
      within(feedRegion).getByRole('button', { name: /SHP-NH16-001/i }),
    ).toBeInTheDocument();
    expect(
      within(feedRegion).getByRole('button', { name: /SHP-NH16-004/i }),
    ).toBeInTheDocument();
  });

  it('gives the CorridorMap wrapper an explicit mobile/tablet height (h-[460px]) below lg breakpoint', async () => {
    await renderControlTower();

    const mapWrapper = screen.getByTestId('mock-corridor-map').parentElement;
    expect(mapWrapper).not.toBeNull();
    expect(mapWrapper).toHaveClass('h-[460px]', 'lg:h-[calc(100vh-17.5rem)]');
    expect(mapWrapper).not.toHaveClass('min-h-[420px]');
  });
});
