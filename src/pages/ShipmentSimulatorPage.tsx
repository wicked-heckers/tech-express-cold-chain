import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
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
import {
  addCustomDrugFormulation,
  controlSimulator,
  evaluateAllDrugs,
  getShipmentRescueNodes,
  getV1ShipmentDashboard,
  injectSimulatorScenario,
} from '../api/client';
import type {
  AllDrugsEvaluationRow,
  DriverDiversionAlert,
  ShipmentDashboardV1,
  ShipmentDetail,
  ShipmentRescueNodesResponse,
  ShipmentStatus,
  StressScenarioId,
} from '../api/types';
import { AciCoverageChart } from '../components/charts/AciCoverageChart';
import { ThreeZoneTempChart } from '../components/charts/ThreeZoneTempChart';
import { AllDrugsComparator } from '../components/telemetry/AllDrugsComparator';
import { DrugLifeExpectancyStrip } from '../components/telemetry/DrugLifeExpectancyStrip';
import { SpikeTimelineDrawer } from '../components/telemetry/SpikeTimelineDrawer';
import { useAppState } from '../context/AppStateContext';
import { resolveBiologicProfileSafe } from '../data/biologics';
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

function getTorBarColor(torRemainingPct: number): string {
  if (torRemainingPct < 50) {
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
    showToast,
    shipmentDetailsById,
  } = useAppState();

  const shipmentId = paramId ?? activeShipmentId ?? 'SHP-NH16-001';
  const detail = shipmentDetailsById[shipmentId];

  const [loadError, setLoadError] = useState<string | null>(null);
  const [isStressRunning, setIsStressRunning] = useState<boolean>(false);
  const [selectedLang, setSelectedLang] = useState<DriverLanguageKey>('odia');
  const langTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [rescueNodes, setRescueNodes] =
    useState<ShipmentRescueNodesResponse | null>(null);
  const [v1Dashboard, setV1Dashboard] = useState<ShipmentDashboardV1 | null>(null);
  const [allDrugsEval, setAllDrugsEval] = useState<AllDrugsEvaluationRow[]>([]);
  const [selectedSegmentIndex, setSelectedSegmentIndex] = useState<number | null>(null);
  const [isInjectingV1, setIsInjectingV1] = useState<boolean>(false);

  const handleLangTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const count = DRIVER_LANGUAGES.length;
    if (count === 0) {
      return;
    }
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % count;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + count) % count;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = count - 1;
    }
    if (nextIndex === null) {
      return;
    }
    event.preventDefault();
    const nextLang = DRIVER_LANGUAGES[nextIndex];
    if (nextLang) {
      setSelectedLang(nextLang.key);
      langTabRefs.current[nextIndex]?.focus();
    }
  };

  useEffect(() => {
    setSelectedSegmentIndex(null);
    let cancelled = false;
    setLoadError(null);

    void loadShipmentDetail(shipmentId)
      .then(() => {
        if (!cancelled) {
          setActiveShipmentId(shipmentId);
        }
      })
      .catch((err: unknown) => {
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

  useEffect(() => {
    if (mode !== 'LIVE' || import.meta.env.MODE === 'test' || !detail) {
      setRescueNodes(null);
      return;
    }
    let cancelled = false;
    void getShipmentRescueNodes(shipmentId)
      .then((res) => {
        if (!cancelled) {
          setRescueNodes(res);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    mode,
    shipmentId,
    detail?.summary.coordinates[0],
    detail?.summary.coordinates[1],
  ]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      getV1ShipmentDashboard(shipmentId),
      evaluateAllDrugs(shipmentId),
    ])
      .then(([dash, comp]) => {
        if (!cancelled) {
          setV1Dashboard(dash);
          setAllDrugsEval(comp.comparisons);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    shipmentId,
    mode,
    detail?.telemetrySeries.length,
    detail?.antiTamper.offlineFlashTotal,
    detail?.activeScenario,
  ]);

  async function refreshV1Studio() {
    const [dash, comp] = await Promise.all([
      getV1ShipmentDashboard(shipmentId),
      evaluateAllDrugs(shipmentId),
    ]);
    setV1Dashboard(dash);
    setAllDrugsEval(comp.comparisons);
  }

  async function handleToggleSimulator(
    action: 'start' | 'stop',
    speed: '1x' | '10x' | '60x',
  ) {
    const res = await controlSimulator({ action, speed, shipment_id: shipmentId });
    setV1Dashboard((prev) =>
      prev ? { ...prev, simulator_state: res.simulator_state } : prev,
    );
    showToast(
      action === 'start'
        ? `1-Min Hardware Emitter started at ${speed} (${res.simulator_state.interval_seconds}s/tick)`
        : '1-Min Hardware Emitter paused',
      action === 'start' ? 'emerald' : 'amber',
    );
  }

  async function handleInjectV1Scenario(scenario: string) {
    if (isInjectingV1) {
      return;
    }
    setIsInjectingV1(true);
    try {
      await injectSimulatorScenario(scenario, shipmentId);
      await Promise.all([loadShipmentDetail(shipmentId), refreshV1Studio()]);
      showToast(`Injected 1-minute scenario '${scenario}'`, 'amber');
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : `Scenario '${scenario}' failed`,
        'crimson',
      );
    } finally {
      setIsInjectingV1(false);
    }
  }

  async function handleAddCustomFormulation(payload: {
    drug_id: string;
    display_name: string;
    brand_ref: string;
    tor_max_c: number;
    tor_budget_minutes: number;
  }) {
    try {
      await addCustomDrugFormulation(payload);
      await refreshV1Studio();
      showToast(`Added formulation '${payload.display_name}' to catalog`, 'emerald');
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : 'Unable to save formulation',
        'crimson',
      );
    }
  }

  async function handleStressTest(scenario: StressScenarioId) {
    if (isStressRunning) {
      return;
    }
    setIsStressRunning(true);
    try {
      await triggerStressTest(shipmentId, scenario);
    } catch (err: unknown) {
      showToast(
        err instanceof Error
          ? err.message
          : `Failed to trigger scenario '${scenario}'`,
        'crimson',
      );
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

  const biologicProfile = resolveBiologicProfileSafe(detail.summary.biologicId);
  const opsBannerStyle = detail.opsBanner
    ? getOpsBannerStyles(detail.opsBanner.severity)
    : null;
  const OpsIcon = opsBannerStyle?.icon ?? AlertTriangle;
  const residualFormatted = `${detail.antiTamper.physicsResidualCPerHr >= 0 ? '+' : ''}${detail.antiTamper.physicsResidualCPerHr.toFixed(1)}°C/hr`;
  const isActiveReefer =
    detail.summary.packagingTier === 'active_reefer_14ft';
  const isSabotageCurrent =
    isActiveReefer && detail.antiTamper.compressorCurrentA === 0;
  const isFoulingCurrent =
    isActiveReefer && detail.antiTamper.compressorCurrentA > 18;
  const isDoorOpen = detail.antiTamper.doorLightState === 'OPEN / LIGHT';
  const isResidualElevated = detail.antiTamper.physicsResidualCPerHr >= 5;
  const isRescueUrgent =
    detail.activeScenario === 'compressor_kill' ||
    detail.opsBanner?.severity === 'crimson';

  const enrichedTelemetrySeries = detail.telemetrySeries.map((pt, idx) => {
    const match =
      v1Dashboard?.telemetry_1m.find((t) => t.time_label === pt.timeLabel) ??
      v1Dashboard?.telemetry_1m[idx];
    return match
      ? {
          ...pt,
          deltaCore1m: match.delta_core_1m,
          rollingSlope5m: match.rolling_slope_5m,
          ctAmps: match.ct_amps,
          peakShockG: match.peak_shock_g,
          anomalyType: match.anomaly_type,
          commLink: match.comm_link,
        }
      : pt;
  });

  return (
    <div className="space-y-4">
      <h1 className="sr-only">Red-Team Simulator</h1>

      {/* 1. Header & Context Strip */}
      <header
        data-testid="simulator-header"
        className="surface-card animate-rise px-5 py-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <h2 className="text-xl font-bold tracking-tight text-slate-950">
                {detail.summary.biologicName}
              </h2>
              <span className="text-sm font-medium text-slate-500">
                {detail.summary.origin} → {detail.summary.destination}
              </span>
            </div>

            <div
              className="flex flex-wrap items-center gap-2 text-xs text-slate-500"
              title={`${biologicProfile.biologicClass} • Freeze Lockout ${biologicProfile.freezeLockoutLabel}`}
            >
              <span className="tabular-telemetry rounded-md bg-slate-900 px-2 py-0.5 text-[11px] font-semibold text-white">
                {detail.summary.id}
              </span>
              <span className="tabular-telemetry rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                {detail.summary.lotId}
              </span>
              <span className="tabular-telemetry rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                {detail.summary.corridorId}
              </span>
              <span className="tabular-telemetry text-[11px] text-slate-400">
                Freeze limit {biologicProfile.freezeLockoutLabel}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-1.5 text-right">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Cooling Left vs. Trip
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
        className="surface-card animate-rise stagger-1 p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Try a Scenario:
            </span>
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
              Simulating…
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

      {/* 3b. Drug Life-Expectancy & Stability Hero Strip */}
      {v1Dashboard && (
        <DrugLifeExpectancyStrip
          drug={v1Dashboard.drug}
          summary={v1Dashboard.life_expectancy_summary}
          formulationBrand={v1Dashboard.shipment.formulation_brand}
        />
      )}

      {/* 4. Main Chart (ThreeZoneTempChart) + "Why MKT Lies" Split Card */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-8">
          <ThreeZoneTempChart
            series={enrichedTelemetrySeries}
            hardFreezeLockout={detail.hardFreezeLockout}
            highlightedSegments={v1Dashboard?.highlighted_segments ?? []}
            selectedSegmentIndex={selectedSegmentIndex}
            torMaxTempC={v1Dashboard?.drug.tor_max_c}
          />
          {v1Dashboard && (
            <SpikeTimelineDrawer
              segments={v1Dashboard.highlighted_segments}
              selectedSegmentIndex={selectedSegmentIndex}
              onSelectSegment={setSelectedSegmentIndex}
            />
          )}
        </div>

        <aside
          data-testid="why-mkt-lies-card"
          aria-label="Why MKT Lies Comparison"
          className="flex flex-col justify-between surface-card p-4 xl:col-span-4"
        >
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <div>
                <h2 className="text-sm font-bold tracking-tight text-slate-950">
                  Why MKT Lies
                </h2>
                <p className="text-[11px] text-slate-500">
                  Old average check vs. real-time freeze protection
                </p>
              </div>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-mono font-semibold text-slate-600">
                2-NODE TWIN
              </span>
            </div>

            {/* Legacy Side */}
            <div className="mt-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                  Standard Sensor Average
                </span>
                <span
                  className={cn(
                    'inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-bold',
                    detail.uspMktPass
                      ? 'border-emerald-200 bg-emerald-50 text-[#059669]'
                      : 'border-red-200 bg-red-50 text-[#DC2626]',
                  )}
                >
                  {detail.uspMktPass ? 'PASS (≤8°C)' : 'FAIL (>8°C)'}
                </span>
              </div>

              <div className="tabular-telemetry mt-1 text-base font-bold text-slate-950">
                USP &lt;1079.2&gt; MKT: {detail.uspMktC.toFixed(2)}°C
              </div>

              <p className="mt-1 text-xs text-slate-600">
                Averages smooth out short, fatal freezing dips.
              </p>

              <details className="mt-1.5 text-[11px] text-slate-500">
                <summary className="cursor-pointer font-medium text-slate-600 hover:text-slate-900">
                  How MKT hides freezing
                </summary>
                <p className="mt-1 leading-relaxed text-slate-600">
                  Arrhenius Mean Kinetic Temperature averages exponential heat
                  exposure over time, masking lethal &lt;0°C freeze spikes that
                  irreversibly denature biologics.
                </p>
              </details>
            </div>

            {/* TX-BPH-02 Physics Guard Side */}
            <div
              className={cn(
                'mt-3 rounded-xl border p-3',
                detail.hardFreezeLockout
                  ? 'border-red-200 bg-red-50/80 text-red-950'
                  : 'border-emerald-200 bg-emerald-50/70 text-emerald-950',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider">
                  BioShield Freeze Check
                </span>
                {detail.hardFreezeLockout ? (
                  <Snowflake className="h-4 w-4 text-[#DC2626]" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-[#059669]" aria-hidden="true" />
                )}
              </div>

              <div
                className={cn(
                  'mt-1 text-xs font-bold tracking-tight',
                  detail.hardFreezeLockout ? 'text-[#DC2626]' : 'text-[#059669]',
                )}
              >
                {detail.hardFreezeLockout
                  ? 'HARD FREEZE LOCKOUT (<0°C) — MANDATORY QUARANTINE'
                  : 'NO FREEZE BREACH — PHYSICS GUARD ACTIVE'}
              </div>

              <p className="mt-1 text-xs leading-snug">
                {detail.hardFreezeLockout
                  ? `${biologicProfile.name} crossed ${biologicProfile.freezeLockoutLabel} — batch damaged & ineligible for redistribution.`
                  : `Liquid core stayed safely above ${biologicProfile.freezeThresholdC}°C.`}
              </p>
            </div>
          </div>

          <div className="mt-3 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
            Safe Out-of-Fridge Limit: <span className="font-semibold text-slate-700">{biologicProfile.validatedTorEnvelope}</span>
          </div>
        </aside>
      </div>

      {/* 5. Anti-Tamper & Stability Telemetry Strip (5 Clean Cards) */}
      <section
        data-testid="anti-tamper-strip"
        aria-label="Anti-Tamper and Stability Telemetry"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
      >
        {/* Card 1: Compressor Current (A) */}
        <article
          title="11.2 A normal • 0.0 A sabotage • >18 A condenser fouling"
          className={cn(
            'surface-card-interactive p-3.5',
            isSabotageCurrent
              ? 'border-red-300 bg-red-50/40'
              : isFoulingCurrent
                ? 'border-amber-300 bg-amber-50/40'
                : '',
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-500">
              Compressor Current (A)
            </span>
            <Zap
              className={cn(
                'h-4 w-4 shrink-0',
                isSabotageCurrent ? 'text-[#DC2626]' : 'text-slate-400',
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
          <p className="mt-1 text-[11px] font-medium text-slate-600 line-clamp-1">
            {!isActiveReefer
              ? 'Passive Thermal Shipper (No Compressor)'
              : isSabotageCurrent
                ? 'Cooling unit off while moving'
                : isFoulingCurrent
                  ? 'High draw — check condenser'
                  : 'Cooling unit running normally'}
          </p>
        </article>

        {/* Card 2: Door / Light State */}
        <article
          className={cn(
            'surface-card-interactive p-3.5',
            isDoorOpen ? 'border-amber-300 bg-amber-50/40' : '',
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-500">
              Door / Light State
            </span>
            <DoorOpen
              className={cn(
                'h-4 w-4 shrink-0',
                isDoorOpen ? 'text-[#D97706]' : 'text-slate-400',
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
          <p className="mt-1 text-[11px] font-medium text-slate-600 line-clamp-1">
            {isDoorOpen ? 'Cargo door open now' : 'Cargo seal intact & dark'}
          </p>
        </article>

        {/* Card 3: Physics Residual (°C/hr) */}
        <article
          title="Compares expected vs. actual warming rate (~0.0°C/hr normal)"
          className={cn(
            'surface-card-interactive p-3.5',
            isResidualElevated ? 'border-red-300 bg-red-50/40' : '',
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-500">
              Physics Residual (°C/hr)
            </span>
            <Activity
              className={cn(
                'h-4 w-4 shrink-0',
                isResidualElevated ? 'text-[#DC2626]' : 'text-slate-400',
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
          <p className="mt-1 text-[11px] font-medium text-slate-600 line-clamp-1">
            {isResidualElevated ? 'Rapid abnormal heat leak!' : 'Insulation holding steady'}
          </p>
        </article>

        {/* Card 4: Offline Flash Sync */}
        <article
          title="Edge SPI NOR flash ring buffer reconciled via cellular burst"
          className="surface-card-interactive p-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-500">
              Offline Flash Sync
            </span>
            <HardDrive
              className="h-4 w-4 shrink-0 text-slate-400"
              aria-hidden="true"
            />
          </div>
          <div className="tabular-telemetry mt-1.5 text-lg font-bold text-slate-950">
            {detail.antiTamper.offlineFlashGaps === 0 ? '100% Synced' : `${detail.antiTamper.offlineFlashGaps} Gaps`}
          </div>
          <p className="mt-1 text-[11px] font-medium text-slate-500 line-clamp-1">
            {detail.antiTamper.offlineFlashSynced}/{detail.antiTamper.offlineFlashTotal} Dead-Zone Records Synced • {detail.antiTamper.offlineFlashGaps} Gaps
          </p>
        </article>

        {/* Card 5: Molecule TOR Budget */}
        <article className="surface-card-interactive p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-500">
              Molecule TOR Budget
            </span>
            {detail.hardFreezeLockout ? (
              <span className="rounded-full bg-red-100 px-1.5 py-0.5 text-[9.5px] font-mono font-bold text-[#DC2626]">
                FROZEN
              </span>
            ) : (
              <Cpu className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            )}
          </div>
          <div className="tabular-telemetry mt-1.5 text-base font-bold text-slate-950">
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
                'h-full rounded-full transition-all duration-500',
                getTorBarColor(detail.antiTamper.torRemainingPct),
              )}
              style={{
                width: `${Math.min(100, Math.max(0, detail.antiTamper.torRemainingPct))}%`,
              }}
            />
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500">
            {detail.antiTamper.torConsumedPct}% heat budget used ({biologicProfile.torBudgetHours}h max)
          </p>
        </article>
      </section>

      {/* 5b. Cross-Drug 6-Biologic Counterfactual Comparator & 1-Min Simulator */}
      {v1Dashboard && allDrugsEval.length > 0 && (
        <AllDrugsComparator
          comparisons={allDrugsEval}
          activeDrugId={v1Dashboard.drug.drug_id}
          simulatorState={v1Dashboard.simulator_state}
          onToggleSimulator={handleToggleSimulator}
          onInjectV1Scenario={handleInjectV1Scenario}
          onAddCustomFormulation={handleAddCustomFormulation}
          isInjecting={isInjectingV1}
        />
      )}

      {/* 6. Bottom Split — Rescue & Uncertainty Drawer */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Driver Alert & GDP Diversion Preview */}
        <section
          data-testid="driver-rescue-card"
          aria-label="Driver Alert and GDP Diversion Preview"
          title="Auto-dispatched via WhatsApp Business API + regional voice IVR when physics residual exceeds +5.0°C/hr or compressor draw drops to 0.0 A."
          className={cn(
            'flex flex-col justify-between surface-card p-4 lg:col-span-6',
            isRescueUrgent ? 'border-red-300 ring-1 ring-red-100' : '',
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
                  Driver Alert &amp; Safe Cold Hub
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

            {rescueNodes?.rural_rescue_desert ? (
              <div className="mt-3 rounded-xl border border-red-200/90 bg-red-50/90 px-3 py-2 text-xs text-red-900">
                <span className="font-bold">
                  Rural Rescue Desert Detected (150 km):{' '}
                </span>
                <span>
                  {rescueNodes.fallback_action.replaceAll('_', ' ')} •{' '}
                  {rescueNodes.excluded_agri_count} nearby agri/potato cold stores
                  excluded by GDP filter
                  {rescueNodes.insurance_evidence
                    ? ` • ${rescueNodes.insurance_evidence.scheme}`
                    : ''}
                </span>
              </div>
            ) : (
              <div className="mt-3 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950">
                <span className="font-bold">Nearest Verified GDP Hub: </span>
                <span className="font-semibold">
                  {rescueNodes?.verified_gdp_nodes?.[0]
                    ? `${rescueNodes.verified_gdp_nodes[0].name} — ${rescueNodes.verified_gdp_nodes[0].road_distance_km.toFixed(1)} km (ETA ${rescueNodes.verified_gdp_nodes[0].eta_hours.toFixed(1)}h, ${rescueNodes.verified_gdp_nodes[0].backup_dg_hours}h DG)`
                    : `${detail.driverAlert.nearestGdpHub} — ${detail.driverAlert.distanceKm} km`}
                </span>{' '}
                •{' '}
                {rescueNodes
                  ? `${rescueNodes.excluded_agri_count} agri/potato stores excluded`
                  : detail.driverAlert.excludedWarning}
              </div>
            )}

            {/* Interactive Language Tabs */}
            <div
              role="tablist"
              aria-label="Driver alert language"
              className="mt-3 flex items-center gap-1.5 border-b border-slate-100 pb-2"
            >
              {DRIVER_LANGUAGES.map((lang, index) => {
                const selected = selectedLang === lang.key;
                return (
                  <button
                    key={lang.key}
                    ref={(el) => {
                      langTabRefs.current[index] = el;
                    }}
                    type="button"
                    role="tab"
                    id={`driver-tab-${lang.key}`}
                    aria-selected={selected}
                    aria-controls={`driver-panel-${lang.key}`}
                    tabIndex={selected ? 0 : -1}
                    onKeyDown={(event) => handleLangTabKeyDown(event, index)}
                    onClick={() => setSelectedLang(lang.key)}
                    className={cn(
                      'rounded-lg px-3 py-1 text-xs font-semibold transition-all',
                      selected
                        ? 'bg-[#0B0F17] text-white shadow-xs'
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
              className="mt-3 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5 text-sm font-medium leading-relaxed text-slate-900"
            >
              {detail.driverAlert.messages[selectedLang]}
            </div>
          </div>
        </section>

        {/* Right: ACI Coverage Mini-Chart + QA Quarantine Escalation CTA */}
        <div className="flex flex-col justify-between gap-4 lg:col-span-6">
          <AciCoverageChart aci={detail.aci} />

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#0B0F17] px-5 py-4 text-white shadow-md">
            <div>
              <div className="text-xs font-bold tracking-tight text-white">
                Ready for Quality Review?
              </div>
              <p className="text-[11px] text-slate-400">
                Send {detail.summary.id} to human QA sign-off &amp; audit trail.
              </p>
            </div>

            <button
              type="button"
              onClick={handleEscalateToQa}
              className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition-all duration-200 hover:bg-orange-400 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400"
            >
              Open QA Quarantine Dossier →
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
