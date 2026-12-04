import { useCallback, useMemo, useState } from 'react';
import {
  CheckCircle2,
  MapPin,
  MessageSquare,
  Phone,
  ShieldCheck,
  Thermometer,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  EngineCoolingGauge,
  PreDispatchGateCard,
  TempOverTimeCard,
  ThermalStateCard,
} from '../components/dashboard/ColdChainGauges';
import { EasternIndiaMiniMap } from '../components/dashboard/EasternIndiaMiniMap';
import { HeroTruckShowcase } from '../components/dashboard/HeroTruckShowcase';
import { MiniCargoTruckIcon } from '../components/dashboard/MiniCargoTruckIcon';
import { useAppState } from '../context/AppStateContext';
import { cn } from '../lib/cn';

type OrderTabKey = 'ALL' | 'PENDING' | 'COMPLETED';

interface FleetTruckItem {
  id: string;
  cargo: string;
  weight: string;
  routeCode: string;
  routePath: string;
  progressText: string;
  progressPct: number;
  coreTempC: number;
  coolantLiters: number;
  rpm: number;
  driver: string;
  accent: 'emerald' | 'indigo' | 'amber' | 'rose';
  linkedShipmentId: string;
}

const FLEET_TRUCKS: readonly FleetTruckItem[] = [
  {
    id: '#A-BB84961',
    cargo: 'Medical',
    weight: '700kg',
    routeCode: '#NH-16-CAL',
    routePath: 'Bhubaneswar Hub → Cuttack Hospital',
    progressText: '4.26 mi / 2h 15 min / 12:45 PM',
    progressPct: 72,
    coreTempC: 2.4,
    coolantLiters: 70,
    rpm: 2850,
    driver: 'Suresh Patnaik',
    accent: 'emerald',
    linkedShipmentId: 'SHP-NH16-001',
  },
  {
    id: '#B-AC64131',
    cargo: 'Insulin',
    weight: '240kg',
    routeCode: '#NH-19-PAT',
    routePath: 'Kolkata Hub → Patna Pharma CFA',
    progressText: '8.40 mi / 3h 10 min / 02:15 PM',
    progressPct: 64,
    coreTempC: 3.1,
    coolantLiters: 68,
    rpm: 2640,
    driver: 'Rohan Banerjee',
    accent: 'indigo',
    linkedShipmentId: 'SHP-NH19-002',
  },
  {
    id: '#C-NH16402',
    cargo: 'Trastuzumab',
    weight: '480kg',
    routeCode: '#NH-16-BAL',
    routePath: 'Kolkata CFA → AHPGIC Cuttack',
    progressText: '6.15 mi / 1h 50 min / 01:30 PM',
    progressPct: 81,
    coreTempC: 4.8,
    coolantLiters: 64,
    rpm: 2980,
    driver: 'Anirban Sen',
    accent: 'amber',
    linkedShipmentId: 'SHP-NH16-001',
  },
  {
    id: '#D-NH12889',
    cargo: 'Rituximab',
    weight: '510kg',
    routeCode: '#NH-12-SLG',
    routePath: 'Kolkata CFA → Siliguri Pharma CFA',
    progressText: '11.2 mi / 4h 05 min / 04:40 PM',
    progressPct: 58,
    coreTempC: 4.2,
    coolantLiters: 72,
    rpm: 2790,
    driver: 'Debasis Roy',
    accent: 'emerald',
    linkedShipmentId: 'SHP-NH12-003',
  },
  {
    id: '#E-UIP3045',
    cargo: 'Vaccines',
    weight: '640kg',
    routeCode: '#NH-16-BRH',
    routePath: 'Bhubaneswar Hub → Berhampur Depot',
    progressText: '3.90 mi / 1h 15 min / 12:10 PM',
    progressPct: 88,
    coreTempC: 2.6,
    coolantLiters: 71,
    rpm: 2810,
    driver: 'Kiran Mohanty',
    accent: 'indigo',
    linkedShipmentId: 'SHP-NH16-004',
  },
  {
    id: '#F-EPO5120',
    cargo: 'Biologics',
    weight: '390kg',
    routeCode: '#NH-19-RNC',
    routePath: 'Dhanbad Relay → Ranchi Medical Center',
    progressText: '5.50 mi / 2h 00 min / 03:00 PM',
    progressPct: 69,
    coreTempC: 3.4,
    coolantLiters: 69,
    rpm: 2720,
    driver: 'Vikram Das',
    accent: 'emerald',
    linkedShipmentId: 'SHP-NH19-002',
  },
];

