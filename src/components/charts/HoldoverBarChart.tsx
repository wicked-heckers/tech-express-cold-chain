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
    <div className="rounded-lg border border-slate-300 bg-white/95 px-3.5 py-2.5 text-xs shadow-lg backdrop-blur-xs">
      <div className="mb-1.5 flex items-center justify-between gap-3 border-b border-slate-100 pb-1.5">
        <span className="font-semibold text-slate-900">{row.tierLabel}</span>
        {requiredHours !== undefined && (
          <span
            className={cn(
              'rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide',
              meetsGate
                ? 'bg-emerald-50 text-[#059669]'
                : 'bg-red-50 text-[#DC2626]',
            )}
          >
            {meetsGate ? 'Passes Gate' : 'Below Gate'}
          </span>
        )}
      </div>

      <dl className="space-y-1">
        <div className="flex items-center justify-between gap-5">
          <dt className="flex items-center gap-1.5 text-slate-600">
            <span className="inline-block h-2 w-2 rounded-xs bg-[#64748b]" />
            ISTA 7D (35°C)
          </dt>
          <dd className="tabular-telemetry font-semibold text-slate-900">
            {row.ista35CHours.toFixed(1)}h
          </dd>
        </div>

        <div className="flex items-center justify-between gap-5">
          <dt className="flex items-center gap-1.5 text-slate-600">
            <span
              className={cn(
                'inline-block h-2 w-2 rounded-xs',
                meetsGate ? 'bg-[#059669]' : 'bg-[#DC2626]',
              )}
            />
            Eastern India Van (52°C)
          </dt>
          <dd
            className={cn(
              'tabular-telemetry font-bold',
              meetsGate ? 'text-[#059669]' : 'text-[#DC2626]',
            )}
          >
            {row.easternIndia52CHours.toFixed(1)}h
          </dd>
        </div>

        <div className="flex items-center justify-between gap-5 border-t border-slate-100 pt-1">
          <dt className="font-medium text-slate-600">% Collapse</dt>
          <dd className="tabular-telemetry font-bold text-[#D97706]">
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
      className={cn('surface-card p-4.5', className)}
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold tracking-tight text-slate-950">
              Box Survival: Standard Lab (35°C) vs. Real Indian Van (52°C)
            </h3>
            {onSelectTier && (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                <MousePointerClick className="h-3 w-3 text-slate-500" aria-hidden="true" />
                Click any bar to test
              </span>
            )}
          </div>
          <p className="text-[11.5px] text-slate-500">
            <span className="font-semibold text-[#D97706]">
              34.5%–38.4% holdover collapse under 52°C Eastern India van ambient
            </span>{' '}
            ·{' '}
            <span className="font-semibold text-[#059669]">
              VIP + +5°C PCM survives 59.6h
            </span>
          </p>
        </div>

        {selectedRow && (
          <div
            data-testid="selected-tier-summary"
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold shrink-0',
              selectedBelowGate
                ? 'border-red-200 bg-red-50 text-[#DC2626]'
                : 'border-emerald-200 bg-emerald-50 text-[#059669]',
            )}
          >
            <SelectedIcon className="h-3.5 w-3.5 shrink-0" />
            <span>
              Selected Tier: {selectedRow.tierLabel} (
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
    </section>
  );
}
