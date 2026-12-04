import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Building2,
  ChevronDown,
  FileSpreadsheet,
  MoreVertical,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { cn } from '../../lib/cn';

type RevenuePeriod = 'Monthly' | 'Quarterly';

const REVENUE_SERIES: Record<
  RevenuePeriod,
  {
    activeTrips: string;
    updatedLabel: string;
    bars: Array<{
      label: string;
      hardwarePct: number;
      saasPct: number;
      hardwareValue: string;
      saasValue: string;
    }>;
  }
> = {
  Monthly: {
    activeTrips: '2,561',
    updatedLabel: 'Updated 1 day ago',
    bars: [
      {
        label: 'October',
        hardwarePct: 36,
        saasPct: 34,
        hardwareValue: '₹4.12L',
        saasValue: '₹3.88L',
      },
      {
        label: 'November',
        hardwarePct: 44,
        saasPct: 42,
        hardwareValue: '₹5.18L',
        saasValue: '₹4.92L',
      },
    ],
  },
  Quarterly: {
    activeTrips: '7,480',
    updatedLabel: 'Q3–Q4 FY26 Rollup',
    bars: [
      {
        label: 'Q3 FY26',
        hardwarePct: 40,
        saasPct: 38,
        hardwareValue: '₹12.4L',
        saasValue: '₹11.8L',
      },
      {
        label: 'Q4 FY26',
        hardwarePct: 48,
        saasPct: 46,
        hardwareValue: '₹15.2L',
        saasValue: '₹14.6L',
      },
    ],
  },
};

const SPOILAGE_SLIDES = [
  {
    pct: '18.4%',
    avgRecovery: 'Avg recovery: ₹18,324/trip',
    savedTotal: '₹15,36,800',
    arcRatio: 0.62,
  },
  {
    pct: '21.7%',
    avgRecovery: 'Avg recovery: ₹21,450/trip',
    savedTotal: '₹18,92,400',
    arcRatio: 0.72,
  },
  {
    pct: '16.2%',
    avgRecovery: 'Avg recovery: ₹15,890/trip',
    savedTotal: '₹12,64,200',
    arcRatio: 0.54,
  },
] as const;

const SETTLEMENTS = [
  '₹285/trip • 420 Biologic Boxes (NH-16)',
  '₹310/trip • 380 Oncology mAb Vials (NH-19)',
  '₹240/trip • 540 Insulin Cold Crates (Siliguri)',
] as const;

const TIMELINE_MILESTONES = [
  {
    title: 'Pilot (M1–3)',
    description: '60-day East India shadow pilot',
    solid: false,
  },
  {
    title: 'Launch (M3–6)',
    description: '5 CFAs & 24h Pre-Dispatch Gate',
    solid: false,
  },
  {
    title: 'Scale (M6–12)',
    description: 'Pan-India hubs & IRDAI cover',
    solid: false,
  },
  {
    title: '2027 Goal',
    description: '₹12 Cr ARR across pharma fleets',
    solid: true,
  },
] as const;

/**
 * Asymmetric 2x2 Bento Grid for the Moveon. Cold-Chain "Economics" view featuring
 * dark contrast revenue card, mint-green spoilage savings gauge, CFA settlements,
 * vertical milestone timeline, unit yield slider, and parametric cover sparkline.
 */
