import { useState, type FormEvent } from 'react';
import { Layers, Play, Plus, Square, Zap } from 'lucide-react';
import type { AllDrugsEvaluationRow, SimulatorStateV1 } from '../../api/types';
import { cn } from '../../lib/cn';

export interface AllDrugsComparatorProps {
  comparisons: AllDrugsEvaluationRow[];
  activeDrugId: string;
  simulatorState: SimulatorStateV1;
  onToggleSimulator: (action: 'start' | 'stop', speed: '1x' | '10x' | '60x') => void;
  onInjectV1Scenario: (scenario: string) => void;
  onAddCustomFormulation?: (payload: {
    drug_id: string;
    display_name: string;
    brand_ref: string;
    tor_max_c: number;
    tor_budget_minutes: number;
  }) => Promise<void>;
  isInjecting?: boolean;
}

export function AllDrugsComparator({
  comparisons,
  activeDrugId,
  simulatorState,
  onToggleSimulator,
  onInjectV1Scenario,
  onAddCustomFormulation,
  isInjecting = false,
}: AllDrugsComparatorProps) {
  const [showForm, setShowForm] = useState(false);
  const [brandName, setBrandName] = useState('Trazimera (Trastuzumab-qyyp)');
  const [torMaxC, setTorMaxC] = useState('30');
  const [torBudgetHrs, setTorBudgetHrs] = useState('48');
  const [savingForm, setSavingForm] = useState(false);

  async function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onAddCustomFormulation || !brandName.trim()) {
      return;
    }
    setSavingForm(true);
    try {
      const slug = brandName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');
      const parsedTemp = Number(torMaxC);
      const parsedHrs = Number(torBudgetHrs);
      await onAddCustomFormulation({
        drug_id: slug || 'custom_formulation',
        display_name: brandName.trim(),
        brand_ref: brandName.trim(),
        tor_max_c: Number.isFinite(parsedTemp) ? parsedTemp : 25,
        tor_budget_minutes: Math.max(0, (Number.isFinite(parsedHrs) ? parsedHrs : 0) * 60),
      });
      setShowForm(false);
    } finally {
      setSavingForm(false);
    }
  }

  return (
    <section
      aria-label="Cross-Drug Counterfactual Evaluator and 1-Minute Simulator"
      className="surface-card p-4 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-slate-700" aria-hidden="true" />
          <div>
            <h3 className="text-sm font-bold tracking-tight text-slate-950">
              Same 1-Minute Telemetry Across All Biologics ({comparisons.length})
            </h3>
            <p className="text-[11px] text-slate-500">
              Counterfactual life-expectancy evaluation proving why blanket 2–8°C or MKT rules fail.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(['1x', '10x', '60x'] as const).map((spd) => (
            <button
              key={spd}
              type="button"
              onClick={() =>
                onToggleSimulator(simulatorState.running ? 'start' : 'stop', spd)
              }
              className={cn(
                'rounded-md border px-2 py-1 text-[10.5px] font-mono font-semibold',
                simulatorState.speed === spd
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
              )}
            >
              {spd}
            </button>
          ))}
          <button
            type="button"
            onClick={() =>
              onToggleSimulator(
                simulatorState.running ? 'stop' : 'start',
                simulatorState.speed,
              )
            }
            className={cn(
              'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold text-white',
              simulatorState.running
                ? 'bg-[#DC2626] hover:bg-red-700'
                : 'bg-[#059669] hover:bg-emerald-700',
            )}
          >
            {simulatorState.running ? (
              <>
                <Square className="h-3 w-3" aria-hidden="true" /> Stop 1m Emitter
              </>
            ) : (
              <>
                <Play className="h-3 w-3" aria-hidden="true" /> Start 1m Emitter
              </>
            )}
          </button>
          {onAddCustomFormulation && (
            <button
              type="button"
              onClick={() => setShowForm((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Plus className="h-3 w-3" aria-hidden="true" /> Biosimilar Rule
            </button>
          )}
        </div>
      </div>

      {showForm && onAddCustomFormulation && (
        <form
          onSubmit={handleFormSubmit}
          className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-4"
        >
          <div className="sm:col-span-2">
            <label htmlFor="custom-brand-input" className="block text-[10.5px] font-semibold text-slate-600">
              Manufacturer / Biosimilar Formulation
            </label>
            <input
              id="custom-brand-input"
              type="text"
              value={brandName}
              onChange={(e) => setBrandName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            />
          </div>
          <div>
            <label htmlFor="custom-tormax-input" className="block text-[10.5px] font-semibold text-slate-600">
              Max RT Ceiling (°C)
            </label>
            <input
              id="custom-tormax-input"
              type="number"
              step="0.5"
              value={torMaxC}
              onChange={(e) => setTorMaxC(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900"
            />
          </div>
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label htmlFor="custom-torhrs-input" className="block text-[10.5px] font-semibold text-slate-600">
                TOR Budget (h)
              </label>
              <input
                id="custom-torhrs-input"
                type="number"
                step="1"
                value={torBudgetHrs}
                onChange={(e) => setTorBudgetHrs(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900"
              />
            </div>
            <button
              type="submit"
              disabled={savingForm}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {savingForm ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {comparisons.map((row) => {
          const isCurrent = row.drug_id === activeDrugId;
          const isQuarantine = row.engine_verdict === 'QUARANTINE';
          const isTorActive = row.usability_verdict === 'TOR_BUDGET_ACTIVE';

          return (
            <article
              key={row.drug_id}
              className={cn(
                'rounded-xl border p-3 transition-colors',
                isCurrent ? 'ring-2 ring-slate-900' : '',
                isQuarantine
                  ? 'border-red-200 bg-red-50/50'
                  : isTorActive
                    ? 'border-amber-200 bg-amber-50/50'
                    : 'border-emerald-200 bg-emerald-50/40',
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-slate-950">
                    {row.display_name}
                  </div>
                  <div className="text-[10.5px] font-mono text-slate-500">
                    {row.tor_policy}
                  </div>
                </div>
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[10px] font-bold',
                    isQuarantine
                      ? 'bg-red-100 text-[#DC2626]'
                      : isTorActive
                        ? 'bg-amber-100 text-[#D97706]'
                        : 'bg-emerald-100 text-[#059669]',
                  )}
                >
                  {row.engine_verdict}
                </span>
              </div>

              <div className="mt-2 flex items-center justify-between text-[11px] tabular-telemetry">
                <span className="text-slate-600">
                  TOR: {row.tor_consumed_minutes.toFixed(0)}m / {row.tor_budget_minutes}m
                </span>
                <span className="font-bold text-slate-900">
                  {row.pct_remaining.toFixed(1)}% left
                </span>
              </div>
              <div className="mt-1 text-[10.5px] font-semibold text-slate-700">
                {row.usability_verdict.replaceAll('_', ' ')}
              </div>
            </article>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
        <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
          <Zap className="h-3.5 w-3.5 text-violet-600" aria-hidden="true" />
          1-Min Edge Injectors:
        </span>
        {[
          { id: 'road_bump_imu_6_2g', label: '6.2G IMU Road Bump' },
          { id: 'offline_lora_flash_backfill', label: 'Offline LoRa Flash Backfill' },
          { id: 'tor_burn_room_temp_22c', label: 'Room-Temp 22°C TOR Burn' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            disabled={isInjecting}
            onClick={() => onInjectV1Scenario(item.id)}
            className="rounded-lg border border-violet-200 bg-violet-50/70 px-2.5 py-1 text-[11px] font-semibold text-[#7C3AED] hover:bg-violet-100 disabled:opacity-50"
          >
            {item.label}
          </button>
        ))}
      </div>
    </section>
  );
}
