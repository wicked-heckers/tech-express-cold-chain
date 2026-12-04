import { render, screen } from '@testing-library/react';
import { cloneElement, isValidElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { HoldoverComparisonRow } from '../../../api/types';
import { HoldoverBarChart, HoldoverTooltip } from '../HoldoverBarChart';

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
          ? cloneElement(children as React.ReactElement<{ width?: number; height?: number }>, {
              width: 760,
              height: typeof height === 'number' ? height : 260,
            })
          : children}
      </div>
    ),
  };
});

const SAMPLE_DATA: HoldoverComparisonRow[] = [
  {
    tierId: 'eps_unconditioned_ice',
    tierLabel: 'EPS + Unconditioned Ice',
    ista35CHours: 24,
    easternIndia52CHours: 14.8,
    collapsePct: 38.3,
  },
  {
    tierId: 'eps_conditioned_gel',
    tierLabel: 'EPS + Conditioned Gel',
    ista35CHours: 22.8,
    easternIndia52CHours: 14.3,
    collapsePct: 37.3,
  },
  {
    tierId: 'pu_pcm_5c',
    tierLabel: 'PU Box + +5°C PCM',
    ista35CHours: 52,
    easternIndia52CHours: 33.8,
    collapsePct: 35,
  },
  {
    tierId: 'vip_pcm_5c',
    tierLabel: 'VIP + +5°C PCM',
    ista35CHours: 91,
    easternIndia52CHours: 59.6,
    collapsePct: 34.5,
  },
  {
    tierId: 'active_reefer_14ft',
    tierLabel: 'Active 14ft Reefer',
    ista35CHours: 120,
    easternIndia52CHours: 74.2,
    collapsePct: 38.2,
  },
];

describe('HoldoverBarChart', () => {
  it('renders all 5 packaging tier labels, legend series, collapse callout, and VIP survival badge', () => {
    render(
      <HoldoverBarChart
        data={SAMPLE_DATA}
        selectedTierId="vip_pcm_5c"
        requiredHours={24.0}
      />,
    );

    for (const row of SAMPLE_DATA) {
      expect(screen.getAllByText(row.tierLabel).length).toBeGreaterThanOrEqual(1);
    }

    expect(screen.getByText(/ISTA 7D Summer \(35°C\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Eastern India Van \(52°C\)/i)).toBeInTheDocument();

    expect(
      screen.getByText(
        /34\.5%–38\.4% holdover collapse under 52°C Eastern India van ambient/i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/VIP \+ \+5°C PCM survives 59\.6h/i)).toBeInTheDocument();
  });

  it('renders the safe dispatch gate reference line when requiredHours is provided', () => {
    render(
      <HoldoverBarChart
        data={SAMPLE_DATA}
        selectedTierId="eps_conditioned_gel"
        requiredHours={24}
      />,
    );

    expect(screen.getByText(/24h Gate/i)).toBeInTheDocument();
    expect(screen.getByText(/Selected Tier:/i)).toBeInTheDocument();
    expect(
      screen.getByTestId('selected-tier-summary'),
    ).toHaveTextContent('EPS + Conditioned Gel');
  });

  it('omits the gate reference line when requiredHours is undefined and renders empty state when data is empty', () => {
    render(<HoldoverBarChart data={[]} />);

    expect(screen.queryByText(/Gate$/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(/No thermal holdover comparison data available/i),
    ).toBeInTheDocument();
  });

  it('colors Eastern India 52°C bars crimson below requiredHours and emerald at or above requiredHours', () => {
    const { container } = render(
      <HoldoverBarChart
        data={SAMPLE_DATA}
        selectedTierId="vip_pcm_5c"
        requiredHours={24}
      />,
    );

    const barPaths = Array.from(
      container.querySelectorAll('.recharts-bar-rectangle path'),
    );
    const fills = barPaths.map((node) => node.getAttribute('fill'));

    // 2 tiers below 24h (14.8h, 14.3h) => #DC2626; 3 tiers >= 24h (33.8h, 59.6h, 74.2h) => #059669
    expect(fills.filter((f) => f === '#DC2626')).toHaveLength(2);
    expect(fills.filter((f) => f === '#059669')).toHaveLength(3);
    expect(fills.filter((f) => f === '#64748b')).toHaveLength(5);
  });

  it('renders custom tooltip with ISTA 35°C hours, Eastern India 52°C hours, % Collapse, and gate verdict', () => {
    const { rerender } = render(
      <HoldoverTooltip
        active
        payload={[{ payload: SAMPLE_DATA[0] }]}
        requiredHours={24}
      />,
    );

    expect(screen.getByText('EPS + Unconditioned Ice')).toBeInTheDocument();
    expect(screen.getByText('24.0h')).toBeInTheDocument();
    expect(screen.getByText('14.8h')).toBeInTheDocument();
    expect(screen.getByText(/−38\.3%/)).toBeInTheDocument();
    expect(screen.getByText('Below Gate')).toBeInTheDocument();

    rerender(
      <HoldoverTooltip
        active
        payload={[{ payload: SAMPLE_DATA[3] }]}
        requiredHours={24}
      />,
    );

    expect(screen.getByText('VIP + +5°C PCM')).toBeInTheDocument();
    expect(screen.getByText('91.0h')).toBeInTheDocument();
    expect(screen.getByText('59.6h')).toBeInTheDocument();
    expect(screen.getByText(/−34\.5%/)).toBeInTheDocument();
    expect(screen.getByText('Passes Gate')).toBeInTheDocument();
  });
});
