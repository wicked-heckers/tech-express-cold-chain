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

  return (
    <div className="space-y-4">
      <h1 className="sr-only">Live Control Tower</h1>

      {/* Top 4 KPI Telemetry Cards */}
      <section
        aria-label="Network KPI overview"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
      >
        <article className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">
              Active Shipments
            </span>
            <Truck className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
          </div>
          <p className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900 tabular-telemetry">
            {kpis.activeShipments}
          </p>
          <p className="mt-0.5 text-[11px] font-mono text-slate-500 truncate">
            NH-16 · NH-19 · NH-12/27 Corridors
          </p>
        </article>

        <article className="rounded-xl border border-amber-200/90 bg-white px-4 py-3 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">
              At-Risk (RTA &lt; RTT)
            </span>
            <AlertTriangle
              className="h-4 w-4 text-[#D97706] shrink-0"
              aria-hidden="true"
            />
          </div>
          <p className="mt-1.5 text-2xl font-semibold tracking-tight text-[#D97706] tabular-telemetry">
            {kpis.atRiskCount}
          </p>
          <p className="mt-0.5 text-[11px] text-amber-800 truncate">
            Thermal holdover below transit horizon
          </p>
        </article>

        <article className="rounded-xl border border-red-200/90 bg-white px-4 py-3 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">
              Active Freeze / Tamper Locks
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[10px] font-mono font-semibold text-[#DC2626] shrink-0">
              <ShieldAlert className="h-3 w-3" aria-hidden="true" />
              ALERT
            </span>
          </div>
          <p className="mt-1.5 text-2xl font-semibold tracking-tight text-[#DC2626] tabular-telemetry">
            {kpis.freezeTamperCount}
          </p>
          <p className="mt-0.5 text-[11px] text-red-700 truncate">
            Mandatory quarantine &amp; QA hold active
          </p>
        </article>

        <article className="rounded-xl border border-emerald-200/90 bg-white px-4 py-3 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">
              Modeled Loss Prevented (₹)
            </span>
            <IndianRupee
              className="h-4 w-4 text-[#059669] shrink-0"
              aria-hidden="true"
            />
          </div>
          <p className="mt-1.5 text-2xl font-semibold tracking-tight text-[#059669] tabular-telemetry">
            {kpis.modeledLossPreventedLabel}
          </p>
          <p
            className="mt-0.5 text-[11px] font-medium text-[#059669] truncate"
            title={kpis.residualVsBlackBoxLabel}
          >
            {kpis.residualVsBlackBoxLabel}
          </p>
        </article>
      </section>

      {/* Main Split: 68% Corridor Map + 32% Live Shipment Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden min-h-[420px] lg:h-[calc(100vh-17.5rem)]">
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
          className="lg:col-span-4 flex flex-col rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden min-h-[420px] lg:h-[calc(100vh-17.5rem)]"
        >
          <div className="shrink-0 border-b border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Activity
                  className="h-4 w-4 text-emerald-700 shrink-0"
                  aria-hidden="true"
                />
                <h2 className="text-sm font-semibold text-slate-900 truncate">
                  Live Shipment Feed
                </h2>
              </div>
              <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-mono font-semibold text-slate-700 tabular-telemetry shrink-0">
                {filteredShipments.length} / {shipments.length}
              </span>
            </div>

            <button
              type="button"
              onClick={() => navigate('/pre-dispatch')}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-950 px-3 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2"
            >
              <ShieldPlus
                className="h-3.5 w-3.5 text-emerald-400 shrink-0"
                aria-hidden="true"
              />
              <span>+ New Pre-Dispatch Check</span>
            </button>

            <div
              role="group"
              aria-label="Filter shipments by risk status"
              className="flex flex-wrap items-center gap-1.5"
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
                      'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500',
                      active
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-100',
                    )}
                  >
                    <span>{option.label}</span>
                    <span
                      className={cn(
                        'font-mono text-[10px] tabular-telemetry',
                        active ? 'text-slate-300' : 'text-slate-500',
                      )}
                    >
                      {filterCounts[option.key]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
            {isLoading && shipments.length === 0 ? (
              <div className="space-y-2.5" aria-busy="true">
                {[0, 1, 2].map((skeletonKey) => (
                  <div
                    key={skeletonKey}
                    className="h-28 rounded-lg border border-slate-200 bg-slate-50 animate-pulse"
                  />
                ))}
              </div>
            ) : filteredShipments.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-4 text-center text-xs text-slate-600">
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
                      'w-full text-left rounded-lg border p-3 transition-colors space-y-2',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1',
                      isSelected
                        ? 'border-slate-900 bg-slate-50/90 ring-1 ring-slate-900/15'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold text-slate-950">
                            {shipment.id}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500 truncate">
                            {shipment.lotId}
                          </span>
                        </div>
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

                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {shipment.biologicName}
                        </span>
                        <span className="inline-flex items-center rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 shrink-0">
                          {shipment.corridorId}
                        </span>
                      </div>
                      <p
                        className="mt-0.5 text-xs text-slate-600 truncate"
                        title={`${shipment.origin} → ${shipment.destination}`}
                      >
                        {shipment.origin} → {shipment.destination}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-semibold tabular-telemetry',
                          statusStyle.rtaBadge,
                        )}
                      >
                        <span className="text-[10px] uppercase tracking-wide opacity-80">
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

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-500">TOR Remaining</span>
                        <span className="font-semibold text-slate-800 tabular-telemetry">
                          {shipment.torRemainingPct}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={cn(
                            'h-full rounded-full transition-all',
                            getTorBarClass(shipment),
                          )}
                          style={{ width: `${clampedTor}%` }}
                        />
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
