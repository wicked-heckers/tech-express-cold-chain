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
import { evaluatePreDispatch, getReplaySnapshots } from '../api/client';
import type {
  BiologicId,
  CorridorId,
  DepartureWindow,
  PackagingTierId,
  PreDispatchEvaluation,
} from '../api/types';
import { HoldoverBarChart } from '../components/charts/HoldoverBarChart';
import { useAppState } from '../context/AppStateContext';
import { BIOLOGIC_LIST, getBiologicProfile } from '../data/biologics';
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
  const [packagingTier, setPackagingTier] = useState<PackagingTierId>(
    'eps_conditioned_gel',
  );
  const [departureWindow, setDepartureWindow] =
    useState<DepartureWindow>('daytime');
  const [nablValid, setNablValid] = useState<boolean>(true);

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
    })
      .then((nextEvaluation) => {
        if (evalSeqRef.current === seq) {
          setEvaluation(nextEvaluation);
        }
      })
      .finally(() => {
        if (evalSeqRef.current === seq) {
          setIsEvaluating(false);
        }
      });
  }, [biologicId, corridorId, packagingTier, departureWindow, nablValid, mode]);

  const selectedBiologic = getBiologicProfile(biologicId);
  const selectedCorridor = CORRIDOR_METADATA[corridorId];
  const requiredHours = evaluation.rttHighHours + evaluation.bufferHours;
  const nablLockActive = !nablValid || evaluation.nablLockActive;
  const isCleared = evaluation.cleared && !nablLockActive;
  const canDispatch = isCleared && !isDispatching;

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
      });
      showToast(
        `Dispatched ${created.summary.id} (${created.summary.biologicName}) onto ${created.summary.corridorId} monitor`,
        'emerald',
      );
      navigate(`/shipments/${created.summary.id}`);
    } catch {
      showToast('Failed to dispatch shipment — please retry', 'crimson');
      setIsDispatching(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 pb-4">
        <div className="animate-rise">
          <p className="text-[11px] font-mono font-semibold uppercase tracking-wider text-emerald-700">
            Pre-Shipment Safety Check
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
            T-24h Pre-Dispatch Gate
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            1. Pick Drug &amp; Route → 2. Verify Cooling Lasts Longer Than Trip → 3. Fix or Dispatch
          </p>
        </div>

        <div className="flex items-center gap-2 surface-card px-3.5 py-2 text-xs text-slate-600 animate-rise stagger-1">
          <Clock className="h-4 w-4 text-slate-500" aria-hidden="true" />
          <span>Rule:</span>
          <span className="tabular-telemetry font-semibold text-slate-900">
            RTA_low ≥ RTT_high + {evaluation.bufferHours.toFixed(1)}h Buffer
          </span>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left Panel — Dispatch Configurator */}
        <section
          aria-label="Dispatch Configurator"
          className="xl:col-span-5 space-y-5 surface-card animate-rise stagger-2 p-5"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-sm font-bold tracking-tight text-slate-900">
              Dispatch Configurator
            </h2>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-mono font-semibold text-slate-600">
              {mode}
            </span>
          </div>

          {/* 1. Biologic Drug */}
          <div className="space-y-2.5">
            <label
              htmlFor="biologic-select"
              className="block text-xs font-semibold uppercase tracking-wider text-slate-700"
            >
              Biologic Drug
            </label>
            <select
              id="biologic-select"
              value={biologicId}
              onChange={(event) =>
                setBiologicId(event.target.value as BiologicId)
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-900 shadow-xs focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              {BIOLOGIC_LIST.map((bio) => (
                <option key={bio.id} value={bio.id}>
                  {bio.name} ({bio.biologicClass})
                </option>
              ))}
            </select>

            <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-[#DC2626]">
                  <Snowflake className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Molecule Freeze Lockout:</span>
                  <span className="tabular-telemetry font-bold">
                    {selectedBiologic.freezeLockoutLabel}
                  </span>
                </div>

                <span className="tabular-telemetry rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                  Nominal {selectedBiologic.nominalRangeC[0]}–
                  {selectedBiologic.nominalRangeC[1]}°C
                </span>
              </div>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Non-Thermal Sensitivity Flags
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {selectedBiologic.nonThermalFlags.map((flag) => (
                    <span
                      key={flag}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900"
                    >
                      <AlertTriangle
                        className="h-3 w-3 shrink-0 text-[#D97706]"
                        aria-hidden="true"
                      />
                      {flag}
                    </span>
                  ))}
                </div>
              </div>

              <p className="text-xs text-slate-600">
                <span className="font-semibold text-slate-800">
                  Validated TOR Envelope:
                </span>{' '}
                {selectedBiologic.validatedTorEnvelope}
              </p>
            </div>
          </div>

          {/* 2. Route Corridor */}
          <div className="space-y-1.5">
            <label
              htmlFor="corridor-select"
              className="block text-xs font-semibold uppercase tracking-wider text-slate-700"
            >
              Route Corridor
            </label>
            <select
              id="corridor-select"
              value={corridorId}
              onChange={(event) =>
                setCorridorId(event.target.value as CorridorId)
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-900 shadow-xs focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              {CORRIDOR_OPTIONS.map((corridor) => (
                <option key={corridor.id} value={corridor.id}>
                  {corridor.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-500">
              {selectedCorridor.routeName} • Baseline{' '}
              <span className="tabular-telemetry font-semibold text-slate-700">
                {selectedCorridor.baselineTransitHours.toFixed(1)}h
              </span>{' '}
              / P95 Transit{' '}
              <span className="tabular-telemetry font-semibold text-slate-700">
                {selectedCorridor.rttHighHours.toFixed(1)}h
              </span>
            </p>
          </div>

          {/* 3. Packaging Tier */}
          <div className="space-y-1.5">
            <label
              htmlFor="packaging-select"
              className="block text-xs font-semibold uppercase tracking-wider text-slate-700"
            >
              Packaging Tier
            </label>
            <select
              id="packaging-select"
              value={packagingTier}
              onChange={(event) =>
                setPackagingTier(event.target.value as PackagingTierId)
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-900 shadow-xs focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              {PACKAGING_TIER_OPTIONS.map((tier) => (
                <option key={tier.id} value={tier.id}>
                  {tier.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-500">
              {
                PACKAGING_TIER_OPTIONS.find((t) => t.id === packagingTier)
                  ?.sublabel
              }
            </p>
          </div>

          {/* 4. Departure Window Toggle */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
              Departure Window
            </span>
            <div
              role="group"
              aria-label="Departure Window"
              className="grid grid-cols-2 gap-2.5"
            >
              <button
                type="button"
                aria-pressed={departureWindow === 'daytime'}
                onClick={() => setDepartureWindow('daytime')}
                className={cn(
                  'flex flex-col items-start rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer',
                  departureWindow === 'daytime'
                    ? 'border-slate-900 bg-slate-900 text-white shadow-xs'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100',
                )}
              >
                <span className="flex items-center gap-1.5 text-xs font-semibold">
                  <Sun className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Daytime (Peak Sol-Air)
                </span>
                <span
                  className={cn(
                    'mt-0.5 text-[11px]',
                    departureWindow === 'daytime'
                      ? 'text-slate-300'
                      : 'text-slate-500',
                  )}
                >
                  10:00 AM • Peak Sol-Air
                </span>
              </button>

              <button
                type="button"
                aria-pressed={departureWindow === 'overnight'}
                onClick={() => setDepartureWindow('overnight')}
                className={cn(
                  'flex flex-col items-start rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer',
                  departureWindow === 'overnight'
                    ? 'border-slate-900 bg-slate-900 text-white shadow-xs'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100',
                )}
              >
                <span className="flex items-center gap-1.5 text-xs font-semibold">
                  <Moon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Overnight (9:00 PM)
                </span>
                <span
                  className={cn(
                    'mt-0.5 text-[11px]',
                    departureWindow === 'overnight'
                      ? 'text-slate-300'
                      : 'text-slate-500',
                  )}
                >
                  Reduced Night Thermal Load
                </span>
              </button>
            </div>
          </div>

          {/* 5. Sensor NABL Lock Toggle */}
          <div className="space-y-2 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <span className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
                  Sensor NABL Lock
                </span>
                <p className="text-xs text-slate-500">
                  Simulate scanning an expired ISO 17025 / NABL calibration cert
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={nablValid}
                aria-label="Sensor NABL Lock"
                onClick={() => setNablValid((prev) => !prev)}
                className={cn(
                  'inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer shrink-0',
                  nablValid
                    ? 'border-emerald-200 bg-emerald-50 text-[#059669] hover:bg-emerald-100'
                    : 'border-red-300 bg-red-50 text-[#DC2626] hover:bg-red-100',
                )}
              >
                <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {nablValid ? 'Valid NABL Probe' : 'Expired NABL Cert'}
                </span>
              </button>
            </div>
          </div>
        </section>

        {/* Right Panel — Live Risk Verdict */}
        <section
          aria-label="Live Risk Verdict"
          className="xl:col-span-7 space-y-4"
        >
          {/* 1. Live Route Weather Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 surface-card animate-rise stagger-2 px-4 py-3">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-[#D97706]">
                  <ThermometerSun className="h-4 w-4" aria-hidden="true" />
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Peak Ambient
                  </p>
                  <p className="tabular-telemetry text-sm font-bold text-slate-950">
                    {evaluation.weather.peakAmbientC.toFixed(1)}°C
                  </p>
                </div>
              </div>

              <div className="h-7 w-px bg-slate-200" aria-hidden="true" />

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Shortwave Solar Irradiance
                </p>
                <p className="tabular-telemetry text-sm font-bold text-slate-950">
                  {evaluation.weather.shortwaveIrradianceWm2} W/m²
                </p>
              </div>
            </div>

            <div>
              {evaluation.weather.imdAlertFlag ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-3 py-1 text-xs font-semibold text-[#DC2626]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {evaluation.weather.imdAlertFlag}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-600">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#059669]" aria-hidden="true" />
                  No Active IMD Severe Advisory
                </span>
              )}
            </div>
          </div>

          {/* Cryptographic NABL Lock Banner (shown immediately when expired) */}
          {nablLockActive && (
            <div
              data-testid="nabl-lock-banner"
              role="alert"
              className="rounded-xl border-2 border-[#DC2626] bg-red-950 px-4 py-3.5 text-white shadow-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <KeyRound
                    className="mt-0.5 h-5 w-5 shrink-0 text-red-300"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="text-xs font-mono font-bold uppercase tracking-wider text-red-200">
                      Cryptographic Probe Pairing Lock • 21 CFR Part 11
                    </p>
                    <h2 className="mt-0.5 text-base font-bold tracking-tight text-white">
                      {evaluation.nablLockActive
                        ? evaluation.verdictTitle
                        : 'NABL CALIBRATION LOCKED'}
                    </h2>
                    <p className="mt-1 text-xs text-red-100">
                      {evaluation.nablLockReason ??
                        'ISO 17025 / NABL certificate expired — probe pairing blocked cryptographically'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setNablValid(true)}
                  className="rounded-lg border border-red-300/60 bg-white px-3 py-1.5 text-xs font-semibold text-[#DC2626] hover:bg-red-50 transition-colors cursor-pointer shrink-0"
                >
                  Restore Valid NABL Calibration Probe
                </button>
              </div>
            </div>
          )}

          {/* 2. Gate Verdict Banner + Visual Thermal Survival Runway */}
          <div
            data-testid="gate-verdict-banner"
            className={cn(
              'rounded-2xl border p-5 shadow-sm transition-all duration-300',
              isCleared
                ? 'border-emerald-300 bg-gradient-to-br from-emerald-50/90 via-white to-emerald-50/40 text-emerald-950'
                : 'border-red-300 bg-gradient-to-br from-red-50/90 via-white to-red-50/40 text-red-950',
            )}
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div
                  className={cn(
                    'flex h-10 w-10 items-center justify-center rounded-xl shrink-0',
                    isCleared ? 'bg-emerald-100 text-[#059669]' : 'bg-red-100 text-[#DC2626]',
                  )}
                >
                  {isCleared ? (
                    <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'text-lg font-extrabold tracking-tight',
                        isCleared ? 'text-[#059669]' : 'text-[#DC2626]',
                      )}
                    >
                      {isCleared
                        ? evaluation.verdictTitle
                        : nablLockActive
                          ? 'DISPATCH BLOCKED'
                          : evaluation.verdictTitle}
                    </span>
                    {isEvaluating && (
                      <span className="rounded-full bg-white/90 px-2.5 py-0.5 text-[11px] font-mono font-medium text-slate-600 shadow-2xs">
                        Recalculating…
                      </span>
                    )}
                  </div>
                  <p className="tabular-telemetry mt-0.5 text-sm font-semibold text-slate-800">
                    {evaluation.verdictDetail}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-1.5 shadow-2xs">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    RTA_low
                  </span>
                  <span
                    className={cn(
                      'tabular-telemetry text-sm font-bold',
                      evaluation.rtaLowHours >= requiredHours
                        ? 'text-[#059669]'
                        : 'text-[#DC2626]',
                    )}
                  >
                    {evaluation.rtaLowHours.toFixed(1)}h
                  </span>
                </div>

                <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-1.5 shadow-2xs">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    RTT_high + Buffer
                  </span>
                  <span className="tabular-telemetry text-sm font-bold text-slate-900">
                    {evaluation.rttHighHours.toFixed(1)}h +{' '}
                    {evaluation.bufferHours.toFixed(1)}h ={' '}
                    {requiredHours.toFixed(1)}h
                  </span>
                </div>
              </div>
            </div>

            {/* Visual Survival Runway Comparison */}
            {(() => {
              const scaleMax = Math.max(60, evaluation.rtaLowHours, requiredHours);
              const boxPct = Math.min(100, Math.max(4, (evaluation.rtaLowHours / scaleMax) * 100));
              const transitPct = Math.min(100, (evaluation.rttHighHours / scaleMax) * 100);
              const bufferPct = Math.min(100 - transitPct, (evaluation.bufferHours / scaleMax) * 100);
              const deltaHours = evaluation.rtaLowHours - requiredHours;

              return (
                <div className="mt-4 rounded-xl border border-slate-200/75 bg-white/90 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-700">
                      Visual Cooling Runway vs. Trip Requirement
                    </span>
                    <span
                      className={cn(
                        'tabular-telemetry rounded-full px-2.5 py-0.5 font-bold',
                        deltaHours >= 0
                          ? 'bg-emerald-100 text-[#059669]'
                          : 'bg-red-100 text-[#DC2626]',
                      )}
                    >
                      {deltaHours >= 0
                        ? `+${deltaHours.toFixed(1)}h Safety Surplus`
                        : `−${Math.abs(deltaHours).toFixed(1)}h Cooling Shortfall`}
                    </span>
                  </div>

                  <div className="space-y-2 text-[11px]">
                    <div className="grid grid-cols-12 items-center gap-2">
                      <span className="col-span-3 font-medium text-slate-600 truncate">
                        Box Holds
                      </span>
                      <div className="col-span-7 h-2.5 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={cn(
                            'h-full rounded-full transition-all duration-500 ease-out',
                            isCleared ? 'bg-[#059669]' : 'bg-[#DC2626]',
                          )}
                          style={{ width: `${boxPct}%` }}
                        />
                      </div>
                      <span className="col-span-2 text-right font-bold tabular-telemetry text-slate-900">
                        {evaluation.rtaLowHours.toFixed(1)}h
                      </span>
                    </div>

                    <div className="grid grid-cols-12 items-center gap-2">
                      <span className="col-span-3 font-medium text-slate-600 truncate">
                        Trip + Buffer
                      </span>
                      <div className="col-span-7 flex h-2.5 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full bg-slate-700 transition-all duration-500"
                          style={{ width: `${transitPct}%` }}
                          title={`Transit: ${evaluation.rttHighHours.toFixed(1)}h`}
                        />
                        <div
                          className="h-full bg-amber-400 transition-all duration-500"
                          style={{ width: `${bufferPct}%` }}
                          title={`Safety Buffer: ${evaluation.bufferHours.toFixed(1)}h`}
                        />
                      </div>
                      <span className="col-span-2 text-right font-bold tabular-telemetry text-slate-700">
                        {requiredHours.toFixed(1)}h
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* 4. One-Click Fix Buttons (shown when blocked and NABL is valid) */}
            {!isCleared && !nablLockActive && (
              <div className="mt-4 flex flex-wrap items-center gap-2.5 border-t border-red-200/60 pt-3">
                <span className="text-xs font-bold uppercase tracking-wider text-red-900">
                  Quick Fixes:
                </span>

                <button
                  type="button"
                  disabled={packagingTier === 'vip_pcm_5c'}
                  onClick={() => setPackagingTier('vip_pcm_5c')}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold shadow-xs transition-all duration-200',
                    packagingTier === 'vip_pcm_5c'
                      ? 'cursor-not-allowed bg-slate-200 text-slate-500'
                      : 'cursor-pointer bg-[#059669] text-white hover:bg-emerald-700 hover:-translate-y-0.5',
                  )}
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Upgrade to VIP + +5°C PCM
                </button>

                <button
                  type="button"
                  disabled={departureWindow === 'overnight'}
                  onClick={() => setDepartureWindow('overnight')}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold shadow-xs transition-all duration-200',
                    departureWindow === 'overnight'
                      ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400'
                      : 'cursor-pointer border-slate-300 bg-white text-slate-900 hover:bg-slate-50 hover:-translate-y-0.5',
                  )}
                >
                  <Moon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Shift to 9:00 PM Departure
                </button>
              </div>
            )}
          </div>

          {/* 3. Interactive Holdover Comparison Bar Chart */}
          <HoldoverBarChart
            data={evaluation.holdoverComparison}
            selectedTierId={packagingTier}
            requiredHours={requiredHours}
            onSelectTier={setPackagingTier}
          />

          {/* 5. Dispatch CTA */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3.5 shadow-xs">
            <div className="text-xs text-slate-600">
              {canDispatch ? (
                <span className="font-medium text-emerald-800">
                  Thermal envelope & NABL calibration verified. Ready for active
                  corridor monitoring.
                </span>
              ) : nablLockActive ? (
                <span className="font-medium text-[#DC2626]">
                  Dispatch locked: valid ISO 17025 / NABL probe required.
                </span>
              ) : (
                <span className="font-medium text-[#DC2626]">
                  Dispatch blocked: upgrade packaging or shift departure window
                  to clear {requiredHours.toFixed(1)}h thermal gate.
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={!canDispatch}
              onClick={() => void handleDispatch()}
              className={cn(
                'inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold transition-colors',
                canDispatch
                  ? 'cursor-pointer bg-slate-950 text-white hover:bg-emerald-700 shadow-xs'
                  : 'cursor-not-allowed bg-slate-200 text-slate-500',
              )}
            >
              <span>
                {isDispatching
                  ? 'Dispatching…'
                  : 'Dispatch & Monitor Live →'}
              </span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
