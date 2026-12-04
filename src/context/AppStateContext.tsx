import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  configureApiClient,
  createShipment,
  escalateShipment,
  getQaQueue,
  getReplaySnapshots,
  getShipmentDetail,
  getShipments,
  getWsLiveUrl,
  resetFallbackGuard,
  runStressTest,
  setBackendReplayMode,
  submitQaSignOff,
} from '../api/client';
import type {
  AppMode,
  BiologicId,
  CreateShipmentRequest,
  QaDossier,
  QaSignOffRequest,
  ReplaySnapshotsData,
  ShipmentDetail,
  ShipmentSummary,
  StressScenarioId,
} from '../api/types';
import { resolveBiologicProfileSafe } from '../data/biologics';
import { buildSignedAuditEntry, verifyHashChainLinkage } from '../lib/hashChain';

/** Visual severity tone for global control-tower toast banners. */
export type ToastTone = 'amber' | 'emerald' | 'crimson';

/** Active non-blocking toast notification displayed in the persistent shell. */
export interface ToastNotification {
  id: number;
  message: string;
  tone: ToastTone;
}

/** Global control-tower state and deterministic transition actions. */
export interface AppStateContextValue {
  mode: AppMode;
  setMode: (mode: AppMode) => void;
  shipments: ShipmentSummary[];
  kpis: ReplaySnapshotsData['kpis'];
  qaQueue: QaDossier[];
  activeShipmentId: string;
  setActiveShipmentId: (id: string) => void;
  shipmentDetailsById: Record<string, ShipmentDetail>;
  isLoading: boolean;
  toast: ToastNotification | null;
  dismissToast: () => void;
  showToast: (message: string, tone?: ToastTone) => void;
  refreshNetworkState: () => Promise<void>;
  dispatchNewShipment: (req: CreateShipmentRequest) => Promise<ShipmentDetail>;
  loadShipmentDetail: (id: string) => Promise<ShipmentDetail>;
  triggerStressTest: (
    id: string,
    scenario: StressScenarioId,
  ) => Promise<ShipmentDetail>;
  updateShipmentDetail: (detail: ShipmentDetail) => void;
  escalateToQa: (shipmentId: string) => void;
  signOffQaBatch: (
    shipmentId: string,
    body: QaSignOffRequest,
  ) => Promise<QaDossier>;
}

const DEFAULT_ACTIVE_SHIPMENT_ID = 'SHP-NH16-001';

const DEFAULT_KPIS: ReplaySnapshotsData['kpis'] = {
  activeShipments: 0,
  atRiskCount: 0,
  freezeTamperCount: 0,
  modeledLossPreventedLabel: '₹26.40L / mo',
  residualVsBlackBoxLabel: '₹26.40L residual loss vs. ₹93.59L black-box ML',
};

const AppStateContext = createContext<AppStateContextValue | null>(null);

function recomputeKpis(
  prevKpis: ReplaySnapshotsData['kpis'],
  nextShipments: ShipmentSummary[],
): ReplaySnapshotsData['kpis'] {
  return {
    ...prevKpis,
    activeShipments: nextShipments.length,
    atRiskCount: nextShipments.filter((item) => item.status === 'WARNING').length,
    freezeTamperCount: nextShipments.filter(
      (item) => item.freezeLocked || item.tamperAlert || item.status === 'LOCKED',
    ).length,
  };
}

function isNablExpiryValid(nablExpiry: string): boolean {
  const parsedMs = Date.parse(nablExpiry);
  if (Number.isNaN(parsedMs)) {
    return true;
  }
  return parsedMs >= Date.UTC(2026, 0, 1);
}

function buildLsfoRouting(
  biologicId: BiologicId,
  freezeLocked: boolean,
  torConsumedPct: number,
): { lsfoEligible: boolean; lsfoRoutingText: string } {
  if (freezeLocked) {
    return {
      lsfoEligible: false,
      lsfoRoutingText:
        'IRREVERSIBLE FREEZE DAMAGE → Reject & Destroy (LSFO Ineligible)',
    };
  }

  const biologic = resolveBiologicProfileSafe(biologicId);
  if (biologic.lsfoEligibleWarm && torConsumedPct < 100) {
    return {
      lsfoEligible: true,
      lsfoRoutingText:
        'Within Validated TOR → Prioritize LSFO Dispatch to Tata Medical Center Kolkata / AHPGIC Cuttack',
    };
  }

  return {
    lsfoEligible: false,
    lsfoRoutingText: `Warm TOR ${torConsumedPct}% (${biologic.validatedTorEnvelope}) — Restricted from automated LSFO; QP clinical review required`,
  };
}

