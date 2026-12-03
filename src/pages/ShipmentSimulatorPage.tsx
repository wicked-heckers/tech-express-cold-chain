import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  DoorOpen,
  HardDrive,
  MessageSquareWarning,
  PowerOff,
  RotateCcw,
  ShieldAlert,
  Snowflake,
  ThermometerSun,
  Zap,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import type {
  DriverDiversionAlert,
  ShipmentDetail,
  ShipmentStatus,
  StressScenarioId,
} from '../api/types';
import { AciCoverageChart } from '../components/charts/AciCoverageChart';
import { ThreeZoneTempChart } from '../components/charts/ThreeZoneTempChart';
import { useAppState } from '../context/AppStateContext';
import { getBiologicProfile } from '../data/biologics';
import { cn } from '../lib/cn';

type DriverLanguageKey = keyof DriverDiversionAlert['messages'];

interface StressButtonConfig {
  scenario: StressScenarioId;
  label: string;
  tone: 'amber' | 'crimson' | 'neutral';
  icon: typeof DoorOpen;
}

const STRESS_BUTTONS: readonly StressButtonConfig[] = [
  {
    scenario: 'door_open',
    label: '1. Open Dock Door (15 Min)',
    tone: 'amber',
    icon: DoorOpen,
  },
  {
    scenario: 'compressor_kill',
    label: '2. Kill Compressor on NH-16',
    tone: 'crimson',
    icon: PowerOff,
  },
  {
    scenario: 'ice_pack_freeze',
    label: '3. Inject Unconditioned Ice Pack',
    tone: 'crimson',
    icon: Snowflake,
  },
  {
    scenario: 'heatwave_shift',
    label: '4. Simulate 46°C Heatwave Shift',
    tone: 'amber',
    icon: ThermometerSun,
  },
  {
    scenario: 'reset',
    label: 'Reset Nominal',
    tone: 'neutral',
    icon: RotateCcw,
  },
];

const DRIVER_LANGUAGES: ReadonlyArray<{
  key: DriverLanguageKey;
  label: string;
}> = [
  { key: 'odia', label: 'Odia' },
  { key: 'bengali', label: 'Bengali' },
  { key: 'hindi', label: 'Hindi' },
];

const STATUS_PILL_CLASSES: Record<ShipmentStatus, string> = {
  SAFE: 'border-emerald-200 bg-emerald-50 text-[#059669]',
  WARNING: 'border-amber-200 bg-amber-50 text-[#D97706]',
  LOCKED: 'border-red-200 bg-red-50 text-[#DC2626]',
};

function getStressButtonClass(
  btn: StressButtonConfig,
  isActive: boolean,
  isDisabled: boolean,
): string {
  const base =
    'inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900';

  if (isDisabled) {
    return cn(base, 'cursor-not-allowed opacity-60 border-slate-200 bg-slate-100 text-slate-500');
  }

  if (isActive) {
    if (btn.tone === 'crimson') {
      return cn(
        base,
        'border-[#DC2626] bg-[#DC2626] text-white shadow-xs ring-2 ring-red-200',
      );
    }
    if (btn.tone === 'amber') {
      return cn(
        base,
        'border-[#D97706] bg-[#D97706] text-white shadow-xs ring-2 ring-amber-200',
      );
    }
    return cn(
      base,
      'border-[#059669] bg-[#059669] text-white shadow-xs ring-2 ring-emerald-200',
    );
  }

  if (btn.tone === 'crimson') {
    return cn(
      base,
      'border-red-200 bg-red-50/70 text-[#DC2626] hover:border-red-300 hover:bg-red-100/80',
    );
  }
  if (btn.tone === 'amber') {
    return cn(
      base,
      'border-amber-200 bg-amber-50/70 text-amber-900 hover:border-amber-300 hover:bg-amber-100/80',
    );
  }
  return cn(
    base,
    'border-slate-300 bg-white text-slate-800 hover:border-slate-400 hover:bg-slate-50',
  );
}

