import { useId, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ExcursionSegment, TelemetryPoint } from '../../api/types';
import { cn } from '../../lib/cn';
import { utcIsoToIstHHMM } from '../../lib/hashChain';

/** Props for the {@link ThreeZoneTempChart} multi-zone thermal telemetry component. */
export interface ThreeZoneTempChartProps {
  /** Time-series samples across Evaporator Air, Glycol Core, Rear Door Zone, and Roof Sol-Air. */
  series: TelemetryPoint[];
  /** Whether irreversible <0°C freeze lockout has been triggered. */
  hardFreezeLockout: boolean;
  /** Contiguous spike/change highlight bands rendered via Recharts <ReferenceArea>. */
  highlightedSegments?: ExcursionSegment[];
  /** Optional index of currently focused highlight segment. */
  selectedSegmentIndex?: number | null;
  /** Optional labeled drug TOR ceiling temperature (°C) dashed reference line. */
  torMaxTempC?: number;
  /** Controlled visibility state for the Roof Sol-Air (66.4°C) thermal stress curve. */
  showRoofSolAir?: boolean;
  /** Callback invoked when the Roof Sol-Air checkbox is toggled. */
  onToggleRoofSolAir?: (show: boolean) => void;
  /** Optional additional class names for the outer container. */
  className?: string;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    payload?: TelemetryPoint;
  }>;
  showRoofSolAir?: boolean;
  hardFreezeLockout?: boolean;
}

/**
 * Custom high-contrast tooltip displaying exact tabular °C readings for every
 * active van thermal zone at the hovered timestamp.
 */
