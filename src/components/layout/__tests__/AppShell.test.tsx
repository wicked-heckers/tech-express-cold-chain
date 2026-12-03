import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../../../App';
import { AppStateProvider, useAppState } from '../../../context/AppStateContext';
import { AppShell } from '../AppShell';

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

function TestShellHelper() {
  const { setActiveShipmentId, showToast, isLoading } = useAppState();
  return (
    <div>
      <span data-testid="shell-hydration-state">
        {isLoading ? 'loading' : 'ready'}
      </span>
      <button
        type="button"
        onClick={() => setActiveShipmentId('SHP-NH19-042')}
      >
        Switch Active Shipment
      </button>
      <button
        type="button"
        onClick={() =>
          showToast('Network timeout — switched to Replay Snapshot', 'amber')
        }
      >
        Trigger Toast
      </button>
    </div>
  );
}

async function renderShell(
  initialPath = '/',
  initialMode: 'LIVE' | 'REPLAY' = 'REPLAY',
) {
  const result = render(
    <AppStateProvider initialMode={initialMode}>
      <MemoryRouter initialEntries={[initialPath]}>
        <AppShell>
          <TestShellHelper />
        </AppShell>
      </MemoryRouter>
    </AppStateProvider>,
  );

  await waitFor(() => {
    expect(screen.getByTestId('shell-hydration-state')).toHaveTextContent(
      'ready',
    );
  });

  return result;
}

