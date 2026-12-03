import { fireEvent, render, screen, within } from '@testing-library/react';
import { cloneElement, isValidElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { UnitEconomicsPage } from '../UnitEconomicsPage';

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

describe('UnitEconomicsPage (/analytics)', () => {
  it('renders page heading, all 4 shipment tier tabs, and Tier 1 Oncology mAbs defaults', () => {
    render(<UnitEconomicsPage />);

    expect(
      screen.getByRole('heading', { name: /Unit Economics & ROI/i }),
    ).toBeInTheDocument();

    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(4);

    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[0]).toHaveTextContent(/Oncology mAbs • ₹30L\+ • ₹350\/trip/i);
    expect(tabs[1]).toHaveTextContent(/Specialty Parcels • ₹3L • ₹300\/trip/i);
    expect(tabs[2]).toHaveTextContent(/Insulin\/EPO • ₹60k • ₹180\/trip/i);
    expect(tabs[3]).toHaveTextContent(/Public UIP Vaccines • ₹25k • ₹120\/trip/i);

    const panel = screen.getByTestId('unit-economics-breakdown-panel');
    expect(within(panel).getByText('Tier 1: Oncology mAbs')).toBeInTheDocument();
    expect(within(panel).getByText('₹350')).toBeInTheDocument();
    expect(within(panel).getByText('₹6,000')).toBeInTheDocument();
    expect(within(panel).getByText(/-0\.6x to -0\.8x/i)).toBeInTheDocument();
    expect(within(panel).getByText(/11\.5x–221\.9x/)).toBeInTheDocument();
    expect(within(panel).getByText('18.4x')).toBeInTheDocument();
    expect(within(panel).getByText('0.012%')).toBeInTheDocument();
    expect(within(panel).getByText(/% of CFA 2% commission/i)).toBeInTheDocument();
    expect(within(panel).getByText('₹14.80L / mo')).toBeInTheDocument();
    expect(within(panel).getByText('₹9.20L')).toBeInTheDocument();
    expect(within(panel).getByText('₹41.50L')).toBeInTheDocument();
  });

  it('switches cleanly across all 4 shipment tiers and updates ROI, CFA commission %, and loss breakdown', () => {
    render(<UnitEconomicsPage />);

    const panel = screen.getByTestId('unit-economics-breakdown-panel');

    fireEvent.click(screen.getByRole('tab', { name: /Specialty Parcels/i }));
    expect(screen.getByRole('tab', { name: /Specialty Parcels/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(panel).getByText('Tier 2: Specialty Parcels')).toBeInTheDocument();
    expect(within(panel).getByText('₹300')).toBeInTheDocument();
    expect(within(panel).getByText('11.2x')).toBeInTheDocument();
    expect(within(panel).getByText('0.10%')).toBeInTheDocument();
    expect(within(panel).getByText('₹6.90L / mo')).toBeInTheDocument();
    expect(within(panel).getByText('₹8.10L')).toBeInTheDocument();
    expect(within(panel).getByText('₹26.40L')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Insulin\/EPO/i }));
    expect(screen.getByRole('tab', { name: /Insulin\/EPO/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(panel).getByText('Tier 3: Insulin/EPO')).toBeInTheDocument();
    expect(within(panel).getByText('₹180')).toBeInTheDocument();
    expect(within(panel).getByText('6.4x')).toBeInTheDocument();
    expect(within(panel).getByText('0.30%')).toBeInTheDocument();
    expect(within(panel).getByText('₹3.10L / mo')).toBeInTheDocument();
    expect(within(panel).getByText('₹5.40L')).toBeInTheDocument();
    expect(within(panel).getByText('₹16.20L')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Public UIP Vaccines/i }));
    expect(
      screen.getByRole('tab', { name: /Public UIP Vaccines/i }),
    ).toHaveAttribute('aria-selected', 'true');
    expect(within(panel).getByText('Tier 4: Public UIP Vaccines')).toBeInTheDocument();
    expect(within(panel).getByText('₹120')).toBeInTheDocument();
    expect(within(panel).getByText('4.8x')).toBeInTheDocument();
    expect(within(panel).getByText('0.48%')).toBeInTheDocument();
    expect(within(panel).getByText('₹1.60L / mo')).toBeInTheDocument();
    expect(within(panel).getByText('₹3.70L')).toBeInTheDocument();
    expect(within(panel).getByText('₹9.49L')).toBeInTheDocument();

    // Global tracker benchmark remains visible across all tiers
    expect(within(panel).getByText('₹6,000')).toBeInTheDocument();
    expect(within(panel).getByText(/-0\.6x to -0\.8x/i)).toBeInTheDocument();
  });

  it('supports ArrowRight, ArrowLeft, Home, and End keyboard navigation across the 4 tier tabs', () => {
    render(<UnitEconomicsPage />);

    const tabs = screen.getAllByRole('tab');
    tabs[0].focus();

    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(tabs[1]);

    fireEvent.keyDown(tabs[1], { key: 'End' });
    expect(tabs[3]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(tabs[3]);

    fireEvent.keyDown(tabs[3], { key: 'ArrowLeft' });
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(tabs[2]);

    fireEvent.keyDown(tabs[2], { key: 'Home' });
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(tabs[0]);
  });

  it('renders the Alert Fatigue Comparison Bar Chart and summary callout metrics', () => {
    render(<UnitEconomicsPage />);

    const alertSection = screen.getByRole('region', {
      name: /Alert Fatigue Comparison/i,
    });

    expect(
      within(alertSection).getByTestId('responsive-container'),
    ).toBeInTheDocument();

    expect(
      within(alertSection).getByText(/78\.5% alert fatigue reduction/i),
    ).toBeInTheDocument();
    expect(
      within(alertSection).getByText(/85\.2% false → 66\.2% precision/i),
    ).toBeInTheDocument();

    expect(
      within(alertSection).getByRole('heading', {
        name: /Bare Air-Probe Alerting/i,
      }),
    ).toBeInTheDocument();
    expect(
      within(alertSection).getByRole('heading', {
        name: /Hybrid Physics \+ Conformal Triage/i,
      }),
    ).toBeInTheDocument();

    // Chart XAxis SVG ticks also render both method labels
    expect(
      within(alertSection).getAllByText(/Bare Air-Probe Alerting/i).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      within(alertSection).getAllByText(/Hybrid Physics \+ Conformal Triage/i)
        .length,
    ).toBeGreaterThanOrEqual(2);

    expect(within(alertSection).getByText('386 alerts/mo')).toBeInTheDocument();
    expect(within(alertSection).getByText('85.2% false')).toBeInTheDocument();
    expect(within(alertSection).getByText('83 alerts/mo')).toBeInTheDocument();
    expect(within(alertSection).getByText('66.2% precision')).toBeInTheDocument();
    expect(within(alertSection).getByText('78.5% reduction')).toBeInTheDocument();
  });
});
