import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  KeyRound,
  Moon,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
  Sun,
  ThermometerSun,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { evaluatePreDispatch, getReplaySnapshots, getSensors } from '../api/client';
import type {
  BiologicId,
  CorridorId,
  DepartureWindow,
  NablSensorRecord,
  PackagingTierId,
  PreDispatchEvaluation,
} from '../api/types';
import { HoldoverBarChart } from '../components/charts/HoldoverBarChart';
import { useAppState } from '../context/AppStateContext';
import { RoutePreviewMap } from '../components/map/RoutePreviewMap';
import { BIOLOGIC_LIST, resolveBiologicProfileSafe } from '../data/biologics';
import { CORRIDOR_METADATA } from '../data/corridors';
import { cn } from '../lib/cn';

interface CorridorOption {
  id: CorridorId;
  label: string;
}

interface PackagingTierOption {
  id: PackagingTierId;
  label: string;
  sublabel: string;
}

const CORRIDOR_OPTIONS: readonly CorridorOption[] = [
  { id: 'NH-16', label: 'NH-16: Kolkata → Berhampur' },
  { id: 'NH-19', label: 'NH-19: Kolkata → Patna / Ranchi' },
  { id: 'NH-12-27', label: 'NH-12/NH-27: Kolkata → Siliguri → Guwahati' },
  { id: 'CUSTOM', label: 'Custom Route: Any Origin → Destination (Live Geocoding)' },
];

const PACKAGING_TIER_OPTIONS: readonly PackagingTierOption[] = [
  {
    id: 'eps_unconditioned_ice',
    label: 'EPS + Unconditioned Ice',
    sublabel: '14.8h @ 52°C van • High freeze-contact risk',
  },
  {
    id: 'eps_conditioned_gel',
    label: '40mm EPS + Conditioned Gel',
    sublabel: '14.3h @ 52°C van • Fails NH-16 daytime gate',
  },
  {
    id: 'pu_pcm_5c',
    label: 'PU + +5°C PCM',
    sublabel: '33.8h @ 52°C van • +5°C phase-change buffer',
  },
  {
    id: 'vip_pcm_5c',
    label: 'VIP + +5°C PCM',
    sublabel: '59.6h @ 52°C van • Zero-freeze +5°C buffer',
  },
  {
    id: 'active_reefer_14ft',
    label: '14-ft Active Reefer',
    sublabel: '74.2h @ 52°C van • Active compressor + PCM',
  },
];

const DEFAULT_SNAPSHOT_KEY = 'trastuzumab|NH-16|eps_conditioned_gel|daytime|valid';

function getInitialPreDispatchEvaluation(): PreDispatchEvaluation {
  const snapshots = getReplaySnapshots().preDispatch;
  return (
    snapshots[DEFAULT_SNAPSHOT_KEY] ??
    snapshots.default ??
    Object.values(snapshots)[0]
  );
}

/**
 * T-24h Pre-Dispatch Gate (`/pre-dispatch`) workspace enforcing physical
 * thermal holdover verification (`RTA_low >= RTT_high + 6.0h`) and NABL
 * ISO 17025 probe cryptographic lock checks prior to dispatch.
 */
