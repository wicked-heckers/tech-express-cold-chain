import { useEffect, useState, type ReactNode } from 'react';
import {
  Activity,
  BarChart3,
  ClipboardCheck,
  LayoutGrid,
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
 * Full-screen Moveon. glassmorphic application shell featuring the top pill
 * navigation bar, responsive mobile drawer, light gray-blue canvas, and
 * subtle compliance footer.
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

  return (
    <div className="min-h-screen flex flex-col bg-transparent text-slate-900">
      <TopStatusBar
        onOpenMobileNav={() => setMobileNavOpen(true)}
        mobileNavOpen={mobileNavOpen}
      />

      {mobileNavOpen ? (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
        >
          <div
            className="fixed inset-0 bg-slate-900/35 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[82vw] flex-col justify-between bg-white/95 backdrop-blur-xl text-slate-900 border-r border-white shadow-2xl">
            <div className="flex flex-col min-h-0">
              <div className="px-5 py-4 border-b border-slate-200/70 flex items-center justify-between gap-2">
                <span className="text-xl font-extrabold tracking-tight text-slate-900">
                  Moveon<span className="text-indigo-500">.</span>
                </span>
                <button
                  type="button"
                  aria-label="Close navigation menu"
                  onClick={() => setMobileNavOpen(false)}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <nav aria-label="Mobile primary navigation" className="p-3 space-y-1 overflow-y-auto">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.label}
                      to={item.to}
                      end={item.end}
                      onClick={() => setMobileNavOpen(false)}
                      className={({ isActive }) =>
                        cn(
                          'flex items-center justify-between gap-2.5 rounded-2xl px-3.5 py-2.5 text-[13px] font-semibold transition-all',
                          isActive
                            ? 'bg-slate-900 text-white shadow-sm'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
                        )
                      }
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{item.label}</span>
                      </span>
                      {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                        <span className="inline-flex items-center justify-center rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-mono font-bold text-amber-700">
                          {item.badgeCount}
                        </span>
                      )}
                    </NavLink>
                  );
                })}
              </nav>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200/70 flex items-center justify-between text-[10.5px] font-mono text-slate-500">
              <span>ANNEX 16 / ALCOA+</span>
              <span className="inline-flex items-center gap-1.5 text-emerald-600 font-semibold">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                READY
              </span>
            </div>
          </aside>
        </div>
      ) : null}

      <main className="flex-1 w-full max-w-[1620px] mx-auto px-4 sm:px-7 py-2.5 overflow-x-hidden">
        {children ?? <Outlet />}
      </main>

      <footer className="shrink-0 px-4 sm:px-7 py-2 text-[10.5px] text-slate-500/90 flex flex-wrap items-center justify-between gap-2 max-w-[1620px] w-full mx-auto">
        <p className="leading-snug" title={SCIENTIFIC_HONESTY_TEXT}>
          {SCIENTIFIC_HONESTY_TEXT}
        </p>
        <span className="font-mono text-[10px] text-slate-400">
          ANNEX 22 FROZEN ENGINE · 2–8°C GUARD
        </span>
      </footer>
    </div>
  );
}
