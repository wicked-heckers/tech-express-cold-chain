import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  BadgeIndianRupee,
  BarChart3,
  CheckCircle2,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { getUnitEconomicsData, getUnitEconomicsLive } from '../api/client';
import type { UnitEconomicsResponse, UnitEconomicsTier } from '../api/types';
import { MoveonEconomicsBento } from '../components/economics/MoveonEconomicsBento';
import { cn } from '../lib/cn';

const GLOBAL_TRACKER_BENCHMARK_COST = '₹6,000';
const GLOBAL_TRACKER_BENCHMARK_ROI = '-0.6x to -0.8x';
const PORTFOLIO_ROI_RANGE = '11.5x–221.9x';

interface AlertFatigueChartRow {
  id: 'bare-air' | 'black-box' | 'hybrid-physics';
  displayName: string;
  snapshotMethod: string;
  alertsPerMonth: number;
  alertsLabel: string;
  qualityBadge: string;
  reductionBadge?: string;
  color: string;
}

interface AlertTooltipProps {
  active?: boolean;
  payload?: Array<{
    payload?: AlertFatigueChartRow;
  }>;
}

function parseLakhsValue(label: string): number {
  const match = label.match(/[\d.]+/);
  return match ? Number(match[0]) : 0;
}

function getTierShortLabel(tier: UnitEconomicsTier): string {
  return tier.title.replace(/^Tier \d+:\s*/, '');
}

/**
 * Custom Recharts tooltip for the Alert Fatigue Comparison bar chart.
 */