export function PreDispatchGatePage() {
  const navigate = useNavigate();
  const { mode, dispatchNewShipment, showToast } = useAppState();

  const [biologicId, setBiologicId] = useState<BiologicId>('trastuzumab');
  const [corridorId, setCorridorId] = useState<CorridorId>('NH-16');
  const [customOriginInput, setCustomOriginInput] = useState<string>('Mumbai');
  const [customDestinationInput, setCustomDestinationInput] = useState<string>('Pune');
  const [committedOrigin, setCommittedOrigin] = useState<string>('Mumbai');
  const [committedDestination, setCommittedDestination] = useState<string>('Pune');
  const [packagingTier, setPackagingTier] = useState<PackagingTierId>(
    'eps_conditioned_gel',
  );
  const [departureWindow, setDepartureWindow] =
    useState<DepartureWindow>('daytime');
  const [nablValid, setNablValid] = useState<boolean>(true);
  const [sensors, setSensors] = useState<NablSensorRecord[]>([]);
  const [selectedSensorId, setSelectedSensorId] =
    useState<string>('SENS-CORE-01');

  useEffect(() => {
    if (mode !== 'LIVE' || import.meta.env.MODE === 'test') {
      return;
    }
    let cancelled = false;
    void getSensors()
      .then((list) => {
        if (!cancelled && list.length > 0) {
          setSensors(list);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const [evaluation, setEvaluation] = useState<PreDispatchEvaluation>(
    getInitialPreDispatchEvaluation,
  );
  const [isEvaluating, setIsEvaluating] = useState<boolean>(false);
  const [isDispatching, setIsDispatching] = useState<boolean>(false);

  const evalSeqRef = useRef<number>(0);

  useEffect(() => {
    const seq = evalSeqRef.current + 1;
    evalSeqRef.current = seq;
    setIsEvaluating(true);

    void evaluatePreDispatch({
      biologicId,
      corridorId,
      packagingTier,
      departureWindow,
      nablValid,
      ...(corridorId === 'CUSTOM'
        ? {
            originName: committedOrigin,
            destinationName: committedDestination,
          }
        : {}),
    })
      .then((nextEvaluation) => {
        if (evalSeqRef.current === seq) {
          setEvaluation(nextEvaluation);
        }
      })
      .catch((err: unknown) => {
        if (evalSeqRef.current === seq) {
          showToast(
            err instanceof Error
              ? err.message
              : 'Unable to evaluate thermal pre-dispatch envelope',
            'crimson',
          );
        }
      })
      .finally(() => {
        if (evalSeqRef.current === seq) {
          setIsEvaluating(false);
        }
      });
  }, [
    biologicId,
    corridorId,
    committedOrigin,
    committedDestination,
    packagingTier,
    departureWindow,
    nablValid,
    mode,
  ]);

  const selectedBiologic = resolveBiologicProfileSafe(biologicId);
  const isCustomRoute = corridorId === 'CUSTOM';
  const selectedCorridor =
    CORRIDOR_METADATA[corridorId === 'CUSTOM' ? 'NH-16' : corridorId];
  const requiredHours = evaluation.rttHighHours + evaluation.bufferHours;
  const nablLockActive = !nablValid || evaluation.nablLockActive;
  const isCleared = evaluation.cleared && !nablLockActive;
  const canDispatch = isCleared && !isDispatching && !isEvaluating;

  function applyCustomRoute() {
    const nextOrigin = customOriginInput.trim();
    const nextDestination = customDestinationInput.trim();
    if (!nextOrigin || !nextDestination) {
      showToast(
        'Enter both Origin and Destination city/hub names for custom routing.',
        'amber',
      );
      return;
    }
    setCommittedOrigin(nextOrigin);
    setCommittedDestination(nextDestination);
  }

  function syncNablSelection(nextValid: boolean) {
    setNablValid(nextValid);
    if (sensors.length > 0) {
      const matchingProbe = sensors.find((s) => s.nablValid === nextValid);
      if (matchingProbe) {
        setSelectedSensorId(matchingProbe.sensorId);
      }
    }
  }

  async function handleDispatch() {
    if (!canDispatch) {
      return;
    }

    setIsDispatching(true);
    try {
      const created = await dispatchNewShipment({
        biologicId,
        corridorId,
        packagingTier,
        departureWindow,
        nablValid,
        sensorIds: selectedSensorId ? [selectedSensorId] : undefined,
        ...(isCustomRoute
          ? {
              origin: evaluation.origin ?? committedOrigin,
              destination: evaluation.destination ?? committedDestination,
              originName: committedOrigin,
              destinationName: committedDestination,
              originCoords: evaluation.originCoords,
              destCoords: evaluation.destCoords,
            }
          : {}),
      });
      showToast(
        `Dispatched ${created.summary.id} (${created.summary.biologicName}) onto ${created.summary.corridorId} monitor`,
        'emerald',
      );
      navigate(`/shipments/${created.summary.id}`);
    } catch (err: unknown) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Failed to dispatch shipment — please retry',
        'crimson',
      );
      setIsDispatching(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 pb-4">
      {/* Moveon. Glassmorphic Hero Header */}
      <header className="glass-card relative overflow-hidden px-6 py-5 sm:px-7 sm:py-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-16 -right-12 h-56 w-56 rounded-full bg-radial from-indigo-200/40 via-sky-100/20 to-transparent blur-2xl"
        />

        <div className="relative z-10 flex flex-wrap items-center justify-between gap-5">
          <div className="animate-rise space-y-1.5">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-500 shadow-md shadow-emerald-500/20 shrink-0">
                <ShieldCheck className="h-5.5 w-5.5 text-white" aria-hidden="true" />
              </div>
              <div>
                <p className="text-[10.5px] font-mono font-bold uppercase tracking-wider text-indigo-600">
                  Pre-Shipment Safety Protocol
                </p>
                <h1 className="text-2xl sm:text-[26px] font-extrabold tracking-tight text-slate-900">
                  T-24h Pre-Dispatch Gate
                </h1>
              </div>
            </div>
            <p className="text-[13px] text-slate-500 font-medium">
              Intelligent thermal verification ensuring payload survival throughout transit
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 animate-rise stagger-1">
            {/* Dispatch Rule Card */}
            <div className="rounded-2xl bg-white/80 backdrop-blur-md border border-white px-4 py-2.5 shadow-xs">
              <div className="flex items-center gap-1.5 mb-0.5">
                <Clock className="h-3.5 w-3.5 text-indigo-500" aria-hidden="true" />
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Safety Rule
                </span>
              </div>
              <p className="tabular-telemetry text-[15px] font-extrabold text-slate-900">
                RTA<sub className="text-[10px]">low</sub> ≥ RTT<sub className="text-[10px]">high</sub> + {evaluation.bufferHours.toFixed(1)}h Buffer
              </p>
            </div>

            {/* Quick Stats */}
            <div className="flex items-center gap-2">
              <div className="rounded-2xl bg-white/80 backdrop-blur-md border border-white px-3.5 py-2 text-center shadow-xs">
                <p className="text-[9.5px] font-bold text-slate-400 uppercase tracking-wider">Status</p>
                <p className={cn('text-xs font-extrabold tabular-telemetry mt-0.5', isCleared ? 'text-emerald-600' : 'text-rose-600')}>
                  {isCleared ? 'CLEAR' : 'BLOCKED'}
                </p>
              </div>
              <div className="rounded-2xl bg-white/80 backdrop-blur-md border border-white px-3.5 py-2 text-center shadow-xs">
                <p className="text-[9.5px] font-bold text-slate-400 uppercase tracking-wider">Corridor</p>
                <p className="text-xs font-extrabold text-slate-900 mt-0.5">{corridorId}</p>
              </div>
              <div className="rounded-2xl bg-white/80 backdrop-blur-md border border-white px-3.5 py-2 text-center shadow-xs">
                <p className="text-[9.5px] font-bold text-slate-400 uppercase tracking-wider">Mode</p>
                <p className="text-xs font-extrabold text-amber-600 font-mono mt-0.5">{mode}</p>
              </div>
            </div>
          </div>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left Panel — Dispatch Configurator */}
        <section
          aria-label="Dispatch Configurator"
          className="xl:col-span-5 space-y-5"
        >
          <div className="glass-card relative overflow-hidden animate-rise stagger-2">
            {/* Card Header */}
            <div className="relative bg-gradient-to-r from-white/70 via-indigo-50/45 to-sky-50/45 px-6 py-4 border-b border-white/80">
              <h2 className="relative text-[15px] font-extrabold tracking-tight text-slate-900 flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#151B28] shadow-sm">
                  <svg className="h-4 w-4 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" />
                  </svg>
                </span>
                Shipment Configuration
              </h2>
            </div>
            
            <div className="p-6 space-y-5">

          {/* 1. Biologic Drug */}
          <div className="space-y-2.5">
            <label
              htmlFor="biologic-select"
              className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider text-slate-600"
            >
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#151B28] text-white text-[10px] font-bold">1</span>
              Biologic Drug
            </label>
            <select
              id="biologic-select"
              value={biologicId}
              onChange={(event) =>
                setBiologicId(event.target.value as BiologicId)
              }
              className="w-full rounded-2xl border border-slate-200/90 bg-white/90 px-4 py-3 text-sm font-semibold text-slate-900 shadow-2xs transition-all hover:border-indigo-300 focus:border-indigo-400 focus:outline-none focus:ring-4 focus:ring-indigo-400/15"
            >
              {BIOLOGIC_LIST.map((bio) => (
                <option key={bio.id} value={bio.id}>
                  {bio.name} ({bio.biologicClass})
                </option>
              ))}
            </select>

            <div className="relative overflow-hidden rounded-2xl border border-white/90 bg-white/70 p-4 space-y-3 shadow-xs">
              <div className="relative flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 rounded-xl border border-rose-200/80 bg-rose-50/80 px-3 py-1.5">
                  <Snowflake className="h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
                  <div>
                    <p className="text-[9px] font-bold uppercase tracking-wider text-rose-500">Freeze Lockout</p>
                    <p className="tabular-telemetry font-extrabold text-xs text-rose-700">
                      {selectedBiologic.freezeLockoutLabel}
                    </p>
                  </div>
                </div>

                <div className="inline-flex items-center gap-1.5 tabular-telemetry rounded-full border border-sky-200/80 bg-sky-50/80 px-3 py-1">
                  <svg className="h-3.5 w-3.5 text-sky-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <span className="text-xs font-bold text-sky-700">
                    {selectedBiologic.nominalRangeC[0]}–{selectedBiologic.nominalRangeC[1]}°C
                  </span>
                </div>
              </div>

              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                  Non-Thermal Sensitivity Flags
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {selectedBiologic.nonThermalFlags.map((flag) => (
                    <span
                      key={flag}
                      className="inline-flex items-center gap-1.5 rounded-full border border-amber-200/80 bg-amber-50/80 px-2.5 py-1"
                    >
                      <AlertTriangle
                        className="h-3 w-3 shrink-0 text-amber-600"
                        aria-hidden="true"
                      />
                      <span className="text-[11px] font-bold text-amber-900">{flag}</span>
                    </span>
                  ))}
                </div>
              </div>

              <div className="rounded-xl bg-white/80 border border-slate-200/70 px-3 py-2">
                <p className="text-xs text-slate-600 leading-relaxed">
                  <span className="font-bold text-slate-900">Validated TOR:</span>{' '}
                  {selectedBiologic.validatedTorEnvelope}
                </p>
              </div>
            </div>
          </div>

          {/* 2. Route Corridor */}
          <div className="space-y-2">
            <label
              htmlFor="corridor-select"
              className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider text-slate-600"
            >
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#151B28] text-white text-[10px] font-bold">2</span>
              Route Corridor
            </label>
            <select
              id="corridor-select"
              value={corridorId}
              onChange={(event) =>
                setCorridorId(event.target.value as CorridorId | 'CUSTOM')
              }
              className="w-full rounded-2xl border border-slate-200/90 bg-white/90 px-4 py-3 text-sm font-semibold text-slate-900 shadow-2xs transition-all hover:border-indigo-300 focus:border-indigo-400 focus:outline-none focus:ring-4 focus:ring-indigo-400/15"
            >
              {CORRIDOR_OPTIONS.map((corridor) => (
                <option key={corridor.id} value={corridor.id}>
                  {corridor.label}
                </option>
              ))}
            </select>
            {isCustomRoute && (
              <div className="rounded-xl border-2 border-emerald-200 bg-emerald-50/60 p-3.5 space-y-3">
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-900">
                  Live Geocoded Route (Origin → Destination)
                </p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="custom-origin-input"
                      className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1"
                    >
                      Origin City / Hub
                    </label>
                    <input
                      id="custom-origin-input"
                      type="text"
                      value={customOriginInput}
                      onChange={(e) => setCustomOriginInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          applyCustomRoute();
                        }
                      }}
                      placeholder="e.g. Mumbai"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="custom-destination-input"
                      className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1"
                    >
                      Destination City / Hub
                    </label>
                    <input
                      id="custom-destination-input"
                      type="text"
                      value={customDestinationInput}
                      onChange={(e) => setCustomDestinationInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          applyCustomRoute();
                        }
                      }}
                      placeholder="e.g. Pune"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={applyCustomRoute}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition-colors hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-1"
                  >
                    Evaluate Custom Route
                  </button>
                </div>
              </div>
            )}

            <div className="rounded-lg bg-gradient-to-r from-blue-50 to-indigo-50 border-2 border-blue-200 px-3 py-2.5 shadow-sm">
              <p className="text-xs text-blue-900 font-medium leading-relaxed">
                {isCustomRoute ? (
                  <>
                    <span className="font-black">
                      {evaluation.origin ?? committedOrigin} →{' '}
                      {evaluation.destination ?? committedDestination}
                    </span>
                    <span className="mx-2">•</span>
                    <span className="tabular-telemetry">
                      {evaluation.routeDistanceKm !== undefined
                        ? `${evaluation.routeDistanceKm.toFixed(1)} km`
                        : 'Live OSRM Distance'}
                    </span>
                    <span className="mx-2">•</span>
                    <span className="tabular-telemetry font-bold">
                      P95 {evaluation.rttHighHours.toFixed(1)}h
                    </span>
                  </>
                ) : (
                  <>
                    <span className="font-black">{selectedCorridor.routeName}</span>
                    <span className="mx-2">•</span>
                    <span className="tabular-telemetry">
                      Baseline {selectedCorridor.baselineTransitHours.toFixed(1)}h
                    </span>
                    <span className="mx-2">•</span>
                    <span className="tabular-telemetry font-bold">
                      P95 {selectedCorridor.rttHighHours.toFixed(1)}h
                    </span>
                  </>
                )}
              </p>
            </div>
          </div>

          {/* 3. Packaging Tier */}
          <div className="space-y-2">
            <label
              htmlFor="packaging-select"
              className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider text-slate-600"
            >
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#151B28] text-white text-[10px] font-bold">3</span>
              Packaging Tier
            </label>
            <select
              id="packaging-select"
              value={packagingTier}
              onChange={(event) =>
                setPackagingTier(event.target.value as PackagingTierId)
              }
              className="w-full rounded-2xl border border-slate-200/90 bg-white/90 px-4 py-3 text-sm font-semibold text-slate-900 shadow-2xs transition-all hover:border-indigo-300 focus:border-indigo-400 focus:outline-none focus:ring-4 focus:ring-indigo-400/15"
            >
              {PACKAGING_TIER_OPTIONS.map((tier) => (
                <option key={tier.id} value={tier.id}>
                  {tier.label}
                </option>
              ))}
            </select>
            <div className="rounded-xl bg-white/75 border border-white px-3 py-2">
              <p className="text-xs text-slate-600 font-semibold">
                {PACKAGING_TIER_OPTIONS.find((t) => t.id === packagingTier)?.sublabel}
              </p>
            </div>
          </div>

          {/* 4. Departure Window Toggle */}
          <div className="space-y-2.5">
            <span className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#151B28] text-white text-[10px] font-bold">4</span>
              Departure Window
            </span>
            <div
              role="group"
              aria-label="Departure Window"
              className="grid grid-cols-2 gap-3"
            >
              <button
                type="button"
                aria-pressed={departureWindow === 'daytime'}
                onClick={() => setDepartureWindow('daytime')}
                className={cn(
                  'group relative overflow-hidden flex flex-col items-center justify-center rounded-2xl border px-4 py-3.5 text-center transition-all duration-200 cursor-pointer',
                  departureWindow === 'daytime'
                    ? 'border-amber-300 bg-gradient-to-br from-amber-500 to-orange-500 text-white shadow-md shadow-amber-500/20'
                    : 'border-white bg-white/75 text-slate-700 hover:bg-white hover:shadow-xs',
                )}
              >
                <Sun className={cn('h-6 w-6 mb-1.5', departureWindow === 'daytime' ? 'text-white' : 'text-amber-500')} aria-hidden="true" />
                <span className={cn('text-xs font-bold tracking-wide', departureWindow === 'daytime' ? 'text-white' : 'text-slate-900')}>
                  Daytime (Peak Sol-Air)
                </span>
                <span className={cn('text-[11px] font-medium mt-0.5', departureWindow === 'daytime' ? 'text-amber-100' : 'text-slate-400')}>
                  10:00 AM
                </span>
              </button>

              <button
                type="button"
                aria-pressed={departureWindow === 'overnight'}
                onClick={() => setDepartureWindow('overnight')}
                className={cn(
                  'group relative overflow-hidden flex flex-col items-center justify-center rounded-2xl border px-4 py-3.5 text-center transition-all duration-200 cursor-pointer',
                  departureWindow === 'overnight'
                    ? 'border-slate-800 bg-[#151B28] text-white shadow-md'
                    : 'border-white bg-white/75 text-slate-700 hover:bg-white hover:shadow-xs',
                )}
              >
                <Moon className={cn('h-6 w-6 mb-1.5', departureWindow === 'overnight' ? 'text-indigo-300' : 'text-slate-600')} aria-hidden="true" />
                <span className={cn('text-xs font-bold tracking-wide', departureWindow === 'overnight' ? 'text-white' : 'text-slate-900')}>
                  Overnight (9:00 PM)
                </span>
                <span className={cn('text-[11px] font-medium mt-0.5', departureWindow === 'overnight' ? 'text-slate-300' : 'text-slate-400')}>
                  Low Thermal Load
                </span>
              </button>
            </div>
          </div>

          {/* 5. Sensor NABL Lock Toggle */}
          <div className="space-y-3 border-t border-slate-200/70 pt-4">
            <div className="flex items-start justify-between gap-4">
              <div className="flex-1">
                <span className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider text-slate-600 mb-1">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#151B28] text-white text-[10px] font-bold">5</span>
                  Sensor NABL Verification
                </span>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Cryptographic validation of ISO 17025 / NABL calibration certificate
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={nablValid}
                aria-label="Sensor NABL Lock"
                onClick={() => syncNablSelection(!nablValid)}
                className={cn(
                  'relative inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-xs font-bold transition-all duration-200 cursor-pointer shrink-0 shadow-sm',
                  nablValid
                    ? 'bg-emerald-500 text-white shadow-emerald-500/20 hover:bg-emerald-600'
                    : 'bg-rose-500 text-white shadow-rose-500/20 hover:bg-rose-600',
                )}
              >
                <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="uppercase tracking-wide">
                  {nablValid ? 'Valid NABL' : 'Expired Cert'}
                </span>
              </button>
            </div>
            {sensors.length > 0 && (
              <div className="pt-2">
                <label
                  htmlFor="nabl-probe-select"
                  className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1"
                >
                  Paired NABL Telemetry Probe
                </label>
                <select
                  id="nabl-probe-select"
                  value={selectedSensorId}
                  onChange={(event) => {
                    const nextId = event.target.value;
                    setSelectedSensorId(nextId);
                    const matched = sensors.find((s) => s.sensorId === nextId);
                    if (matched) {
                      setNablValid(matched.nablValid);
                    }
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                >
                  {sensors.map((sensor) => (
                    <option key={sensor.sensorId} value={sensor.sensorId}>
                      {sensor.sensorId} ({sensor.nablCertNumber}) •{' '}
                      {sensor.nablValid
                        ? `Valid (${sensor.nablExpiry})`
                        : `EXPIRED (${sensor.nablExpiry})`}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
            </div>
          </div>
        </section>

        {/* Right Panel — Live Risk Verdict with Enhanced Visuals */}
        <section
          aria-label="Live Risk Verdict"
          className="xl:col-span-7 space-y-5"
        >
          {/* 1. Live Route Weather Strip - Modernized */}
          {evaluation.routeGeometry && evaluation.originCoords && evaluation.destCoords && (
            <RoutePreviewMap
              originLabel={evaluation.origin ?? committedOrigin}
              destinationLabel={evaluation.destination ?? committedDestination}
              originCoords={evaluation.originCoords}
              destCoords={evaluation.destCoords}
              routeGeometry={evaluation.routeGeometry}
              routeDistanceKm={evaluation.routeDistanceKm}
              routingSource={evaluation.routingSource}
            />
          )}

          {/* 1. Live Route Weather Strip - Moveon. Glass Card */}
          <div className="glass-card relative overflow-hidden animate-rise stagger-2">
            <div className="relative z-10 px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <svg className="h-4.5 w-4.5 text-indigo-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <h3 className="text-[13px] font-extrabold uppercase tracking-wider text-slate-900">Live Route Conditions</h3>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wider ${
                      evaluation.weatherSource === 'open_meteo_live'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-white bg-white/80 text-slate-600'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        evaluation.weatherSource === 'open_meteo_live' ? 'bg-emerald-500' : 'bg-slate-400'
                      }`}
                    />
                    {evaluation.weatherSource === 'open_meteo_live'
                      ? 'Open-Meteo Live'
                      : evaluation.weatherSource === 'nh16_weather_cache_fallback'
                        ? 'Cached Weather'
                        : 'Replay Snapshot'}
                  </span>
                  {evaluation.routingSource === 'osrm_live' && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wider text-emerald-700">
                      OSRM Live
                    </span>
                  )}
                </div>
              </div>
              
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-5">
                  <div className="flex items-center gap-3">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-rose-500 shadow-md shadow-orange-500/20">
                      <ThermometerSun className="h-6 w-6 text-white" aria-hidden="true" />
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-orange-600">
                        Peak Ambient
                      </p>
                      <p className="tabular-telemetry text-xl font-extrabold text-slate-900 leading-none mt-1">
                        {evaluation.weather.peakAmbientC.toFixed(1)}°C
                      </p>
                    </div>
                  </div>

                  <div className="h-10 w-px bg-slate-200/80" aria-hidden="true" />

                  <div className="flex items-center gap-3">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-orange-400 shadow-md shadow-amber-500/20">
                      <svg className="h-6 w-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
                      </svg>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-amber-600">
                        Solar Irradiance
                      </p>
                      <p className="tabular-telemetry text-xl font-extrabold text-slate-900 leading-none mt-1">
                        {evaluation.weather.shortwaveIrradianceWm2} W/m²
                      </p>
                    </div>
                  </div>
                  {evaluation.weather.peakHumidityPct !== undefined && (
                    <>
                      <div
                        className="h-10 w-px bg-slate-200/80"
                        aria-hidden="true"
                      />
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-sky-600">
                          Peak Humidity
                        </p>
                        <p className="tabular-telemetry text-xl font-extrabold text-slate-900 leading-none mt-1">
                          {evaluation.weather.peakHumidityPct.toFixed(0)}%
                        </p>
                      </div>
                    </>
                  )}
                  {evaluation.conformalIntervalC &&
                    evaluation.conformalIntervalC.length === 2 && (
                      <>
                        <div
                          className="h-10 w-px bg-slate-200/80"
                          aria-hidden="true"
                        />
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-600">
                            Split CQR Arrival Band
                          </p>
                          <p className="tabular-telemetry text-lg font-extrabold text-slate-900 leading-none mt-1">
                            {evaluation.conformalIntervalC[0].toFixed(1)}–
                            {evaluation.conformalIntervalC[1].toFixed(1)}°C
                          </p>
                        </div>
                      </>
                    )}
                </div>

                <div>
                  {evaluation.weather.imdAlertFlag ? (
                    <div className="inline-flex items-center gap-2 rounded-full border border-rose-200 bg-rose-500 px-3.5 py-2 shadow-sm shadow-rose-500/20">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-white animate-pulse" aria-hidden="true" />
                      <span className="text-[11px] font-bold text-white uppercase tracking-wide">
                        {evaluation.weather.imdAlertFlag}
                      </span>
                    </div>
                  ) : (
                    <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-2">
                      <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                      <span className="text-xs font-bold text-emerald-800">
                        No Active IMD Severe Advisory
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Cryptographic NABL Lock Banner - Dramatic Redesign */}
          {nablLockActive && (
            <div
              data-testid="nabl-lock-banner"
              role="alert"
              className="relative overflow-hidden rounded-2xl border-2 border-red-600 bg-gradient-to-br from-red-950 via-red-900 to-rose-950 shadow-2xl shadow-red-900/50 animate-rise stagger-3"
            >
              {/* Animated warning stripes */}
              <div className="absolute inset-0 opacity-10">
                <div className="absolute inset-0 bg-[repeating-linear-gradient(45deg,transparent,transparent_10px,rgba(255,255,255,0.1)_10px,rgba(255,255,255,0.1)_20px)]" />
              </div>
              
              {/* Alert pulse effect */}
              <div className="absolute top-4 right-4">
                <span className="relative flex h-4 w-4">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-4 w-4 bg-red-500" />
                </span>
              </div>

              <div className="relative z-10 px-6 py-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-4 flex-1">
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-red-500/20 border-2 border-red-400/30">
                      <KeyRound
                        className="h-7 w-7 text-red-300"
                        aria-hidden="true"
                      />
                    </div>
                    <div className="flex-1">
                      <p className="text-[10px] font-mono font-black uppercase tracking-widest text-red-300 mb-1">
                        🔒 Cryptographic Probe Lock • 21 CFR Part 11
                      </p>
                      <h2 className="text-xl font-black tracking-tight text-white leading-tight">
                        {evaluation.nablLockActive
                          ? evaluation.verdictTitle
                          : 'NABL CALIBRATION LOCKED'}
                      </h2>
                      <p className="mt-2 text-sm text-red-100 leading-relaxed">
                        {evaluation.nablLockReason ??
                          'ISO 17025 / NABL certificate expired — probe pairing blocked cryptographically'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => syncNablSelection(true)}
                    className="rounded-xl border-2 border-white/30 bg-white px-4 py-2.5 text-xs font-black uppercase tracking-wide text-red-700 hover:bg-red-50 transition-all duration-200 cursor-pointer shrink-0 shadow-lg"
                  >
                    Restore Valid NABL Calibration Probe
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 2. Gate Verdict Banner - Moveon. Glassmorphic Style */}
          <div
            data-testid="gate-verdict-banner"
            className={cn(
              'glass-card relative overflow-hidden transition-all duration-500 animate-rise stagger-3',
              isCleared
                ? 'border-emerald-200/90 bg-gradient-to-br from-emerald-50/90 via-white/85 to-teal-50/80'
                : 'border-rose-200/90 bg-gradient-to-br from-rose-50/90 via-white/85 to-red-50/80',
            )}
          >
            {/* Top status indicator */}
            <div
              className={cn(
                'h-1.5 w-full',
                isCleared
                  ? 'bg-gradient-to-r from-emerald-400 via-teal-400 to-emerald-500'
                  : 'bg-gradient-to-r from-rose-400 via-red-400 to-rose-500',
              )}
            />

            <div className="relative z-10 p-6">
              <div className="flex flex-wrap items-start justify-between gap-4 mb-5">
                <div className="flex items-start gap-4 flex-1">
                  <div
                    className={cn(
                      'flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl shadow-md',
                      isCleared
                        ? 'bg-gradient-to-br from-emerald-500 to-teal-500 shadow-emerald-500/20'
                        : 'bg-gradient-to-br from-rose-500 to-red-500 shadow-rose-500/20',
                    )}
                  >
                    {isCleared ? (
                      <CheckCircle2 className="h-7 w-7 text-white" aria-hidden="true" />
                    ) : (
                      <ShieldAlert className="h-7 w-7 text-white" aria-hidden="true" />
                    )}
                  </div>
                  <div className="flex-1">
                    <div className="flex flex-wrap items-center gap-3 mb-1.5">
                      <span
                        className={cn(
                          'text-xl sm:text-2xl font-extrabold tracking-tight',
                          isCleared ? 'text-emerald-800' : 'text-rose-700',
                        )}
                      >
                        {isCleared
                          ? evaluation.verdictTitle
                          : nablLockActive
                            ? 'DISPATCH BLOCKED'
                            : evaluation.verdictTitle}
                      </span>
                      {isEvaluating && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-white border border-slate-200 px-3 py-1 text-[11px] font-mono font-bold text-slate-900 shadow-xs">
                          <span className="relative flex h-2 w-2">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75" />
                            <span className="relative inline-flex rounded-full h-2 w-2 bg-indigo-600" />
                          </span>
                          Recalculating…
                        </span>
                      )}
                    </div>
                    <p className="tabular-telemetry text-sm font-bold text-slate-700">
                      {evaluation.verdictDetail}
                    </p>
                  </div>
                </div>

                {/* Metric Cards */}
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="rounded-2xl border border-white bg-white/90 backdrop-blur-md px-4 py-2.5 shadow-sm">
                    <span className="block text-[9.5px] font-bold uppercase tracking-wider text-slate-400 mb-0.5">
                      BOX HOLDS (RTA<sub className="text-[8px]">low</sub>)
                    </span>
                    <span
                      className={cn(
                        'tabular-telemetry text-xl font-extrabold',
                        evaluation.rtaLowHours >= requiredHours
                          ? 'text-emerald-600'
                          : 'text-rose-600',
                      )}
                    >
                      {evaluation.rtaLowHours.toFixed(1)}h
                    </span>
                  </div>

                  <div className="rounded-2xl border border-white bg-white/90 backdrop-blur-md px-4 py-2.5 shadow-sm">
                    <span className="block text-[9.5px] font-bold uppercase tracking-wider text-slate-400 mb-0.5">
                      REQUIRED (RTT + BUF)
                    </span>
                    <span className="tabular-telemetry text-xl font-extrabold text-slate-900">
                      {requiredHours.toFixed(1)}h
                    </span>
                  </div>
                </div>
              </div>

              {/* Enhanced Visual Cooling Runway */}
              {(() => {
                const scaleMax = Math.max(70, evaluation.rtaLowHours, requiredHours);
                const boxPct = Math.min(100, Math.max(5, (evaluation.rtaLowHours / scaleMax) * 100));
                const transitPct = Math.min(100, (evaluation.rttHighHours / scaleMax) * 100);
                const bufferPct = Math.min(100 - transitPct, (evaluation.bufferHours / scaleMax) * 100);
                const deltaHours = evaluation.rtaLowHours - requiredHours;

                return (
                  <div className="rounded-2xl border-2 border-white/30 bg-white/95 backdrop-blur-xl p-5 space-y-4 shadow-2xl">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="text-sm font-black uppercase tracking-wider text-slate-900 flex items-center gap-2">
                          <svg className="h-5 w-5 text-slate-700" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                          </svg>
                          Thermal Cooling Runway Analysis
                        </h4>
                        <p className="text-xs text-slate-600 mt-0.5">Real-time holdover capacity vs. transit requirement</p>
                      </div>
                      <div
                        className={cn(
                          'inline-flex items-center gap-2 rounded-xl border-2 px-4 py-2 shadow-sm',
                          deltaHours >= 0
                            ? 'border-emerald-300 bg-gradient-to-r from-emerald-50 to-green-50'
                            : 'border-red-300 bg-gradient-to-r from-red-50 to-rose-50',
                        )}
                      >
                        <svg className={cn("h-5 w-5", deltaHours >= 0 ? "text-emerald-600" : "text-red-600")} fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d={deltaHours >= 0 ? "M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" : "M13 17h8m0 0V9m0 8l-8-8-4 4-6-6"} />
                        </svg>
                        <div className="text-left">
                          <p className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Safety Margin</p>
                          <p className={cn("tabular-telemetry text-sm font-black", deltaHours >= 0 ? "text-emerald-700" : "text-red-700")}>
                            {deltaHours >= 0 ? `+${deltaHours.toFixed(1)}` : deltaHours.toFixed(1)}h
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-4">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-black text-slate-700 uppercase tracking-wide">Box Thermal Holdover</span>
                          <span className="tabular-telemetry font-black text-slate-900">{evaluation.rtaLowHours.toFixed(1)}h</span>
                        </div>
                        <div
                          role="progressbar"
                          aria-label="Box Thermal Holdover"
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.round(boxPct)}
                          aria-valuetext={`${evaluation.rtaLowHours.toFixed(1)}h`}
                          className="relative h-4 overflow-hidden rounded-xl bg-slate-200 shadow-inner"
                        >
                          <div
                            className={cn(
                              'absolute inset-y-0 left-0 rounded-xl shadow-lg transition-all duration-700 ease-out',
                              isCleared 
                                ? 'bg-gradient-to-r from-emerald-500 to-green-500' 
                                : 'bg-gradient-to-r from-red-500 to-rose-500'
                            )}
                            style={{ width: `${boxPct}%` }}
                          >
                            <div className="absolute inset-0 bg-gradient-to-t from-black/10 to-white/20" />
                          </div>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-black text-slate-700 uppercase tracking-wide">Trip Duration + Safety Buffer</span>
                          <span className="tabular-telemetry font-black text-slate-900">
                            {evaluation.rttHighHours.toFixed(1)}h + {evaluation.bufferHours.toFixed(1)}h = {requiredHours.toFixed(1)}h
                          </span>
                        </div>
                        <div
                          role="progressbar"
                          aria-label="Trip Duration and Safety Buffer"
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.round(transitPct + bufferPct)}
                          aria-valuetext={`${requiredHours.toFixed(1)}h`}
                          className="relative h-4 overflow-hidden rounded-xl bg-slate-200 shadow-inner"
                        >
                          <div className="absolute inset-0 flex">
                            <div
                              className="bg-gradient-to-r from-slate-700 to-slate-800 shadow-md relative"
                              style={{ width: `${transitPct}%` }}
                              title={`Transit: ${evaluation.rttHighHours.toFixed(1)}h`}
                            >
                              <div className="absolute inset-0 bg-gradient-to-t from-black/10 to-white/10" />
                            </div>
                            <div
                              className="bg-gradient-to-r from-amber-400 to-orange-400 shadow-md relative"
                              style={{ width: `${bufferPct}%` }}
                              title={`Safety Buffer: ${evaluation.bufferHours.toFixed(1)}h`}
                            >
                              <div className="absolute inset-0 bg-gradient-to-t from-black/10 to-white/20" />
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-4 text-[10px] font-semibold">
                          <div className="flex items-center gap-1.5">
                            <div className="h-2.5 w-2.5 rounded-sm bg-slate-700" />
                            <span className="text-slate-600">Transit Time</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <div className="h-2.5 w-2.5 rounded-sm bg-amber-400" />
                            <span className="text-slate-600">Safety Buffer</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Quick Fix Actions */}
              {!isCleared && !nablLockActive && (
                <div className="mt-4 rounded-2xl border border-white bg-white/80 backdrop-blur-sm p-4 shadow-xs">
                  <div className="flex items-center gap-2 mb-3">
                    <svg className="h-4.5 w-4.5 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M13 10V3L4 14h7v7l9-11h-7z" />
                    </svg>
                    <span className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                      Quick Fix Options
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      disabled={packagingTier === 'vip_pcm_5c'}
                      onClick={() => setPackagingTier('vip_pcm_5c')}
                      className={cn(
                        'flex-1 inline-flex items-center justify-center gap-2 rounded-full px-4 py-2.5 text-xs font-bold tracking-wide transition-all duration-200',
                        packagingTier === 'vip_pcm_5c'
                          ? 'cursor-not-allowed bg-slate-200 text-slate-400'
                          : 'cursor-pointer bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm',
                      )}
                    >
                      <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                      Upgrade to VIP + +5°C PCM
                    </button>

                    <button
                      type="button"
                      disabled={departureWindow === 'overnight'}
                      onClick={() => setDepartureWindow('overnight')}
                      className={cn(
                        'flex-1 inline-flex items-center justify-center gap-2 rounded-full px-4 py-2.5 text-xs font-bold tracking-wide transition-all duration-200',
                        departureWindow === 'overnight'
                          ? 'cursor-not-allowed bg-slate-200 text-slate-400'
                          : 'cursor-pointer bg-[#151B28] text-white hover:bg-slate-800 shadow-sm',
                      )}
                    >
                      <Moon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      Shift to 9:00 PM Departure
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 3. Interactive Holdover Comparison Bar Chart */}
          <HoldoverBarChart
            data={evaluation.holdoverComparison}
            selectedTierId={packagingTier}
            requiredHours={requiredHours}
            onSelectTier={setPackagingTier}
          />

          {/* 5. Dispatch CTA - Moveon. Glassmorphic Footer Bar */}
          <div className={cn(
            'glass-card relative overflow-hidden transition-all duration-300 animate-rise stagger-4',
            canDispatch
              ? 'border-emerald-200 bg-gradient-to-r from-emerald-50/90 via-white/85 to-teal-50/90'
              : 'border-white/90',
          )}>
            <div className="relative z-10 px-6 py-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 flex-1">
                  <div className={cn(
                    'flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl shadow-xs',
                    canDispatch
                      ? 'bg-emerald-500 text-white'
                      : 'bg-white border border-slate-200/80',
                  )}>
                    {canDispatch ? (
                      <CheckCircle2 className="h-6 w-6 text-white" aria-hidden="true" />
                    ) : nablLockActive ? (
                      <KeyRound className="h-6 w-6 text-rose-500" aria-hidden="true" />
                    ) : (
                      <ShieldAlert className="h-6 w-6 text-amber-500" aria-hidden="true" />
                    )}
                  </div>

                  <div className="flex-1">
                    <h3 className={cn(
                      'text-xs font-extrabold uppercase tracking-wider mb-0.5',
                      canDispatch ? 'text-emerald-800' : 'text-slate-700',
                    )}>
                      {canDispatch ? '✓ Ready for Dispatch' : nablLockActive ? '⚠ Dispatch Locked' : '⚠ Gate Not Cleared'}
                    </h3>
                    <p className="text-xs font-medium leading-relaxed text-slate-500">
                      {canDispatch ? (
                        'Thermal envelope & NABL calibration verified. Ready for active corridor monitoring.'
                      ) : nablLockActive ? (
                        'Dispatch locked: valid ISO 17025 / NABL probe required.'
                      ) : (
                        `Dispatch blocked: upgrade packaging or shift departure window to clear ${requiredHours.toFixed(1)}h thermal gate.`
                      )}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!canDispatch}
                  onClick={() => void handleDispatch()}
                  className={cn(
                    'group relative inline-flex items-center justify-center gap-2 rounded-full px-6 py-3.5 text-sm font-extrabold tracking-wide shadow-md transition-all duration-200 overflow-hidden',
                    canDispatch
                      ? 'cursor-pointer bg-[#151B28] text-white hover:bg-slate-800 hover:-translate-y-0.5'
                      : 'cursor-not-allowed bg-slate-200 text-slate-400 shadow-none',
                  )}
                >
                  <span className="relative z-10 inline-flex items-center gap-2">
                    {isDispatching ? (
                      <>
                        <svg className="animate-spin h-4 w-4 inline-block" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                        </svg>
                        Dispatching…
                      </>
                    ) : (
                      <>
                        Dispatch &amp; Monitor Live
                        <svg className="h-4 w-4 group-hover:translate-x-1 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                        </svg>
                      </>
                    )}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
