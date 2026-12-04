import { Activity, AlertTriangle, Clock } from 'lucide-react';
import type { ExcursionSegment } from '../../api/types';
import { cn } from '../../lib/cn';
import { utcIsoToIstHHMM } from '../../lib/hashChain';

export interface SpikeTimelineDrawerProps {
  segments: ExcursionSegment[];
  selectedSegmentIndex: number | null;
  onSelectSegment: (index: number | null) => void;
}

export function SpikeTimelineDrawer({
  segments,
  selectedSegmentIndex,
  onSelectSegment,
}: SpikeTimelineDrawerProps) {
  return (
    <section
      aria-label="Highlighted Spikes and Changes Timeline"
      className="surface-card p-4"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-slate-700" aria-hidden="true" />
          <h3 className="text-sm font-bold tracking-tight text-slate-950">
            Highlighted Spikes &amp; Changes ({segments.length})
          </h3>
        </div>
        {selectedSegmentIndex !== null && (
          <button
            type="button"
            onClick={() => onSelectSegment(null)}
            className="text-[11px] font-semibold text-slate-600 hover:text-slate-900"
          >
            Clear Focus
          </button>
        )}
      </div>

      {segments.length === 0 ? (
        <p className="mt-3 text-xs text-slate-500">
          No anomalous temperature spikes, freeze drops, or IMU shocks detected on this 1-minute ledger.
        </p>
      ) : (
        <ul className="mt-2.5 max-h-64 space-y-2 overflow-y-auto pr-1">
          {segments.map((seg, idx) => {
            const isSelected = selectedSegmentIndex === idx;
            const winStart = seg.start_time_label_ist ?? utcIsoToIstHHMM(seg.start_ts_utc);
            const winEnd = seg.end_time_label_ist ?? utcIsoToIstHHMM(seg.end_ts_utc);
            const isCritical = seg.severity === 'CRITICAL';
            const isSuppressed = seg.severity === 'INFO_SUPPRESSED';

            return (
              <li key={`${seg.start_ts_utc}-${seg.segment_type}-${idx}`}>
                <button
                  type="button"
                  onClick={() => onSelectSegment(isSelected ? null : idx)}
                  className={cn(
                    'w-full rounded-xl border p-2.5 text-left text-xs transition-all',
                    isSelected
                      ? 'border-slate-900 bg-slate-900 text-white shadow-xs'
                      : isCritical
                        ? 'border-red-200 bg-red-50/70 text-slate-900 hover:border-red-300'
                        : isSuppressed
                          ? 'border-blue-200 bg-blue-50/60 text-slate-900 hover:border-blue-300'
                          : 'border-amber-200 bg-amber-50/70 text-slate-900 hover:border-amber-300',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: seg.chart_color_hex }}
                      />
                      <span>{seg.segment_type.replaceAll('_', ' ')}</span>
                    </span>
                    <span
                      className={cn(
                        'tabular-telemetry inline-flex items-center gap-1 font-mono text-[10.5px]',
                        isSelected ? 'text-slate-300' : 'text-slate-600',
                      )}
                    >
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {winStart}–{winEnd} ({seg.duration_minutes.toFixed(0)}m)
                    </span>
                  </div>
                  <p
                    className={cn(
                      'mt-1 text-[11px] leading-snug',
                      isSelected ? 'text-slate-200' : 'text-slate-700',
                    )}
                  >
                    {seg.summary_reason}
                  </p>
                  <div
                    className={cn(
                      'mt-1 flex flex-wrap gap-3 font-mono text-[10px] tabular-telemetry',
                      isSelected ? 'text-slate-300' : 'text-slate-500',
                    )}
                  >
                    <span>Core: {seg.min_temp_c.toFixed(1)}..{seg.peak_temp_c.toFixed(1)}°C</span>
                    <span>Max Δ: {seg.max_rate_c_per_min.toFixed(2)}°C/m</span>
                    {seg.tor_minutes_deducted > 0 && (
                      <span className="inline-flex items-center gap-0.5 font-semibold text-amber-700">
                        <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                        {seg.tor_minutes_deducted.toFixed(1)}m TOR
                      </span>
                    )}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
