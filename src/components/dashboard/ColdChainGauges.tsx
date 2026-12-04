import { CloudSun, Fuel, ShieldCheck, Thermometer } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

const ROUTE_TEMP_HISTORY = [
  { time: '08:00', temp: 3.1, limitHigh: 8.0 },
  { time: '09:00', temp: 2.8, limitHigh: 8.0 },
  { time: '10:00', temp: 2.6, limitHigh: 8.0 },
  { time: '11:00', temp: 2.5, limitHigh: 8.0 },
  { time: '12:00', temp: 2.4, limitHigh: 8.0 },
  { time: '13:00', temp: 2.5, limitHigh: 8.0 },
  { time: '14:00', temp: 2.4, limitHigh: 8.0 },
];

export interface PreDispatchGateCardProps {
  onOpenGate: () => void;
}

/**
 * Top-right "Pre-Dispatch Gate" glass card featuring weather icon,
 * "24h Pre-Dispatch Gate", "Safe To Go" status, and digital semi-arc gauge.
 */
export function PreDispatchGateCard({ onOpenGate }: PreDispatchGateCardProps) {
  return (
    <button
      type="button"
      onClick={onOpenGate}
      className="w-full h-full text-left glass-card-interactive p-4 flex flex-col justify-between gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
    >
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-sky-50 text-sky-500 border border-sky-100 shrink-0">
            <CloudSun className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 whitespace-nowrap">
            Pre-Dispatch Gate
          </span>
        </div>
        <div>
          <p className="text-[16px] font-extrabold tracking-tight text-slate-900 leading-snug">
            24h Pre-Dispatch Gate
          </p>
          <p className="mt-0.5 text-[11px] font-medium text-slate-400">
            Route weather &amp; holdover cleared
          </p>
        </div>
      </div>

      <div className="flex items-end justify-between gap-2 w-full pt-2 border-t border-slate-100/80">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200/70 px-2.5 py-1 text-[11.5px] font-bold text-emerald-700 whitespace-nowrap">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Safe To Go</span>
        </div>

        {/* Digital Semi-Circular Gauge */}
        <div className="relative h-14 w-22 shrink-0 flex flex-col items-center justify-end">
          <svg viewBox="0 0 100 58" className="w-full h-full overflow-visible" aria-hidden="true">
            <defs>
              <linearGradient id="gateGaugeGrad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#34D399" />
                <stop offset="100%" stopColor="#10B981" />
              </linearGradient>
            </defs>
            <path
              d="M 10 50 A 40 40 0 0 1 90 50"
              fill="none"
              stroke="#E2E8F0"
              strokeWidth="8"
              strokeLinecap="round"
            />
            <path
              d="M 10 50 A 40 40 0 0 1 86 34"
              fill="none"
              stroke="url(#gateGaugeGrad)"
              strokeWidth="8"
              strokeLinecap="round"
            />
          </svg>
          <div className="absolute bottom-0 text-center">
            <span className="text-[13px] font-extrabold text-slate-900 tabular-telemetry leading-none block">
              96%
            </span>
            <span className="block text-[7.5px] font-bold uppercase tracking-wider text-slate-400 mt-0.5">
              Clearance
            </span>
          </div>
        </div>
      </div>
    </button>
  );
}

export interface ThermalStateCardProps {
  coolantLiters?: number;
  coolantCapacity?: number;
  currentTempC: number;
}

/**
 * "Thermal State" card displaying coolant reserve ("70/75L Coolant" / "93.3%")
 * progress bar and live core temperature.
 */
export function ThermalStateCard({
  coolantLiters = 70,
  coolantCapacity = 75,
  currentTempC,
}: ThermalStateCardProps) {
  const pct = ((coolantLiters / coolantCapacity) * 100).toFixed(1);

  return (
    <div className="glass-card h-full p-4 flex flex-col justify-between gap-3">
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-indigo-50 text-indigo-500 border border-indigo-100 shrink-0">
            <Fuel className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <span className="text-[12.5px] font-bold text-slate-900 truncate">
            Thermal State
          </span>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200/70 px-2 py-0.5 text-[10.5px] font-bold text-emerald-700 tabular-telemetry shrink-0 whitespace-nowrap">
          <Thermometer className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
          {currentTempC.toFixed(1)}°C
        </span>
      </div>

      <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[24px] font-extrabold tracking-tight text-slate-900 leading-none tabular-telemetry">
            {pct}%
          </span>
          <span className="text-xs font-semibold text-slate-500 tabular-telemetry">
            {coolantLiters}/{coolantCapacity}L Coolant
          </span>
        </div>
        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200/75 p-0.5">
          <div
            className="h-full rounded-full bg-gradient-to-r from-indigo-500 via-sky-500 to-emerald-400 transition-all duration-500"
            style={{ width: `${Math.min(100, Number(pct))}%` }}
          />
        </div>
      </div>

      <div className="flex items-center justify-between pt-2 border-t border-slate-100/80 text-[10.5px] font-medium text-slate-400">
        <span>Coolant Reserve</span>
        <span className="font-semibold text-slate-600">2–8°C Nominal</span>
      </div>
    </div>
  );
}

export interface EngineCoolingGaugeProps {
  rpm?: number;
  statusLabel?: string;
}

