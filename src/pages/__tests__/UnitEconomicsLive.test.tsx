import { render, screen } from '@testing-library/react';
import { cloneElement, isValidElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../api/client', async () => {
  const actual =
    await vi.importActual<typeof import('../../api/client')>('../../api/client');
  const base = actual.getUnitEconomicsData();
  return {
    ...actual,
    getUnitEconomicsData: () => ({
      ...base,
      alertFatigue: [
        {
          method: 'Bare Air Thresholding',
          alertsPerMonth: 620,
          falseRateOrPrecision: '88.0% false',
        },
        {
          method: 'Black-Box Empirical ML',
          alertsPerMonth: 290,
          falseRateOrPrecision: '51.4% precision',
        },
        {
          method: 'Physics Core + ACI',
          alertsPerMonth: 124,
          falseRateOrPrecision: '72.0% precision',
          reductionNote: '80.0% reduction',
        },
      ],
    }),
  };
});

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

import { UnitEconomicsPage } from '../UnitEconomicsPage';

describe('UnitEconomicsPage 3-row live telemetry & >420 scale', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders 3 triage cards and dynamic reduction % when alertFatigue has 3 rows with >420 alerts', () => {
    render(<UnitEconomicsPage />);

    expect(screen.getByText('620 alerts/mo')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Black-Box Empirical ML' }),
    ).toBeInTheDocument();
    expect(screen.getByText('290 alerts/mo')).toBeInTheDocument();
    expect(screen.getByText('124 alerts/mo')).toBeInTheDocument();
    expect(screen.getByTestId('alert-fatigue-callout')).toHaveTextContent(
      '80.0% alert fatigue reduction',
    );
    expect(screen.getByTestId('alert-fatigue-callout')).toHaveTextContent(
      '88.0% false → 72.0% precision',
    );
  });
});
