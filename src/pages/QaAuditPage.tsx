import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCheck2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
} from 'lucide-react';
import { downloadAuditPdf } from '../api/client';
import type {
  QaDispositionStatus,
  QaDossier,
  QaLane,
  QaSignOffRequest,
} from '../api/types';
import { QaSignOffModal } from '../components/qa/QaSignOffModal';
import { useAppState } from '../context/AppStateContext';
import { cn } from '../lib/cn';
import { verifyHashChainLinkage } from '../lib/hashChain';

const FREEZE_LOCKOUT_LSFO_TEXT =
  'IRREVERSIBLE FREEZE DAMAGE → Reject & Destroy (LSFO Ineligible)';

const LANE_TABS: ReadonlyArray<{ lane: QaLane; label: string }> = [
  {
    lane: 'ZERO_TOUCH_RELEASED',
    label: 'Lane 1 — Deterministic Zero-Touch Released',
  },
  {
    lane: 'MANDATORY_QUARANTINE_HOLD',
    label: 'Lane 2 — Mandatory Quarantine Hold',
  },
];

const DISPOSITION_STATUS_STYLES: Record<QaDispositionStatus, string> = {
  PENDING_QA: 'border-amber-200 bg-amber-50 text-[#D97706]',
  RELEASED_ZERO_TOUCH: 'border-emerald-200 bg-emerald-50 text-[#059669]',
  'SIGNED & LOCKED': 'border-slate-300 bg-slate-900 text-white',
};

function resolveInitialSelection(
  qaQueue: QaDossier[],
  activeShipmentId: string,
): { lane: QaLane; shipmentId: string | null } {
  const lane2 = qaQueue.filter(
    (item) => item.lane === 'MANDATORY_QUARANTINE_HOLD',
  );
  const lane1 = qaQueue.filter((item) => item.lane === 'ZERO_TOUCH_RELEASED');

  if (lane2.some((item) => item.shipmentId === activeShipmentId)) {
    return { lane: 'MANDATORY_QUARANTINE_HOLD', shipmentId: activeShipmentId };
  }
  if (lane2.length > 0) {
    return {
      lane: 'MANDATORY_QUARANTINE_HOLD',
      shipmentId: lane2[0].shipmentId,
    };
  }
  if (lane1.length > 0) {
    return { lane: 'ZERO_TOUCH_RELEASED', shipmentId: lane1[0].shipmentId };
  }
  return { lane: 'MANDATORY_QUARANTINE_HOLD', shipmentId: null };
}

function getLsfoBadgeSpec(dossier: QaDossier): {
  toneClass: string;
  text: string;
  isFreeze: boolean;
} {
  if (dossier.freezeLocked) {
    return {
      toneClass: 'border-red-300 bg-red-50 text-[#DC2626]',
      text: FREEZE_LOCKOUT_LSFO_TEXT,
      isFreeze: true,
    };
  }
  if (dossier.lsfoEligible) {
    return {
      toneClass: 'border-amber-300 bg-amber-50 text-amber-950',
      text: dossier.lsfoRoutingText,
      isFreeze: false,
    };
  }
  if (dossier.status === 'RELEASED_ZERO_TOUCH') {
    return {
      toneClass: 'border-emerald-200 bg-emerald-50 text-[#059669]',
      text: dossier.lsfoRoutingText,
      isFreeze: false,
    };
  }
  return {
    toneClass: 'border-red-300 bg-red-50 text-[#DC2626]',
    text: dossier.lsfoRoutingText || FREEZE_LOCKOUT_LSFO_TEXT,
    isFreeze: true,
  };
}

function truncateHash(hash: string): string {
  if (hash.length <= 14) {
    return hash;
  }
  return `${hash.slice(0, 12)}…`;
}

/**
 * Page 4 (`/qa-audit`): EU Annex 16 & FDA 21 CFR Part 11 QA disposition console
 * separating zero-touch releases from mandatory quarantine holds with dynamic
 * LSFO routing, SHA-256 hash chain verification, ALCOA+ PDF export, and e-signature.
 */