/**
 * Circular indicator gauge for "Engine Load & Cooling (RPM)" showing
 * "2,850 RPM" and "Active Cooling".
 */
export function EngineCoolingGauge({
  rpm = 2850,
  statusLabel = 'Active Cooling',
}: EngineCoolingGaugeProps) {
  const maxRpm = 4000;
  const pct = Math.min(1, Math.max(0, rpm / maxRpm));
  const radius = 50;
  const circumference = 2 * Math.PI * radius;
  const arcLength = circumference * 0.75; // 270 deg sweep
  const filledLength = arcLength * pct;

  return (
    <div className="glass-card h-full p-4 flex flex-col items-center justify-between text-center">
      <div className="w-full flex items-center justify-between">
        <span className="text-[12.5px] font-bold text-slate-900">
          Engine Load &amp; Cooling (RPM)
        </span>
      </div>

      <div className="relative my-1 flex h-36 w-36 items-center justify-center">
        <svg
          viewBox="0 0 120 120"
          className="h-full w-full -rotate-[225deg]"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="rpmArcGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#6366F1" />
              <stop offset="65%" stopColor="#38BDF8" />
              <stop offset="100%" stopColor="#10B981" />
            </linearGradient>
          </defs>
          <circle
            cx="60"
            cy="60"
            r={radius}
            fill="none"
            stroke="#E2E8F0"
            strokeWidth="8.5"
            strokeLinecap="round"
            strokeDasharray={`${arcLength} ${circumference}`}
          />
          <circle
            cx="60"
            cy="60"
            r={radius}
            fill="none"
            stroke="url(#rpmArcGrad)"
            strokeWidth="8.5"
            strokeLinecap="round"
            strokeDasharray={`${filledLength} ${circumference}`}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center pt-1 px-4">
          <span className="text-[15.5px] font-extrabold tracking-tight text-slate-900 tabular-telemetry leading-tight">
            {rpm.toLocaleString('en-US')} RPM
          </span>
          <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200/60 px-2 py-0.5 text-[9.5px] font-bold text-emerald-600 whitespace-nowrap">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
            {statusLabel}
          </span>
        </div>
      </div>
    </div>
  );
}

export interface TempOverTimeCardProps {
  currentTempC?: number;
}

/**
 * "Temp Over Time" route thermal history line/area chart displaying
 * "Route Temp / 2-8°C Limit" on a soft purple-white shaded background.
 */
export function TempOverTimeCard({ currentTempC = 2.4 }: TempOverTimeCardProps) {
  const data = ROUTE_TEMP_HISTORY.map((pt, idx) =>
    idx === ROUTE_TEMP_HISTORY.length - 1 ? { ...pt, temp: currentTempC } : pt,
  );

  return (
    <div className="glass-card h-full p-4 flex flex-col justify-between bg-gradient-to-b from-white/85 via-indigo-50/45 to-violet-100/40">
      <div className="flex items-start justify-between gap-2 mb-1.5">
        <div className="min-w-0">
          <h3 className="text-[13px] font-bold text-slate-900">Temp Over Time</h3>
          <p className="text-[11px] font-medium text-indigo-600/85 whitespace-nowrap">
            Route Temp / 2-8°C Limit
          </p>
        </div>
        <span className="rounded-full bg-white/90 border border-indigo-100 px-2.5 py-0.5 text-[10.5px] font-mono font-bold text-indigo-700 tabular-telemetry shadow-2xs shrink-0">
          {currentTempC.toFixed(1)}°C
        </span>
      </div>

      <div className="h-30 w-full min-w-0">
        <ResponsiveContainer width="100%" height={120}>
          <AreaChart data={data} margin={{ top: 8, right: 14, left: -24, bottom: 2 }}>
            <defs>
              <linearGradient id="purpleTempFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#8B5CF6" stopOpacity={0.38} />
                <stop offset="95%" stopColor="#FFFFFF" stopOpacity={0.05} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
            <XAxis
              dataKey="time"
              ticks={['08:00', '10:00', '12:00', '14:00']}
              padding={{ left: 6, right: 6 }}
              tick={{ fontSize: 9.5, fill: '#94A3B8' }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              domain={[0, 10]}
              ticks={[2, 5, 8]}
              tick={{ fontSize: 9.5, fill: '#94A3B8' }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              contentStyle={{
                borderRadius: '12px',
                border: '1px solid rgba(255,255,255,0.9)',
                background: 'rgba(21,27,40,0.92)',
                color: '#fff',
                fontSize: '11px',
                padding: '6px 10px',
              }}
              formatter={(value) => [`${Number(value).toFixed(1)}°C`, 'Core Temp']}
            />
            <ReferenceLine
              y={8}
              stroke="#A78BFA"
              strokeDasharray="4 3"
              strokeWidth={1.2}
            />
            <ReferenceLine
              y={2}
              stroke="#38BDF8"
              strokeDasharray="4 3"
              strokeWidth={1.2}
            />
            <Area
              type="monotone"
              dataKey="temp"
              stroke="#7C3AED"
              strokeWidth={2.4}
              fillOpacity={1}
              fill="url(#purpleTempFill)"
              activeDot={{ r: 4, fill: '#7C3AED', stroke: '#FFFFFF', strokeWidth: 2 }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