export function MoveonEconomicsBento() {
  const [period, setPeriod] = useState<RevenuePeriod>('Monthly');
  const [spoilageIdx, setSpoilageIdx] = useState(0);
  const [settlementIdx, setSettlementIdx] = useState(0);

  const revenue = REVENUE_SERIES[period];
  const spoilage = SPOILAGE_SLIDES[spoilageIdx];

  // Semi-circle arc geometry for Spoilage Saved Gauge (r = 58, 180 deg)
  const arcRadius = 58;
  const arcCx = 76;
  const arcCy = 68;
  const splitAngle = Math.PI * (1 - spoilage.arcRatio);
  const dotX = arcCx + arcRadius * Math.cos(splitAngle);
  const dotY = arcCy - arcRadius * Math.sin(splitAngle);
  const fullArcLen = Math.PI * arcRadius;
  const activeArcLen = fullArcLen * spoilage.arcRatio;

  return (
    <section
      aria-label="Moveon Economics Bento Overview"
      className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch"
    >
      {/* LEFT COLUMN (5 cols): Top Dark Revenue + Bottom Spoilage Saved */}
      <div className="lg:col-span-5 flex flex-col gap-5">
        {/* 1. TOP-LEFT CARD: Dark Contrast Card (#181A1F) */}
        <article className="rounded-3xl bg-[#181A1F] text-white p-6 shadow-[0_24px_48px_-20px_rgba(24,26,31,0.45)] flex flex-col justify-between gap-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[18px] font-bold tracking-tight text-white">
                Trip &amp; SaaS Revenue
              </h2>
              <p className="mt-1 text-xs font-medium text-slate-400">
                {revenue.updatedLabel}
              </p>
            </div>

            <button
              type="button"
              onClick={() =>
                setPeriod((prev) => (prev === 'Monthly' ? 'Quarterly' : 'Monthly'))
              }
              className="inline-flex items-center gap-1.5 rounded-full bg-[#24272F] border border-white/10 px-3.5 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-[#2E323C]"
            >
              <span>{period}</span>
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-12 gap-4 items-end">
            {/* Bottom-Left KPI */}
            <div className="col-span-5 space-y-2 pb-1">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-slate-300">
                  Active Trips
                </span>
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#96F2D7] text-[#181A1F] shrink-0">
                  <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                </span>
              </div>
              <p className="text-[36px] sm:text-[40px] font-extrabold tracking-tight text-white leading-none tabular-telemetry">
                {revenue.activeTrips}
              </p>
            </div>

            {/* Right Visual: Stacked Hatched Vertical Columns */}
            <div className="col-span-7 grid grid-cols-2 gap-3.5">
              {revenue.bars.map((bar) => (
                <div key={bar.label} className="flex flex-col items-center gap-2">
                  <div
                    className="relative w-full h-36 rounded-2xl overflow-hidden border border-white/10 p-1.5 flex flex-col justify-end gap-1"
                    style={{
                      backgroundImage:
                        'repeating-linear-gradient(-45deg, rgba(255,255,255,0.05) 0px, rgba(255,255,255,0.05) 4px, rgba(255,255,255,0.015) 4px, rgba(255,255,255,0.015) 8px)',
                    }}
                    title={`${bar.label}: SaaS ${bar.saasValue} · Hardware ${bar.hardwareValue}`}
                  >
                    {/* Top: Mint-Green SaaS Trip Fees */}
                    <div
                      className="w-full rounded-xl bg-[#96F2D7] transition-all duration-500 flex items-center justify-center"
                      style={{ height: `${bar.saasPct}%` }}
                    >
                      <span className="text-[9.5px] font-extrabold text-[#181A1F] tabular-telemetry">
                        {bar.saasValue}
                      </span>
                    </div>
                    {/* Bottom: Soft Lavender-Purple Hardware Lease */}
                    <div
                      className="w-full rounded-xl bg-[#C4B5FD] transition-all duration-500 flex items-center justify-center"
                      style={{ height: `${bar.hardwarePct}%` }}
                    >
                      <span className="text-[9.5px] font-extrabold text-[#181A1F] tabular-telemetry">
                        {bar.hardwareValue}
                      </span>
                    </div>
                  </div>
                  <span className="text-[11.5px] font-semibold text-slate-300">
                    {bar.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </article>

        {/* 2. BOTTOM-LEFT CARD: Cold-Chain Spoilage Saved */}
        <article className="rounded-3xl bg-white p-6 shadow-[0_20px_44px_-22px_rgba(30,41,59,0.14)] border border-white/90 flex flex-col justify-between gap-4 flex-1">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[18px] font-extrabold tracking-tight text-[#181A1F]">
              Cold-Chain Spoilage Saved
            </h2>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                aria-label="Previous spoilage metric"
                onClick={() =>
                  setSpoilageIdx(
                    (prev) => (prev - 1 + SPOILAGE_SLIDES.length) % SPOILAGE_SLIDES.length,
                  )
                }
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 hover:border-slate-300"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Next spoilage metric"
                onClick={() =>
                  setSpoilageIdx((prev) => (prev + 1) % SPOILAGE_SLIDES.length)
                }
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 hover:border-slate-300"
              >
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Inner Mint-Green Highlight Panel (#96F2D7) */}
          <div className="rounded-2xl bg-[#96F2D7] p-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="flex flex-col justify-between gap-5 min-w-0">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#181A1F] shadow-xs">
                <TrendingUp className="h-4 w-4" aria-hidden="true" />
              </span>

              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[32px] font-extrabold tracking-tight text-[#181A1F] leading-none tabular-telemetry">
                    {spoilage.pct}
                  </span>
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#181A1F] shadow-2xs shrink-0">
                    <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
                  </span>
                </div>
                <p className="mt-1.5 text-xs font-semibold text-[#181A1F]/75">
                  {spoilage.avgRecovery}
                </p>
              </div>
            </div>

            {/* Semi-Circular Hatched Arc Gauge + ₹15,36,800 */}
            <div className="flex flex-col items-center shrink-0">
              <div className="relative h-22 w-40">
                <svg viewBox="0 0 152 80" className="h-full w-full overflow-visible" aria-hidden="true">
                  <defs>
                    <pattern
                      id="spoilageHatch"
                      width="6"
                      height="6"
                      patternTransform="rotate(45 0 0)"
                      patternUnits="userSpaceOnUse"
                    >
                      <line
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="6"
                        stroke="#181A1F"
                        strokeOpacity="0.22"
                        strokeWidth="2.5"
                      />
                    </pattern>
                  </defs>

                  {/* Full right-remaining hatched track */}
                  <path
                    d={`M ${arcCx - arcRadius} ${arcCy} A ${arcRadius} ${arcRadius} 0 0 1 ${arcCx + arcRadius} ${arcCy}`}
                    fill="none"
                    stroke="url(#spoilageHatch)"
                    strokeWidth="14"
                    strokeLinecap="round"
                  />

                  {/* Active solid dark charcoal left arc */}
                  <path
                    d={`M ${arcCx - arcRadius} ${arcCy} A ${arcRadius} ${arcRadius} 0 0 1 ${arcCx + arcRadius} ${arcCy}`}
                    fill="none"
                    stroke="#181A1F"
                    strokeWidth="14"
                    strokeLinecap="round"
                    strokeDasharray={`${activeArcLen} ${fullArcLen}`}
                  />

                  {/* Purple divider marker dot */}
                  <circle
                    cx={dotX}
                    cy={dotY}
                    r="6"
                    fill="#C4B5FD"
                    stroke="#181A1F"
                    strokeWidth="2.5"
                  />
                </svg>
              </div>
              <p className="-mt-2 text-[22px] font-extrabold tracking-tight text-[#181A1F] tabular-telemetry">
                {spoilage.savedTotal}
              </p>
            </div>
          </div>
        </article>
      </div>

      {/* RIGHT COLUMN (7 cols): Top CFA Settlements + Bottom Economic Forecast Container */}
      <div className="lg:col-span-7 flex flex-col gap-5">
        {/* 3. TOP-RIGHT CARD: Recent CFA Settlements */}
        <article className="rounded-3xl bg-white p-6 shadow-[0_20px_44px_-22px_rgba(30,41,59,0.14)] border border-white/90 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-[#181A1F] text-[#96F2D7] shrink-0">
                <Building2 className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 className="text-[17px] font-extrabold tracking-tight text-[#181A1F] truncate">
                  Recent CFA Settlements
                </h2>
                <p className="text-xs font-medium text-slate-400">
                  Parametric &amp; SaaS billing
                </p>
              </div>
            </div>

            {/* Overlapping Partner Avatars */}
            <div className="flex items-center -space-x-2.5 shrink-0" aria-label="CFA partner hubs">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#C4B5FD] border-2 border-white text-[11px] font-extrabold text-[#181A1F] shadow-xs">
                KP
              </span>
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#96F2D7] border-2 border-white text-[11px] font-extrabold text-[#181A1F] shadow-xs">
                AC
              </span>
            </div>
          </div>

          {/* Bottom Strip */}
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#F1F5F9] px-4 py-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileSpreadsheet
                className="h-4 w-4 text-slate-600 shrink-0"
                aria-hidden="true"
              />
              <span className="text-xs sm:text-[13px] font-bold text-[#181A1F] truncate tabular-telemetry">
                {SETTLEMENTS[settlementIdx]}
              </span>
            </div>
            <button
              type="button"
              aria-label="Cycle recent CFA settlement"
              onClick={() =>
                setSettlementIdx((prev) => (prev + 1) % SETTLEMENTS.length)
              }
              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-white hover:text-[#181A1F] shrink-0"
            >
              <MoreVertical className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </article>

        {/* 4. BOTTOM-RIGHT CARD: Economic Forecast + Stacked Metric Sub-Cards */}
        <article className="rounded-3xl bg-white p-6 shadow-[0_20px_44px_-22px_rgba(30,41,59,0.14)] border border-white/90 grid grid-cols-1 md:grid-cols-12 gap-6 flex-1">
          {/* Left Half: Vertical Timeline */}
          <div className="md:col-span-6 flex flex-col justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-[#96F2D7] text-[#181A1F] shrink-0">
                <Sparkles className="h-4.5 w-4.5" aria-hidden="true" />
              </span>
              <h2 className="text-[18px] font-extrabold tracking-tight text-[#181A1F] leading-tight">
                Economic
                <br />
                forecast
              </h2>
            </div>

            <ol className="relative pl-6 space-y-5 my-auto">
              {/* Vertical connecting line */}
              <span
                aria-hidden="true"
                className="absolute left-[7px] top-2 bottom-2 w-0.5 bg-slate-200"
              />
              {TIMELINE_MILESTONES.map((step) => (
                <li key={step.title} className="relative">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'absolute -left-6 top-1 h-4 w-4 rounded-full border-2',
                      step.solid
                        ? 'border-[#181A1F] bg-[#181A1F]'
                        : 'border-slate-400 bg-white',
                    )}
                  />
                  <p className="text-[13px] font-extrabold text-[#181A1F] leading-snug">
                    {step.title}
                  </p>
                  <p className="text-xs font-medium text-slate-500 mt-0.5">
                    {step.description}
                  </p>
                </li>
              ))}
            </ol>
          </div>

          {/* Right Half: Two Vertically Stacked Colored Sub-Cards */}
          <div className="md:col-span-6 flex flex-col gap-4 justify-between">
            {/* Top Sub-Card: Mint Green (#96F2D7) — Avg unit yield */}
            <div className="rounded-2xl bg-[#96F2D7] p-5 flex flex-col justify-between gap-4 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#181A1F]/80">
                  Avg unit yield
                </span>
                <ArrowUpRight
                  className="h-4 w-4 text-[#181A1F]"
                  strokeWidth={2.2}
                  aria-hidden="true"
                />
              </div>

              <div>
                <p className="text-[28px] font-extrabold tracking-tight text-[#181A1F] leading-none tabular-telemetry">
                  ₹310 / trip
                </p>

                <div className="mt-4 space-y-1.5">
                  <div className="flex justify-end">
                    <span className="text-xs font-extrabold text-[#181A1F] tabular-telemetry">
                      +28.2%
                    </span>
                  </div>
                  {/* Horizontal hatched progress bar with purple slider dot */}
                  <div
                    className="relative h-3.5 w-full rounded-full overflow-hidden flex items-center"
                    style={{
                      backgroundImage:
                        'repeating-linear-gradient(-45deg, rgba(24,26,31,0.16) 0px, rgba(24,26,31,0.16) 3px, rgba(255,255,255,0.3) 3px, rgba(255,255,255,0.3) 6px)',
                    }}
                  >
                    <div
                      className="h-full rounded-full bg-[#181A1F]"
                      style={{ width: '68%' }}
                    />
                    <span
                      aria-hidden="true"
                      className="absolute h-4 w-4 rounded-full bg-[#C4B5FD] border-2 border-[#181A1F] shadow-xs"
                      style={{ left: 'calc(68% - 8px)' }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Sub-Card: Pastel Lavender/Purple (#C4B5FD) — Parametric cover pool */}
            <div className="rounded-2xl bg-[#C4B5FD] p-5 flex flex-col justify-between gap-3 flex-1 overflow-hidden">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#181A1F]/80">
                  Parametric cover pool
                </span>
                <ArrowUpRight
                  className="h-4 w-4 text-[#181A1F]"
                  strokeWidth={2.2}
                  aria-hidden="true"
                />
              </div>

              <p className="text-[28px] font-extrabold tracking-tight text-[#181A1F] leading-none tabular-telemetry">
                ₹1.3 Cr
              </p>

              {/* Smooth Dark Area/Line Sparkline with Mint-Green Data Point Dot */}
              <div className="h-14 w-full -mx-1 pt-1">
                <svg
                  viewBox="0 0 220 52"
                  className="h-full w-full overflow-visible"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <defs>
                    <linearGradient id="poolAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#181A1F" stopOpacity="0.22" />
                      <stop offset="100%" stopColor="#181A1F" stopOpacity="0.0" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M 2 42 C 32 40, 48 24, 78 28 C 106 32, 124 14, 152 16 C 176 18, 194 8, 218 6 L 218 52 L 2 52 Z"
                    fill="url(#poolAreaGrad)"
                  />
                  <path
                    d="M 2 42 C 32 40, 48 24, 78 28 C 106 32, 124 14, 152 16 C 176 18, 194 8, 218 6"
                    fill="none"
                    stroke="#181A1F"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                  <circle
                    cx="152"
                    cy="16"
                    r="5"
                    fill="#96F2D7"
                    stroke="#181A1F"
                    strokeWidth="2.5"
                  />
                </svg>
              </div>
            </div>
          </div>
        </article>
      </div>
    </section>
  );
}
