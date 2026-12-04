import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { cloneElement, isValidElement, type ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppStateProvider, useAppState } from '../../context/AppStateContext';
import { PreDispatchGatePage } from '../PreDispatchGatePage';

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
  const { isLoading } = useAppState();
  return <span data-testid="probe-loading">{isLoading ? 'loading' : 'ready'}</span>;
}

function ShipmentRouteSpy() {
  const { id } = useParams<{ id: string }>();
  const { activeShipmentId, shipments } = useAppState();
  const created = shipments.find((item) => item.id === id);

  return (
    <div data-testid="shipment-route-destination">
      <span>Navigated Shipment: {id}</span>
      <span>Active Shipment: {activeShipmentId}</span>
      <span>Created Biologic: {created?.biologicName ?? 'missing'}</span>
      <span>Created Tier: {created?.packagingTier ?? 'missing'}</span>
    </div>
  );
}

async function renderPreDispatchGate() {
  render(
    <AppStateProvider initialMode="REPLAY">
      <MemoryRouter initialEntries={['/pre-dispatch']}>
        <StateProbe />
        <Routes>
          <Route path="/pre-dispatch" element={<PreDispatchGatePage />} />
          <Route path="/shipments/:id" element={<ShipmentRouteSpy />} />
        </Routes>
      </MemoryRouter>
    </AppStateProvider>,
  );

  // Capture immediate synchronous mount state before async effects finish
  const initialBanner = screen.getByTestId('gate-verdict-banner');
  const initialBannerText = initialBanner.textContent ?? '';

  await waitFor(() => {
    expect(screen.getByTestId('probe-loading')).toHaveTextContent('ready');
    expect(screen.queryByText(/Recalculating…/i)).not.toBeInTheDocument();
  });

  return { initialBannerText };
}

