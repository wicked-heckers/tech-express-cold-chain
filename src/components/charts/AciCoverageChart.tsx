import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AciCoverageComparison } from '../../api/types';
import { cn } from '../../lib/cn';

/** Props for the {@link AciCoverageChart} conformal prediction coverage component. */
export interface AciCoverageChartProps {
  /** Static Split Conformal vs. Adaptive Conformal Inference (ACI) telemetry. */
  aci: AciCoverageComparison;
  /** Optional additional class names for the outer container. */
  className?: string;
}

type AciSeriesPoint = AciCoverageComparison['series'][number];

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    payload?: AciSeriesPoint;
  }>;
}

/**
 * Custom high-contrast tooltip comparing Static Split Conformal coverage vs.
 * Adaptive Conformal Inference (ACI) coverage at each evaluation step.
 */
export function AciCoverageTooltip({ active, payload }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }

  const point = payload[0]?.payload;
  if (!point) {
    return null;
  }

  return (
    <div className="rounded-lg border border-slate-300 bg-white/95 px-3.5 py-2.5 text-xs shadow-lg backdrop-blur-xs">
      <div className="mb-1.5 border-b border-slate-100 pb-1">
        <span className="tabular-telemetry font-bold text-slate-900">
          {point.step}
        </span>
      </div>

      <dl className="space-y-1">
        <div className="flex items-center justify-between gap-5">
          <dt className="flex items-center gap-1.5 text-slate-600">
            <span className="inline-block h-2 w-2 rounded-xs bg-[#DC2626]" />
            Static Split Conformal
          </dt>
          <dd className="tabular-telemetry font-bold text-[#DC2626]">
            {point.staticPct.toFixed(1)}%
          </dd>
        </div>

        <div className="flex items-center justify-between gap-5">
          <dt className="flex items-center gap-1.5 text-slate-600">
            <span className="inline-block h-2 w-2 rounded-xs bg-[#059669]" />
            Adaptive Conformal (ACI)
          </dt>
          <dd className="tabular-telemetry font-bold text-[#059669]">
            {point.aciPct.toFixed(1)}%
          </dd>
        </div>
      </dl>
    </div>
  );
}

/**
 * Conformal prediction coverage chart contrasting Static Split Conformal
 * degradation under heatwave shift against Adaptive Conformal Inference (ACI)
 * empirical coverage and calibrated RTA uncertainty bounds.
 */
export function AciCoverageChart({ aci, className }: AciCoverageChartProps) {
  const staticDegraded = aci.staticSplitConformalPct < 75;
  const minSeriesPct = aci.series.reduce(
    (min, pt) => Math.min(min, pt.staticPct, pt.aciPct),
    40,
  );
  const yMin = Math.min(40, Math.floor(minSeriesPct / 10) * 10);

  return (
    <section
      aria-label="Adaptive Conformal Inference Coverage Comparison"
      className={cn('surface-card p-4', className)}
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <span className="text-xs font-bold tracking-tight text-slate-900">
          AI Forecast Reliability Under Weather Shifts
        </span>
        <span className="tabular-telemetry rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10.5px] font-bold text-[#059669]">
          +{(aci.aciCoveragePct - aci.staticSplitConformalPct).toFixed(1)}% ACI Edge
        </span>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div
          className={cn(
            'inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs font-semibold',
            staticDegraded
              ? 'border-red-200 bg-red-50 text-[#DC2626]'
              : 'border-amber-200 bg-amber-50 text-[#D97706]',
          )}
        >
          <span>Static Split Conformal:</span>
          <span className="tabular-telemetry font-bold">
            {aci.staticSplitConformalPct.toFixed(1)}%
          </span>
        </div>

        <div className="inline-flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-900">
          <span>Adaptive Conformal (γ = {aci.gamma}):</span>
          <span className="tabular-telemetry font-bold text-[#059669]">
            {aci.aciCoveragePct.toFixed(1)}%
          </span>
        </div>

        <div className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800">
          <span>RTA Uncertainty Interval:</span>
          <span className="tabular-telemetry font-bold text-slate-900">
            [{aci.rtaIntervalHours[0]}h, {aci.rtaIntervalHours[1]}h]
          </span>
        </div>
      </div>

      {aci.series.length === 0 ? (
        <div className="flex h-[175px] items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm font-medium text-slate-500">
          No conformal coverage series available.
        </div>
      ) : (
        <div className="w-full">
          <ResponsiveContainer width="100%" height={175}>
            <LineChart
              data={aci.series}
              margin={{ top: 10, right: 16, left: 4, bottom: 4 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="#e2e8f0"
                vertical={false}
              />

              <XAxis
                dataKey="step"
                tick={{
                  fill: '#334155',
                  fontSize: 11,
                  fontFamily: 'var(--font-mono)',
                }}
                tickLine={{ stroke: '#cbd5e1' }}
                axisLine={{ stroke: '#cbd5e1' }}
              />

              <YAxis
                domain={[yMin, 100]}
                unit="%"
                tick={{
                  fill: '#334155',
                  fontSize: 11,
                  fontFamily: 'var(--font-mono)',
                }}
                tickLine={{ stroke: '#cbd5e1' }}
                axisLine={{ stroke: '#cbd5e1' }}
                width={48}
              />

              <Tooltip
                cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }}
                content={<AciCoverageTooltip />}
              />

              <Legend
                verticalAlign="top"
                align="left"
                height={26}
                wrapperStyle={{
                  fontSize: '11.5px',
                  fontWeight: 600,
                  color: '#0f172a',
                }}
              />

              <ReferenceLine
                y={90}
                stroke="#059669"
                strokeDasharray="4 4"
                strokeWidth={1.75}
                label={{
                  value: '90% Target',
                  position: 'insideTopRight',
                  fill: '#059669',
                  fontSize: 11,
                  fontWeight: 700,
                }}
              />

              <Line
                type="monotone"
                dataKey="staticPct"
                name="Static Split Conformal"
                stroke="#DC2626"
                strokeWidth={2}
                strokeDasharray="4 3"
                dot={{ r: 3, fill: '#DC2626' }}
                activeDot={{ r: 4.5 }}
                isAnimationActive={false}
              />

              <Line
                type="monotone"
                dataKey="aciPct"
                name="Adaptive Conformal (ACI)"
                stroke="#059669"
                strokeWidth={2.5}
                dot={{ r: 3, fill: '#059669' }}
                activeDot={{ r: 5 }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