function buildEscalatedDossier(
  shipmentId: string,
  detail: ShipmentDetail | undefined,
  summary: ShipmentSummary | undefined,
  existingDossier: QaDossier | undefined,
): QaDossier {
  const snapshotData =
    !detail && !summary && !existingDossier ? getReplaySnapshots() : null;
  const resolvedDetail =
    detail ?? snapshotData?.shipmentDetails[shipmentId];
  const resolvedSummary =
    resolvedDetail?.summary ??
    summary ??
    snapshotData?.shipments.find((item) => item.id === shipmentId);

  const biologicId: BiologicId =
    resolvedSummary?.biologicId ?? existingDossier?.biologicId ?? 'trastuzumab';
  const biologicProfile = resolveBiologicProfileSafe(biologicId);
  const freezeLocked = Boolean(
    resolvedDetail?.hardFreezeLockout ??
      resolvedSummary?.freezeLocked ??
      existingDossier?.freezeLocked,
  );
  const torConsumedPct =
    resolvedDetail?.antiTamper.torConsumedPct ??
    (resolvedSummary
      ? Math.max(0, 100 - resolvedSummary.torRemainingPct)
      : existingDossier?.torConsumedPct ?? 0);
  const nablExpiry =
    resolvedSummary?.nablExpiry ?? existingDossier?.nablExpiry ?? '2027-03-31';
  const { lsfoEligible, lsfoRoutingText } = buildLsfoRouting(
    biologicId,
    freezeLocked,
    torConsumedPct,
  );

  const existingChain = existingDossier?.hashChain ?? [];
  return {
    shipmentId,
    lotId:
      resolvedSummary?.lotId ??
      existingDossier?.lotId ??
      `LOT-${biologicId.slice(0, 3).toUpperCase()}-2026`,
    biologicId,
    biologicName:
      resolvedSummary?.biologicName ??
      existingDossier?.biologicName ??
      biologicProfile.name,
    corridorId:
      resolvedSummary?.corridorId ?? existingDossier?.corridorId ?? 'NH-16',
    lane: 'MANDATORY_QUARANTINE_HOLD',
    status: 'PENDING_QA',
    nablCertId:
      resolvedSummary?.nablCertId ??
      existingDossier?.nablCertId ??
      'NABL-TC-6421-KOL',
    nablExpiry,
    nablValid: existingDossier?.nablValid ?? isNablExpiryValid(nablExpiry),
    freezeLocked,
    torConsumedPct,
    uspMktC:
      resolvedDetail?.uspMktC ??
      resolvedSummary?.coreTempC ??
      existingDossier?.uspMktC ??
      4.5,
    lsfoEligible,
    lsfoRoutingText,
    chainIntegrityVerified:
      existingChain.length > 0 ? verifyHashChainLinkage(existingChain) : true,
    hashChain: existingChain,
  };
}

/** Props for {@link AppStateProvider}. */
export interface AppStateProviderProps {
  children: ReactNode;
  /** Optional starting data-source mode; defaults to `'LIVE'` with auto-fallback. */
  initialMode?: AppMode;
}

/**
 * Provides global control-tower state, `LIVE`/`REPLAY` mode switching with
 * single-flight timeout fallback, and deterministic shipment/QA transitions.
 */