function AlertFatigueTooltip({ active, payload }: AlertTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }

  const row = payload[0]?.payload;
  if (!row) {
    return null;
  }

  return (
    <div className="rounded-lg border border-slate-300 bg-white/95 px-3.5 py-2.5 text-xs shadow-lg backdrop-blur-xs">
      <p className="font-semibold text-slate-950">{row.displayName}</p>
      <p className="mt-0.5 text-[11px] text-slate-500">{row.snapshotMethod}</p>
      <dl className="mt-2 space-y-1 border-t border-slate-100 pt-1.5">
        <div className="flex items-center justify-between gap-4">
          <dt className="text-slate-600">Monthly Volume</dt>
          <dd
            className="tabular-telemetry font-bold"
            style={{ color: row.color }}
          >
            {row.alertsLabel}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-slate-600">Signal Quality</dt>
          <dd className="font-semibold text-slate-900">{row.qualityBadge}</dd>
        </div>
        {row.reductionBadge && (
          <div className="flex items-center justify-between gap-4">
            <dt className="text-slate-600">Net Impact</dt>
            <dd className="font-bold text-[#059669]">{row.reductionBadge}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

/**
 * Page 5 (`/analytics`): Clinical & financial governance view comparing 4-tier
 * TX-BPH-02 per-trip unit economics against legacy ₹6,000 global trackers,
 * CFA 2% commission share, modeled monthly spoilage prevention, and alert-fatigue
 * reduction via physics + Adaptive Conformal Inference triage.
 */
export function UnitEconomicsPage() {
  const [unitEconomics, setUnitEconomics] = useState<UnitEconomicsResponse>(() =>
    getUnitEconomicsData(),
  );
  const [selectedTierId, setSelectedTierId] = useState<string>(
    () => unitEconomics.tiers[0]?.tierId ?? 'tier-1',
  );
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (import.meta.env.MODE === 'test') {
      return;
    }
    let cancelled = false;
    void getUnitEconomicsLive()
      .then((next) => {
        if (!cancelled) {
          setUnitEconomics(next);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  function handleTabKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    const count = unitEconomics.tiers.length;
    if (count === 0) {
      return;
    }

    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % count;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + count) % count;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = count - 1;
    }

    if (nextIndex === null) {
      return;
    }

    event.preventDefault();
    const nextTier = unitEconomics.tiers[nextIndex];
    if (nextTier) {
      setSelectedTierId(nextTier.tierId);
      tabRefs.current[nextIndex]?.focus();
    }
  }

  const selectedTier =
    unitEconomics.tiers.find((tier) => tier.tierId === selectedTierId) ??
    unitEconomics.tiers[0];

  const alertChartData = useMemo<AlertFatigueChartRow[]>(() => {
    const entries = unitEconomics.alertFatigue;
    const bare = entries[0] ?? {
      method: 'Naive Air Thresholding (2–8°C)',
      alertsPerMonth: 386,
      falseRateOrPrecision: '85.2% false alarm rate',
    };
    const hybrid =
      entries.length >= 3
        ? entries[entries.length - 1]
        : (entries[1] ?? {
            method: 'TX-BPH-02 Physics Core + ACI',
            alertsPerMonth: 83,
            falseRateOrPrecision: '66.2% precision',
            reductionNote: '78.5% alert fatigue reduction',
          });

    const computedReductionPct =
      bare.alertsPerMonth > 0
        ? Math.max(
            0,
            ((bare.alertsPerMonth - hybrid.alertsPerMonth) /
              bare.alertsPerMonth) *
              100,
          ).toFixed(1)
        : '0.0';

    if (entries.length >= 3) {
      const middle = entries[1];
      return [
        {
          id: 'bare-air',
          displayName: 'Bare Air-Probe Alerting',
          snapshotMethod: bare.method,
          alertsPerMonth: bare.alertsPerMonth,
          alertsLabel: `${bare.alertsPerMonth} alerts/mo`,
          qualityBadge: bare.falseRateOrPrecision || '85.2% false',
          color: '#DC2626',
        },
        {
          id: 'black-box',
          displayName: middle.method || 'Black-Box Empirical Baseline',
          snapshotMethod: middle.method,
          alertsPerMonth: middle.alertsPerMonth,
          alertsLabel: `${middle.alertsPerMonth} alerts/mo`,
          qualityBadge: middle.falseRateOrPrecision,
          color: '#D97706',
        },
        {
          id: 'hybrid-physics',
          displayName: 'Hybrid Physics + Conformal Triage',
          snapshotMethod: hybrid.method,
          alertsPerMonth: hybrid.alertsPerMonth,
          alertsLabel: `${hybrid.alertsPerMonth} alerts/mo`,
          qualityBadge: hybrid.falseRateOrPrecision || '66.2% precision',
          reductionBadge:
            hybrid.reductionNote ?? `${computedReductionPct}% reduction`,
          color: '#059669',
        },
      ];
    }

    const isDefaultReplayPair =
      bare.alertsPerMonth === 386 && hybrid.alertsPerMonth === 83;

    return [
      {
        id: 'bare-air',
        displayName: 'Bare Air-Probe Alerting',
        snapshotMethod: bare.method,
        alertsPerMonth: bare.alertsPerMonth,
        alertsLabel: `${bare.alertsPerMonth} alerts/mo`,
        qualityBadge: isDefaultReplayPair
          ? '85.2% false'
          : bare.falseRateOrPrecision || '85.2% false',
        color: '#DC2626',
      },
      {
        id: 'hybrid-physics',
        displayName: 'Hybrid Physics + Conformal Triage',
        snapshotMethod: hybrid.method,
        alertsPerMonth: hybrid.alertsPerMonth,
        alertsLabel: `${hybrid.alertsPerMonth} alerts/mo`,
        qualityBadge: isDefaultReplayPair
          ? '66.2% precision'
          : hybrid.falseRateOrPrecision || '66.2% precision',
        reductionBadge: isDefaultReplayPair
          ? '78.5% reduction'
          : `${computedReductionPct}% reduction`,
        color: '#059669',
      },
    ];
  }, [unitEconomics.alertFatigue]);

  const headerReductionPct = useMemo(() => {
    const bare = alertChartData[0]?.alertsPerMonth ?? 386;
    const hybrid =
      alertChartData[alertChartData.length - 1]?.alertsPerMonth ?? 83;
    if (bare <= 0) {
      return '0.0';
    }
    return Math.max(0, ((bare - hybrid) / bare) * 100).toFixed(1);
  }, [alertChartData]);

  const calloutQualityComparison = useMemo(() => {
    if (unitEconomics.alertFatigue.length >= 3) {
      const bareBadge = alertChartData[0]?.qualityBadge ?? '85.2% false';
      const hybridBadge =
        alertChartData[alertChartData.length - 1]?.qualityBadge ??
        '66.2% precision';
      return `${bareBadge} → ${hybridBadge}`;
    }
    return '85.2% false → 66.2% precision';
  }, [alertChartData, unitEconomics.alertFatigue.length]);

  const preventedLakhs = parseLakhsValue(
    selectedTier?.monthlyLossPreventedLabel ?? '0',
  );
  const residualLakhs = parseLakhsValue(selectedTier?.residualLossLabel ?? '0');
  const blackBoxLakhs = parseLakhsValue(selectedTier?.blackBoxLossLabel ?? '0');
  const maxLossLakhs = Math.max(preventedLakhs, residualLakhs, blackBoxLakhs, 1);

  const costRatioVsGlobal =
    selectedTier && selectedTier.perTripCostInr > 0
      ? (
          (selectedTier.globalTrackerCostInr || 6000) /
          selectedTier.perTripCostInr
        ).toFixed(1)
      : '0.0';

  return (
    <div className="space-y-6 pb-4">
      {/* Moveon. Asymmetric 2x2 Bento Grid */}
      <MoveonEconomicsBento />

      {/* Header Banner for Detailed 4-Tier Governance */}
      <header className="flex flex-col gap-3 glass-card animate-rise px-6 py-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-[11px] font-mono font-bold uppercase tracking-wider text-indigo-600">
            Clinical &amp; Financial Governance
          </p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900">
            Unit Economics &amp; ROI
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/90 px-3.5 py-1.5 text-xs font-semibold text-[#059669]">
            <TrendingUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Portfolio ROI:{' '}
              <span className="tabular-telemetry font-bold">
                {PORTFOLIO_ROI_RANGE}
              </span>
            </span>
          </div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[#151B28] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs">
            <ShieldCheck
              className="h-3.5 w-3.5 shrink-0 text-emerald-400"
              aria-hidden="true"
            />
            <span className="tabular-telemetry">{headerReductionPct}% Alert Reduction</span>
          </div>
        </div>
      </header>

      {unitEconomics.liveFleet ? (
        <section
          aria-label="Live Fleet Telemetry & Protected Valuation"
          className="grid grid-cols-2 lg:grid-cols-4 gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4"
        >
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              Live Fleet Batches
            </p>
            <p className="mt-0.5 text-lg font-bold text-slate-950 tabular-telemetry">
              {unitEconomics.liveFleet.activeShipments} active ({unitEconomics.liveFleet.lockedShipments} locked)
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              Live Protected Value
            </p>
            <p className="mt-0.5 text-lg font-bold text-emerald-800 tabular-telemetry">
              ₹{unitEconomics.liveFleet.protectedValueLakhs.toFixed(2)}L
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              DB Telemetry Packets
            </p>
            <p className="mt-0.5 text-lg font-bold text-slate-950 tabular-telemetry">
              {unitEconomics.liveFleet.totalTelemetryRecords} records
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              Live Alert Suppression
            </p>
            <p className="mt-0.5 text-lg font-bold text-emerald-800 tabular-telemetry">
              {unitEconomics.liveFleet.alertSuppressionPct.toFixed(1)}% ({unitEconomics.liveFleet.totalAlerts} alerts)
            </p>
          </div>
        </section>
      ) : null}

      {/* 4-Tier Shipment Cost Switcher + Breakdown Panel */}
      <section
        aria-label="4-Tier Shipment Unit Economics"
        className="glass-card p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-950">
              4-Tier Shipment Cost Switcher
            </h2>
            <p className="text-xs text-slate-600">
              Select a biologic consignment tier to inspect per-trip telemetry
              economics vs. {GLOBAL_TRACKER_BENCHMARK_COST} global trackers.
            </p>
          </div>
          <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-mono font-semibold text-slate-700">
            CFA Margin Guard: 2% Commission Cap
          </span>
        </div>

        {/* Tier Tabs */}
        <div
          role="tablist"
          aria-label="Shipment economics tiers"
          className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4"
        >
          {unitEconomics.tiers.map((tier, index) => {
            const isSelected = tier.tierId === selectedTier?.tierId;
            const shortLabel = getTierShortLabel(tier);

            return (
              <button
                key={tier.tierId}
                ref={(el) => {
                  tabRefs.current[index] = el;
                }}
                id={`tab-${tier.tierId}`}
                type="button"
                role="tab"
                tabIndex={isSelected ? 0 : -1}
                aria-selected={isSelected}
                aria-controls="unit-economics-breakdown-panel"
                onClick={() => setSelectedTierId(tier.tierId)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
                className={cn(
                  'group flex flex-col justify-between rounded-2xl border p-4 text-left transition-all',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2',
                  isSelected
                    ? 'border-[#151B28] bg-[#151B28] text-white shadow-md'
                    : 'border-white/90 bg-white/70 text-slate-900 hover:bg-white shadow-2xs',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <span
                    className={cn(
                      'text-xs font-semibold',
                      isSelected ? 'text-emerald-400' : 'text-slate-600',
                    )}
                  >
                    {tier.title}
                  </span>
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[10px] font-mono font-bold tabular-telemetry shrink-0',
                      isSelected
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'border border-emerald-200 bg-emerald-50 text-[#059669]',
                    )}
                  >
                    {tier.modeledRoiLabel} ROI
                  </span>
                </div>

                <p
                  className={cn(
                    'mt-2 text-sm font-semibold tracking-tight tabular-telemetry',
                    isSelected ? 'text-white' : 'text-slate-950',
                  )}
                >
                  {shortLabel} • {tier.consignmentValueLabel} • ₹
                  {tier.perTripCostInr}/trip
                </p>

                <p
                  className={cn(
                    'mt-1 text-[11px] font-mono',
                    isSelected ? 'text-slate-300' : 'text-slate-500',
                  )}
                >
                  {tier.commissionPctLabel} of CFA 2% commission
                </p>
              </button>
            );
          })}
        </div>

        {/* Unit Economics Breakdown Panel */}
        {selectedTier && (
          <div
            id="unit-economics-breakdown-panel"
            role="tabpanel"
            aria-labelledby={`tab-${selectedTier.tierId}`}
            data-testid="unit-economics-breakdown-panel"
            className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <BadgeIndianRupee
                  className="h-4 w-4 text-[#059669] shrink-0"
                  aria-hidden="true"
                />
                <h3 className="text-base font-semibold text-slate-950">
                  {selectedTier.title}
                </h3>
                <span className="rounded border border-slate-200 bg-white px-2 py-0.5 text-xs font-mono font-semibold text-slate-700 tabular-telemetry">
                  Lot Value {selectedTier.consignmentValueLabel}
                </span>
              </div>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-[#059669]">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{costRatioVsGlobal}× cheaper than ₹6,000 global trackers</span>
              </span>
            </div>

            {/* 4 Key Unit Economics Cards */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
              {/* TX-BPH-02 Per-Trip Cost */}
              <article className="rounded-lg border border-emerald-200 bg-white p-3.5 shadow-2xs">
                <p className="text-xs font-medium text-slate-600">
                  TX-BPH-02 Per-Trip Cost
                </p>
                <div className="mt-1.5 flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold tracking-tight text-[#059669] tabular-telemetry">
                    ₹{selectedTier.perTripCostInr}
                  </span>
                  <span className="text-xs font-mono text-slate-500">/ trip</span>
                </div>
                <p className="mt-1.5 text-xs text-slate-600">
                  Consignment:{' '}
                  <span className="font-semibold text-slate-900 tabular-telemetry">
                    {selectedTier.consignmentValueLabel}
                  </span>
                </p>
              </article>

              {/* Global Tracker Benchmark */}
              <article className="rounded-lg border border-red-200 bg-white p-3.5 shadow-2xs">
                <p className="text-xs font-medium text-slate-600">
                  vs. Global Trackers
                </p>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span className="text-2xl font-bold tracking-tight text-[#DC2626] tabular-telemetry">
                    {GLOBAL_TRACKER_BENCHMARK_COST}
                  </span>
                  <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[11px] font-mono font-semibold text-[#DC2626] tabular-telemetry">
                    {GLOBAL_TRACKER_BENCHMARK_ROI} ROI
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-slate-600">
                  Tier-scaled quote:{' '}
                  <span className="font-mono font-semibold text-slate-800 tabular-telemetry">
                    ₹{selectedTier.globalTrackerCostInr.toLocaleString('en-IN')}
                  </span>{' '}
                  ({selectedTier.globalTrackerRoiLabel} ROI)
                </p>
              </article>

              {/* Modeled ROI */}
              <article className="rounded-lg border border-slate-200 bg-white p-3.5 shadow-2xs">
                <p className="text-xs font-medium text-slate-600">Modeled ROI</p>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span className="text-2xl font-bold tracking-tight text-slate-950 tabular-telemetry">
                    {selectedTier.modeledRoiLabel}
                  </span>
                  <span className="text-xs font-medium text-[#059669]">
                    tier net return
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-slate-600">
                  Portfolio range:{' '}
                  <span className="font-mono font-semibold text-slate-900 tabular-telemetry">
                    {PORTFOLIO_ROI_RANGE}
                  </span>
                </p>
              </article>

              {/* % of CFA 2% Commission */}
              <article className="rounded-lg border border-slate-200 bg-white p-3.5 shadow-2xs">
                <p className="text-xs font-medium text-slate-600">
                  CFA Commission Share
                </p>
                <div className="mt-1.5 flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold tracking-tight text-slate-950 tabular-telemetry">
                    {selectedTier.commissionPctLabel}
                  </span>
                </div>
                <p className="mt-1.5 text-xs font-medium text-slate-600">
                  % of CFA 2% commission
                </p>
              </article>
            </div>

            {/* Monthly Loss Prevented vs. Residual Loss vs. Black-Box ML Loss */}
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                  Monthly Spoilage &amp; Residual Loss Comparison ({selectedTier.title})
                </h4>
                <span className="text-[11px] font-mono text-slate-500">
                  Modeled Eastern India CFA lane exposure
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {/* Monthly Loss Prevented */}
                <div className="space-y-1.5 rounded-lg border border-emerald-200/80 bg-emerald-50/40 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700">
                      Monthly Loss Prevented
                    </span>
                    <span className="text-[10px] font-mono font-semibold uppercase text-[#059669]">
                      SAVED
                    </span>
                  </div>
                  <p className="text-xl font-bold text-[#059669] tabular-telemetry">
                    {selectedTier.monthlyLossPreventedLabel}
                  </p>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-emerald-100">
                    <div
                      className="h-full rounded-full bg-[#059669]"
                      style={{
                        width: `${Math.min(100, (preventedLakhs / maxLossLakhs) * 100)}%`,
                      }}
                    />
                  </div>
                </div>

                {/* Residual Loss (TX-BPH-02) */}
                <div className="space-y-1.5 rounded-lg border border-amber-200/80 bg-amber-50/40 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700">
                      Residual Loss (TX-BPH-02)
                    </span>
                    <span className="text-[10px] font-mono font-semibold uppercase text-[#D97706]">
                      RESIDUAL
                    </span>
                  </div>
                  <p className="text-xl font-bold text-[#D97706] tabular-telemetry">
                    {selectedTier.residualLossLabel}
                  </p>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-amber-100">
                    <div
                      className="h-full rounded-full bg-[#D97706]"
                      style={{
                        width: `${Math.min(100, (residualLakhs / maxLossLakhs) * 100)}%`,
                      }}
                    />
                  </div>
                </div>

                {/* Black-Box ML Loss */}
                <div className="space-y-1.5 rounded-lg border border-red-200/80 bg-red-50/40 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700">
                      Black-Box ML Loss
                    </span>
                    <span className="text-[10px] font-mono font-semibold uppercase text-[#DC2626]">
                      BASELINE
                    </span>
                  </div>
                  <p className="text-xl font-bold text-[#DC2626] tabular-telemetry">
                    {selectedTier.blackBoxLossLabel}
                  </p>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-red-100">
                    <div
                      className="h-full rounded-full bg-[#DC2626]"
                      style={{
                        width: `${Math.min(100, (blackBoxLakhs / maxLossLakhs) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Alert Fatigue Comparison Bar Chart */}
      <section
        aria-label="Alert Fatigue Comparison"
        className="glass-card p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white bg-white/80 shadow-2xs">
              <BarChart3 className="h-4 w-4 text-indigo-600" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Alert Fatigue Comparison (Monthly Operational Triage)
              </h2>
              <p className="text-xs text-slate-500">
                Suppression of transient evaporator air spikes via two-node
                glycol-core enthalpy physics and Adaptive Conformal Inference.
              </p>
            </div>
          </div>

          {/* Summary Callout Strip */}
          <div
            data-testid="alert-fatigue-callout"
            className="flex flex-wrap items-center gap-2"
          >
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/90 px-3 py-1 text-xs font-semibold text-[#059669]">
              <ArrowDownRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{headerReductionPct}% alert fatigue reduction</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white bg-white/85 px-3 py-1 text-xs font-semibold text-slate-800 tabular-telemetry shadow-2xs">
              <Activity className="h-3.5 w-3.5 shrink-0 text-[#059669]" aria-hidden="true" />
              <span>{calloutQualityComparison}</span>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-center">
          {/* Recharts Bar Chart */}
          <div className="lg:col-span-7 rounded-2xl border border-white/90 bg-white/60 p-3">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart
                data={alertChartData}
                margin={{ top: 18, right: 20, left: 10, bottom: 12 }}
                barCategoryGap="32%"
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="#e2e8f0"
                  vertical={false}
                />
                <XAxis
                  dataKey="displayName"
                  tick={{
                    fill: '#0f172a',
                    fontSize: 11.5,
                    fontWeight: 600,
                  }}
                  tickLine={{ stroke: '#cbd5e1' }}
                  axisLine={{ stroke: '#cbd5e1' }}
                />
                <YAxis
                  domain={[0, (dataMax: number) => Math.max(420, Math.ceil(dataMax * 1.15))]}
                  tick={{
                    fill: '#334155',
                    fontSize: 11,
                    fontFamily: 'var(--font-mono)',
                  }}
                  tickLine={{ stroke: '#cbd5e1' }}
                  axisLine={{ stroke: '#cbd5e1' }}
                  width={60}
                  label={{
                    value: 'Alerts / Month',
                    angle: -90,
                    position: 'insideLeft',
                    dx: 4,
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
                  content={<AlertFatigueTooltip />}
                />
                <Bar
                  dataKey="alertsPerMonth"
                  name="Alerts / Month"
                  radius={[8, 8, 0, 0]}
                  barSize={72}
                  isAnimationActive={false}
                >
                  <LabelList
                    dataKey="alertsPerMonth"
                    position="top"
                    formatter={(val) => `${val}/mo`}
                    style={{
                      fill: '#0f172a',
                      fontSize: '12px',
                      fontFamily: 'var(--font-mono)',
                      fontWeight: 700,
                    }}
                  />
                  {alertChartData.map((entry) => (
                    <Cell key={entry.id} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Side-by-Side Triage Breakdown Cards */}
          <div className="lg:col-span-5 space-y-3">
            {alertChartData.map((row) => {
              const isHybrid = row.id === 'hybrid-physics';
              const isBlackBox = row.id === 'black-box';
              return (
                <article
                  key={row.id}
                  className={cn(
                    'rounded-xl border p-4 shadow-2xs',
                    isHybrid
                      ? 'border-emerald-200 bg-emerald-50/40'
                      : isBlackBox
                        ? 'border-amber-200 bg-amber-50/40'
                        : 'border-red-200 bg-red-50/40',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        {isHybrid ? (
                          <ShieldCheck
                            className="h-4 w-4 text-[#059669] shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <AlertTriangle
                            className={cn(
                              'h-4 w-4 shrink-0',
                              isBlackBox ? 'text-[#D97706]' : 'text-[#DC2626]',
                            )}
                            aria-hidden="true"
                          />
                        )}
                        <h3 className="text-sm font-semibold text-slate-950">
                          {row.displayName}
                        </h3>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {row.snapshotMethod}
                      </p>
                    </div>

                    <span
                      className={cn(
                        'rounded-full border px-2 py-0.5 text-[11px] font-mono font-bold tabular-telemetry shrink-0',
                        isHybrid
                          ? 'border-emerald-200 bg-white text-[#059669]'
                          : isBlackBox
                            ? 'border-amber-200 bg-white text-[#D97706]'
                            : 'border-red-200 bg-white text-[#DC2626]',
                      )}
                    >
                      {row.alertsLabel}
                    </span>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        'inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold tabular-telemetry',
                        isHybrid
                          ? 'bg-emerald-100 text-emerald-900'
                          : isBlackBox
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-red-100 text-red-900',
                      )}
                    >
                      {row.qualityBadge}
                    </span>
                    {row.reductionBadge && (
                      <span className="inline-flex items-center rounded-md border border-emerald-300 bg-white px-2 py-0.5 text-xs font-bold text-[#059669] tabular-telemetry">
                        {row.reductionBadge}
                      </span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
