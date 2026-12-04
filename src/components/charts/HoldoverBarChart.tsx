import { AlertTriangle, CheckCircle2, MousePointerClick } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { HoldoverComparisonRow, PackagingTierId } from '../../api/types';
import { cn } from '../../lib/cn';

/** Props for the {@link HoldoverBarChart} thermal holdover comparison component. */
export interface HoldoverBarChartProps {
  /** Thermal holdover comparison rows across packaging tiers. */
  data: HoldoverComparisonRow[];
  /** Currently selected packaging tier highlighted across bars and header strip. */
  selectedTierId?: PackagingTierId;
  /** Safe dispatch gate threshold in hours (e.g., 24.0h = 18.0h Transit + 6.0h Buffer). */
  requiredHours?: number;
  /** Optional click callback allowing direct packaging tier selection from bars. */
  onSelectTier?: (tierId: PackagingTierId) => void;
  /** Optional additional class names for the outer container. */
  className?: string;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    payload?: HoldoverComparisonRow;
  }>;
  requiredHours?: number;
}

/**
 * Custom high-contrast tooltip displaying ISTA 7D (35°C), Eastern India Van (52°C),
 * percentage holdover collapse, and safe dispatch gate compliance.
 */
export function HoldoverTooltip({
  active,
  payload,
  requiredHours,
}: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }

  const row = payload[0]?.payload;
  if (!row) {
    return null;
  }

  const meetsGate =
    requiredHours === undefined || row.easternIndia52CHours >= requiredHours;

  return (
    <div className="rounded-2xl border-2 border-slate-300 bg-white/98 backdrop-blur-xl px-4 py-3.5 text-xs shadow-2xl">
      <div className="mb-2.5 flex items-center justify-between gap-4 border-b-2 border-slate-100 pb-2">
        <span className="font-black text-slate-900 text-sm">{row.tierLabel}</span>
        {requiredHours !== undefined && (
          <span
            className={cn(
              'rounded-lg px-2.5 py-1 text-[10px] font-black uppercase tracking-wider shadow-sm',
              meetsGate
                ? 'bg-gradient-to-r from-emerald-500 to-green-500 text-white'
                : 'bg-gradient-to-r from-red-500 to-rose-500 text-white',
            )}
          >
            {meetsGate ? '✓ PASSES' : '✗ FAILS'}
          </span>
        )}
      </div>

      <dl className="space-y-2">
        <div className="flex items-center justify-between gap-6">
          <dt className="flex items-center gap-2 text-slate-600 font-medium">
            <span className="inline-block h-3 w-3 rounded bg-[#64748b] shadow-sm" />
            ISTA 7D (35°C)
          </dt>
          <dd className="tabular-telemetry font-black text-slate-900 text-sm">
            {row.ista35CHours.toFixed(1)}h
          </dd>
        </div>

        <div className="flex items-center justify-between gap-6">
          <dt className="flex items-center gap-2 text-slate-600 font-medium">
            <span
              className={cn(
                'inline-block h-3 w-3 rounded shadow-sm',
                meetsGate ? 'bg-[#059669]' : 'bg-[#DC2626]',
              )}
            />
            India Van (52°C)
          </dt>
          <dd
            className={cn(
              'tabular-telemetry font-black text-sm',
              meetsGate ? 'text-[#059669]' : 'text-[#DC2626]',
            )}
          >
            {row.easternIndia52CHours.toFixed(1)}h
          </dd>
        </div>

        <div className="flex items-center justify-between gap-6 border-t-2 border-slate-100 pt-2">
          <dt className="font-black text-slate-700">% Collapse</dt>
          <dd className="tabular-telemetry font-black text-[#D97706] text-sm">
            −{row.collapsePct.toFixed(1)}%
          </dd>
        </div>
      </dl>
    </div>
  );
}

/**
 * Grouped Recharts bar chart contrasting lab-rated ISTA 7D Summer (35°C) holdover
 * against peak Eastern India Summer Van (52°C) ambient holdover across all 5
 * packaging tiers, highlighting the selected tier and safe dispatch gate threshold.
 */
