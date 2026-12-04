import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  CheckCircle2,
  ClipboardCheck,
  LayoutGrid,
  Lock,
  Menu,
  ShieldAlert,
  ShieldPlus,
  X,
} from 'lucide-react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAppState, type ToastTone } from '../../context/AppStateContext';
import { cn } from '../../lib/cn';

const EU_GMP_ANNEX_22_TOOLTIP =
  'EU GMP Draft Annex 22: Static physics & ML weights are cryptographically frozen; no online retraining in production. Adaptive Conformal Inference (ACI) adjusts operational alert intervals only.';

const TOAST_TONE_STYLES: Record<
  ToastTone,
  { container: string; iconColor: string; buttonHover: string }
> = {
  amber: {
    container: 'border-amber-300 bg-amber-50/95 text-amber-950',
    iconColor: 'text-amber-600',
    buttonHover: 'hover:bg-amber-200/70 text-amber-800',
  },
  emerald: {
    container: 'border-emerald-300 bg-emerald-50/95 text-emerald-950',
    iconColor: 'text-emerald-600',
    buttonHover: 'hover:bg-emerald-200/70 text-emerald-800',
  },
  crimson: {
    container: 'border-red-300 bg-red-50/95 text-red-950',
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

export interface TopStatusBarProps {
  onOpenMobileNav?: () => void;
  mobileNavOpen?: boolean;
}

/**
 * Minimalist glassmorphic Moveon. top navigation bar with brand mark,
 * center pill tabs ("Control Tower" active in white), telemetry governance
 * indicator, notification bell popover, and "Anna Torres / Admin" profile.
 */
export function TopStatusBar({
  onOpenMobileNav,
  mobileNavOpen = false,
}: TopStatusBarProps = {}) {
  const navigate = useNavigate();
  const { mode, setMode, toast, dismissToast, activeShipmentId, qaQueue, shipments } =
    useAppState();
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const tooltipContainerRef = useRef<HTMLDivElement>(null);
  const alertsContainerRef = useRef<HTMLDivElement>(null);
  const tooltipId = useId();

  useEffect(() => {
    if (!tooltipOpen && !alertsOpen) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (
        tooltipOpen &&
        tooltipContainerRef.current &&
        !tooltipContainerRef.current.contains(event.target as Node)
      ) {
        setTooltipOpen(false);
      }
      if (
        alertsOpen &&
        alertsContainerRef.current &&
        !alertsContainerRef.current.contains(event.target as Node)
      ) {
        setAlertsOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    return () => window.removeEventListener('pointerdown', handlePointerDown);
  }, [tooltipOpen, alertsOpen]);

  const isLive = mode === 'LIVE';
  const pendingQuarantineCount = qaQueue.filter(
    (item) =>
      item.lane === 'MANDATORY_QUARANTINE_HOLD' && item.status === 'PENDING_QA',
  ).length;

  const activeAlerts = shipments.filter(
    (s) => s.status === 'WARNING' || s.status === 'LOCKED' || s.tamperAlert,
  );

  const navTabs = [
    {
      to: '/',
      label: 'Control Tower',
      end: true,
      icon: LayoutGrid,
    },
    {
      to: '/pre-dispatch',
      label: 'Pre-Dispatch',
      end: false,
      icon: ShieldPlus,
    },
    {
      to: `/shipments/${activeShipmentId}`,
      label: 'Simulator',
      end: false,
      icon: Activity,
    },
    {
      to: '/qa-audit',
      label: 'QA Audit',
      end: false,
      icon: ClipboardCheck,
      badgeCount: pendingQuarantineCount,
    },
    {
      to: '/analytics',
      label: 'Economics',
      end: false,
      icon: BarChart3,
    },
  ];

  const handlePillKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape') {
      setTooltipOpen(false);
    }
  };

  const toastStyles = toast ? TOAST_TONE_STYLES[toast.tone] : null;

  return (
    <>
      <header className="shrink-0 px-4 sm:px-7 pt-4 pb-2 flex items-center justify-between gap-2 xl:gap-3 z-30">
        {/* Left: Brand Logo "Moveon." */}
        <div className="flex items-center gap-2.5 shrink-0">
          {onOpenMobileNav ? (
            <button
              type="button"
              aria-label="Open navigation menu"
              aria-expanded={mobileNavOpen}
              onClick={onOpenMobileNav}
              className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/75 backdrop-blur-md border border-white/90 text-slate-700 shadow-xs hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              <Menu className="h-4.5 w-4.5" aria-hidden="true" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => navigate('/')}
            className="flex items-center gap-2.5 text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded-xl shrink-0"
          >
            <span
              aria-hidden="true"
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#181A1F] text-[#96F2D7] shadow-xs transition-transform group-hover:scale-105"
            >
              <LayoutGrid className="h-4 w-4" />
            </span>
            <span className="text-[22px] xl:text-[24px] font-extrabold tracking-tight text-slate-900 leading-none">
              Moveon<span className="text-indigo-500">.</span>
            </span>
            <span className="hidden 2xl:inline-flex items-center gap-1.5 rounded-full bg-white/70 border border-white/90 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500 shadow-2xs whitespace-nowrap">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Prototype / Model (Optional)
            </span>
          </button>
        </div>

        {/* Center: Pill Tab Buttons with Icons */}
        <nav
          aria-label="Primary navigation"
          className="hidden lg:flex shrink-0 items-center gap-0.5 xl:gap-1 rounded-full bg-white/55 backdrop-blur-xl border border-white/90 p-1 xl:p-1.5 shadow-[0_10px_30px_-14px_rgba(15,23,42,0.12)]"
        >
          {navTabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <NavLink
                key={tab.label}
                to={tab.to}
                end={tab.end}
                className={({ isActive }) =>
                  cn(
                    'inline-flex shrink-0 items-center gap-1.5 2xl:gap-2 rounded-full px-2.5 xl:px-3.5 2xl:px-4 py-1.5 2xl:py-2 text-[11.5px] xl:text-[12px] 2xl:text-[12.5px] font-semibold transition-all duration-200 whitespace-nowrap',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400',
                    isActive
                      ? 'bg-white text-slate-900 shadow-[0_6px_16px_-6px_rgba(15,23,42,0.16)]'
                      : 'text-slate-500 hover:text-slate-800 hover:bg-white/45',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={cn(
                        'h-3.5 w-3.5 shrink-0 transition-colors',
                        isActive ? 'text-slate-900' : 'text-slate-400',
                      )}
                      strokeWidth={isActive ? 2.2 : 1.75}
                      aria-hidden="true"
                    />
                    <span>{tab.label}</span>
                    {typeof tab.badgeCount === 'number' && tab.badgeCount > 0 && (
                      <span
                        aria-label={`${tab.badgeCount} pending quarantine items`}
                        className="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-amber-100 px-1.5 text-[10px] font-mono font-bold text-amber-700 tabular-telemetry"
                      >
                        {tab.badgeCount}
                      </span>
                    )}
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>

        {/* Right: Telemetry Mode + Frozen Model Info + Notification Bell + Anna Torres */}
        <div className="flex items-center gap-1.5 xl:gap-2 shrink-0">
          {/* Governance Tooltip Pill */}
          <div
            ref={tooltipContainerRef}
            className="relative hidden sm:block"
            onMouseEnter={() => setTooltipOpen(true)}
            onMouseLeave={() => setTooltipOpen(false)}
          >
            <button
              type="button"
              aria-label="Physics ODE + Static ML v1.0 (Frozen)"
              aria-expanded={tooltipOpen}
              aria-describedby={tooltipOpen ? tooltipId : undefined}
              onClick={() => setTooltipOpen((prev) => !prev)}
              onFocus={() => setTooltipOpen(true)}
              onBlur={() => setTooltipOpen(false)}
              onKeyDown={handlePillKeyDown}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-white/65 backdrop-blur-md border border-white/90 px-2.5 2xl:px-3 text-[11px] font-medium text-slate-600 shadow-2xs transition-all hover:bg-white hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 whitespace-nowrap"
            >
              <Lock className="h-3.5 w-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
              <span className="hidden 2xl:inline">ODE v1</span>
            </button>

            {tooltipOpen && (
              <div
                id={tooltipId}
                role="tooltip"
                className="absolute right-0 top-full pt-2 w-80 sm:w-96 z-50"
              >
                <div className="rounded-2xl border border-slate-800 bg-[#151B28] p-3.5 text-xs leading-relaxed text-slate-100 shadow-xl animate-toast-in">
                  {EU_GMP_ANNEX_22_TOOLTIP}
                </div>
              </div>
            )}
          </div>

          {/* Compact LIVE / REPLAY Pill */}
          <div
            role="group"
            aria-label="Telemetry mode"
            className="hidden md:inline-flex items-center gap-1 rounded-full bg-white/65 backdrop-blur-md border border-white/90 p-0.5 shadow-2xs"
          >
            <span className="sr-only">
              {isLive ? 'LIVE TELEMETRY' : 'REPLAY SNAPSHOT'}
            </span>
            <button
              type="button"
              aria-pressed={isLive}
              onClick={() => setMode('LIVE')}
              className={cn(
                'rounded-full px-2.5 py-1 text-[10px] font-mono font-semibold tracking-wide transition-all duration-200',
                isLive
                  ? 'bg-emerald-500 text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-900',
              )}
            >
              LIVE
            </button>
            <button
              type="button"
              aria-pressed={!isLive}
              onClick={() => setMode('REPLAY')}
              className={cn(
                'rounded-full px-2.5 py-1 text-[10px] font-mono font-semibold tracking-wide transition-all duration-200',
                !isLive
                  ? 'bg-amber-500 text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-900',
              )}
            >
              REPLAY
            </button>
          </div>

          {/* Notification Bell */}
          <div ref={alertsContainerRef} className="relative">
            <button
              type="button"
              aria-label="Notifications"
              aria-expanded={alertsOpen}
              onClick={() => setAlertsOpen((prev) => !prev)}
              className="relative inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/75 backdrop-blur-md border border-white/90 text-slate-700 shadow-xs transition-all hover:bg-white hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              <Bell className="h-4 w-4" strokeWidth={1.85} aria-hidden="true" />
              {activeAlerts.length > 0 && (
                <span className="absolute top-2.5 right-2.5 flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500 ring-2 ring-white" />
                </span>
              )}
            </button>

            {alertsOpen && (
              <div className="absolute right-0 top-full mt-2 w-80 rounded-2xl bg-white/95 backdrop-blur-xl border border-white shadow-[0_20px_50px_-15px_rgba(15,23,42,0.2)] p-3 z-50 animate-toast-in">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
                  <span className="text-xs font-bold text-slate-900">
                    Cold-Chain Alerts ({activeAlerts.length})
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">
                    {isLive ? 'LIVE TELEMETRY' : 'REPLAY SNAPSHOT'}
                  </span>
                </div>
                {activeAlerts.length === 0 ? (
                  <p className="py-4 text-center text-xs text-slate-500">
                    All biologic corridors within 2–8°C envelope.
                  </p>
                ) : (
                  <ul className="space-y-1.5 max-h-60 overflow-y-auto">
                    {activeAlerts.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setAlertsOpen(false);
                            navigate(`/shipments/${item.id}`);
                          }}
                          className="w-full text-left rounded-xl p-2 hover:bg-slate-50 transition-colors flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {item.id} · {item.biologicName}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">
                              {item.origin} → {item.destination}
                            </p>
                          </div>
                          <span
                            className={cn(
                              'rounded-full px-2 py-0.5 text-[10px] font-bold shrink-0',
                              item.status === 'LOCKED'
                                ? 'bg-rose-50 text-rose-600'
                                : 'bg-amber-50 text-amber-600',
                            )}
                          >
                            {item.coreTempC.toFixed(1)}°C
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* User Avatar: Anna Torres / Admin */}
          <div className="flex items-center gap-2 rounded-full bg-white/75 backdrop-blur-md border border-white/90 py-1 pl-1 pr-1 xl:pl-1.5 xl:pr-3.5 shadow-xs">
            <div className="relative h-8 w-8 rounded-full bg-gradient-to-br from-indigo-500 via-sky-500 to-emerald-400 flex items-center justify-center text-xs font-bold text-white shadow-inner shrink-0">
              AT
              <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
            </div>
            <div className="hidden xl:block leading-tight">
              <p className="text-[12.5px] font-bold text-slate-900 leading-none">
                Anna Torres
              </p>
              <p className="mt-0.5 text-[10.5px] font-medium text-slate-400 leading-none">
                Admin
              </p>
            </div>
          </div>
        </div>
      </header>

      {toast && toastStyles && (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            'fixed bottom-5 right-5 z-50 flex items-center gap-3 rounded-2xl border px-4 py-2.5 text-xs font-medium shadow-xl max-w-md animate-toast-in backdrop-blur-md',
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
