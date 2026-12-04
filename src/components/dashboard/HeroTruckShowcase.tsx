import { Radio, ShieldCheck, ThermometerSnowflake } from 'lucide-react';
import { cn } from '../../lib/cn';

export interface HeroTruckShowcaseProps {
  routeCode: string;
  coreTempC: number;
  cargoLabel: string;
  tamperSafe?: boolean;
  onInspectSimulator?: () => void;
}

/**
 * Centerpiece 3D cutaway temperature-controlled box truck showcase with an
 * animated anti-tamper sensor wave overlay and biologic crate callouts.
 */
export function HeroTruckShowcase({
  routeCode,
  coreTempC,
  cargoLabel,
  tamperSafe = true,
  onInspectSimulator,
}: HeroTruckShowcaseProps) {
  return (
    <div className="relative flex flex-col items-center justify-center min-h-[300px] lg:min-h-[360px] select-none">
      {/* Ambient soft radial glow behind truck */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-4 rounded-full bg-radial from-white/75 via-indigo-100/25 to-transparent blur-2xl"
      />

      {/* Top subtle floating vehicle tag */}
      <div className="relative z-10 mb-1 flex flex-wrap items-center justify-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/80 backdrop-blur-md border border-white px-3 py-1 text-[11px] font-semibold text-slate-700 shadow-xs">
          <ThermometerSnowflake className="h-3.5 w-3.5 text-sky-500" aria-hidden="true" />
          <span>{cargoLabel}</span>
          <span className="text-slate-300">·</span>
          <span className="font-mono font-bold text-slate-900 tabular-telemetry">
            {coreTempC.toFixed(1)}°C
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#151B28]/90 backdrop-blur-md px-3 py-1 text-[10.5px] font-semibold text-white shadow-sm">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
          <span>{routeCode} · Active Reefers</span>
        </span>
      </div>

      {/* 3D Cutaway Reefer Truck Render + 3D Sensor Overlay */}
      <div className="relative w-full max-w-[540px] mx-auto animate-gentle-float">
        <img
          src="/images/hero-reefer-truck.jpg"
          alt="3D cutaway view of Moveon white temperature-controlled box truck revealing stacked biologic vaccine crates and rear cooling sensor"
          className="w-full h-auto object-contain mix-blend-multiply rounded-3xl"
          style={{
            maskImage:
              'radial-gradient(ellipse 88% 84% at 50% 50%, black 70%, transparent 100%)',
            WebkitMaskImage:
              'radial-gradient(ellipse 88% 84% at 50% 50%, black 70%, transparent 100%)',
          }}
        />

        {/* Rear Cooling Unit / Digital Anti-Tamper Sensor 3D Wave Overlay */}
        <div
          className="absolute top-[11%] right-[16%] sm:right-[18%] flex items-center justify-center pointer-events-none"
          aria-hidden="true"
        >
          <span className="absolute h-16 w-16 rounded-full border-2 border-cyan-400/55 animate-signal-pulse" />
          <span
            className="absolute h-16 w-16 rounded-full border-2 border-indigo-400/45 animate-signal-pulse"
            style={{ animationDelay: '0.8s' }}
          />
          <span
            className="absolute h-16 w-16 rounded-full border border-emerald-400/50 animate-signal-pulse"
            style={{ animationDelay: '1.6s' }}
          />
          <div className="relative flex h-8 w-8 items-center justify-center rounded-full bg-[#151B28]/90 border border-cyan-300/70 text-cyan-300 shadow-[0_0_20px_rgba(34,211,238,0.45)]">
            <Radio className="h-4 w-4" />
          </div>
        </div>

        {/* Floating Anti-Tamper Glass HUD Card connected to rear sensor */}
        <div className="hidden sm:flex absolute top-[4%] right-[2%] items-center gap-2 rounded-2xl bg-white/85 backdrop-blur-xl border border-white px-3 py-2 shadow-[0_14px_30px_-12px_rgba(15,23,42,0.22)]">
          <div
            className={cn(
              'flex h-7 w-7 items-center justify-center rounded-xl shrink-0',
              tamperSafe
                ? 'bg-emerald-50 text-emerald-600'
                : 'bg-rose-50 text-rose-600',
            )}
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="leading-tight">
            <p className="text-[10.5px] font-bold text-slate-900">
              Anti-Tamper Sensor
            </p>
            <p className="text-[9.5px] font-semibold text-emerald-600">
              {tamperSafe ? 'Seal Intact · 2.4°C' : 'Seal Breach Alert'}
            </p>
          </div>
        </div>

        {/* Floating Biologic Cargo Bay Callout */}
        {onInspectSimulator && (
          <button
            type="button"
            onClick={onInspectSimulator}
            className="hidden sm:inline-flex absolute bottom-[12%] left-[4%] items-center gap-2 rounded-2xl bg-white/88 backdrop-blur-xl border border-white px-3 py-1.5 text-left shadow-[0_12px_28px_-10px_rgba(15,23,42,0.2)] transition-all hover:scale-[1.03] hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            <span className="h-2 w-2 rounded-full bg-sky-500" />
            <span className="text-[10.5px] font-semibold text-slate-800">
              Biologic Bay · Inspect Twin →
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