export function HoldoverBarChart({
  data,
  selectedTierId,
  requiredHours,
  onSelectTier,
  className,
}: HoldoverBarChartProps) {
  const selectedRow = data.find((row) => row.tierId === selectedTierId);
  const hasSelection = Boolean(selectedTierId);
  const selectedBelowGate =
    selectedRow &&
    requiredHours !== undefined &&
    selectedRow.easternIndia52CHours < requiredHours;
  const SelectedIcon = selectedBelowGate ? AlertTriangle : CheckCircle2;

  if (data.length === 0) {
    return (
      <div
        className={cn(
          'flex h-[260px] flex-col items-center justify-center surface-card p-4 text-center',
          className,
        )}
      >
        <p className="text-sm font-medium text-slate-600">
          No thermal holdover comparison data available.
        </p>
      </div>
    );
  }

  return (
    <section
      aria-label="ISTA 7D vs Eastern India Van Thermal Holdover Comparison"
      className={cn('relative overflow-hidden rounded-2xl border-2 border-slate-200 bg-gradient-to-br from-white to-slate-50/50 shadow-xl p-6 animate-rise stagger-4', className)}
    >
      {/* Decorative background elements */}
      <div className="absolute top-0 right-0 w-96 h-96 bg-gradient-to-br from-blue-100/30 to-purple-100/30 rounded-full blur-3xl -translate-y-32 translate-x-32" />
      
      <div className="relative z-10">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-200/70 pb-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 shadow-lg shadow-blue-500/20">
                <svg className="h-5 w-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                </svg>
              </div>
              <h3 className="text-base font-black tracking-tight text-slate-950">
                Packaging Performance: Lab vs. Real-World Conditions
              </h3>
              {onSelectTier && (
                <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-blue-200 bg-gradient-to-r from-blue-50 to-indigo-50 px-3 py-1 text-[10px] font-black uppercase tracking-wide text-blue-700 shadow-sm">
                  <MousePointerClick className="h-3 w-3" aria-hidden="true" />
                  Click to Test
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              <span className="inline-flex items-center gap-1 font-bold text-amber-700">
                <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                34.5%–38.4% holdover collapse
              </span>
              {' '}under 52°C Eastern India van ambient
              <span className="mx-2">•</span>
              <span className="font-bold text-emerald-700">
                VIP + +5°C PCM survives 59.6h
              </span>
            </p>
          </div>

          {selectedRow && (
            <div
              data-testid="selected-tier-summary"
              className={cn(
                'inline-flex items-center gap-2 rounded-xl border-2 px-4 py-2 text-xs font-black shadow-lg shrink-0',
                selectedBelowGate
                  ? 'border-red-400 bg-gradient-to-r from-red-500 to-rose-500 text-white shadow-red-500/30'
                  : 'border-emerald-400 bg-gradient-to-r from-emerald-500 to-green-500 text-white shadow-emerald-500/30',
              )}
            >
              <SelectedIcon className="h-4 w-4 shrink-0" />
              <span>
                SELECTED: {selectedRow.tierLabel}
                {' '}(
                <span className="tabular-telemetry">
                  {selectedRow.easternIndia52CHours.toFixed(1)}h
                </span>
                )
              </span>
            </div>
          )}
        </div>

      <div className="w-full">
        <ResponsiveContainer width="100%" height={270}>
          <BarChart
            data={data}
            margin={{ top: 22, right: 16, left: 10, bottom: 22 }}
            barGap={5}
            barCategoryGap="22%"
          >
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="#e2e8f0"
              vertical={false}
            />
            <XAxis
              dataKey="tierLabel"
              interval={0}
              angle={-12}
              textAnchor="end"
              tick={{
                fill: '#0f172a',
                fontSize: 10.5,
                fontWeight: 600,
              }}
              tickLine={{ stroke: '#cbd5e1' }}
              axisLine={{ stroke: '#cbd5e1' }}
              height={50}
            />
            <YAxis
              unit="h"
              tick={{
                fill: '#334155',
                fontSize: 11,
                fontFamily: 'var(--font-mono)',
              }}
              tickLine={{ stroke: '#cbd5e1' }}
              axisLine={{ stroke: '#cbd5e1' }}
              width={64}
              label={{
                value: 'Holdover Hours (RTA)',
                angle: -90,
                position: 'insideLeft',
                dx: 2,
                style: {
                  fill: '#475569',
                  fontSize: 11,
                  fontWeight: 600,
                  textAnchor: 'middle',
                },
              }}
            />
            <Tooltip
              cursor={{ fill: 'rgba(226, 232, 240, 0.35)' }}
              content={<HoldoverTooltip requiredHours={requiredHours} />}
            />
            <Legend
              verticalAlign="top"
              align="right"
              height={28}
              wrapperStyle={{
                fontSize: '12px',
                fontWeight: 600,
                color: '#0f172a',
              }}
            />

            <Bar
              dataKey="ista35CHours"
              name="ISTA 7D Summer (35°C)"
              fill="#64748b"
              radius={[6, 6, 0, 0]}
              isAnimationActive={false}
              className={onSelectTier ? 'cursor-pointer' : undefined}
              onClick={(barData) => {
                const payload = barData?.payload as HoldoverComparisonRow | undefined;
                if (payload && onSelectTier) {
                  onSelectTier(payload.tierId);
                }
              }}
            >
              {data.map((entry) => {
                const isSelected = entry.tierId === selectedTierId;
                return (
                  <Cell
                    key={`ista-${entry.tierId}`}
                    fill="#64748b"
                    fillOpacity={hasSelection && !isSelected ? 0.45 : 0.9}
                    stroke={isSelected ? '#0f172a' : 'none'}
                    strokeWidth={isSelected ? 2 : 0}
                  />
                );
              })}
            </Bar>

            <Bar
              dataKey="easternIndia52CHours"
              name="Eastern India Van (52°C)"
              fill="#059669"
              radius={[6, 6, 0, 0]}
              isAnimationActive={false}
              className={onSelectTier ? 'cursor-pointer' : undefined}
              onClick={(barData) => {
                const payload = barData?.payload as HoldoverComparisonRow | undefined;
                if (payload && onSelectTier) {
                  onSelectTier(payload.tierId);
                }
              }}
            >
              <LabelList
                dataKey="easternIndia52CHours"
                position="top"
                formatter={(val) => `${Number(val).toFixed(1)}h`}
                style={{
                  fill: '#0f172a',
                  fontSize: '10.5px',
                  fontFamily: 'var(--font-mono)',
                  fontWeight: 700,
                }}
              />
              {data.map((entry) => {
                const isSelected = entry.tierId === selectedTierId;
                const isBelowGate =
                  requiredHours !== undefined &&
                  entry.easternIndia52CHours < requiredHours;
                const barFill = isBelowGate ? '#DC2626' : '#059669';

                return (
                  <Cell
                    key={`india52-${entry.tierId}`}
                    fill={barFill}
                    fillOpacity={hasSelection && !isSelected ? 0.6 : 1}
                    stroke={isSelected ? '#0f172a' : 'none'}
                    strokeWidth={isSelected ? 2 : 0}
                  />
                );
              })}
            </Bar>

            {requiredHours !== undefined && (
              <ReferenceLine
                y={requiredHours}
                stroke="#DC2626"
                strokeDasharray="4 4"
                strokeWidth={2}
                ifOverflow="extendDomain"
                label={{
                  value: `${requiredHours}h Gate`,
                  position: 'insideTopLeft',
                  dy: -6,
                  fill: '#DC2626',
                  fontSize: 11,
                  fontWeight: 700,
                }}
              />
            )}
          </BarChart>
        </ResponsiveContainer>
      </div>
      </div>
    </section>
  );
}