function finiteOr(value: number | null | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function ThreeZoneTempTooltip({
  active,
  payload,
  showRoofSolAir = false,
  hardFreezeLockout = false,
}: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }

  const point = payload[0]?.payload;
  if (!point) {
    return null;
  }

  const glycolCoreC = finiteOr(point.glycolCoreC, 0);
  const evapAirC = finiteOr(point.evapAirC, glycolCoreC);
  const rearDoorZoneC = finiteOr(point.rearDoorZoneC, evapAirC);
  const roofSolAirC = finiteOr(point.roofSolAirC, evapAirC);
  const hourOffset = finiteOr(point.hourOffset, 0);

  const coreColorClass =
    hardFreezeLockout || glycolCoreC < 0
      ? 'text-[#DC2626]'
      : 'text-slate-900';

  return (
    <div className="rounded-lg border border-slate-300 bg-white/95 px-3.5 py-2.5 text-xs shadow-lg backdrop-blur-xs">
      <div className="mb-1.5 flex items-center justify-between gap-4 border-b border-slate-100 pb-1.5">
        <span className="tabular-telemetry font-bold text-slate-900">
          {point.timeLabel ?? '--:--'}
        </span>
        <span className="tabular-telemetry text-[10px] font-semibold uppercase tracking-wide text-slate-500">
          T+{hourOffset}h
        </span>
      </div>

      <dl className="space-y-1">
        <div className="flex items-center justify-between gap-5">
          <dt className="flex items-center gap-1.5 text-slate-700">
            <span
              className={cn(
                'inline-block h-2 w-2 rounded-xs',
                hardFreezeLockout ? 'bg-[#DC2626]' : 'bg-[#0f172a]',
              )}
            />
            Mid-Pallet Glycol Core
          </dt>
          <dd className={cn('tabular-telemetry font-bold', coreColorClass)}>
            {glycolCoreC.toFixed(2)}°C
          </dd>
        </div>

        <div className="flex items-center justify-between gap-5">
          <dt className="flex items-center gap-1.5 text-slate-600">
            <span className="inline-block h-2 w-2 rounded-xs bg-[#D97706]" />
            Evaporator Air
          </dt>
          <dd className="tabular-telemetry font-semibold text-[#D97706]">
            {evapAirC.toFixed(2)}°C
          </dd>
        </div>

        <div className="flex items-center justify-between gap-5">
          <dt className="flex items-center gap-1.5 text-slate-600">
            <span className="inline-block h-2 w-2 rounded-xs bg-[#2563eb]" />
            Rear Door Zone
          </dt>
          <dd className="tabular-telemetry font-semibold text-[#2563eb]">
            {rearDoorZoneC.toFixed(2)}°C
          </dd>
        </div>

        {showRoofSolAir && (
          <div className="flex items-center justify-between gap-5 border-t border-slate-100 pt-1">
            <dt className="flex items-center gap-1.5 text-slate-600">
              <span className="inline-block h-2 w-2 rounded-xs bg-[#9333ea]" />
              Roof Sol-Air
            </dt>
            <dd className="tabular-telemetry font-bold text-[#9333ea]">
              {roofSolAirC.toFixed(2)}°C
            </dd>
          </div>
        )}
      </dl>

      {(point.anomalyType !== undefined ||
        point.deltaCore1m !== undefined ||
        point.ctAmps !== undefined) && (
        <div className="mt-2 space-y-0.5 border-t border-slate-100 pt-1.5 text-[10.5px] text-slate-600 tabular-telemetry">
          {point.anomalyType && point.anomalyType !== 'NONE' && (
            <div className="font-bold text-[#DC2626]">
              Event: {point.anomalyType.replaceAll('_', ' ')}
            </div>
          )}
          <div className="flex items-center justify-between gap-4">
            <span>
              1m ΔT: {finiteOr(point.deltaCore1m, 0) >= 0 ? '+' : ''}
              {finiteOr(point.deltaCore1m, 0).toFixed(2)}°C
            </span>
            <span>
              Slope: {finiteOr(point.rollingSlope5m, 0).toFixed(2)}°C/m
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span>CT: {finiteOr(point.ctAmps, 0).toFixed(1)}A</span>
            <span>IMU: {finiteOr(point.peakShockG, 0).toFixed(1)}G</span>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Computes focused Y-axis domain and projector-legible ticks so 2–8°C and 0°C
 * details stay crisp when Roof Sol-Air is hidden, and expands cleanly up to ~70°C
 * when Roof Sol-Air is toggled on.
 */
function computeYAxisScale(
  series: TelemetryPoint[],
  showRoofSolAir: boolean,
): { domain: [number, number]; ticks: number[] } {
  const minZone = series.reduce(
    (min, pt) =>
      Math.min(
        min,
        finiteOr(pt.evapAirC, 0),
        finiteOr(pt.glycolCoreC, 0),
        finiteOr(pt.rearDoorZoneC, finiteOr(pt.evapAirC, 0)),
      ),
    0,
  );
  const yMin = Math.min(-6, Math.floor(minZone - 1));

  if (showRoofSolAir) {
    const maxRoof = series.reduce(
      (max, pt) => Math.max(max, finiteOr(pt.roofSolAirC, 66.4)),
      66.4,
    );
    const yMax = Math.max(70, Math.ceil(maxRoof + 3));
    return {
      domain: [yMin, yMax],
      ticks: [yMin, 0, 8, 20, 40, 60, yMax],
    };
  }

  const maxCoreZone = series.reduce(
    (max, pt) =>
      Math.max(
        max,
        finiteOr(pt.evapAirC, 8),
        finiteOr(pt.glycolCoreC, 8),
        finiteOr(pt.rearDoorZoneC, finiteOr(pt.evapAirC, 8)),
      ),
    8,
  );
  const yMax = Math.max(24, Math.ceil((maxCoreZone + 2) / 4) * 4);
  return {
    domain: [yMin, yMax],
    ticks: [yMin, 0, 2, 8, 16, yMax],
  };
}

/**
 * Multi-zone Recharts ComposedChart plotting Evaporator Air, Mid-Pallet Glycol Core,
 * Rear Door Zone, and toggleable Roof Sol-Air temperatures against the 2–8°C
 * validated envelope and 0°C Hard Freeze Lockout threshold.
 */
export function ThreeZoneTempChart({
  series,
  hardFreezeLockout,
  highlightedSegments = [],
  selectedSegmentIndex = null,
  torMaxTempC,
  showRoofSolAir,
  onToggleRoofSolAir,
  className,
}: ThreeZoneTempChartProps) {
  const checkboxId = useId();
  const [internalShowRoofSolAir, setInternalShowRoofSolAir] = useState(false);

  const isControlled = showRoofSolAir !== undefined;
  const isRoofSolAirVisible = isControlled
    ? showRoofSolAir
    : internalShowRoofSolAir;

  const handleToggle = (nextChecked: boolean) => {
    if (!isControlled) {
      setInternalShowRoofSolAir(nextChecked);
    }
    onToggleRoofSolAir?.(nextChecked);
  };

  if (series.length === 0) {
    return (
      <div
        className={cn(
          'flex h-[290px] flex-col items-center justify-center rounded-xl border border-slate-200 bg-white p-4 text-center',
          className,
        )}
      >
        <p className="text-sm font-medium text-slate-600">
          No multi-zone telemetry available.
        </p>
      </div>
    );
  }

  const { domain: yDomain, ticks: yTicks } = computeYAxisScale(
    series,
    isRoofSolAirVisible,
  );
  const glycolStroke = hardFreezeLockout ? '#DC2626' : '#0f172a';

  return (
    <section
      aria-label="Three-Zone Thermal Telemetry Chart"
      className={cn('surface-card p-4', className)}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-900">
            <span className="inline-block h-2.5 w-2.5 rounded-xs border border-[#059669] bg-[#059669]/20" />
            <span>2–8°C Validated Envelope</span>
          </div>

          {hardFreezeLockout && (
            <div className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-bold text-[#DC2626]">
              <span>FREEZE BREACH (&lt;0°C)</span>
            </div>
          )}
        </div>

        <label
          htmlFor={checkboxId}
          className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800 transition-colors hover:border-purple-300 hover:bg-purple-50/60"
        >
          <input
            id={checkboxId}
            type="checkbox"
            checked={isRoofSolAirVisible}
            onChange={(event) => handleToggle(event.target.checked)}
            className="h-3.5 w-3.5 accent-[#9333ea]"
          />
          <span>Show Roof Sol-Air (66.4°C)</span>
        </label>
      </div>

      <div className="w-full">
        <ResponsiveContainer width="100%" height={290}>
          <ComposedChart
            data={series}
            margin={{ top: 14, right: 16, left: 6, bottom: 8 }}
          >
            <defs>
              <linearGradient id="coreThermalGlow" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="0%"
                  stopColor={hardFreezeLockout ? '#DC2626' : '#0f172a'}
                  stopOpacity={0.14}
                />
                <stop
                  offset="100%"
                  stopColor={hardFreezeLockout ? '#DC2626' : '#0f172a'}
                  stopOpacity={0.01}
                />
              </linearGradient>
            </defs>

            <CartesianGrid
              strokeDasharray="3 3"
              stroke="#e2e8f0"
              vertical={false}
            />

            <Area
              type="monotone"
              dataKey="glycolCoreC"
              stroke="none"
              fill="url(#coreThermalGlow)"
              legendType="none"
              tooltipType="none"
              isAnimationActive={false}
            />

            <ReferenceArea
              y1={2}
              y2={8}
              fill="#059669"
              fillOpacity={0.1}
              strokeOpacity={0}
            />

            {highlightedSegments.map((seg, idx) => {
              const rawX1 = seg.start_time_label_ist ?? utcIsoToIstHHMM(seg.start_ts_utc);
              const rawX2 = seg.end_time_label_ist ?? utcIsoToIstHHMM(seg.end_ts_utc);
              const firstLabel = series[0]?.timeLabel;
              const lastLabel = series[series.length - 1]?.timeLabel;
              if (!firstLabel || !lastLabel) {
                return null;
              }
              const x1 = series.some((pt) => pt.timeLabel === rawX1)
                ? rawX1
                : rawX1 <= firstLabel && rawX2 >= firstLabel
                  ? firstLabel
                  : null;
              const x2 = series.some((pt) => pt.timeLabel === rawX2)
                ? rawX2
                : rawX2 >= lastLabel && rawX1 <= lastLabel
                  ? lastLabel
                  : null;
              if (!x1 || !x2) {
                return null;
              }
              const isSelected = selectedSegmentIndex === idx;
              const isDoor = seg.segment_type === 'BENIGN_DOOR_SPIKE';
              return (
                <ReferenceArea
                  key={`${seg.start_ts_utc}-${seg.segment_type}-${idx}`}
                  x1={x1}
                  x2={x2}
                  fill={seg.chart_color_hex}
                  fillOpacity={isSelected ? 0.28 : isDoor ? 0.08 : 0.16}
                  stroke={seg.chart_color_hex}
                  strokeDasharray={isDoor ? '4 4' : undefined}
                  strokeOpacity={isSelected ? 0.95 : 0.45}
                />
              );
            })}

            {typeof torMaxTempC === 'number' && torMaxTempC > 8 && (
              <ReferenceLine
                y={torMaxTempC}
                stroke="#D97706"
                strokeDasharray="4 4"
                strokeWidth={1.5}
                label={{
                  value: `TOR Ceiling (${torMaxTempC}°C)`,
                  position: 'insideTopRight',
                  fill: '#D97706',
                  fontSize: 10,
                  fontWeight: 700,
                }}
              />
            )}

            <ReferenceLine
              y={0}
              stroke="#DC2626"
              strokeDasharray="5 5"
              strokeWidth={1.75}
              label={{
                value: '0°C Hard Freeze Lockout',
                position: 'insideTopLeft',
                dy: -6,
                fill: '#DC2626',
                fontSize: 11,
                fontWeight: 700,
              }}
            />

            <XAxis
              dataKey="timeLabel"
              tick={{
                fill: '#334155',
                fontSize: 11,
                fontFamily: 'var(--font-mono)',
              }}
              tickLine={{ stroke: '#cbd5e1' }}
              axisLine={{ stroke: '#cbd5e1' }}
            />

            <YAxis
              domain={yDomain}
              ticks={yTicks}
              unit="°C"
              tick={{
                fill: '#334155',
                fontSize: 11,
                fontFamily: 'var(--font-mono)',
              }}
              tickLine={{ stroke: '#cbd5e1' }}
              axisLine={{ stroke: '#cbd5e1' }}
              width={56}
            />

            <Tooltip
              cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }}
              content={
                <ThreeZoneTempTooltip
                  showRoofSolAir={isRoofSolAirVisible}
                  hardFreezeLockout={hardFreezeLockout}
                />
              }
            />

            <Legend
              verticalAlign="top"
              align="left"
              height={30}
              wrapperStyle={{
                fontSize: '12px',
                fontWeight: 600,
                color: '#0f172a',
              }}
            />

            <Line
              type="monotone"
              dataKey="evapAirC"
              name="Evaporator Air"
              stroke="#D97706"
              strokeWidth={2}
              strokeDasharray="4 2"
              dot={false}
              activeDot={{ r: 4 }}
              isAnimationActive={false}
            />

            <Line
              type="monotone"
              dataKey="glycolCoreC"
              name="Mid-Pallet Glycol Core"
              stroke={glycolStroke}
              strokeWidth={3.5}
              dot={false}
              activeDot={{ r: 5 }}
              isAnimationActive={false}
            />

            <Line
              type="monotone"
              dataKey="rearDoorZoneC"
              name="Rear Door Zone"
              stroke="#2563eb"
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4 }}
              isAnimationActive={false}
            />

            {isRoofSolAirVisible && (
              <Line
                type="monotone"
                dataKey="roofSolAirC"
                name="Roof Sol-Air"
                stroke="#9333ea"
                strokeWidth={2}
                strokeDasharray="3 3"
                dot={false}
                activeDot={{ r: 4 }}
                isAnimationActive={false}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
