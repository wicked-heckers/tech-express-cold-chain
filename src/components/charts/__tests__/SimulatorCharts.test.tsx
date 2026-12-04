import { fireEvent, render, screen } from '@testing-library/react';
import { cloneElement, isValidElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { AciCoverageComparison, TelemetryPoint } from '../../../api/types';
import { AciCoverageChart, AciCoverageTooltip } from '../AciCoverageChart';
import { ThreeZoneTempChart, ThreeZoneTempTooltip } from '../ThreeZoneTempChart';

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

const SAMPLE_TELEMETRY: TelemetryPoint[] = [
  {
    timeLabel: '06:00',
    hourOffset: 0,
    evapAirC: 3.85,
    glycolCoreC: 4.2,
    rearDoorZoneC: 5.1,
    roofSolAirC: 34.2,
  },
  {
    timeLabel: '12:00',
    hourOffset: 6,
    evapAirC: 5.4,
    glycolCoreC: 4.53,
    rearDoorZoneC: 7.04,
    roofSolAirC: 58.6,
  },
  {
    timeLabel: '14:00',
    hourOffset: 8,
    evapAirC: 6.05,
    glycolCoreC: 4.68,
    rearDoorZoneC: 7.45,
    roofSolAirC: 66.4,
  },
  {
    timeLabel: '19:00',
    hourOffset: 13,
    evapAirC: 6.45,
    glycolCoreC: 4.82,
    rearDoorZoneC: 6.82,
    roofSolAirC: 39.8,
  },
];

const SAMPLE_FREEZE_TELEMETRY: TelemetryPoint[] = [
  {
    timeLabel: '06:00',
    hourOffset: 0,
    evapAirC: 3.85,
    glycolCoreC: 4.2,
    rearDoorZoneC: 5.1,
    roofSolAirC: 34.2,
  },
  {
    timeLabel: '14:00',
    hourOffset: 8,
    evapAirC: -3.2,
    glycolCoreC: -2.5,
    rearDoorZoneC: 1.4,
    roofSolAirC: 48.0,
  },
];

const SAMPLE_ACI: AciCoverageComparison = {
  staticSplitConformalPct: 54.0,
  aciCoveragePct: 89.3,
  gamma: 0.03,
  rtaIntervalHours: [13.1, 16.4],
  heatwaveActive: true,
  series: [
    { step: 'T-12h', staticPct: 86, aciPct: 90.1 },
    { step: 'T-8h', staticPct: 74.1, aciPct: 89.5 },
    { step: 'T-4h', staticPct: 58.2, aciPct: 89.2 },
    { step: 'Now', staticPct: 54, aciPct: 89.3 },
  ],
};

describe('ThreeZoneTempChart', () => {
  it('renders all 3 pallet thermal zones, 2–8°C envelope, and 0°C Hard Freeze Lockout threshold', () => {
    render(
      <ThreeZoneTempChart
        series={SAMPLE_TELEMETRY}
        hardFreezeLockout={false}
      />,
    );

    expect(screen.getByText(/Evaporator Air/i)).toBeInTheDocument();
    expect(screen.getByText(/Mid-Pallet Glycol Core/i)).toBeInTheDocument();
    expect(screen.getByText(/Rear Door Zone/i)).toBeInTheDocument();
    expect(screen.getByText(/2–8°C Validated Envelope/i)).toBeInTheDocument();
    expect(screen.getByText(/0°C Hard Freeze Lockout/i)).toBeInTheDocument();
  });

  it('toggles Roof Sol-Air standalone via checkbox and expands Y-axis domain', () => {
    const { container } = render(
      <ThreeZoneTempChart
        series={SAMPLE_TELEMETRY}
        hardFreezeLockout={false}
      />,
    );

    const checkbox = screen.getByRole('checkbox', {
      name: /Show Roof Sol-Air \(66\.4°C\)/i,
    });
    expect(checkbox).not.toBeChecked();
    expect(screen.queryByText(/^Roof Sol-Air$/i)).not.toBeInTheDocument();
    expect(container.querySelectorAll('.recharts-line-curve')).toHaveLength(3);
    expect(screen.getAllByText('24°C').length).toBeGreaterThanOrEqual(1);

    fireEvent.click(checkbox);

    expect(checkbox).toBeChecked();
    expect(screen.getByText(/^Roof Sol-Air$/i)).toBeInTheDocument();
    expect(container.querySelectorAll('.recharts-line-curve')).toHaveLength(4);
    expect(screen.getAllByText(/70°C|71°C/).length).toBeGreaterThanOrEqual(1);
  });

  it('supports controlled Roof Sol-Air toggle callbacks', () => {
    const onToggleRoofSolAir = vi.fn();
    const { rerender } = render(
      <ThreeZoneTempChart
        series={SAMPLE_TELEMETRY}
        hardFreezeLockout={false}
        showRoofSolAir={false}
        onToggleRoofSolAir={onToggleRoofSolAir}
      />,
    );

    const checkbox = screen.getByRole('checkbox', {
      name: /Show Roof Sol-Air \(66\.4°C\)/i,
    });
    expect(checkbox).not.toBeChecked();

    fireEvent.click(checkbox);
    expect(onToggleRoofSolAir).toHaveBeenCalledWith(true);
    expect(checkbox).not.toBeChecked();

    rerender(
      <ThreeZoneTempChart
        series={SAMPLE_TELEMETRY}
        hardFreezeLockout={false}
        showRoofSolAir={true}
        onToggleRoofSolAir={onToggleRoofSolAir}
      />,
    );

    expect(checkbox).toBeChecked();
    expect(screen.getByText(/^Roof Sol-Air$/i)).toBeInTheDocument();
    fireEvent.click(checkbox);
    expect(onToggleRoofSolAir).toHaveBeenCalledWith(false);
  });

  it('highlights Glycol Core in crimson when hardFreezeLockout is active', () => {
    const { container } = render(
      <ThreeZoneTempChart
        series={SAMPLE_FREEZE_TELEMETRY}
        hardFreezeLockout={true}
      />,
    );

    const curves = Array.from(
      container.querySelectorAll('.recharts-line-curve'),
    );
    const strokes = curves.map((node) => node.getAttribute('stroke'));
    expect(strokes).toContain('#DC2626');
  });

  it('renders custom tooltip with tabular °C readings for active zones', () => {
    const { rerender } = render(
      <ThreeZoneTempTooltip
        active
        payload={[{ payload: SAMPLE_TELEMETRY[2] }]}
        showRoofSolAir={false}
      />,
    );

    expect(screen.getByText('14:00')).toBeInTheDocument();
    expect(screen.getByText('4.68°C')).toBeInTheDocument();
    expect(screen.getByText('6.05°C')).toBeInTheDocument();
    expect(screen.getByText('7.45°C')).toBeInTheDocument();
    expect(screen.queryByText('66.40°C')).not.toBeInTheDocument();

    rerender(
      <ThreeZoneTempTooltip
        active
        payload={[{ payload: SAMPLE_TELEMETRY[2] }]}
        showRoofSolAir={true}
      />,
    );

    expect(screen.getByText('66.40°C')).toBeInTheDocument();
  });

  it('renders empty state when telemetry series is empty', () => {
    render(<ThreeZoneTempChart series={[]} hardFreezeLockout={false} />);
    expect(
      screen.getByText(/No multi-zone telemetry available/i),
    ).toBeInTheDocument();
  });
});

describe('AciCoverageChart', () => {
  it('renders static split conformal 54.0%, ACI 89.3%, gamma = 0.03, and RTA Uncertainty Interval', () => {
    render(<AciCoverageChart aci={SAMPLE_ACI} />);

    expect(screen.getAllByText(/Static Split Conformal/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('54.0%')).toBeInTheDocument();
    expect(screen.getByText(/Adaptive Conformal \(γ = 0\.03\)/i)).toBeInTheDocument();
    expect(screen.getByText('89.3%')).toBeInTheDocument();
    expect(screen.getByText(/RTA Uncertainty Interval/i)).toBeInTheDocument();
    expect(screen.getByText('[13.1h, 16.4h]')).toBeInTheDocument();
    expect(screen.getByText(/90% Target/i)).toBeInTheDocument();
  });

  it('renders custom tooltip with static and ACI coverage percentages', () => {
    render(
      <AciCoverageTooltip
        active
        payload={[{ payload: SAMPLE_ACI.series[3] }]}
      />,
    );

    expect(screen.getByText('Now')).toBeInTheDocument();
    expect(screen.getByText('54.0%')).toBeInTheDocument();
    expect(screen.getByText('89.3%')).toBeInTheDocument();
  });
});