const SAFETY_BARS = [68, 82, 75, 91, 88, 94, 86, 96, 92, 99, 95, 98];

const DRIVER_NAMES = [
  'Suresh Patnaik',
  'Rohan Banerjee',
  'Anirban Sen',
  'Debasis Roy',
  'Kiran Mohanty',
  'Vikram Das',
];

interface LogRow {
  id: string;
  assignedTo: string;
  route: string;
  tempState: string;
  estDelivery: string;
  status: 'On Time' | 'At Risk' | 'Locked';
  category: 'PENDING' | 'COMPLETED';
  shipmentId: string;
  highlighted?: boolean;
}

/**
 * Moveon. Cold-Chain Control Tower (`/`):
 * Glassmorphic light gray-blue workspace featuring the 3D cutaway reefer
 * truck hero, left shipment/route stats, right cold-chain gauges & thermal
 * chart, bottom Eastern India distribution map & live shipment log table,
 * and horizontal scrolling cargo fleet strip.
 */
export function ControlTowerPage() {
  const navigate = useNavigate();
  const {
    mode,
    shipments,
    activeShipmentId,
    setActiveShipmentId,
    showToast,
  } = useAppState();

  const [selectedFleetId, setSelectedFleetId] = useState<string>(FLEET_TRUCKS[0].id);
  const [activeOrderTab, setActiveOrderTab] = useState<OrderTabKey>('ALL');

  const selectedTruck = useMemo(
    () => FLEET_TRUCKS.find((t) => t.id === selectedFleetId) ?? FLEET_TRUCKS[0],
    [selectedFleetId],
  );

  const handleSelectShipment = useCallback(
    (shipmentId: string) => {
      setActiveShipmentId(shipmentId);
      navigate(`/shipments/${shipmentId}`);
    },
    [navigate, setActiveShipmentId],
  );

  const logRows = useMemo<LogRow[]>(() => {
    const primaryRow: LogRow = {
      id: '#A-BB84610',
      assignedTo: 'Suresh Patnaik',
      route: 'Bhubaneswar, IN',
      tempState: '2.4°C Safe',
      estDelivery: '12 Sep, 2026',
      status: 'On Time',
      category: 'PENDING',
      shipmentId: 'SHP-NH16-001',
      highlighted: true,
    };

    const liveRows: LogRow[] = shipments.slice(0, 5).map((s, idx) => {
      const status: LogRow['status'] =
        s.status === 'LOCKED' || s.freezeLocked
          ? 'Locked'
          : s.status === 'WARNING'
            ? 'At Risk'
            : 'On Time';
      const city = s.destination.split(' ')[0] || s.corridorId;
      return {
        id: s.id,
        assignedTo: DRIVER_NAMES[(idx + 1) % DRIVER_NAMES.length],
        route: `${city}, IN`,
        tempState: `${s.coreTempC.toFixed(1)}°C ${s.status === 'SAFE' ? 'Safe' : s.status === 'WARNING' ? 'Warm' : 'Freeze'}`,
        estDelivery: idx % 2 === 0 ? '12 Sep, 2026' : '13 Sep, 2026',
        status,
        category: idx % 3 === 1 ? 'COMPLETED' : 'PENDING',
        shipmentId: s.id,
      };
    });

    return [primaryRow, ...liveRows];
  }, [shipments]);

  const filteredLogRows = useMemo(() => {
    if (activeOrderTab === 'ALL') {
      return logRows;
    }
    return logRows.filter((row) => row.category === activeOrderTab);
  }, [logRows, activeOrderTab]);

  return (
    <div className="space-y-4 pb-2">
      <h1 className="sr-only">Moveon Cold-Chain Control Tower</h1>

      {/* Main Hero & Telemetry Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* LEFT COLUMN: Shipment & Route Stats */}
        <section
          aria-label="Shipment and route status"
          className="lg:col-span-5 xl:col-span-3 flex flex-col gap-3.5"
        >
          {/* Route Status Card */}
          <article className="glass-card-interactive p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                  Route Status
                </p>
                <h2 className="text-[16px] font-extrabold tracking-tight text-slate-900 tabular-telemetry">
                  {selectedTruck.routeCode}
                </h2>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200/80 px-2.5 py-1 text-[11px] font-bold text-emerald-700 shrink-0">
                <span className="relative flex h-2 w-2" aria-hidden="true">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                </span>
                In Transit
              </span>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11.5px] font-semibold text-slate-600 tabular-telemetry">
                {selectedTruck.progressText}
              </p>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/75">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-indigo-500 via-sky-500 to-emerald-400 transition-all duration-500"
                  style={{ width: `${selectedTruck.progressPct}%` }}
                />
              </div>
            </div>

            <div className="flex items-center gap-1.5 pt-0.5 text-[12px] font-semibold text-slate-700">
              <MapPin className="h-3.5 w-3.5 text-indigo-500 shrink-0" aria-hidden="true" />
              <span className="truncate">{selectedTruck.routePath}</span>
            </div>
          </article>

          {/* Live Safety Rating Card */}
          <article className="glass-card-interactive p-4 flex items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <p className="text-[12.5px] font-bold text-slate-900">
                Live Safety Rating
              </p>
              <p className="text-[11px] font-medium text-slate-400">
                last 30 days
              </p>
              <div className="pt-1 flex items-baseline gap-1.5">
                <span className="text-[28px] font-extrabold tracking-tight text-slate-900 leading-none tabular-telemetry">
                  98%
                </span>
                <span className="text-[10.5px] font-bold text-emerald-600">
                  GxP Safe
                </span>
              </div>
            </div>

            {/* Tiny Vertical Bar Graph */}
            <div
              className="flex items-end gap-1 h-14 pt-2 shrink-0"
              aria-hidden="true"
            >
              {SAFETY_BARS.map((val, idx) => (
                <span
                  key={idx}
                  className={cn(
                    'w-1.5 rounded-full transition-all',
                    idx >= SAFETY_BARS.length - 3
                      ? 'bg-emerald-500'
                      : 'bg-indigo-300/75',
                  )}
                  style={{ height: `${Math.round((val / 100) * 44)}px` }}
                />
              ))}
            </div>
          </article>

          {/* Driver Info Card */}
          <article className="glass-card-interactive p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative h-10 w-10 rounded-full bg-gradient-to-br from-slate-800 to-slate-600 flex items-center justify-center text-xs font-bold text-white shadow-sm shrink-0">
                SP
                <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-white" />
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Driver Info
                </p>
                <p className="text-[13.5px] font-bold text-slate-900 truncate">
                  {selectedTruck.driver}
                </p>
                <p className="text-[11px] font-medium text-slate-400">Driver</p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                aria-label={`Call ${selectedTruck.driver}`}
                onClick={() =>
                  showToast(
                    `Encrypted voice link initiated with ${selectedTruck.driver} (${selectedTruck.routeCode}).`,
                    'emerald',
                  )
                }
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white border border-slate-200/80 text-slate-600 shadow-2xs transition-all hover:bg-indigo-50 hover:text-indigo-600 hover:border-indigo-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
              >
                <Phone className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={`Message ${selectedTruck.driver}`}
                onClick={() =>
                  showToast(
                    `Dispatch telemetry alert sent to ${selectedTruck.driver}.`,
                    'emerald',
                  )
                }
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white border border-slate-200/80 text-slate-600 shadow-2xs transition-all hover:bg-indigo-50 hover:text-indigo-600 hover:border-indigo-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </article>
        </section>

        {/* CENTER-LEFT HERO: 3D Cutaway Temperature-Controlled Box Truck */}
        <section
          aria-label="3D Reefer Unit Telemetry Showcase"
          className="lg:col-span-7 xl:col-span-5 flex items-center justify-center"
        >
          <HeroTruckShowcase
            routeCode={selectedTruck.routeCode}
            coreTempC={selectedTruck.coreTempC}
            cargoLabel={`${selectedTruck.cargo} · ${selectedTruck.weight}`}
            tamperSafe
            onInspectSimulator={() =>
              handleSelectShipment(selectedTruck.linkedShipmentId)
            }
          />
        </section>

        {/* RIGHT COLUMN: Safe Cold-Chain Metrics */}
        <section
          aria-label="Safe Cold-Chain Metrics"
          className="lg:col-span-12 xl:col-span-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-2 gap-3.5"
        >
          <PreDispatchGateCard onOpenGate={() => navigate('/pre-dispatch')} />
          <EngineCoolingGauge
            rpm={selectedTruck.rpm}
            statusLabel="Active Cooling"
          />
          <ThermalStateCard
            coolantLiters={selectedTruck.coolantLiters}
            coolantCapacity={75}
            currentTempC={selectedTruck.coreTempC}
          />
          <TempOverTimeCard currentTempC={selectedTruck.coreTempC} />
        </section>
      </div>

      {/* BOTTOM SECTION: Distribution Map (Eastern India) + Live Shipment Log */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Bottom-Left: Distribution Map (Eastern India) */}
        <section
          aria-label="Distribution Map Eastern India"
          className="lg:col-span-5 glass-card p-4"
        >
          <EasternIndiaMiniMap
            shipments={shipments}
            mode={mode}
            selectedShipmentId={activeShipmentId}
            onSelectShipment={handleSelectShipment}
          />
        </section>

        {/* Bottom-Right: Live Shipment Log */}
        <section
          aria-label="Live Shipment Log"
          className="lg:col-span-7 glass-card p-5 flex flex-col justify-start gap-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[14px] font-bold tracking-tight text-slate-900">
                Live Shipment Log
              </h2>
              <p className="text-[11px] text-slate-400 font-medium">
                Real-time biologic dispatch &amp; thermal compliance ledger
              </p>
            </div>

            {/* Small Tabs: Total 264, Pending 70, Completed 138 */}
            <div
              role="tablist"
              aria-label="Shipment order status filter"
              className="inline-flex items-center gap-1 rounded-full bg-slate-100/80 p-1 border border-white"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeOrderTab === 'ALL'}
                onClick={() => setActiveOrderTab('ALL')}
                className={cn(
                  'rounded-full px-3 py-1 text-[11px] font-bold transition-all tabular-telemetry',
                  activeOrderTab === 'ALL'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900',
                )}
              >
                264
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeOrderTab === 'PENDING'}
                onClick={() => setActiveOrderTab('PENDING')}
                className={cn(
                  'rounded-full px-3 py-1 text-[11px] font-semibold transition-all tabular-telemetry',
                  activeOrderTab === 'PENDING'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900',
                )}
              >
                Pending 70
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeOrderTab === 'COMPLETED'}
                onClick={() => setActiveOrderTab('COMPLETED')}
                className={cn(
                  'rounded-full px-3 py-1 text-[11px] font-semibold transition-all tabular-telemetry',
                  activeOrderTab === 'COMPLETED'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900',
                )}
              >
                Completed 138
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-x-auto">
            <table className="w-full text-left border-separate border-spacing-y-1.5">
              <thead>
                <tr className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="px-2.5 py-1.5">ID</th>
                  <th className="px-2.5 py-1.5">Assigned To</th>
                  <th className="px-2.5 py-1.5">Route</th>
                  <th className="px-2.5 py-1.5">Temp State</th>
                  <th className="px-2.5 py-1.5">Est. Delivery</th>
                  <th className="px-2.5 py-1.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogRows.map((row) => {
                  const badgeClass =
                    row.status === 'On Time'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                      : row.status === 'At Risk'
                        ? 'bg-amber-50 text-amber-700 border-amber-200/80'
                        : 'bg-rose-50 text-rose-700 border-rose-200/80';

                  return (
                    <tr
                      key={row.id}
                      onClick={() => handleSelectShipment(row.shipmentId)}
                      className={cn(
                        'cursor-pointer transition-all duration-150 text-[11.5px] xl:text-[12px] rounded-xl',
                        row.highlighted
                          ? 'bg-white shadow-[0_6px_18px_-8px_rgba(15,23,42,0.12)] ring-1 ring-indigo-500/15'
                          : 'bg-white/55 hover:bg-white/95',
                      )}
                    >
                      <td className="px-2.5 py-2 font-mono font-bold text-slate-900 rounded-l-xl whitespace-nowrap">
                        {row.id}
                      </td>
                      <td className="px-2.5 py-2 font-semibold text-slate-700 whitespace-nowrap">
                        {row.assignedTo}
                      </td>
                      <td className="px-2.5 py-2 text-slate-500 whitespace-nowrap">
                        {row.route}
                      </td>
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-800 tabular-telemetry">
                          <Thermometer
                            className="h-3 w-3 text-sky-500"
                            aria-hidden="true"
                          />
                          {row.tempState}
                        </span>
                      </td>
                      <td className="px-2.5 py-2 text-slate-500 tabular-telemetry whitespace-nowrap">
                        {row.estDelivery}
                      </td>
                      <td className="px-2.5 py-2 text-right rounded-r-xl whitespace-nowrap">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold',
                            badgeClass,
                          )}
                        >
                          {row.status === 'On Time' && (
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          )}
                          {row.status}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* BOTTOM HORIZONTAL SCROLLING CARGO TRUCK STRIP */}
      <section aria-label="Active Cold-Chain Fleet Carousel" className="pt-0.5">
        <div className="flex items-center gap-3 overflow-x-auto pb-2">
          {FLEET_TRUCKS.map((truck) => {
            const isSelected = truck.id === selectedFleetId;
            return (
              <button
                key={truck.id}
                type="button"
                onClick={() => setSelectedFleetId(truck.id)}
                className={cn(
                  'group shrink-0 flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left transition-all duration-200',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400',
                  isSelected
                    ? 'bg-white shadow-[0_14px_30px_-14px_rgba(15,23,42,0.2)] ring-1 ring-indigo-500/30 -translate-y-0.5'
                    : 'bg-white/60 backdrop-blur-md border border-white/85 hover:bg-white/90 hover:-translate-y-0.5',
                )}
              >
                <MiniCargoTruckIcon
                  accent={truck.accent}
                  className="transition-transform duration-200 group-hover:scale-105"
                />
                <div className="min-w-0 pr-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[11.5px] font-extrabold text-slate-900">
                      {truck.id}
                    </span>
                    <ShieldCheck
                      className={cn(
                        'h-3 w-3 shrink-0',
                        isSelected ? 'text-emerald-500' : 'text-slate-300',
                      )}
                      aria-hidden="true"
                    />
                  </div>
                  <p className="mt-0.5 text-[11px] font-semibold text-slate-500">
                    {truck.cargo}{' '}
                    <span className="font-bold text-slate-800 tabular-telemetry">
                      {truck.weight}
                    </span>
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
