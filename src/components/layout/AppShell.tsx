import { useEffect, useState, type ReactNode } from 'react';
import {
  Activity,
  BarChart3,
  ClipboardCheck,
  Flame,
  QrCode,
  ShieldCheck,
  ShieldPlus,
  X,
} from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAppState } from '../../context/AppStateContext';
import { cn } from '../../lib/cn';
import { TopStatusBar } from './TopStatusBar';

const SCIENTIFIC_HONESTY_TEXT =
  'Two-node enthalpy physics + live Open-Meteo meteorology • Baselines triangulated from published Indian audits (Murhekar et al. Bull WHO) • ML residuals locked pending 60-day shadow pilot.';

/** Props for {@link AppShell}. */
export interface AppShellProps {
  /** Optional custom content override; defaults to React Router `<Outlet />`. */
  children?: ReactNode;
}

/**
 * Persistent Clinical Mission-Control application shell with dark `bg-slate-950`
 * left sidebar navigation, top telemetry status bar, scrollable `bg-slate-50`
 * workspace canvas, and pinned Scientific Honesty Strip footer.
 */
export function AppShell({ children }: AppShellProps) {
  const { activeShipmentId, qaQueue } = useAppState();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    if (!mobileNavOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileNavOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileNavOpen]);

  const pendingQuarantineCount = qaQueue.filter(
    (item) =>
      item.lane === 'MANDATORY_QUARANTINE_HOLD' && item.status === 'PENDING_QA',
  ).length;

  const navItems = [
    {
      to: '/',
      label: 'Live Control Tower',
      end: true,
      icon: Activity,
    },
    {
      to: '/pre-dispatch',
      label: 'T-24h Pre-Dispatch Gate',
      end: false,
      icon: ShieldPlus,
    },
    {
      to: `/shipments/${activeShipmentId}`,
      label: 'Red-Team Simulator',
      end: false,
      icon: Flame,
    },
    {
      to: '/qa-audit',
      label: 'QA & GxP Audit Trail',
      end: false,
      icon: ClipboardCheck,
      badgeCount: pendingQuarantineCount,
    },
    {
      to: '/analytics',
      label: 'Unit Economics & ROI',
      end: false,
      icon: BarChart3,
      tag: 'ROI',
    },
  ];

  const renderNavLinks = (closeOnSelect: boolean) => (
    <nav
      aria-label="Primary navigation"
      className="p-3 space-y-1 overflow-y-auto"
    >
      {navItems.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.label}
            to={item.to}
            end={item.end}
            onClick={() => {
              if (closeOnSelect) {
                setMobileNavOpen(false);
              }
            }}
            className={({ isActive }) =>
              cn(
                'group flex items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-[13px] font-medium transition-all duration-200',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0F17]',
                isActive
                  ? 'bg-white/[0.11] text-white shadow-xs border-l-2 border-emerald-500 ring-1 ring-white/10'
                  : 'text-slate-400 border-l-2 border-transparent hover:bg-white/[0.05] hover:text-slate-100',
              )
            }
          >
            {({ isActive }) => (
              <>
                <span className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={cn(
                      'flex h-7 w-7 items-center justify-center rounded-lg transition-colors shrink-0',
                      isActive
                        ? 'bg-orange-500/20 text-orange-400'
                        : 'bg-white/[0.03] text-slate-400 group-hover:text-slate-200',
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <span className="truncate">{item.label}</span>
                </span>

                {typeof item.badgeCount === 'number' &&
                  item.badgeCount > 0 && (
                    <span
                      aria-label={`${item.badgeCount} pending quarantine items`}
                      className="inline-flex items-center justify-center rounded-full bg-amber-500/20 border border-amber-400/35 px-2 py-0.5 text-[10.5px] font-mono font-semibold text-amber-300 tabular-telemetry shrink-0"
                    >
                      {item.badgeCount}
                    </span>
                  )}

                {item.tag && (
                  <span className="inline-flex items-center rounded-md bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-mono font-semibold tracking-wider text-slate-300 shrink-0">
                    {item.tag}
                  </span>
                )}
              </>
            )}
          </NavLink>
        );
      })}
    </nav>
  );

  return (
    <div className="h-screen flex overflow-hidden bg-[#F4F6F9] text-slate-900">
      <aside className="hidden md:flex w-60 shrink-0 bg-[#0B0F17] text-slate-100 border-r border-slate-800/70 flex-col justify-between">
        <div className="flex flex-col min-h-0">
          <div className="px-4 py-5 border-b border-white/[0.07] flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-emerald-500/20 via-emerald-500/10 to-orange-500/20 border border-white/10 flex items-center justify-center shrink-0 shadow-inner">
              <ShieldCheck
                className="h-5 w-5 text-emerald-400"
                aria-hidden="true"
              />
            </div>
            <div className="min-w-0">
              <p className="text-[13.5px] font-bold tracking-tight text-white truncate">
                TX-BPH-02 BioShield East
              </p>
              <p className="text-[10.5px] font-medium text-slate-400 truncate">
                Eastern India Cold Chain
              </p>
            </div>
          </div>

          {renderNavLinks(false)}
        </div>

        <div className="border-t border-white/[0.07]">
          <NavLink
            to="/verify"
            className={({ isActive }) =>
              cn(
                'mx-3 mt-3 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[12px] font-semibold transition-colors',
                isActive
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] hover:text-white',
              )
            }
          >
            <span className="flex items-center gap-2">
              <QrCode className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              <span>Public Batch Verify</span>
            </span>
            <span className="text-[10px] font-mono text-slate-400">/verify</span>
          </NavLink>
          <div className="px-4 py-3.5 flex items-center justify-between text-[10.5px] font-mono text-slate-500 tabular-telemetry">
            <span>ANNEX 16 / ALCOA+</span>
            <span className="inline-flex items-center gap-1.5 text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              READY
            </span>
          </div>
        </div>
      </aside>

      {mobileNavOpen ? (
        <div
          className="fixed inset-0 z-50 flex md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 flex w-64 max-w-[80vw] flex-col justify-between bg-[#0B0F17] text-slate-100 border-r border-slate-800/70 shadow-2xl">
            <div className="flex flex-col min-h-0">
              <div className="px-4 py-4 border-b border-white/[0.07] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-8 w-8 rounded-xl bg-gradient-to-br from-emerald-500/20 via-emerald-500/10 to-orange-500/20 border border-white/10 flex items-center justify-center shrink-0">
                    <ShieldCheck
                      className="h-4 w-4 text-emerald-400"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="text-[13px] font-bold tracking-tight text-white truncate">
                    TX-BPH-02 BioShield
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close navigation menu"
                  onClick={() => setMobileNavOpen(false)}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              {renderNavLinks(true)}
            </div>
            <div className="px-4 py-3.5 border-t border-white/[0.07] flex items-center justify-between text-[10.5px] font-mono text-slate-500 tabular-telemetry">
              <span>ANNEX 16 / ALCOA+</span>
              <span className="inline-flex items-center gap-1.5 text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                READY
              </span>
            </div>
          </aside>
        </div>
      ) : null}

      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <TopStatusBar
          onOpenMobileNav={() => setMobileNavOpen(true)}
          mobileNavOpen={mobileNavOpen}
        />

        <main className="flex-1 overflow-y-auto overflow-x-hidden p-5 lg:p-6">
          {children ?? <Outlet />}
        </main>

        <footer className="shrink-0 border-t border-slate-200/70 bg-white/80 backdrop-blur-xs px-5 py-2 text-[11px] text-slate-500">
          <p className="leading-snug" title={SCIENTIFIC_HONESTY_TEXT}>
            {SCIENTIFIC_HONESTY_TEXT}
          </p>
        </footer>
      </div>
    </div>
  );
}