describe('AppShell and TopStatusBar', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders brand header and all 5 navigation links in exact order with dynamic activeShipmentId', async () => {
    await renderShell('/');

    const nav = screen.getByRole('navigation', { name: /primary/i });
    expect(screen.getByText('TX-BPH-02 BioShield East')).toBeInTheDocument();
    expect(screen.getByText(/Eastern India Cold Chain/i)).toBeInTheDocument();

    const links = within(nav).getAllByRole('link');
    expect(links).toHaveLength(5);

    expect(links[0]).toHaveTextContent('Live Control Tower');
    expect(links[0]).toHaveAttribute('href', '/');

    expect(links[1]).toHaveTextContent('T-24h Pre-Dispatch Gate');
    expect(links[1]).toHaveAttribute('href', '/pre-dispatch');

    expect(links[2]).toHaveTextContent('Red-Team Simulator');
    expect(links[2]).toHaveAttribute('href', '/shipments/SHP-NH16-001');

    expect(links[3]).toHaveTextContent('QA & GxP Audit Trail');
    expect(links[3]).toHaveAttribute('href', '/qa-audit');
    expect(
      within(links[3]).getByLabelText(/pending quarantine/i),
    ).toHaveTextContent('2');

    expect(links[4]).toHaveTextContent('Unit Economics & ROI');
    expect(links[4]).toHaveAttribute('href', '/analytics');
    expect(links[4]).toHaveTextContent('ROI');

    fireEvent.click(
      screen.getByRole('button', { name: 'Switch Active Shipment' }),
    );
    expect(links[2]).toHaveAttribute('href', '/shipments/SHP-NH19-042');
  });

  it('highlights the active route link with emerald clinical accent', async () => {
    await renderShell('/pre-dispatch');

    const preDispatchLink = screen.getByRole('link', {
      name: /T-24h Pre-Dispatch Gate/i,
    });
    expect(preDispatchLink).toHaveAttribute('aria-current', 'page');
    expect(preDispatchLink.className).toContain('border-emerald-500');

    const controlTowerLink = screen.getByRole('link', {
      name: /Live Control Tower/i,
    });
    expect(controlTowerLink).not.toHaveAttribute('aria-current', 'page');
  });

  it('toggles LIVE and REPLAY mode with accessible aria-pressed and status badge', async () => {
    await renderShell('/', 'REPLAY');

    const liveBtn = screen.getByRole('button', { name: 'LIVE' });
    const replayBtn = screen.getByRole('button', { name: 'REPLAY' });

    expect(replayBtn).toHaveAttribute('aria-pressed', 'true');
    expect(liveBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('REPLAY SNAPSHOT')).toBeInTheDocument();

    fireEvent.click(liveBtn);

    expect(liveBtn).toHaveAttribute('aria-pressed', 'true');
    expect(replayBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('LIVE TELEMETRY')).toBeInTheDocument();

    fireEvent.click(replayBtn);
    expect(replayBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('REPLAY SNAPSHOT')).toBeInTheDocument();
  });

  it('shows frozen Model Governance pill and reveals EU GMP Draft Annex 22 tooltip on hover and focus', async () => {
    await renderShell('/');

    const pillButton = screen.getByRole('button', {
      name: /Physics ODE \+ Static ML v1\.0 \(Frozen\)/i,
    });
    expect(pillButton).toBeInTheDocument();
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.mouseEnter(pillButton);
    const tooltipOnHover = screen.getByRole('tooltip');
    expect(tooltipOnHover).toHaveTextContent(
      'EU GMP Draft Annex 22: Static physics & ML weights are cryptographically frozen; no online retraining in production. Adaptive Conformal Inference (ACI) adjusts operational alert intervals only.',
    );

    fireEvent.mouseLeave(pillButton);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.focus(pillButton);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();

    fireEvent.keyDown(pillButton, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.focus(pillButton);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    fireEvent.blur(pillButton);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('renders a non-blocking dismissible toast banner when toast state is present', async () => {
    await renderShell('/');

    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Toast' }));

    const toastBanner = screen.getByRole('status');
    expect(toastBanner).toHaveTextContent(
      'Network timeout — switched to Replay Snapshot',
    );

    const dismissButton = within(toastBanner).getByRole('button', {
      name: /dismiss/i,
    });
    fireEvent.click(dismissButton);

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('renders the fixed Scientific Honesty Strip footer verbatim without truncation', async () => {
    await renderShell('/');

    const footer = screen.getByRole('contentinfo');
    expect(footer).toHaveTextContent(
      'Two-node enthalpy physics + live Open-Meteo meteorology • Baselines triangulated from published Indian audits (Murhekar et al. Bull WHO) • ML residuals locked pending 60-day shadow pilot.',
    );
    const stripParagraph = footer.querySelector('p');
    expect(stripParagraph).not.toBeNull();
    expect(stripParagraph).not.toHaveClass('truncate');
    expect(stripParagraph).toHaveClass('leading-snug');
  });

  it('renders all 5 routes via AppRoutes and redirects unknown routes to /', async () => {
    const routesToCheck: Array<{ path: string; heading: RegExp }> = [
      { path: '/', heading: /Live Control Tower/i },
      { path: '/pre-dispatch', heading: /T-24h Pre-Dispatch Gate/i },
      { path: '/shipments/SHP-NH16-001', heading: /Red-Team Simulator/i },
      { path: '/qa-audit', heading: /QA Disposition & GxP Audit Trail/i },
      { path: '/analytics', heading: /Unit Economics & ROI/i },
    ];

    for (const entry of routesToCheck) {
      const { unmount } = render(
        <AppStateProvider initialMode="REPLAY">
          <MemoryRouter initialEntries={[entry.path]}>
            <AppRoutes />
          </MemoryRouter>
        </AppStateProvider>,
      );

      await waitFor(() => {
        expect(
          screen.getByLabelText(/pending quarantine/i),
        ).toBeInTheDocument();
      });

      expect(
        screen.getByRole('heading', { name: entry.heading }),
      ).toBeInTheDocument();
      unmount();
    }

    const { unmount } = render(
      <AppStateProvider initialMode="REPLAY">
        <MemoryRouter initialEntries={['/non-existent-route']}>
          <AppRoutes />
        </MemoryRouter>
      </AppStateProvider>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText(/pending quarantine/i)).toBeInTheDocument();
    });

    expect(
      screen.getByRole('heading', { name: /Live Control Tower/i }),
    ).toBeInTheDocument();
    unmount();
  });
});
