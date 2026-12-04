import { AlertTriangle, Clock, ShieldAlert, ShieldCheck, Sparkles, Sun, Waves } from 'lucide-react';
import type { DrugCatalogEntry, LifeExpectancySummary } from '../../api/types';
import { cn } from '../../lib/cn';

export interface DrugLifeExpectancyStripProps {
  drug: DrugCatalogEntry;
  summary: LifeExpectancySummary;
  formulationBrand?: string;
}

function formatMinutesCountdown(minutes: number): string {
  if (minutes <= 0) {
    return '0m';
  }
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = Math.round(minutes % 60);
  if (days > 0) {
    return `${days}d ${hours}h ${mins}m`;
  }
  if (hours > 0) {
    return `${hours}h ${mins}m`;
  }
  return `${mins}m`;
}

export function DrugLifeExpectancyStrip({
  drug,
  summary,
  formulationBrand,
}: DrugLifeExpectancyStripProps) {
  const verdict = summary.usability_verdict;
  const isQuarantine =
    verdict.startsWith('QUARANTINE_') || verdict === 'VERIFY_FORMULATION_LABEL';
  const isTorActive = verdict === 'TOR_BUDGET_ACTIVE';

  const pillClass = isQuarantine
    ? 'border-red-200 bg-red-50 text-[#DC2626]'
    : isTorActive
      ? 'border-amber-200 bg-amber-50 text-[#D97706]'
      : 'border-emerald-200 bg-emerald-50 text-[#059669]';

  const countdownText = summary.freeze_locked
    ? 'LOCKED (<0°C)'
    : summary.agitation_locked
      ? 'LOCKED (IMU)'
      : summary.tor_budget_minutes <= 0
        ? summary.ceiling_breached
          ? 'BREACHED (0m RT)'
          : 'Strict 2–8°C'
        : formatMinutesCountdown(summary.tor_remaining_minutes);

  return (
    <section
      aria-label="Drug Life Expectancy and Stability Summary"
      className="surface-card p-4"
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
          <div className="text-[11px] font-semibold text-slate-500">
            Biologic &amp; Formulation Policy
          </div>
          <div className="mt-1 text-sm font-bold text-slate-950">
            {drug.display_name}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono font-semibold text-slate-700">
              {formulationBrand || drug.brand_ref}
            </span>
            <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-slate-600">
              {summary.policy_badge}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Remaining Stability (TOR)</span>
            <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          </div>
          <div
            className={cn(
              'tabular-telemetry mt-1 text-xl font-bold',
              isQuarantine
                ? 'text-[#DC2626]'
                : isTorActive
                  ? 'text-[#D97706]'
                  : 'text-[#059669]',
            )}
          >
            {countdownText}
          </div>
          <div className="mt-1 text-[11px] text-slate-600 tabular-telemetry">
            {summary.tor_budget_minutes > 0
              ? `${summary.pct_remaining.toFixed(1)}% left (${summary.tor_consumed_minutes.toFixed(1)}m burned / ${summary.tor_budget_minutes}m max)`
              : `2–8°C compliance: ${summary.nominal_compliance_pct}%`}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
          <div className="text-[11px] font-semibold text-slate-500">
            Usability Verdict
          </div>
          <div className="mt-1.5">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold',
                pillClass,
              )}
            >
              {isQuarantine ? (
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              ) : isTorActive ? (
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{verdict.replaceAll('_', ' ')}</span>
            </span>
          </div>
          <div className="mt-1.5 text-[11px] text-slate-600">
            Ceiling: {drug.ceiling_lockout_c}°C • Freeze Lockout: &le;{drug.hard_freeze_lockout_c}°C
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
          <div className="text-[11px] font-semibold text-slate-500">
            Non-Thermal Sensitivity Guards
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] font-semibold">
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-md border px-2 py-0.5',
                drug.shake_sensitive
                  ? 'border-violet-200 bg-violet-50 text-[#7C3AED]'
                  : 'border-slate-200 bg-white text-slate-500',
              )}
            >
              <Waves className="h-3 w-3" aria-hidden="true" />
              Shake &gt;{drug.agitation_shock_limit_g}G
            </span>
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-md border px-2 py-0.5',
                drug.light_sensitive
                  ? 'border-amber-200 bg-amber-50 text-[#D97706]'
                  : 'border-slate-200 bg-white text-slate-500',
              )}
            >
              <Sun className="h-3 w-3" aria-hidden="true" />
              Light &gt;{drug.max_lux} lx
            </span>
            <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-slate-700">
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              {summary.total_monitored_minutes}m logged
            </span>
          </div>
        </div>
      </div>

      {summary.warning_banner && (
        <div
          role="status"
          className={cn(
            'mt-3 rounded-xl border px-3 py-2 text-xs font-medium',
            isQuarantine
              ? 'border-red-200 bg-red-50 text-red-900'
              : 'border-amber-200 bg-amber-50 text-amber-950',
          )}
        >
          {summary.warning_banner}
        </div>
      )}
    </section>
  );
}