export function AppStateProvider({
  children,
  initialMode = 'LIVE',
}: AppStateProviderProps) {
  const [mode, setModeState] = useState<AppMode>(initialMode);
  const [shipments, setShipments] = useState<ShipmentSummary[]>([]);
  const [kpis, setKpis] = useState<ReplaySnapshotsData['kpis']>(DEFAULT_KPIS);
  const [qaQueue, setQaQueue] = useState<QaDossier[]>([]);
  const [activeShipmentId, setActiveShipmentId] = useState<string>(
    DEFAULT_ACTIVE_SHIPMENT_ID,
  );
  const [shipmentDetailsById, setShipmentDetailsById] = useState<
    Record<string, ShipmentDetail>
  >({});
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [toast, setToast] = useState<ToastNotification | null>(null);

  const modeRef = useRef<AppMode>(initialMode);
  const modeSwitchEpochRef = useRef<number>(0);
  const activeShipmentIdRef = useRef<string>(DEFAULT_ACTIVE_SHIPMENT_ID);
  const refreshSeqRef = useRef<number>(0);
  const toastIdRef = useRef<number>(0);
  const shipmentsRef = useRef<ShipmentSummary[]>([]);
  const kpisRef = useRef<ReplaySnapshotsData['kpis']>(DEFAULT_KPIS);
  const qaQueueRef = useRef<QaDossier[]>([]);
  const shipmentDetailsRef = useRef<Record<string, ShipmentDetail>>({});

  modeRef.current = mode;
  activeShipmentIdRef.current = activeShipmentId;

  const showToast = useCallback(
    (message: string, tone: ToastTone = 'amber') => {
      toastIdRef.current += 1;
      setToast({
        id: toastIdRef.current,
        message,
        tone,
      });
    },
    [],
  );

  const dismissToast = useCallback(() => {
    setToast(null);
  }, []);

  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => {
      setToast((current) => (current?.id === toast.id ? null : current));
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const refreshNetworkState = useCallback(async () => {
    const seq = refreshSeqRef.current + 1;
    refreshSeqRef.current = seq;
    const epoch = modeSwitchEpochRef.current;
    setIsLoading(true);
    try {
      const [shipmentRes, nextQaQueue] = await Promise.all([
        getShipments(),
        getQaQueue(),
      ]);
      if (seq !== refreshSeqRef.current || epoch !== modeSwitchEpochRef.current) {
        return;
      }
      shipmentsRef.current = shipmentRes.shipments;
      kpisRef.current = shipmentRes.kpis;
      qaQueueRef.current = nextQaQueue;
      setShipments(shipmentRes.shipments);
      setKpis(shipmentRes.kpis);
      setQaQueue(nextQaQueue);
      if (
        shipmentRes.shipments.length > 0 &&
        !shipmentRes.shipments.some((s) => s.id === activeShipmentIdRef.current)
      ) {
        const nextActiveId = shipmentRes.shipments[0].id;
        activeShipmentIdRef.current = nextActiveId;
        setActiveShipmentId(nextActiveId);
      }
    } catch {
      // Errors surfaced cleanly by API fallback handler or network toast
    } finally {
      if (seq === refreshSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  const setMode = useCallback(
    (nextMode: AppMode) => {
      const prevMode = modeRef.current;
      modeRef.current = nextMode;
      setModeState(nextMode);
      if (prevMode !== nextMode) {
        modeSwitchEpochRef.current += 1;
        shipmentDetailsRef.current = {};
        setShipmentDetailsById({});
      }
      if (nextMode === 'LIVE') {
        resetFallbackGuard();
      }
      if (import.meta.env.MODE !== 'test') {
        void setBackendReplayMode(nextMode === 'REPLAY')
          .catch(() => {})
          .finally(() => {
            void refreshNetworkState();
          });
      }
    },
    [refreshNetworkState],
  );

  const handleAutoFallback = useCallback(
    (reason: string) => {
      modeRef.current = 'REPLAY';
      setModeState('REPLAY');
      shipmentDetailsRef.current = {};
      setShipmentDetailsById({});
      showToast(reason, 'amber');
    },
    [showToast],
  );

  useEffect(() => {
    configureApiClient({
      getMode: () => modeRef.current,
      onAutoFallbackToReplay: handleAutoFallback,
    });
    void refreshNetworkState();
  }, [handleAutoFallback, refreshNetworkState]);

  useEffect(() => {
    if (
      mode !== 'LIVE' ||
      import.meta.env.MODE === 'test' ||
      typeof WebSocket === 'undefined'
    ) {
      return undefined;
    }

    let ws: WebSocket | null = null;
    let refreshTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let retryAttempt = 0;
    let closedByCleanup = false;

    const scheduleRefresh = () => {
      if (refreshTimer !== null) {
        return;
      }
      refreshTimer = window.setTimeout(() => {
        refreshTimer = null;
        if (modeRef.current !== 'LIVE') {
          return;
        }
        void refreshNetworkState();
        const activeId = activeShipmentIdRef.current;
        if (activeId) {
          void getShipmentDetail(activeId)
            .then((detail) => {
              if (modeRef.current !== 'LIVE') {
                return;
              }
              const nextDetails = {
                ...shipmentDetailsRef.current,
                [activeId]: detail,
              };
              shipmentDetailsRef.current = nextDetails;
              setShipmentDetailsById(nextDetails);
            })
            .catch(() => {});
        }
      }, 350);
    };

    const connectSocket = () => {
      if (closedByCleanup || modeRef.current !== 'LIVE') {
        return;
      }
      try {
        ws = new WebSocket(getWsLiveUrl());
        ws.onopen = () => {
          retryAttempt = 0;
        };
        ws.onmessage = () => {
          scheduleRefresh();
        };
        ws.onerror = () => {
          ws?.close();
        };
        ws.onclose = () => {
          if (
            !closedByCleanup &&
            modeRef.current === 'LIVE' &&
            retryAttempt < 5
          ) {
            const delayMs = Math.min(15_000, 1_000 * 2 ** retryAttempt);
            retryAttempt += 1;
            reconnectTimer = window.setTimeout(connectSocket, delayMs);
          }
        };
      } catch {
        // Ignore WS connection errors; REST fallback handles offline resilience
      }
    };

    connectSocket();

    return () => {
      closedByCleanup = true;
      if (refreshTimer !== null) {
        window.clearTimeout(refreshTimer);
      }
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      ws?.close();
    };
  }, [mode, refreshNetworkState]);

  const updateShipmentDetail = useCallback((detail: ShipmentDetail) => {
    const id = detail.summary.id;
    const nextDetails = {
      ...shipmentDetailsRef.current,
      [id]: detail,
    };
    shipmentDetailsRef.current = nextDetails;
    setShipmentDetailsById(nextDetails);

    const hasExistingSummary = shipmentsRef.current.some(
      (item) => item.id === id,
    );
    if (hasExistingSummary) {
      const nextShipments = shipmentsRef.current.map((item) =>
        item.id === id ? detail.summary : item,
      );
      const nextKpis = recomputeKpis(kpisRef.current, nextShipments);
      shipmentsRef.current = nextShipments;
      kpisRef.current = nextKpis;
      setShipments(nextShipments);
      setKpis(nextKpis);
    }
  }, []);

  const dispatchNewShipment = useCallback(
    async (req: CreateShipmentRequest): Promise<ShipmentDetail> => {
      const detail = await createShipment(req);
      const newId = detail.summary.id;

      const nextDetails = {
        ...shipmentDetailsRef.current,
        [newId]: detail,
      };
      shipmentDetailsRef.current = nextDetails;
      setShipmentDetailsById(nextDetails);

      const nextShipments = [
        detail.summary,
        ...shipmentsRef.current.filter((item) => item.id !== newId),
      ];
      const nextKpis = recomputeKpis(kpisRef.current, nextShipments);
      shipmentsRef.current = nextShipments;
      kpisRef.current = nextKpis;
      setShipments(nextShipments);
      setKpis(nextKpis);
      setActiveShipmentId(newId);

      return detail;
    },
    [],
  );

  const loadShipmentDetail = useCallback(
    async (id: string): Promise<ShipmentDetail> => {
      const cached = shipmentDetailsRef.current[id];
      if (cached) {
        return cached;
      }
      const detail = await getShipmentDetail(id);
      const nextDetails = {
        ...shipmentDetailsRef.current,
        [id]: detail,
      };
      shipmentDetailsRef.current = nextDetails;
      setShipmentDetailsById(nextDetails);
      return detail;
    },
    [],
  );

  const triggerStressTest = useCallback(
    async (
      id: string,
      scenario: StressScenarioId,
    ): Promise<ShipmentDetail> => {
      const updatedDetail = await runStressTest(id, scenario);
      updateShipmentDetail(updatedDetail);
      return updatedDetail;
    },
    [updateShipmentDetail],
  );

  const escalateToQa = useCallback((shipmentId: string) => {
    const detail = shipmentDetailsRef.current[shipmentId];
    const summary = shipmentsRef.current.find((item) => item.id === shipmentId);
    const existingDossier = qaQueueRef.current.find(
      (item) => item.shipmentId === shipmentId,
    );

    const nextDossier = buildEscalatedDossier(
      shipmentId,
      detail,
      summary,
      existingDossier,
    );

    const nextQueue = existingDossier
      ? qaQueueRef.current.map((item) =>
          item.shipmentId === shipmentId ? nextDossier : item,
        )
      : [nextDossier, ...qaQueueRef.current];

    qaQueueRef.current = nextQueue;
    setQaQueue(nextQueue);
    setActiveShipmentId(shipmentId);

    const buildGenesisAndPersist = async () => {
      let seededDossier = nextDossier;
      if (seededDossier.hashChain.length === 0) {
        const eventType = seededDossier.freezeLocked
          ? 'MANDATORY_FREEZE_QUARANTINE'
          : 'LSFO_QA_QUARANTINE_HOLD';
        const auditSummary = seededDossier.freezeLocked
          ? seededDossier.lsfoRoutingText
          : `Escalated to EU Annex 16 QA Quarantine: ${seededDossier.lsfoRoutingText}`;
        try {
          const entry = await buildSignedAuditEntry([], eventType, auditSummary);
          const nextChain = [entry];
          seededDossier = {
            ...seededDossier,
            hashChain: nextChain,
            chainIntegrityVerified: verifyHashChainLinkage(nextChain),
          };
          const current = qaQueueRef.current;
          const target = current.find((item) => item.shipmentId === shipmentId);
          if (
            target &&
            target.status === 'PENDING_QA' &&
            target.hashChain.length === 0
          ) {
            const updatedQueue = current.map((item) =>
              item.shipmentId === shipmentId
                ? {
                    ...item,
                    hashChain: nextChain,
                    chainIntegrityVerified: seededDossier.chainIntegrityVerified,
                  }
                : item,
            );
            qaQueueRef.current = updatedQueue;
            setQaQueue(updatedQueue);
          }
        } catch {
          // Non-fatal in restricted crypto environments
        }
      }

      if (modeRef.current === 'LIVE') {
        try {
          const { dossier } = await escalateShipment(
            shipmentId,
            undefined,
            seededDossier,
          );
          const exists = qaQueueRef.current.some(
            (item) => item.shipmentId === shipmentId,
          );
          const mergedDossier =
            dossier.hashChain.length > 0 || seededDossier.hashChain.length === 0
              ? dossier
              : {
                  ...dossier,
                  hashChain: seededDossier.hashChain,
                  chainIntegrityVerified: seededDossier.chainIntegrityVerified,
                };
          const syncedQueue = exists
            ? qaQueueRef.current.map((item) =>
                item.shipmentId === shipmentId ? mergedDossier : item,
              )
            : [mergedDossier, ...qaQueueRef.current];
          qaQueueRef.current = syncedQueue;
          setQaQueue(syncedQueue);
        } catch {
          // Escalation fallback handled cleanly by optimistic queue entry
        }
      }
    };

    void buildGenesisAndPersist();
  }, []);

  const signOffQaBatch = useCallback(
    async (
      shipmentId: string,
      body: QaSignOffRequest,
    ): Promise<QaDossier> => {
      const existingDossier = qaQueueRef.current.find(
        (item) => item.shipmentId === shipmentId,
      );
      const { dossier } = await submitQaSignOff(
        shipmentId,
        body,
        existingDossier,
      );

      const existsInQueue = qaQueueRef.current.some(
        (item) => item.shipmentId === shipmentId,
      );
      const nextQueue = existsInQueue
        ? qaQueueRef.current.map((item) =>
            item.shipmentId === shipmentId ? dossier : item,
          )
        : [dossier, ...qaQueueRef.current];

      qaQueueRef.current = nextQueue;
      setQaQueue(nextQueue);
      return dossier;
    },
    [],
  );

  const value = useMemo<AppStateContextValue>(
    () => ({
      mode,
      setMode,
      shipments,
      kpis,
      qaQueue,
      activeShipmentId,
      setActiveShipmentId,
      shipmentDetailsById,
      isLoading,
      toast,
      dismissToast,
      showToast,
      refreshNetworkState,
      dispatchNewShipment,
      loadShipmentDetail,
      triggerStressTest,
      updateShipmentDetail,
      escalateToQa,
      signOffQaBatch,
    }),
    [
      mode,
      setMode,
      shipments,
      kpis,
      qaQueue,
      activeShipmentId,
      shipmentDetailsById,
      isLoading,
      toast,
      dismissToast,
      showToast,
      refreshNetworkState,
      dispatchNewShipment,
      loadShipmentDetail,
      triggerStressTest,
      updateShipmentDetail,
      escalateToQa,
      signOffQaBatch,
    ],
  );

  return (
    <AppStateContext.Provider value={value}>
      {children}
    </AppStateContext.Provider>
  );
}

/**
 * Reads global control-tower state and transition actions from {@link AppStateProvider}.
 * Throws when invoked outside the provider tree.
 */
export function useAppState(): AppStateContextValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) {
    throw new Error('useAppState must be used within an AppStateProvider');
  }
  return ctx;
}