function getOpsBannerStyles(
  severity: NonNullable<ShipmentDetail['opsBanner']>['severity'],
): { container: string; title: string; icon: typeof AlertTriangle } {
  switch (severity) {
    case 'crimson':
      return {
        container: 'border-red-300 bg-red-50 text-red-950',
        title: 'text-[#DC2626]',
        icon: ShieldAlert,
      };
    case 'amber':
      return {
        container: 'border-amber-300 bg-amber-50 text-amber-950',
        title: 'text-[#D97706]',
        icon: AlertTriangle,
      };
    case 'emerald':
    default:
      return {
        container: 'border-emerald-300 bg-emerald-50 text-emerald-950',
        title: 'text-[#059669]',
        icon: CheckCircle2,
      };
  }
}

function getTorBarColor(torRemainingPct: number, hardFreezeLockout: boolean): string {
  if (hardFreezeLockout || torRemainingPct < 50) {
    return 'bg-[#DC2626]';
  }
  if (torRemainingPct < 80) {
    return 'bg-[#D97706]';
  }
  return 'bg-[#059669]';
}

/**
 * Centerpiece Red-Team Shipment Simulator & Telemetry Twin (`/shipments/:id`).
 * Exposes 4 deterministic fault-injection stress scenarios + nominal reset,
 * 3-zone thermal telemetry, "Why MKT Lies" freeze-blindness comparison,
 * 5 anti-tamper hardware & TOR cards, Odia/Bengali/Hindi driver rescue alerts,
 * Adaptive Conformal Inference (ACI) coverage chart, and QA Quarantine escalation.
 */
