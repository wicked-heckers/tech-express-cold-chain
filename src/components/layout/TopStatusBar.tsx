import { useId, useState, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  Radio,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { useAppState, type ToastTone } from '../../context/AppStateContext';
import { cn } from '../../lib/cn';

const EU_GMP_ANNEX_22_TOOLTIP =
  'EU GMP Draft Annex 22: Static physics & ML weights are cryptographically frozen; no online retraining in production. Adaptive Conformal Inference (ACI) adjusts operational alert intervals only.';

const TOAST_TONE_STYLES: Record<
  ToastTone,
  { container: string; iconColor: string; buttonHover: string }
> = {
  amber: {
    container: 'border-amber-300 bg-amber-50 text-amber-950',
    iconColor: 'text-amber-600',
    buttonHover: 'hover:bg-amber-200/70 text-amber-800',
  },
  emerald: {
    container: 'border-emerald-300 bg-emerald-50 text-emerald-950',
    iconColor: 'text-emerald-600',
    buttonHover: 'hover:bg-emerald-200/70 text-emerald-800',
  },
  crimson: {
    container: 'border-red-300 bg-red-50 text-red-950',
    iconColor: 'text-red-600',
    buttonHover: 'hover:bg-red-200/70 text-red-800',
  },
};

function ToastIcon({ tone, className }: { tone: ToastTone; className?: string }) {
  if (tone === 'emerald') {
    return <CheckCircle2 className={className} aria-hidden="true" />;
  }
  if (tone === 'crimson') {
    return <ShieldAlert className={className} aria-hidden="true" />;
  }
  return <AlertTriangle className={className} aria-hidden="true" />;
}

function resolveRouteContextLabel(pathname: string): string {
  if (pathname === '/pre-dispatch') {
    return 'T-24h Pre-Dispatch Gate';
  }
  if (pathname.startsWith('/shipments/')) {
    return 'Red-Team Simulator';
  }
  if (pathname === '/qa-audit') {
    return 'QA & GxP Audit Trail';
  }
  if (pathname === '/analytics') {
    return 'Unit Economics & ROI';
  }
  return 'Live Control Tower';
}

/**
 * Persistent top telemetry status bar with Eastern India network indicator,
 * frozen EU GMP Draft Annex 22 governance pill, LIVE/REPLAY toggle, and
 * non-blocking dismissible toast banner.
 */
export function TopStatusBar() {
  const { mode, setMode, toast, dismissToast } = useAppState();
  const { pathname } = useLocation();
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const tooltipId = useId();

  const contextLabel = resolveRouteContextLabel(pathname);
  const isLive = mode === 'LIVE';

  const handlePillKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape') {
      setTooltipOpen(false);
    }
  };

  const toastStyles = toast ? TOAST_TONE_STYLES[toast.tone] : null;

  return (
    <>
      <header className="h-14 shrink-0 border-b border-slate-200 bg-white px-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-sm font-semibold text-slate-900 truncate">
            {contextLabel}
          </span>
          <span className="text-slate-300 select-none" aria-hidden="true">
            /
          </span>
          <div
            className={cn(
              'inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-[11px] font-mono font-semibold tracking-wider whitespace-nowrap',
              isLive
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-amber-200 bg-amber-50 text-amber-800',
            )}
          >
            <span className="relative flex h-2 w-2" aria-hidden="true">
              {isLive && (
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              )}
              <span
                className={cn(
                  'relative inline-flex rounded-full h-2 w-2',
                  isLive ? 'bg-emerald-600' : 'bg-amber-600',
                )}
              />
            </span>
            <span>{isLive ? 'LIVE TELEMETRY' : 'REPLAY SNAPSHOT'}</span>
          </div>
          <span className="hidden xl:inline-flex items-center gap-1 text-xs text-slate-500 whitespace-nowrap">
            <Radio className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            Eastern India Network
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="relative">
            <button
              type="button"
              aria-describedby={tooltipOpen ? tooltipId : undefined}
              aria-expanded={tooltipOpen}
              onMouseEnter={() => setTooltipOpen(true)}
              onMouseLeave={() => setTooltipOpen(false)}
              onFocus={() => setTooltipOpen(true)}
              onBlur={() => setTooltipOpen(false)}
              onKeyDown={handlePillKeyDown}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700 transition-colors whitespace-nowrap',
                'hover:border-slate-300 hover:bg-slate-200/70',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2',
              )}
            >
              <Lock className="h-3.5 w-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
              <span>Physics ODE + Static ML v1.0 (Frozen)</span>
            </button>

            {tooltipOpen && (
              <div
                id={tooltipId}
                role="tooltip"
                className="absolute right-0 top-full mt-2 w-80 sm:w-96 z-50 rounded-lg border border-slate-700 bg-slate-950 p-3 text-xs leading-relaxed text-slate-100 shadow-lg"
              >
                {EU_GMP_ANNEX_22_TOOLTIP}
              </div>
            )}
          </div>

          <div
            role="group"
            aria-label="Telemetry mode"
            className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5"
          >
            <button
              type="button"
              aria-pressed={isLive}
              onClick={() => setMode('LIVE')}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-mono font-semibold tracking-wide transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1',
                isLive
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900',
              )}
            >
              LIVE
            </button>
            <button
              type="button"
              aria-pressed={!isLive}
              onClick={() => setMode('REPLAY')}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-mono font-semibold tracking-wide transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-1',
                !isLive
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900',
              )}
            >
              REPLAY
            </button>
          </div>
        </div>
      </header>

      {toast && toastStyles && (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            'fixed top-16 right-5 z-50 flex items-center gap-3 rounded-lg border px-4 py-2.5 text-xs font-medium shadow-md max-w-md',
            toastStyles.container,
          )}
        >
          <ToastIcon
            tone={toast.tone}
            className={cn('h-4 w-4 shrink-0', toastStyles.iconColor)}
          />
          <span className="flex-1 leading-snug">{toast.message}</span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={dismissToast}
            className={cn(
              'rounded p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500',
              toastStyles.buttonHover,
            )}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}
