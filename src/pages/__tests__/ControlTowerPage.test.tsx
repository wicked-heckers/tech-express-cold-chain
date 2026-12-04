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

describe('ControlTowerPage (Moveon. Cold-Chain Dashboard)', () => {
  it('renders left-column Route Status, Live Safety Rating, and Driver Info cards', async () => {
    await renderControlTower();

    const leftRegion = screen.getByRole('region', {
      name: /Shipment and route status/i,
    });

    expect(within(leftRegion).getByText('#NH-16-CAL')).toBeInTheDocument();
    expect(within(leftRegion).getByText('In Transit')).toBeInTheDocument();
    expect(
      within(leftRegion).getByText('4.26 mi / 2h 15 min / 12:45 PM'),
    ).toBeInTheDocument();
    expect(
      within(leftRegion).getByText('Bhubaneswar Hub → Cuttack Hospital'),
    ).toBeInTheDocument();
    expect(within(leftRegion).getByText('98%')).toBeInTheDocument();
    expect(within(leftRegion).getByText('Suresh Patnaik')).toBeInTheDocument();
  });

  it('renders right-column Cold-Chain Metrics and navigates to /pre-dispatch on Pre-Dispatch Gate click', async () => {
    await renderControlTower();

    const metricsRegion = screen.getByRole('region', {
      name: /Safe Cold-Chain Metrics/i,
    });

    expect(
      within(metricsRegion).getByText('24h Pre-Dispatch Gate'),
    ).toBeInTheDocument();
    expect(within(metricsRegion).getByText('Safe To Go')).toBeInTheDocument();
    expect(within(metricsRegion).getByText('70/75L Coolant')).toBeInTheDocument();
    expect(within(metricsRegion).getByText('93.3%')).toBeInTheDocument();
    expect(within(metricsRegion).getByText('2,850 RPM')).toBeInTheDocument();
    expect(within(metricsRegion).getByText('Active Cooling')).toBeInTheDocument();
    expect(
      within(metricsRegion).getByText('Route Temp / 2-8°C Limit'),
    ).toBeInTheDocument();

    fireEvent.click(
      within(metricsRegion).getByRole('button', {
        name: /24h Pre-Dispatch Gate/i,
      }),
    );

    expect(screen.getByTestId('pre-dispatch-destination')).toBeInTheDocument();
    expect(screen.getByTestId('probe-pathname')).toHaveTextContent(
      '/pre-dispatch',
    );
  });

  it('renders Distribution Map (Eastern India) with "2,561 shipments" tooltip and toggles Mapbox GIS view', async () => {
    await renderControlTower();

    expect(
      screen.getByText('Distribution Map (Eastern India)'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('distribution-map-tooltip'),
    ).toHaveTextContent('2,561 shipments');

    fireEvent.click(screen.getByRole('button', { name: /Mapbox GIS/i }));
    const markerButton = screen.getByTestId('map-marker-SHP-NH16-004');
    fireEvent.click(markerButton);

    expect(
      screen.getByTestId('shipment-route-destination'),
    ).toHaveTextContent('Route Shipment: SHP-NH16-004');
  });

  it('renders Live Shipment Log table with #A-BB84610 highlight row and interactive order tabs', async () => {
    await renderControlTower();

    const logRegion = screen.getByRole('region', {
      name: /Live Shipment Log/i,
    });

    expect(within(logRegion).getByText('#A-BB84610')).toBeInTheDocument();
    expect(within(logRegion).getByText('Bhubaneswar, IN')).toBeInTheDocument();
    expect(within(logRegion).getByText('2.4°C Safe')).toBeInTheDocument();
    expect(within(logRegion).getAllByText('On Time').length).toBeGreaterThan(0);

    expect(
      within(logRegion).getByRole('tab', { name: '264' }),
    ).toHaveAttribute('aria-selected', 'true');
    const completedTab = within(logRegion).getByRole('tab', {
      name: 'Completed 138',
    });
    fireEvent.click(completedTab);
    expect(completedTab).toHaveAttribute('aria-selected', 'true');
    expect(within(logRegion).queryByText('#A-BB84610')).not.toBeInTheDocument();
  });

  it('updates Route Status when clicking a truck in the bottom fleet carousel', async () => {
    await renderControlTower();

    const fleetRegion = screen.getByRole('region', {
      name: /Active Cold-Chain Fleet Carousel/i,
    });

    const insulinTruck = within(fleetRegion).getByRole('button', {
      name: /#B-AC64131/i,
    });
    fireEvent.click(insulinTruck);

    expect(screen.getByText('#NH-19-PAT')).toBeInTheDocument();
    expect(
      screen.getByText('Kolkata Hub → Patna Pharma CFA'),
    ).toBeInTheDocument();
  });
});