describe('PreDispatchGatePage', () => {
  it('renders the default blocked state immediately on mount (Trastuzumab + NH-16 + 40mm EPS + Daytime + Valid NABL)', async () => {
    const { initialBannerText } = await renderPreDispatchGate();

    expect(initialBannerText).toContain('DISPATCH BLOCKED');
    expect(initialBannerText).toContain(
      '14.3h RTA < 18.0h Transit + 6.0h Buffer',
    );

    expect(
      screen.getByRole('heading', { name: /T-24h Pre-Dispatch Gate/i }),
    ).toBeInTheDocument();

    const biologicSelect = screen.getByLabelText(
      /Biologic Drug/i,
    ) as HTMLSelectElement;
    const corridorSelect = screen.getByLabelText(
      /Route Corridor/i,
    ) as HTMLSelectElement;
    const packagingSelect = screen.getByLabelText(
      /Packaging Tier/i,
    ) as HTMLSelectElement;

    expect(biologicSelect.value).toBe('trastuzumab');
    expect(corridorSelect.value).toBe('NH-16');
    expect(packagingSelect.value).toBe('eps_conditioned_gel');
    expect(
      screen.getByRole('button', { name: /Daytime \(Peak Sol-Air\)/i }),
    ).toHaveAttribute('aria-pressed', 'true');

    const verdictBanner = screen.getByTestId('gate-verdict-banner');
    expect(within(verdictBanner).getByText('DISPATCH BLOCKED')).toBeInTheDocument();
    expect(
      within(verdictBanner).getByText(
        /14\.3h RTA < 18\.0h Transit \+ 6\.0h Buffer/i,
      ),
    ).toBeInTheDocument();

    // Live route weather strip
    expect(screen.getByText(/46\.2°C/)).toBeInTheDocument();
    expect(screen.getByText(/942 W\/m²/)).toBeInTheDocument();
    expect(
      screen.getByText(/IMD Red Heat Alert: Jharsuguda–Bolangir & NH-16 Coastal/i),
    ).toBeInTheDocument();

    // Holdover comparison chart
    expect(
      screen.getByLabelText(
        /ISTA 7D vs Eastern India Van Thermal Holdover Comparison/i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId('selected-tier-summary')).toHaveTextContent(
      /14\.3h/,
    );

    // Dispatch CTA disabled while blocked
    expect(
      screen.getByRole('button', { name: /Dispatch & Monitor Live/i }),
    ).toBeDisabled();
  });

  it('updates molecule freeze lockout and non-thermal sensitivity chips when switching biologics', async () => {
    await renderPreDispatchGate();

    expect(screen.getByText('< 0°C')).toBeInTheDocument();
    expect(
      screen.getByText(/Avoid shaking \(foaming\/aggregation\)/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Reconstituted single-dose ≤ 24h at 2–8°C/i),
    ).toBeInTheDocument();

    const biologicSelect = screen.getByLabelText(/Biologic Drug/i);
    fireEvent.change(biologicSelect, { target: { value: 'uip_vaccine' } });

    await waitFor(() => {
      expect(screen.getByText('-0.5°C (HepB) / -3°C')).toBeInTheDocument();
      expect(screen.queryByText(/Recalculating…/i)).not.toBeInTheDocument();
    });
    expect(
      screen.getByText(/VVMs do NOT detect freezing/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Light-sensitive/i)).toBeInTheDocument();
    expect(
      screen.getByText(/WHO VVM2 \/ VVM7 \/ VVM14 \/ VVM30/i),
    ).toBeInTheDocument();
  });

  it('updates live route weather strip when switching corridors', async () => {
    await renderPreDispatchGate();

    const corridorSelect = screen.getByLabelText(/Route Corridor/i);
    fireEvent.change(corridorSelect, { target: { value: 'NH-19' } });

    await waitFor(() => {
      expect(screen.getByText(/44\.8°C/)).toBeInTheDocument();
      expect(screen.getByText(/895 W\/m²/)).toBeInTheDocument();
      expect(
        screen.getByText(/IMD Orange Heat Advisory: Dhanbad–Gaya Chota Nagpur/i),
      ).toBeInTheDocument();
    });

    fireEvent.change(corridorSelect, { target: { value: 'NH-12-27' } });

    await waitFor(() => {
      expect(screen.getByText(/41\.5°C/)).toBeInTheDocument();
      expect(screen.getByText(/810 W\/m²/)).toBeInTheDocument();
      expect(
        screen.getByText(/No Active IMD Severe Advisory/i),
      ).toBeInTheDocument();
    });
  });

  it('renders a crimson cryptographic lock banner and disables dispatch when NABL calibration is expired, even with VIP + +5°C PCM', async () => {
    await renderPreDispatchGate();

    fireEvent.click(
      screen.getByRole('button', { name: /Upgrade to VIP \+ \+5°C PCM/i }),
    );

    await waitFor(() => {
      expect(screen.getByText('CLEARED FOR DISPATCH')).toBeInTheDocument();
    });

    const dispatchButton = screen.getByRole('button', {
      name: /Dispatch & Monitor Live/i,
    });
    expect(dispatchButton).toBeEnabled();

    // Toggle Sensor NABL Lock to expired
    fireEvent.click(screen.getByRole('switch', { name: /Sensor NABL Lock/i }));

    await waitFor(() => {
      expect(screen.getByTestId('nabl-lock-banner')).toBeInTheDocument();
      expect(screen.queryByText(/Recalculating…/i)).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('nabl-lock-banner')).toHaveTextContent(
      /NABL CALIBRATION LOCKED/i,
    );
    expect(screen.getByTestId('nabl-lock-banner')).toHaveTextContent(
      /ISO 17025 \/ NABL certificate expired/i,
    );
    expect(dispatchButton).toBeDisabled();

    // Restore valid NABL probe
    fireEvent.click(
      screen.getByRole('button', {
        name: /Restore Valid NABL Calibration Probe/i,
      }),
    );

    await waitFor(() => {
      expect(screen.queryByTestId('nabl-lock-banner')).not.toBeInTheDocument();
      expect(screen.getByText('CLEARED FOR DISPATCH')).toBeInTheDocument();
    });
    expect(dispatchButton).toBeEnabled();
  });

  it('flips verdict to CLEARED FOR DISPATCH (59.6h) on one-click Upgrade to VIP + +5°C PCM', async () => {
    await renderPreDispatchGate();

    fireEvent.click(
      screen.getByRole('button', { name: /Upgrade to VIP \+ \+5°C PCM/i }),
    );

    await waitFor(() => {
      expect(screen.getByText('CLEARED FOR DISPATCH')).toBeInTheDocument();
    });

    expect(
      screen.getByText(/59\.6h RTA ≥ 18\.0h Transit \+ 6\.0h Buffer/i),
    ).toBeInTheDocument();
    expect(
      (screen.getByLabelText(/Packaging Tier/i) as HTMLSelectElement).value,
    ).toBe('vip_pcm_5c');
    expect(
      screen.getByRole('button', { name: /Dispatch & Monitor Live/i }),
    ).toBeEnabled();
  });

  it('recalculates and clears on one-click Shift to 9:00 PM Departure', async () => {
    await renderPreDispatchGate();

    fireEvent.click(
      screen.getByRole('button', { name: /Shift to 9:00 PM Departure/i }),
    );

    await waitFor(() => {
      expect(screen.getByText('CLEARED FOR DISPATCH')).toBeInTheDocument();
    });

    expect(
      screen.getByText(/25\.4h RTA ≥ 18\.0h Transit \+ 6\.0h Buffer/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Overnight \(9:00 PM\)/i }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByRole('button', { name: /Dispatch & Monitor Live/i }),
    ).toBeEnabled();
  });

  it('dispatches a cleared shipment and navigates to /shipments/:id', async () => {
    await renderPreDispatchGate();

    fireEvent.click(
      screen.getByRole('button', { name: /Upgrade to VIP \+ \+5°C PCM/i }),
    );

    const dispatchButton = await screen.findByRole('button', {
      name: /Dispatch & Monitor Live/i,
    });
    await waitFor(() => {
      expect(dispatchButton).toBeEnabled();
    });

    fireEvent.click(dispatchButton);

    const destination = await screen.findByTestId('shipment-route-destination');
    expect(destination).toHaveTextContent(/Navigated Shipment: SHP-NH16-/i);
    expect(destination).toHaveTextContent(/Created Biologic: Trastuzumab/i);
    expect(destination).toHaveTextContent(/Created Tier: vip_pcm_5c/i);
  });
});