export function ShipmentSimulatorPage() {
  const { id: paramId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const {
    mode,
    activeShipmentId,
    setActiveShipmentId,
    loadShipmentDetail,
    triggerStressTest,
    escalateToQa,
    shipmentDetailsById,
  } = useAppState();

  const shipmentId = paramId ?? activeShipmentId ?? 'SHP-NH16-001';
  const detail = shipmentDetailsById[shipmentId];

  const [loadError, setLoadError] = useState<string | null>(null);
  const [isStressRunning, setIsStressRunning] = useState<boolean>(false);
  const [selectedLang, setSelectedLang] = useState<DriverLanguageKey>('odia');

  useEffect(() => {
    let cancelled = false;
    setActiveShipmentId(shipmentId);
    setLoadError(null);

    void loadShipmentDetail(shipmentId).catch((err: unknown) => {
      if (cancelled) {
        return;
      }
      setLoadError(
        err instanceof Error
          ? err.message
          : `Unable to load telemetry for ${shipmentId}`,
      );
    });

    return () => {
      cancelled = true;
    };
  }, [shipmentId, setActiveShipmentId, loadShipmentDetail, mode]);

  async function handleStressTest(scenario: StressScenarioId) {
    if (isStressRunning) {
      return;
    }
    setIsStressRunning(true);
    try {
      await triggerStressTest(shipmentId, scenario);
    } finally {
      setIsStressRunning(false);
    }
  }

  function handleEscalateToQa() {
    if (!detail) {
      return;
    }
    escalateToQa(detail.summary.id);
    navigate('/qa-audit');
  }

  if (loadError && !detail) {
    return (
      <section className="rounded-xl border border-red-200 bg-red-50 p-6 text-red-950 shadow-xs">
        <h1 className="sr-only">Red-Team Simulator</h1>
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#DC2626]" />
          <div>
            <h2 className="text-base font-semibold text-[#DC2626]">
              Telemetry Twin Unavailable ({shipmentId})
            </h2>
            <p className="mt-1 text-sm text-red-900">{loadError}</p>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="mt-3 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-900 hover:bg-red-100"
            >
              Return to Live Control Tower
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (!detail) {
    return (
      <section
        aria-label="Loading shipment telemetry"
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
      >
        <h1 className="sr-only">Red-Team Simulator</h1>
        <div className="h-6 w-64 animate-pulse rounded-md bg-slate-200" />
        <div className="h-10 w-full animate-pulse rounded-lg bg-slate-100" />
        <div className="h-72 w-full animate-pulse rounded-xl bg-slate-100" />
      </section>
    );
  }

  const biologicProfile = getBiologicProfile(detail.summary.biologicId);
  const opsBannerStyle = detail.opsBanner
    ? getOpsBannerStyles(detail.opsBanner.severity)
    : null;
  const OpsIcon = opsBannerStyle?.icon ?? AlertTriangle;
  const residualFormatted = `${detail.antiTamper.physicsResidualCPerHr >= 0 ? '+' : ''}${detail.antiTamper.physicsResidualCPerHr.toFixed(1)}°C/hr`;
  const isSabotageCurrent = detail.antiTamper.compressorCurrentA === 0;
  const isFoulingCurrent = detail.antiTamper.compressorCurrentA > 18;
  const isDoorOpen = detail.antiTamper.doorLightState === 'OPEN / LIGHT';
  const isResidualElevated = detail.antiTamper.physicsResidualCPerHr >= 5;
  const isRescueUrgent =
    detail.activeScenario === 'compressor_kill' ||
    detail.opsBanner?.severity === 'crimson';

  return (
    <div className="space-y-4">
      <h1 className="sr-only">Red-Team Simulator</h1>

      {/* 1. Header & Context Strip */}
      <header
        data-testid="simulator-header"
        className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 shadow-xs"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="tabular-telemetry rounded-md border border-slate-300 bg-slate-950 px-2 py-0.5 text-xs font-bold text-white">
                {detail.summary.id}
              </span>
              <span className="tabular-telemetry rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-800">
                {detail.summary.lotId}
              </span>
              <span className="tabular-telemetry rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-700">
                {detail.summary.corridorId}
              </span>
              <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600">
                {biologicProfile.biologicClass} • Freeze Lockout{' '}
                <strong className="font-semibold text-slate-900">
                  {biologicProfile.freezeLockoutLabel}
                </strong>
              </span>
            </div>

            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="text-xl font-semibold tracking-tight text-slate-950">
                {detail.summary.biologicName}
              </h2>
              <p className="text-sm font-medium text-slate-700">
                {detail.summary.origin} → {detail.summary.destination}
              </p>
              <span className="tabular-telemetry text-xs text-slate-500">
                {detail.summary.etaLabel}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-right">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Thermal Margin
              </div>
              <div className="tabular-telemetry text-xs font-bold text-slate-900">
                RTA {detail.summary.rtaHours.toFixed(1)}h / RTT{' '}
                {detail.summary.rttHours.toFixed(1)}h
              </div>
            </div>

            <span
              className={cn(
                'tabular-telemetry inline-flex items-center rounded-full border px-3 py-1 text-xs font-bold tracking-wide',
                STATUS_PILL_CLASSES[detail.summary.status],
              )}
            >
              {detail.summary.status}
            </span>
          </div>
        </div>
      </header>

      {/* 2. Top Action Bar — 4 Numbered Red-Team Stress Buttons + Reset */}
      <section
        aria-label="Red-Team Stress Injection Controls"
        className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {STRESS_BUTTONS.map((btn) => {
              const Icon = btn.icon;
              const isActive = detail.activeScenario === btn.scenario;
              return (
                <button
                  key={btn.scenario}
                  type="button"
                  disabled={isStressRunning}
                  aria-pressed={isActive}
                  onClick={() => void handleStressTest(btn.scenario)}
                  className={getStressButtonClass(btn, isActive, isStressRunning)}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{btn.label}</span>
                </button>
              );
            })}
          </div>

          {isStressRunning && (
            <span className="tabular-telemetry text-xs font-medium text-slate-500">
              Injecting fault scenario…
            </span>
          )}
        </div>
      </section>

      {/* 3. Semantic Ops Banner */}
      {detail.opsBanner && opsBannerStyle && (
        <section
          data-testid="ops-banner"
          role={detail.opsBanner.severity === 'crimson' ? 'alert' : 'status'}
          className={cn(
            'flex items-start gap-3 rounded-xl border px-4 py-3 shadow-xs',
            opsBannerStyle.container,
          )}
        >
          <OpsIcon
            className={cn('mt-0.5 h-5 w-5 shrink-0', opsBannerStyle.title)}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <h2 className={cn('text-sm font-bold tracking-tight', opsBannerStyle.title)}>
              {detail.opsBanner.title}
            </h2>
            <p className="mt-0.5 text-xs font-medium leading-relaxed">
              {detail.opsBanner.detail}
            </p>
          </div>
        </section>
      )}

      {/* 4. Main Chart (ThreeZoneTempChart) + "Why MKT Lies" Split Card */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="xl:col-span-8">
          <ThreeZoneTempChart
            series={detail.telemetrySeries}
            hardFreezeLockout={detail.hardFreezeLockout}
          />
        </div>

        <aside
          data-testid="why-mkt-lies-card"
          aria-label="Why MKT Lies Comparison"
          className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-xs xl:col-span-4"
        >
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <div>
                <h2 className="text-sm font-bold tracking-tight text-slate-950">
                  Why MKT Lies
                </h2>
                <p className="text-[11px] text-slate-500">
                  Arrhenius MKT Freeze-Blindness vs. Physics Guard
                </p>
              </div>
              <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-mono font-semibold text-slate-600">
                2-NODE TWIN
              </span>
            </div>

            {/* Legacy Side */}
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/80 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Legacy Telemetry
                </span>
                <span
                  className={cn(
                    'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold',
                    detail.uspMktPass
                      ? 'border-emerald-200 bg-emerald-50 text-[#059669]'
                      : 'border-red-200 bg-red-50 text-[#DC2626]',
                  )}
                >
                  {detail.uspMktPass ? 'PASS (≤8°C)' : 'FAIL (>8°C)'}
                </span>
              </div>

              <div className="tabular-telemetry mt-1.5 text-base font-bold text-slate-950">
                USP &lt;1079.2&gt; MKT: {detail.uspMktC.toFixed(2)}°C
              </div>

              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Arrhenius Mean Kinetic Temperature averages exponential heat
                exposure over time, masking lethal &lt;0°C freeze spikes that
                irreversibly denature biologics.
              </p>
            </div>

            {/* TX-BPH-02 Physics Guard Side */}
            <div
              className={cn(
                'mt-3 rounded-lg border p-3',
                detail.hardFreezeLockout
                  ? 'border-red-300 bg-red-50 text-red-950'
                  : 'border-emerald-200 bg-emerald-50/80 text-emerald-950',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider">
                  TX-BPH-02 Physics Guard
                </span>
                {detail.hardFreezeLockout ? (
                  <Snowflake className="h-4 w-4 text-[#DC2626]" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-[#059669]" aria-hidden="true" />
                )}
              </div>

              <div
                className={cn(
                  'mt-1.5 text-xs font-bold tracking-tight',
                  detail.hardFreezeLockout ? 'text-[#DC2626]' : 'text-[#059669]',
                )}
              >
                {detail.hardFreezeLockout
                  ? 'HARD FREEZE LOCKOUT (<0°C) — MANDATORY QUARANTINE'
                  : 'NO FREEZE BREACH — PHYSICS GUARD ACTIVE'}
              </div>

              <p className="mt-1.5 text-xs leading-relaxed">
                {detail.hardFreezeLockout
                  ? `${biologicProfile.name} crossed ${biologicProfile.freezeLockoutLabel}; irreversible cryo-aggregation suspected. Ineligible for LSFO.`
                  : `Glycol core remains above ${biologicProfile.freezeThresholdC}°C threshold. Non-thermal watch: ${biologicProfile.nonThermalFlags.join(' • ')}.`}
              </p>
            </div>
          </div>

          <div className="mt-3 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
            Validated TOR: <span className="font-semibold text-slate-700">{biologicProfile.validatedTorEnvelope}</span>
          </div>
        </aside>
      </div>

      {/* 5. Anti-Tamper & Stability Telemetry Strip (5 Compact Cards) */}
      <section
        data-testid="anti-tamper-strip"
        aria-label="Anti-Tamper and Stability Telemetry"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
      >
        {/* Card 1: Compressor Current (A) */}
        <article
          className={cn(
            'rounded-xl border bg-white p-3.5 shadow-xs',
            isSabotageCurrent
              ? 'border-red-300 bg-red-50/40'
              : isFoulingCurrent
                ? 'border-amber-300 bg-amber-50/40'
                : 'border-slate-200',
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">
              Compressor Current (A)
            </span>
            <Zap
              className={cn(
                'h-4 w-4 shrink-0',
                isSabotageCurrent ? 'text-[#DC2626]' : 'text-slate-500',
              )}
              aria-hidden="true"
            />
          </div>
          <div
            className={cn(
              'tabular-telemetry mt-1.5 text-xl font-bold',
              isSabotageCurrent
                ? 'text-[#DC2626]'
                : isFoulingCurrent
                  ? 'text-[#D97706]'
                  : 'text-slate-950',
            )}
          >
            {detail.antiTamper.compressorCurrentA.toFixed(1)} A
          </div>
          <p className="mt-1 text-[11px] font-medium text-slate-600">
            {detail.antiTamper.compressorNote}
          </p>
          <p className="mt-0.5 text-[10px] text-slate-500">
            11.2 A normal • 0.0 A sabotage • &gt;18 A condenser fouling
          </p>
        </article>

        {/* Card 2: Door / Light State */}
        <article
          className={cn(
            'rounded-xl border bg-white p-3.5 shadow-xs',
            isDoorOpen ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200',
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">
              Door / Light State
            </span>
            <DoorOpen
              className={cn(
                'h-4 w-4 shrink-0',
                isDoorOpen ? 'text-[#D97706]' : 'text-slate-500',
              )}
              aria-hidden="true"
            />
          </div>
          <div
            className={cn(
              'tabular-telemetry mt-1.5 text-lg font-bold',
              isDoorOpen ? 'text-[#D97706]' : 'text-[#059669]',
            )}
          >
            {detail.antiTamper.doorLightState}
          </div>
          <p className="mt-1 text-[11px] font-medium text-slate-600">
            {isDoorOpen
              ? 'Door contact open — photodiode intrusion alert'
              : 'Rear bulkhead sealed — interior dark'}
          </p>
        </article>

        {/* Card 3: Physics Residual (°C/hr) */}
        <article
          className={cn(
            'rounded-xl border bg-white p-3.5 shadow-xs',
            isResidualElevated
              ? 'border-red-300 bg-red-50/40'
              : 'border-slate-200',
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">
              Physics Residual (°C/hr)
            </span>
            <Activity
              className={cn(
                'h-4 w-4 shrink-0',
                isResidualElevated ? 'text-[#DC2626]' : 'text-slate-500',
              )}
              aria-hidden="true"
            />
          </div>
          <div
            className={cn(
              'tabular-telemetry mt-1.5 text-xl font-bold',
              isResidualElevated ? 'text-[#DC2626]' : 'text-slate-950',
            )}
          >
            {residualFormatted}
          </div>
          <p className="mt-1 text-[11px] font-medium text-slate-600">
            {isResidualElevated
              ? 'Active enthalpy drift / tamper spike'
              : '~0.0°C/hr nominal ODE residual'}
          </p>
        </article>

        {/* Card 4: Offline Flash Sync */}
        <article className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">
              Offline Flash Sync
            </span>
            <HardDrive
              className="h-4 w-4 shrink-0 text-slate-500"
              aria-hidden="true"
            />
          </div>
          <div className="tabular-telemetry mt-1.5 text-xs font-bold leading-snug text-slate-950">
            {detail.antiTamper.offlineFlashSynced}/
            {detail.antiTamper.offlineFlashTotal} Dead-Zone Records Synced •{' '}
            {detail.antiTamper.offlineFlashGaps} Gaps
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500">
            Edge SPI NOR flash ring buffer reconciled via cellular burst.
          </p>
        </article>

        {/* Card 5: Molecule TOR Budget */}
        <article className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">
              Molecule TOR Budget
            </span>
            <Cpu className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          </div>
          <div className="tabular-telemetry mt-1.5 text-sm font-bold text-slate-950">
            {detail.antiTamper.torRemainingPct}% TOR Remaining
          </div>
          <div
            role="progressbar"
            aria-label="Molecule TOR Remaining"
            aria-valuenow={detail.antiTamper.torRemainingPct}
            aria-valuemin={0}
            aria-valuemax={100}
            className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100"
          >
            <div
              className={cn(
                'h-full rounded-full transition-all',
                getTorBarColor(
                  detail.antiTamper.torRemainingPct,
                  detail.hardFreezeLockout,
                ),
              )}
              style={{
                width: `${Math.min(100, Math.max(0, detail.antiTamper.torRemainingPct))}%`,
              }}
            />
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500">
            {detail.antiTamper.torConsumedPct}% consumed •{' '}
            {biologicProfile.torBudgetHours}h budget
          </p>
        </article>
      </section>

      {/* 6. Bottom Split — Rescue & Uncertainty Drawer */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Driver Alert & GDP Diversion Preview */}
        <section
          data-testid="driver-rescue-card"
          aria-label="Driver Alert and GDP Diversion Preview"
          className={cn(
            'flex flex-col justify-between rounded-xl border bg-white p-4 shadow-xs lg:col-span-6',
            isRescueUrgent ? 'border-red-300 ring-1 ring-red-100' : 'border-slate-200',
          )}
        >
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquareWarning
                  className={cn(
                    'h-4 w-4 shrink-0',
                    isRescueUrgent ? 'text-[#DC2626]' : 'text-slate-700',
                  )}
                  aria-hidden="true"
                />
                <h2 className="text-sm font-bold tracking-tight text-slate-950">
                  Driver Alert &amp; GDP Diversion Preview
                </h2>
              </div>
              <span
                className={cn(
                  'rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide',
                  isRescueUrgent
                    ? 'border-red-200 bg-red-50 text-[#DC2626]'
                    : 'border-slate-200 bg-slate-50 text-slate-600',
                )}
              >
                {isRescueUrgent ? 'ACTIVE RESCUE DIVERSION' : 'WhatsApp + IVR Ready'}
              </span>
            </div>

            <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950">
              <span className="font-bold">Nearest Verified GDP Hub: </span>
              <span className="font-semibold">
                {detail.driverAlert.nearestGdpHub} — {detail.driverAlert.distanceKm}{' '}
                km
              </span>{' '}
              • {detail.driverAlert.excludedWarning}
            </div>

            {/* Interactive Language Tabs */}
            <div
              role="tablist"
              aria-label="Driver alert language"
              className="mt-3 flex items-center gap-1.5 border-b border-slate-200 pb-2"
            >
              {DRIVER_LANGUAGES.map((lang) => {
                const selected = selectedLang === lang.key;
                return (
                  <button
                    key={lang.key}
                    type="button"
                    role="tab"
                    id={`driver-tab-${lang.key}`}
                    aria-selected={selected}
                    aria-controls={`driver-panel-${lang.key}`}
                    onClick={() => setSelectedLang(lang.key)}
                    className={cn(
                      'rounded-md px-3 py-1 text-xs font-semibold transition-colors',
                      selected
                        ? 'bg-slate-950 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200',
                    )}
                  >
                    {lang.label}
                  </button>
                );
              })}
            </div>

            <div
              role="tabpanel"
              id={`driver-panel-${selectedLang}`}
              aria-labelledby={`driver-tab-${selectedLang}`}
              className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm font-medium leading-relaxed text-slate-900"
            >
              {detail.driverAlert.messages[selectedLang]}
            </div>
          </div>

          <p className="mt-3 text-[11px] text-slate-500">
            Auto-dispatched via WhatsApp Business API + regional voice IVR when
            physics residual exceeds +5.0°C/hr or compressor draw drops to 0.0 A.
          </p>
        </section>

        {/* Right: ACI Coverage Mini-Chart + QA Quarantine Escalation CTA */}
        <div className="flex flex-col justify-between gap-4 lg:col-span-6">
          <AciCoverageChart aci={detail.aci} />

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
            <div>
              <div className="text-xs font-bold text-slate-900">
                EU Annex 16 / 21 CFR Part 11 Escalation
              </div>
              <p className="text-[11px] text-slate-600">
                Route {detail.summary.id} telemetry &amp; freeze/TOR state into
                tamper-evident QA Quarantine Queue.
              </p>
            </div>

            <button
              type="button"
              onClick={handleEscalateToQa}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0f172a] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
            >
              Open QA Quarantine Dossier →
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
