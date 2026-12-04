import { useCallback, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  IndianRupee,
  ShieldAlert,
  ShieldPlus,
  Thermometer,
  Truck,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { ShipmentStatus, ShipmentSummary } from '../api/types';
import { CorridorMap } from '../components/map/CorridorMap';
import { useAppState } from '../context/AppStateContext';
import { cn } from '../lib/cn';

type ShipmentFilterKey = 'ALL' | 'LOCKED' | 'AT_RISK' | 'SAFE';

interface FilterOption {
  key: ShipmentFilterKey;
  label: string;
}

const FILTER_OPTIONS: readonly FilterOption[] = [
  { key: 'ALL', label: 'All' },
  { key: 'LOCKED', label: 'Locked' },
  { key: 'AT_RISK', label: 'At-Risk' },
  { key: 'SAFE', label: 'Safe' },
];

const STATUS_BADGE_STYLES: Record<
  ShipmentStatus,
  { pill: string; bar: string; rtaBadge: string; label: string }
> = {
  SAFE: {
    pill: 'border-emerald-200 bg-emerald-50 text-[#059669]',
    bar: 'bg-[#059669]',
    rtaBadge: 'border-emerald-200/80 bg-emerald-50/70 text-emerald-800',
    label: 'SAFE',
  },
  WARNING: {
    pill: 'border-amber-200 bg-amber-50 text-[#D97706]',
    bar: 'bg-[#D97706]',
    rtaBadge: 'border-amber-200 bg-amber-50 text-amber-900',
    label: 'WARNING',
  },
  LOCKED: {
    pill: 'border-red-200 bg-red-50 text-[#DC2626]',
    bar: 'bg-[#DC2626]',
    rtaBadge: 'border-red-200 bg-red-50 text-[#DC2626]',
    label: 'LOCKED',
  },
};

function matchesFilter(
  shipment: ShipmentSummary,
  filter: ShipmentFilterKey,
): boolean {
  switch (filter) {
    case 'LOCKED':
      return (
        shipment.status === 'LOCKED' ||
        shipment.freezeLocked ||
        shipment.tamperAlert
      );
    case 'AT_RISK':
      return shipment.status === 'WARNING';
    case 'SAFE':
      return shipment.status === 'SAFE';
    case 'ALL':
    default:
      return true;
  }
}

function getTorBarClass(shipment: ShipmentSummary): string {
  if (shipment.status === 'LOCKED' || shipment.freezeLocked) {
    return 'bg-[#DC2626]';
  }
  if (shipment.status === 'WARNING' || shipment.torRemainingPct < 75) {
    return 'bg-[#D97706]';
  }
  return 'bg-[#059669]';
}

/**
 * Primary Live Control Tower workspace (`/`) providing a 5-second overview
 * across 4 KPI telemetry cards, the Eastern India Mapbox corridor map (~68%),
 * and the interactive Live Shipment Feed (~32%).
 */
export function ControlTowerPage() {
  const navigate = useNavigate();
  const {
    mode,
    shipments,
    kpis,
    activeShipmentId,
    setActiveShipmentId,
    isLoading,
  } = useAppState();
  const [statusFilter, setStatusFilter] = useState<ShipmentFilterKey>('ALL');
  const [showOnboarding, setShowOnboarding] = useState(true);

  const handleSelectShipment = useCallback(
    (shipmentId: string) => {
      setActiveShipmentId(shipmentId);
      navigate(`/shipments/${shipmentId}`);
    },
    [navigate, setActiveShipmentId],
  );

  const filterCounts = useMemo<Record<ShipmentFilterKey, number>>(
    () => ({
      ALL: shipments.length,
      LOCKED: shipments.filter((item) => matchesFilter(item, 'LOCKED')).length,
      AT_RISK: shipments.filter((item) => matchesFilter(item, 'AT_RISK')).length,
      SAFE: shipments.filter((item) => matchesFilter(item, 'SAFE')).length,
    }),
    [shipments],
  );

  const filteredShipments = useMemo(
    () => shipments.filter((item) => matchesFilter(item, statusFilter)),
    [shipments, statusFilter],
  );

  const stackedCounts = useMemo(() => {
    const locked = shipments.filter(
      (s) => s.status === 'LOCKED' || s.freezeLocked,
    ).length;
    const atRisk = shipments.filter(
      (s) => s.status === 'WARNING' && !s.freezeLocked,
    ).length;
    const safe = Math.max(0, shipments.length - locked - atRisk);
    return { safe, atRisk, locked };
  }, [shipments]);

  return (
    <div className="space-y-4">
      <h1 className="sr-only">Live Control Tower</h1>

      {/* First-Time User Quick-Start Strip */}
      {showOnboarding && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white/95 px-4 py-2.5 text-xs text-slate-700 shadow-2xs animate-rise">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full bg-orange-50 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wider text-orange-600">
              Quick Guide
            </span>
            <span className="font-medium text-slate-700">
              Click any truck on the map or a shipment card on the right to inspect live cold-chain safety, or check a new dispatch first.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/pre-dispatch')}
              className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-800 transition-colors hover:bg-slate-200"
            >
              Try Pre-Dispatch Check →
            </button>
            <button
              type="button"
              onClick={() => setShowOnboarding(false)}
              className="rounded-lg px-2 py-1 text-[11px] font-medium text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Top 4 Minimalist KPI Cards with Micro-Infographics */}
      <section
        aria-label="Network KPI overview"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5"
      >
        <article className="surface-card-interactive animate-rise stagger-1 px-4 py-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              Active Shipments
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-slate-100 text-slate-600 shrink-0">
              <Truck className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 tabular-telemetry">
            {kpis.activeShipments}
          </p>
          <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-100 gap-0.5">
            <div
              className="h-full rounded-full bg-[#059669]"
              style={{
                width: `${(stackedCounts.safe / Math.max(1, shipments.length)) * 100}%`,
              }}
              title={`${stackedCounts.safe} Safe`}
            />
            <div
              className="h-full rounded-full bg-[#D97706]"
              style={{
                width: `${(stackedCounts.atRisk / Math.max(1, shipments.length)) * 100}%`,
              }}
              title={`${stackedCounts.atRisk} At-Risk`}
            />
            <div
              className="h-full rounded-full bg-[#DC2626]"
              style={{
                width: `${(stackedCounts.locked / Math.max(1, shipments.length)) * 100}%`,
              }}
              title={`${stackedCounts.locked} Locked`}
            />
          </div>
          <p className="mt-1 text-[10.5px] text-slate-400 truncate">
            {stackedCounts.safe} Safe · {stackedCounts.atRisk} At-Risk · {stackedCounts.locked} Locked
          </p>
        </article>

        <article className="surface-card-interactive animate-rise stagger-2 px-4 py-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              At-Risk (RTA &lt; RTT)
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-amber-50 text-[#D97706] shrink-0">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-[#D97706] tabular-telemetry">
            {kpis.atRiskCount}
          </p>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-amber-100/70">
            <div
              className="h-full rounded-full bg-[#D97706] transition-all duration-500"
              style={{
                width: `${Math.min(100, (kpis.atRiskCount / Math.max(1, shipments.length)) * 100)}%`,
              }}
            />
          </div>
          <p className="mt-1 text-[10.5px] text-slate-400 truncate">
            Cooling ends before trip arrival
          </p>
        </article>

        <article className="surface-card-interactive animate-rise stagger-3 px-4 py-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              Active Freeze / Tamper Locks
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-red-50 text-[#DC2626] shrink-0">
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-[#DC2626] tabular-telemetry">
            {kpis.freezeTamperCount}
          </p>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-red-100/70">
            <div
              className="h-full rounded-full bg-[#DC2626] transition-all duration-500"
              style={{
                width: `${Math.min(100, (kpis.freezeTamperCount / Math.max(1, shipments.length)) * 100)}%`,
              }}
            />
          </div>
          <p className="mt-1 text-[10.5px] text-slate-400 truncate">
            Requires human QA hold
          </p>
        </article>

        <article className="surface-card-interactive animate-rise stagger-4 px-4 py-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              Modeled Loss Prevented (₹)
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-emerald-50 text-[#059669] shrink-0">
              <IndianRupee className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-[#059669] tabular-telemetry">
            {kpis.modeledLossPreventedLabel}
          </p>
          <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full bg-[#059669] rounded-l-full transition-all duration-300"
              style={{ width: `${Math.round(kpis.residualPct ?? 28)}%` }}
              title="Residual Loss Share"
            />
            <div
              className="h-full bg-emerald-200/75 rounded-r-full transition-all duration-300"
              style={{ width: `${Math.round(kpis.savedPct ?? 72)}%` }}
              title="Exposure Prevented vs Black-Box ML"
            />
          </div>
          <p
            className="mt-1 text-[10.5px] text-emerald-700/80 truncate"
            title={kpis.residualVsBlackBoxLabel}
          >
            {kpis.residualVsBlackBoxLabel}
          </p>
        </article>
      </section>

      {/* Main Split: 68% Corridor Map + 32% Minimalist Live Shipment Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-8 surface-card animate-rise stagger-2 overflow-hidden h-[460px] lg:h-[calc(100vh-17.5rem)]">
          <CorridorMap
            shipments={shipments}
            mode={mode}
            selectedShipmentId={activeShipmentId}
            onSelectShipment={handleSelectShipment}
            className="min-h-[420px] border-0 rounded-none shadow-none"
          />
        </div>

        <section
          aria-label="Live Shipment Feed"
          className="lg:col-span-4 flex flex-col surface-card animate-rise stagger-3 overflow-hidden min-h-[420px] lg:h-[calc(100vh-17.5rem)]"
        >
          <div className="shrink-0 border-b border-slate-100 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-orange-50 text-orange-600 shrink-0">
                  <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <h2 className="text-sm font-bold tracking-tight text-slate-900 truncate">
                  Live Shipment Feed
                </h2>
              </div>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-mono font-semibold text-slate-600 tabular-telemetry shrink-0">
                {filteredShipments.length} / {shipments.length}
              </span>
            </div>

            <button
              type="button"
              onClick={() => navigate('/pre-dispatch')}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B0F17] px-3.5 py-2.5 text-xs font-semibold text-white shadow-xs transition-all duration-200 hover:bg-slate-800 hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 focus-visible:ring-offset-2"
            >
              <ShieldPlus
                className="h-3.5 w-3.5 text-orange-400 shrink-0"
                aria-hidden="true"
              />
              <span>+ New Pre-Dispatch Check</span>
            </button>

            <div
              role="group"
              aria-label="Filter shipments by risk status"
              className="grid grid-cols-4 gap-1 rounded-xl bg-slate-100/90 p-1"
            >
              {FILTER_OPTIONS.map((option) => {
                const active = statusFilter === option.key;
                return (
                  <button
                    key={option.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStatusFilter(option.key)}
                    className={cn(
                      'inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition-all duration-200',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400',
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-900',
                    )}
                  >
                    <span>{option.label}</span>
                    <span
                      className={cn(
                        'font-mono text-[10px] tabular-telemetry',
                        active ? 'text-orange-600' : 'text-slate-400',
                      )}
                    >
                      {filterCounts[option.key]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2.5 bg-slate-50/40">
            {isLoading && shipments.length === 0 ? (
              <div className="space-y-2.5" aria-busy="true">
                {[0, 1, 2].map((skeletonKey) => (
                  <div
                    key={skeletonKey}
                    className="h-24 rounded-xl border border-slate-200/70 bg-white animate-pulse"
                  />
                ))}
              </div>
            ) : filteredShipments.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white/70 p-4 text-center text-xs text-slate-500">
                No shipments match the selected filter.
              </div>
            ) : (
              filteredShipments.map((shipment) => {
                const statusStyle = STATUS_BADGE_STYLES[shipment.status];
                const isSelected = shipment.id === activeShipmentId;
                const clampedTor = Math.max(
                  0,
                  Math.min(100, shipment.torRemainingPct),
                );
                const isFreezeTemp =
                  shipment.freezeLocked || shipment.coreTempC < 2;

                return (
                  <button
                    key={shipment.id}
                    type="button"
                    onClick={() => handleSelectShipment(shipment.id)}
                    className={cn(
                      'group w-full text-left rounded-xl border p-3.5 transition-all duration-200 space-y-2.5 bg-white',
                      'hover:shadow-md hover:border-slate-300/90 hover:-translate-y-0.5',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 focus-visible:ring-offset-1',
                      isSelected
                        ? 'border-slate-900/80 ring-1 ring-slate-900/10 shadow-sm'
                        : 'border-slate-200/80 shadow-2xs',
                    )}
                  >
                    {/* Primary Glanceable Row: Biologic + Status Pill */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13.5px] font-bold tracking-tight text-slate-900 truncate">
                            {shipment.biologicName}
                          </span>
                          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600 shrink-0">
                            {shipment.corridorId}
                          </span>
                        </div>
                        <p
                          className="mt-0.5 text-xs text-slate-500 truncate"
                          title={`${shipment.origin} → ${shipment.destination}`}
                        >
                          {shipment.origin} → {shipment.destination}
                        </p>
                      </div>
                      <span
                        className={cn(
                          'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-mono font-semibold tracking-wide shrink-0',
                          statusStyle.pill,
                        )}
                      >
                        {statusStyle.label}
                      </span>
                    </div>

                    {/* Secondary Row: Compact RTA/RTT + Core Temp */}
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold tabular-telemetry',
                          statusStyle.rtaBadge,
                        )}
                      >
                        <span className="text-[10px] uppercase tracking-wide opacity-75">
                          RTA/RTT
                        </span>
                        <span>
                          {shipment.rtaHours.toFixed(1)}h /{' '}
                          {shipment.rttHours.toFixed(1)}h
                        </span>
                      </span>

                      <span
                        className={cn(
                          'inline-flex items-center gap-1 text-xs font-semibold tabular-telemetry',
                          isFreezeTemp ? 'text-[#DC2626]' : 'text-slate-800',
                        )}
                      >
                        <Thermometer
                          className={cn(
                            'h-3.5 w-3.5 shrink-0',
                            isFreezeTemp ? 'text-[#DC2626]' : 'text-slate-400',
                          )}
                          aria-hidden="true"
                        />
                        <span>{shipment.coreTempC.toFixed(2)}°C</span>
                      </span>
                    </div>

                    {/* Slim Progress & Progressive Metadata Footer */}
                    <div className="space-y-1.5">
                      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={cn(
                            'relative h-full rounded-full transition-all duration-500 ease-out',
                            getTorBarClass(shipment),
                            shipment.status === 'SAFE' && 'progress-sheen',
                          )}
                          style={{ width: `${clampedTor}%` }}
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-400 transition-opacity duration-200 group-hover:text-slate-600">
                        <span className="inline-flex items-center gap-1 font-mono truncate">
                          <span>{shipment.id}</span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{shipment.lotId}</span>
                        </span>
                        <span className="font-semibold text-slate-600 tabular-telemetry shrink-0">
                          {shipment.torRemainingPct}% TOR
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