export function QaAuditPage() {
  const { qaQueue, activeShipmentId, signOffQaBatch, showToast } =
    useAppState();

  const lane1Items = useMemo(
    () => qaQueue.filter((item) => item.lane === 'ZERO_TOUCH_RELEASED'),
    [qaQueue],
  );
  const lane2Items = useMemo(
    () => qaQueue.filter((item) => item.lane === 'MANDATORY_QUARANTINE_HOLD'),
    [qaQueue],
  );

  const [selection, setSelection] = useState<{
    lane: QaLane;
    shipmentId: string | null;
  }>(() => resolveInitialSelection(qaQueue, activeShipmentId));
  const activeLane = selection.lane;
  const selectedShipmentId = selection.shipmentId;
  const [isSignOffOpen, setIsSignOffOpen] = useState(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [copiedHashKey, setCopiedHashKey] = useState<string | null>(null);

  const prevQueueLengthRef = useRef<number>(qaQueue.length);
  const prevActiveShipmentIdRef = useRef<string>(activeShipmentId);
  const prevLane2HasActiveRef = useRef<boolean>(
    lane2Items.some((item) => item.shipmentId === activeShipmentId),
  );
  const hasUserInteractedRef = useRef<boolean>(false);
  const laneTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const prevQueueLength = prevQueueLengthRef.current;
    prevQueueLengthRef.current = qaQueue.length;

    if (qaQueue.length === 0) {
      return;
    }

    const lane2HasActive = lane2Items.some(
      (item) => item.shipmentId === activeShipmentId,
    );
    const activeIdChanged = prevActiveShipmentIdRef.current !== activeShipmentId;
    const newlyInLane2 = !prevLane2HasActiveRef.current && lane2HasActive;

    prevActiveShipmentIdRef.current = activeShipmentId;
    prevLane2HasActiveRef.current = lane2HasActive;

    if ((activeIdChanged || newlyInLane2) && lane2HasActive) {
      setSelection({
        lane: 'MANDATORY_QUARANTINE_HOLD',
        shipmentId: activeShipmentId,
      });
      return;
    }

    const justHydrated = prevQueueLength === 0;
    const selectedRemoved =
      selectedShipmentId !== null &&
      !qaQueue.some((item) => item.shipmentId === selectedShipmentId);

    if ((justHydrated && selectedShipmentId === null) || selectedRemoved) {
      setSelection((prev) => {
        if (hasUserInteractedRef.current && justHydrated && !selectedRemoved) {
          return prev;
        }
        return resolveInitialSelection(qaQueue, activeShipmentId);
      });
    }
  }, [qaQueue, lane2Items, activeShipmentId, selectedShipmentId]);

  const visibleQueueItems =
    activeLane === 'MANDATORY_QUARANTINE_HOLD' ? lane2Items : lane1Items;

  const selectedDossier = useMemo(() => {
    const inVisible = visibleQueueItems.find(
      (item) => item.shipmentId === selectedShipmentId,
    );
    return inVisible ?? visibleQueueItems[0] ?? null;
  }, [visibleQueueItems, selectedShipmentId]);

  const handleSelectLane = (lane: QaLane) => {
    hasUserInteractedRef.current = true;
    const laneItems =
      lane === 'MANDATORY_QUARANTINE_HOLD' ? lane2Items : lane1Items;
    const keepCurrent = laneItems.some(
      (item) => item.shipmentId === selectedShipmentId,
    );
    setSelection({
      lane,
      shipmentId: keepCurrent
        ? selectedShipmentId
        : (laneItems[0]?.shipmentId ?? null),
    });
  };

  const handleDownloadPdf = async () => {
    if (!selectedDossier || isDownloadingPdf) {
      return;
    }
    setIsDownloadingPdf(true);
    try {
      const download = await downloadAuditPdf(selectedDossier.shipmentId);
      try {
        const anchor = document.createElement('a');
        anchor.href = download.url;
        anchor.download = download.filename;
        anchor.style.display = 'none';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
      } finally {
        download.revoke();
      }
      showToast(
        download.auditSha256
          ? `ALCOA+ Audit PDF downloaded for ${selectedDossier.shipmentId} • X-Audit-SHA256: ${download.auditSha256.slice(0, 16)}…`
          : `ALCOA+ Audit PDF downloaded for ${selectedDossier.shipmentId}`,
        'emerald',
      );
    } catch {
      showToast(
        `Failed to download ALCOA+ Audit PDF for ${selectedDossier.shipmentId}`,
        'crimson',
      );
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  const handleSignOffSubmit = async (body: QaSignOffRequest) => {
    if (!selectedDossier) {
      return;
    }
    const updated = await signOffQaBatch(selectedDossier.shipmentId, body);
    setIsSignOffOpen(false);
    showToast(
      `Batch ${updated.shipmentId} signed & locked by ${body.qaOfficerName} (${body.disposition})`,
      'emerald',
    );
  };

  const handleCopyHash = async (key: string, hash: string) => {
    if (!navigator.clipboard?.writeText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedHashKey(key);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopiedHashKey((prev) => (prev === key ? null : prev));
      }, 1500);
    } catch {
      // Clipboard may be unavailable in restricted contexts; title attribute preserves full hash.
    }
  };

  const handleLaneTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const count = LANE_TABS.length;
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
    const nextTab = LANE_TABS[nextIndex];
    if (nextTab) {
      handleSelectLane(nextTab.lane);
      laneTabRefs.current[nextIndex]?.focus();
    }
  };

  const hasChainEntries = (selectedDossier?.hashChain.length ?? 0) > 0;
  const isChainVerified =
    selectedDossier && hasChainEntries
      ? verifyHashChainLinkage(selectedDossier.hashChain) &&
        selectedDossier.chainIntegrityVerified
      : false;

  const lsfoBadge = selectedDossier ? getLsfoBadgeSpec(selectedDossier) : null;

  const isSignOffDisabled =
    !selectedDossier ||
    selectedDossier.status === 'SIGNED & LOCKED' ||
    selectedDossier.status === 'RELEASED_ZERO_TOUCH';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-4 px-6 py-5 animate-rise">
        <div>
          <p className="text-[11px] font-mono font-bold uppercase tracking-wider text-indigo-600">
            EU Annex 16 / FDA 21 CFR Part 11
          </p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900">
            QA Disposition &amp; GxP Audit Trail
          </h1>
          <p className="mt-1 text-xs text-slate-500 font-medium">
            Clean shipments auto-pass in Lane 1; flagged batches wait in Lane 2 for a human QA decision.
          </p>
        </div>

        {/* Two-Lane Queue Tabs (Moveon. Pill Bar) */}
        <div
          role="tablist"
          aria-label="QA disposition queue lanes"
          className="inline-flex flex-wrap items-center gap-1 rounded-full border border-white/90 bg-white/55 backdrop-blur-xl p-1.5 shadow-xs"
        >
          {LANE_TABS.map((tab, index) => {
            const selected = activeLane === tab.lane;
            const count =
              tab.lane === 'MANDATORY_QUARANTINE_HOLD'
                ? lane2Items.length
                : lane1Items.length;
            return (
              <button
                key={tab.lane}
                ref={(el) => {
                  laneTabRefs.current[index] = el;
                }}
                id={`qa-lane-tab-${tab.lane}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`qa-lane-panel-${tab.lane}`}
                tabIndex={selected ? 0 : -1}
                onKeyDown={(event) => handleLaneTabKeyDown(event, index)}
                onClick={() => handleSelectLane(tab.lane)}
                className={cn(
                  'inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-all',
                  selected
                    ? 'bg-[#151B28] text-white shadow-sm'
                    : 'text-slate-600 hover:bg-white/80 hover:text-slate-900',
                )}
              >
                <span>{tab.label}</span>
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-[10px] font-mono font-bold tabular-telemetry',
                    selected
                      ? 'bg-white/20 text-white'
                      : 'bg-white text-slate-700',
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Split Workspace */}
      <div
        role="tabpanel"
        id={`qa-lane-panel-${activeLane}`}
        aria-labelledby={`qa-lane-tab-${activeLane}`}
        className="grid grid-cols-1 gap-5 lg:grid-cols-12"
      >
        {/* Left: Lane Batch Queue */}
        <aside
          aria-label="QA batch queue"
          data-testid="qa-queue-list"
          className="space-y-2.5 lg:col-span-4"
        >
          {visibleQueueItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">
              No batch dossiers currently queued in this lane.
            </div>
          ) : (
            visibleQueueItems.map((item) => {
              const isSelected =
                selectedDossier?.shipmentId === item.shipmentId;
              return (
                <button
                  key={item.shipmentId}
                  type="button"
                  onClick={() => {
                    hasUserInteractedRef.current = true;
                    setSelection((prev) => ({
                      ...prev,
                      shipmentId: item.shipmentId,
                    }));
                  }}
                  className={cn(
                    'w-full rounded-2xl border p-4 text-left transition-all',
                    isSelected
                      ? 'border-indigo-500/35 bg-white shadow-[0_14px_30px_-14px_rgba(15,23,42,0.18)] ring-1 ring-indigo-500/20'
                      : 'border-white/90 bg-white/65 backdrop-blur-md hover:bg-white/90',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-mono font-bold text-slate-900">
                        {item.shipmentId}
                      </div>
                      <div className="mt-0.5 truncate text-sm font-semibold text-slate-950">
                        {item.biologicName}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-slate-500">
                        {item.lotId} • {item.corridorId}
                      </div>
                    </div>
                    <span
                      className={cn(
                        'shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-mono font-semibold',
                        DISPOSITION_STATUS_STYLES[item.status],
                      )}
                    >
                      {item.status}
                    </span>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] font-mono">
                    {item.freezeLocked ? (
                      <span className="inline-flex items-center gap-1 rounded bg-red-50 px-2 py-0.5 font-semibold text-[#DC2626]">
                        <Snowflake className="h-3 w-3" aria-hidden="true" />
                        HARD FREEZE LOCKOUT
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-slate-700">
                        TOR {item.torConsumedPct}%
                      </span>
                    )}
                    <span className="text-slate-500">
                      MKT {item.uspMktC.toFixed(2)}°C
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </aside>

        {/* Right: Dossier Panel & SHA-256 Chain */}
        <div className="space-y-5 lg:col-span-8">
          {selectedDossier ? (
            <>
              {/* Batch Dossier Panel */}
              <section
                data-testid="qa-dossier-panel"
                aria-label="Batch disposition dossier"
                className="glass-card p-5 sm:p-6"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200/70 pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-[#151B28] px-2.5 py-0.5 text-xs font-mono font-bold text-white">
                        {selectedDossier.shipmentId}
                      </span>
                      <span className="rounded-full bg-white/80 border border-white px-2.5 py-0.5 text-xs font-mono text-slate-600">
                        {selectedDossier.corridorId}
                      </span>
                    </div>
                    <h2 className="mt-1.5 text-lg font-semibold text-slate-950">
                      {selectedDossier.biologicName}{' '}
                      <span className="text-sm font-mono font-normal text-slate-500">
                        ({selectedDossier.lotId})
                      </span>
                    </h2>
                  </div>

                  <span
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-mono font-semibold',
                      DISPOSITION_STATUS_STYLES[selectedDossier.status],
                    )}
                  >
                    {selectedDossier.status === 'SIGNED & LOCKED' ? (
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : null}
                    {selectedDossier.status}
                  </span>
                </div>

                {/* Dynamic LSFO Routing Badge */}
                {lsfoBadge ? (
                  <div
                    data-testid="lsfo-routing-badge"
                    className={cn(
                      'mt-4 flex items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs font-semibold',
                      lsfoBadge.toneClass,
                    )}
                  >
                    {lsfoBadge.isFreeze ? (
                      <ShieldAlert
                        className="h-4 w-4 shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <CheckCircle2
                        className="h-4 w-4 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span>{lsfoBadge.text}</span>
                  </div>
                ) : null}

                {/* Clinical & Calibration Telemetry Grid */}
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Drug &amp; Lot ID
                    </div>
                    <div className="mt-1 text-sm font-semibold text-slate-950">
                      {selectedDossier.biologicName}
                    </div>
                    <div className="mt-0.5 text-xs font-mono text-slate-600">
                      {selectedDossier.lotId}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Sensor NABL ID &amp; Expiry
                    </div>
                    <div className="mt-1 text-sm font-mono font-semibold text-slate-950">
                      {selectedDossier.nablCertId}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-xs font-mono text-slate-600">
                      <span>{selectedDossier.nablExpiry}</span>
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.2 text-[10px] font-semibold',
                          selectedDossier.nablValid
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-red-100 text-red-800',
                        )}
                      >
                        {selectedDossier.nablValid ? 'VALID' : 'EXPIRED'}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Freeze Lockout Status
                    </div>
                    <div
                      className={cn(
                        'mt-1 text-xs font-mono font-bold',
                        selectedDossier.freezeLocked
                          ? 'text-[#DC2626]'
                          : 'text-[#059669]',
                      )}
                    >
                      {selectedDossier.freezeLocked
                        ? 'HARD FREEZE LOCKOUT'
                        : 'NO FREEZE BREACH'}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600">
                      {selectedDossier.freezeLocked
                        ? 'Irreversible crystallization gate tripped'
                        : 'Zero sub-threshold freeze excursions'}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      % TOR Consumed
                    </div>
                    <div className="mt-1 text-lg font-mono font-bold tabular-telemetry text-slate-950">
                      {selectedDossier.torConsumedPct}%
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className={cn(
                          'h-full rounded-full transition-all',
                          selectedDossier.freezeLocked
                            ? 'bg-[#DC2626]'
                            : selectedDossier.torConsumedPct > 20
                              ? 'bg-[#D97706]'
                              : 'bg-[#059669]',
                        )}
                        style={{
                          width: `${Math.min(100, Math.max(4, selectedDossier.torConsumedPct))}%`,
                        }}
                      />
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Batch Disposition Status
                    </div>
                    <div className="mt-1 text-xs font-mono font-bold text-slate-950">
                      {selectedDossier.status}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600">
                      {selectedDossier.lane === 'MANDATORY_QUARANTINE_HOLD'
                        ? 'Lane 2 — Human QP Sign-Off Gate'
                        : 'Lane 1 — Deterministic Zero-Touch'}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        USP MKT
                      </span>
                      <span className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-mono font-semibold text-slate-700">
                        Secondary Audit Metric Only
                      </span>
                    </div>
                    <div className="mt-1 text-lg font-mono font-bold tabular-telemetry text-slate-950">
                      {selectedDossier.uspMktC.toFixed(2)}°C
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      Never overrides freeze or TOR lockout
                    </div>
                  </div>
                </div>

                {/* Signed Officer Metadata Banner (when signed & locked or zero-touch) */}
                {selectedDossier.status === 'SIGNED & LOCKED' &&
                selectedDossier.signedBy ? (
                  <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs text-emerald-950">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold">
                        <FileCheck2 className="h-4 w-4 text-[#059669]" aria-hidden="true" />
                        21 CFR Part 11 Signature Locked by{' '}
                        <span className="font-bold">
                          {selectedDossier.signedBy}
                        </span>
                        {selectedDossier.qpLicenseId ? (
                          <span className="font-mono text-[11px] text-emerald-800">
                            ({selectedDossier.qpLicenseId})
                          </span>
                        ) : null}
                      </span>
                      <span className="font-mono text-[11px] text-emerald-800">
                        {selectedDossier.disposition} •{' '}
                        {selectedDossier.signedAtIst}
                      </span>
                    </div>
                    {selectedDossier.justification ? (
                      <p className="mt-1.5 text-slate-700">
                        {selectedDossier.justification}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {selectedDossier.status === 'RELEASED_ZERO_TOUCH' ? (
                  <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs font-medium text-emerald-950">
                    Deterministic Zero-Touch GDP Release — zero freeze breaches
                    and nominal 2–8°C transit verified; no manual QP quarantine
                    hold required.
                  </div>
                ) : null}

                {/* QA Action Bar */}
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/70 pt-4">
                  <button
                    type="button"
                    disabled={isDownloadingPdf}
                    onClick={handleDownloadPdf}
                    className="inline-flex items-center gap-2 rounded-full border border-white bg-white/85 px-4 py-2 text-xs font-semibold text-slate-800 shadow-xs transition-all hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    {isDownloadingPdf
                      ? 'Preparing ALCOA+ PDF…'
                      : 'Download ALCOA+ Audit PDF'}
                  </button>

                  <button
                    type="button"
                    disabled={isSignOffDisabled}
                    onClick={() => setIsSignOffOpen(true)}
                    className={cn(
                      'inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-semibold shadow-sm transition-all',
                      isSignOffDisabled
                        ? 'cursor-not-allowed bg-slate-200/80 text-slate-400 shadow-none'
                        : 'bg-[#151B28] text-white hover:bg-slate-800',
                    )}
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    Human QA Electronic Sign-Off
                  </button>
                </div>
              </section>

              {/* Tamper-Evident SHA-256 Hash Chain Table */}
              <section
                aria-label="Tamper-evident SHA-256 audit chain"
                className="glass-card overflow-hidden"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-950">
                      ALCOA+ Tamper-Evident Audit Chain
                    </h3>
                    <p className="text-xs text-slate-500">
                      Cryptographically linked SHA-256 event ledger
                    </p>
                  </div>

                  <span
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-mono font-bold tracking-wider',
                      !hasChainEntries
                        ? 'border-amber-200 bg-amber-50 text-[#D97706]'
                        : isChainVerified
                          ? 'border-emerald-200 bg-emerald-50 text-[#059669]'
                          : 'border-red-200 bg-red-50 text-[#DC2626]',
                    )}
                  >
                    {isChainVerified ? (
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {!hasChainEntries
                      ? 'GENESIS ENTRY PENDING'
                      : isChainVerified
                        ? 'CHAIN INTEGRITY VERIFIED'
                        : 'CHAIN INTEGRITY UNVERIFIED'}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table
                    aria-label="Tamper-Evident SHA-256 Audit Chain"
                    className="w-full border-collapse text-left text-xs"
                  >
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                        <th className="px-4 py-2.5 whitespace-nowrap">
                          Timestamp (IST)
                        </th>
                        <th className="px-4 py-2.5 whitespace-nowrap">
                          Event Type
                        </th>
                        <th className="px-4 py-2.5">Summary</th>
                        <th className="px-4 py-2.5 whitespace-nowrap">
                          Prev Hash
                        </th>
                        <th className="px-4 py-2.5 whitespace-nowrap">
                          SHA-256 Hash
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedDossier.hashChain.length === 0 ? (
                        <tr>
                          <td
                            colSpan={5}
                            className="px-4 py-6 text-center font-mono text-slate-500"
                          >
                            Sealing genesis SHA-256 audit entry…
                          </td>
                        </tr>
                      ) : (
                        selectedDossier.hashChain.map((entry) => {
                          const prevKey = `${entry.index}-prev`;
                          const currKey = `${entry.index}-curr`;
                          return (
                            <tr
                              key={`${entry.index}-${entry.sha256Hash}`}
                              className="hover:bg-slate-50/70"
                            >
                              <td className="px-4 py-3 font-mono text-[11px] whitespace-nowrap text-slate-600">
                                {entry.timestampIst}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <span
                                  className={cn(
                                    'rounded px-2 py-0.5 font-mono text-[11px] font-semibold',
                                    entry.eventType === 'QA_ESIGNATURE'
                                      ? 'bg-emerald-100 text-emerald-900'
                                      : entry.eventType.includes('FREEZE')
                                        ? 'bg-red-100 text-red-900'
                                        : 'bg-slate-100 text-slate-800',
                                  )}
                                >
                                  {entry.eventType}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-slate-800">
                                {entry.summary}
                              </td>
                              <td className="px-4 py-3 font-mono text-[11px] whitespace-nowrap text-slate-500">
                                <div className="inline-flex items-center gap-1">
                                  <span title={entry.prevHash}>
                                    {truncateHash(entry.prevHash)}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Copy prev hash for entry ${entry.index}`}
                                    onClick={() =>
                                      void handleCopyHash(
                                        prevKey,
                                        entry.prevHash,
                                      )
                                    }
                                    className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                  >
                                    {copiedHashKey === prevKey ? (
                                      <Check
                                        className="h-3 w-3 text-[#059669]"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <Copy
                                        className="h-3 w-3"
                                        aria-hidden="true"
                                      />
                                    )}
                                  </button>
                                </div>
                              </td>
                              <td className="px-4 py-3 font-mono text-[11px] whitespace-nowrap text-slate-700">
                                <div className="inline-flex items-center gap-1">
                                  <span title={entry.sha256Hash}>
                                    {truncateHash(entry.sha256Hash)}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Copy SHA-256 hash for entry ${entry.index}`}
                                    onClick={() =>
                                      void handleCopyHash(
                                        currKey,
                                        entry.sha256Hash,
                                      )
                                    }
                                    className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                  >
                                    {copiedHashKey === currKey ? (
                                      <Check
                                        className="h-3 w-3 text-[#059669]"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <Copy
                                        className="h-3 w-3"
                                        aria-hidden="true"
                                      />
                                    )}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Select a batch dossier from the QA queue to inspect ALCOA+ audit
              telemetry.
            </div>
          )}
        </div>
      </div>

      {selectedDossier ? (
        <QaSignOffModal
          dossier={selectedDossier}
          isOpen={isSignOffOpen}
          onClose={() => setIsSignOffOpen(false)}
          onSubmit={handleSignOffSubmit}
        />
      ) : null}
    </div>
  );
}
