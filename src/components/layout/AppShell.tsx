import type { ReactNode } from 'react';
import {
  Activity,
  BarChart3,
  ClipboardCheck,
  Flame,
  ShieldCheck,
  ShieldPlus,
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

  return (
    <div className="h-screen flex overflow-hidden bg-slate-50 text-slate-900">
      <aside className="w-64 shrink-0 bg-slate-950 text-slate-100 border-r border-slate-800 flex flex-col justify-between">
        <div className="flex flex-col min-h-0">
          <div className="px-4 py-4 border-b border-slate-800/90 flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <ShieldCheck
                className="h-5 w-5 text-emerald-400"
                aria-hidden="true"
              />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold tracking-tight text-white truncate">
                TX-BPH-02 BioShield East
              </p>
              <p className="text-[11px] font-mono text-slate-400 truncate">
                Eastern India Cold Chain
              </p>
            </div>
          </div>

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
                  className={({ isActive }) =>
                    cn(
                      'group flex items-center justify-between gap-2.5 rounded-r-md px-3 py-2.5 text-sm font-medium transition-colors',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950',
                      isActive
                        ? 'bg-slate-800/90 text-white border-l-2 border-emerald-500'
                        : 'text-slate-300 border-l-2 border-transparent hover:bg-slate-900 hover:text-white',
                    )
                  }
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-emerald-400"
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.label}</span>
                  </span>

                  {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                    <span
                      aria-label={`${item.badgeCount} pending quarantine items`}
                      className="inline-flex items-center justify-center rounded-full bg-amber-500/20 border border-amber-400/40 px-2 py-0.5 text-[11px] font-mono font-semibold text-amber-300 tabular-telemetry shrink-0"
                    >
                      {item.badgeCount}
                    </span>
                  )}

                  {item.tag && (
                    <span className="inline-flex items-center rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-mono font-semibold tracking-wider text-cyan-300 shrink-0">
                      {item.tag}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </nav>
        </div>

        <div className="px-4 py-3 border-t border-slate-800/90 flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-telemetry">
          <span>ANNEX 16 / ALCOA+</span>
          <span className="text-emerald-400">READY</span>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <TopStatusBar />

        <main className="flex-1 overflow-y-auto overflow-x-hidden clinical-grid p-6">
          {children ?? <Outlet />}
        </main>

        <footer className="shrink-0 border-t border-slate-200 bg-white/95 px-5 py-2 text-xs text-slate-600">
          <p className="leading-snug" title={SCIENTIFIC_HONESTY_TEXT}>
            {SCIENTIFIC_HONESTY_TEXT}
          </p>
        </footer>
      </div>
    </div>
  );
}
