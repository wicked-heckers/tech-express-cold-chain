import { render, screen, waitFor } from '@testing-library/react';
import { cloneElement, isValidElement, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import App, { AppRoutes } from './App';
import { AppStateProvider } from './context/AppStateContext';
import { cn } from './lib/cn';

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

vi.mock('react-map-gl/mapbox', () => {
  const Map = ({ children }: { children?: ReactNode }) => (
    <div data-testid="mapbox-map">{children}</div>
  );
  const Source = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const Layer = () => <div />;
  const Marker = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const Popup = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const NavigationControl = () => <div />;

  return {
    default: Map,
    Map,
    Source,
    Layer,
    Marker,
    Popup,
    NavigationControl,
  };
});

describe('TX-BPH-02 BioShield East workspace smoke test', () => {
  it('renders the TX-BPH-02 BioShield East shell root and live ControlTowerPage', async () => {
    render(<App initialMode="REPLAY" />);

    await waitFor(() => {
      expect(screen.getByLabelText(/pending quarantine/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/TX-BPH-02 BioShield East/i)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /Live Control Tower/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('Active Shipments')).toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: /Live Shipment Feed/i }),
    ).toBeInTheDocument();
  });

  it('renders PreDispatchGatePage on /pre-dispatch route', async () => {
    render(
      <AppStateProvider initialMode="REPLAY">
        <MemoryRouter initialEntries={['/pre-dispatch']}>
          <AppRoutes />
        </MemoryRouter>
      </AppStateProvider>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText(/pending quarantine/i)).toBeInTheDocument();
    });

    expect(
      screen.getByRole('heading', { name: /T-24h Pre-Dispatch Gate/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/14\.3h RTA < 18\.0h Transit \+ 6\.0h Buffer/i),
    ).toBeInTheDocument();
  });

  it('renders ShipmentSimulatorPage on /shipments/:id route', async () => {
    render(
      <AppStateProvider initialMode="REPLAY">
        <MemoryRouter initialEntries={['/shipments/SHP-NH16-001']}>
          <AppRoutes />
        </MemoryRouter>
      </AppStateProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('simulator-header')).toBeInTheDocument();
    });

    expect(
      screen.getByRole('heading', { name: /Trastuzumab/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /1\. Open Dock Door \(15 Min\)/i }),
    ).toBeInTheDocument();
  });

  it('renders QaAuditPage on /qa-audit route', async () => {
    render(
      <AppStateProvider initialMode="REPLAY">
        <MemoryRouter initialEntries={['/qa-audit']}>
          <AppRoutes />
        </MemoryRouter>
      </AppStateProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('qa-dossier-panel')).toBeInTheDocument();
    });

    expect(
      screen.getByRole('heading', { name: /QA Disposition & GxP Audit Trail/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('CHAIN INTEGRITY VERIFIED')).toBeInTheDocument();
  });

  it('renders UnitEconomicsPage on /analytics route', async () => {
    render(
      <AppStateProvider initialMode="REPLAY">
        <MemoryRouter initialEntries={['/analytics']}>
          <AppRoutes />
        </MemoryRouter>
      </AppStateProvider>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText(/pending quarantine/i)).toBeInTheDocument();
    });

    expect(
      screen.getByRole('heading', { name: /Unit Economics & ROI/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('unit-economics-breakdown-panel'),
    ).toBeInTheDocument();
    expect(screen.getByText(/78\.5% alert fatigue reduction/i)).toBeInTheDocument();
  });

  it('merges conditional and conflicting Tailwind classes via cn', () => {
    const isLocked = true;
    const isSafe = false;
    expect(
      cn(
        'px-4 py-2 bg-slate-950 text-slate-50',
        isLocked && 'bg-red-600',
        isSafe && 'bg-emerald-600',
      ),
    ).toBe('px-4 py-2 text-slate-50 bg-red-600');
  });
});
