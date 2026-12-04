import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  NativeModules,
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { StatusBar } from 'expo-status-bar';

interface BoxItem {
  box_id: string;
  core_temp_c: number;
  individual_status: string;
  box_status: string;
}

interface BatchResult {
  batch_number: string;
  lot_number?: string;
  drug_name: string;
  truck_id: string;
  route: string;
  verdict: 'GOOD' | 'SPOILED' | 'PENDING_RESPONSE';
  is_spoiled: boolean;
  spoilage_reason: string;
  sla_remaining_min: number;
  responded_by: string | null;
  scanned_code?: string;
  source?: string;
  matched_box?: BoxItem;
  boxes: BoxItem[];
}

const PALETTE = {
  cream: '#f3efe6',
  card: '#ffffff',
  cardBack: '#faf8f3',
  ink: '#18181b',
  muted: '#6b7280',
  border: '#18181b',
  softBorder: '#e5e0d5',
  teal: '#76b5b0',
  safe: '#15803d',
  safeBg: '#dcfce7',
  warn: '#b45309',
  warnBg: '#fef3c7',
  spoiled: '#b91c1c',
  spoiledBg: '#fee2e2',
};

function getDefaultApiUrl(): string {
  if (Platform.OS === 'web') return 'http://localhost:8080';
  const scriptUrl: string | undefined = NativeModules?.SourceCode?.scriptURL;
  if (scriptUrl) {
    const match = scriptUrl.match(/^https?:\/\/([^/:]+)/);
    if (match && match[1] && match[1] !== 'localhost' && match[1] !== '127.0.0.1') {
      return `http://${match[1]}:8080`;
    }
  }
  return Platform.OS === 'android' ? 'http://10.0.2.2:8080' : 'http://localhost:8080';
}

const DEFAULT_API_URL = getDefaultApiUrl();

const QUICK_OPTIONS = [
  { label: 'BATCH-2026-GD01  ·  Good', code: 'BATCH-2026-GD01' },
  { label: 'BATCH-2026-SP01  ·  Frozen Spoiled', code: 'BATCH-2026-SP01' },
  { label: 'BATCH-2026-TO01  ·  Timeout Spoiled', code: 'BATCH-2026-TO01' },
  { label: 'BATCH-2026-PD01  ·  Pending SLA', code: 'BATCH-2026-PD01' },
  { label: 'BOX-TO01-B  ·  Good Box in Timeout', code: 'BOX-TO01-B' },
];

export default function App() {
  const [apiUrl, setApiUrl] = useState(DEFAULT_API_URL);
  const [codeInput, setCodeInput] = useState('');
  const [scanResult, setScanResult] = useState<BatchResult | null>(null);
  const [allBatches, setAllBatches] = useState<BatchResult[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const scanLockRef = useRef(false);
  const requestSeqRef = useRef(0);

  const normalizedBaseUrl = apiUrl.trim().replace(/\/+$/, '');

  const fetchScannerJson = useCallback(
    async (path: string, init?: RequestInit) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const res = await fetch(`${normalizedBaseUrl}${path}`, {
          ...init,
          signal: controller.signal,
        });
        const text = await res.text();
        let data: any = null;
        if (text) {
          try {
            data = JSON.parse(text);
          } catch {
            data = null;
          }
        }
        return { ok: res.ok, status: res.status, data };
      } finally {
        clearTimeout(timer);
      }
    },
    [normalizedBaseUrl]
  );

  const fetchAllBatches = useCallback(async () => {
    try {
      const res = await fetchScannerJson('/api/v1/scanner/batches');
      if (!res.ok || !res.data) return;
      setAllBatches(res.data.batches || []);
    } catch {
      // Ignore silent background refresh error
    }
  }, [fetchScannerJson]);

  useEffect(() => {
    fetchAllBatches();
  }, [fetchAllBatches]);

  const handleScanCode = async (targetCode: string) => {
    const trimmed = targetCode.trim();
    if (!trimmed) return;
    const seq = ++requestSeqRef.current;
    setCodeInput(trimmed);
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchScannerJson(`/api/v1/scanner/scan/${encodeURIComponent(trimmed)}`);
      if (seq !== requestSeqRef.current) return;
      if (!res.ok || !res.data) {
        setErrorMsg(res.data?.detail || `Code not found (${res.status})`);
      } else {
        setScanResult(res.data);
      }
      await fetchAllBatches();
    } catch {
      if (seq !== requestSeqRef.current) return;
      setErrorMsg(`Cannot reach ${normalizedBaseUrl}. Tap "Server" below to set your PC's Wi-Fi IP.`);
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  };

  const handleRespond = async (batchNumber: string) => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchScannerJson(
        `/api/v1/scanner/respond/${encodeURIComponent(batchNumber)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            responder_name: 'Field QA Officer',
            action_taken: 'Cooling restored & boxes verified',
            outcome: 'GOOD',
          }),
        }
      );
      if (seq !== requestSeqRef.current) return;
      if (!res.ok || !res.data) {
        setErrorMsg(res.data?.detail || `Could not save response (${res.status})`);
      } else {
        setScanResult(res.data);
      }
      await fetchAllBatches();
    } catch {
      if (seq !== requestSeqRef.current) return;
      setErrorMsg('Network error while saving response.');
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  };

  const handleSimulateTimeout = async (batchNumber: string) => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchScannerJson(
        `/api/v1/scanner/simulate-timeout/${encodeURIComponent(batchNumber)}?elapsed_min=20`,
        { method: 'POST' }
      );
      if (seq !== requestSeqRef.current) return;
      if (!res.ok || !res.data) {
        setErrorMsg(res.data?.detail || `Timeout simulation failed (${res.status})`);
      } else {
        setScanResult(res.data);
      }
      await fetchAllBatches();
    } catch {
      if (seq !== requestSeqRef.current) return;
      setErrorMsg('Network error while simulating timeout.');
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  };

  const handleReset = async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchScannerJson('/api/v1/scanner/reset', { method: 'POST' });
      if (seq !== requestSeqRef.current) return;
      if (!res.ok) {
        setErrorMsg(res.data?.detail || `Reset failed (${res.status})`);
      } else {
        setScanResult(null);
        setCodeInput('');
      }
      await fetchAllBatches();
    } catch {
      if (seq !== requestSeqRef.current) return;
      setErrorMsg('Network error while resetting batches.');
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  };

  const openCameraScanner = async () => {
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        setErrorMsg('Camera permission is required to scan barcodes.');
        return;
      }
    }
    scanLockRef.current = false;
    setScannerOpen(true);
  };

  const goodRatio =
    allBatches.length > 0
      ? allBatches.filter((b) => b.verdict === 'GOOD').length / allBatches.length
      : 0.25;

  const progressFillPct = scanResult
    ? scanResult.verdict === 'GOOD'
      ? 100
      : scanResult.verdict === 'PENDING_RESPONSE'
      ? 55
      : 18
    : Math.max(15, Math.round(goodRatio * 100));

  const badgeStyle = (verdict: BatchResult['verdict']) => {
    if (verdict === 'GOOD') return { bg: PALETTE.safeBg, text: PALETTE.safe, label: 'GOOD · SAFE' };
    if (verdict === 'SPOILED') return { bg: PALETTE.spoiledBg, text: PALETTE.spoiled, label: 'SPOILED' };
    return { bg: PALETTE.warnBg, text: PALETTE.warn, label: 'PENDING SLA' };
  };

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="dark" />

      {/* Minimal Top Bar: Close/Reset + Pill Progress */}
      <View style={styles.topBar}>
        <TouchableOpacity
          style={styles.closeBtn}
          onPress={() => {
            if (scanResult) {
              setScanResult(null);
              setErrorMsg(null);
            } else {
              handleReset();
            }
          }}
        >
          <Text style={styles.closeIcon}>{scanResult ? '✕' : '↺'}</Text>
        </TouchableOpacity>

        <View style={styles.progressTrack}>
          <View
            style={[
              styles.progressFill,
              {
                width: `${progressFillPct}%`,
                backgroundColor:
                  scanResult?.verdict === 'SPOILED'
                    ? '#ef4444'
                    : scanResult?.verdict === 'PENDING_RESPONSE'
                    ? '#f59e0b'
                    : PALETTE.teal,
              },
            ]}
          />
        </View>

        <TouchableOpacity onPress={() => setShowSettings((s) => !s)}>
          <Text style={styles.serverLink}>Server</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        {showSettings && (
          <View style={styles.settingsBox}>
            <Text style={styles.settingsLabel}>Backend URL</Text>
            <TextInput
              style={styles.settingsInput}
              value={apiUrl}
              onChangeText={setApiUrl}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="http://192.168.x.x:8080"
              placeholderTextColor={PALETTE.muted}
            />
          </View>
        )}

        {/* Stacked Physical Deck Card */}
        <View style={styles.deckWrapper}>
          <View style={[styles.deckUnderCard, styles.deckUnderTwo]} />
          <View style={[styles.deckUnderCard, styles.deckUnderOne]} />

          <View style={styles.mainCard}>
            {!scanResult ? (
              <>
                <Text style={styles.cardPrompt}>
                  Scan a medicine box, truck, or batch number.
                </Text>
                <TextInput
                  style={styles.cardInput}
                  value={codeInput}
                  onChangeText={setCodeInput}
                  autoCapitalize="characters"
                  placeholder="e.g. BATCH-2026-TO01"
                  placeholderTextColor="#9ca3af"
                  onSubmitEditing={() => handleScanCode(codeInput)}
                />
              </>
            ) : (
              <>
                <View style={styles.verdictTop}>
                  <View
                    style={[
                      styles.verdictPill,
                      { backgroundColor: badgeStyle(scanResult.verdict).bg },
                    ]}
                  >
                    <Text
                      style={[
                        styles.verdictPillText,
                        { color: badgeStyle(scanResult.verdict).text },
                      ]}
                    >
                      {badgeStyle(scanResult.verdict).label}
                    </Text>
                  </View>
                  <Text style={styles.truckTag}>
                    {scanResult.truck_id}
                    {scanResult.source === 'live_database' ? ' · LIVE DB' : ''}
                  </Text>
                </View>

                <Text style={styles.resultHeading}>{scanResult.batch_number}</Text>
                <Text style={styles.resultDrug}>{scanResult.drug_name}</Text>
                <Text style={styles.resultReason}>{scanResult.spoilage_reason}</Text>

                <View style={styles.boxList}>
                  {scanResult.boxes.map((b) => (
                    <View key={b.box_id} style={styles.boxRow}>
                      <Text style={styles.boxId}>{b.box_id}</Text>
                      <Text style={styles.boxTemp}>{b.core_temp_c}°C</Text>
                      <Text
                        style={[
                          styles.boxStatus,
                          {
                            color:
                              b.box_status === 'GOOD'
                                ? PALETTE.safe
                                : b.box_status === 'SPOILED'
                                ? PALETTE.spoiled
                                : PALETTE.warn,
                          },
                        ]}
                      >
                        {b.individual_status === 'GOOD' && b.box_status === 'SPOILED'
                          ? 'GOOD → SPOILED'
                          : b.box_status}
                      </Text>
                    </View>
                  ))}
                </View>
              </>
            )}
          </View>
        </View>

        {loading && <ActivityIndicator size="small" color={PALETTE.ink} style={{ marginVertical: 8 }} />}

        {errorMsg && (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        )}

        {/* Tactile Pill Action Buttons */}
        {!scanResult ? (
          <View style={styles.actionsStack}>
            <TouchableOpacity
              style={[styles.tactileBtn, styles.tactileBtnDark]}
              onPress={() => handleScanCode(codeInput || 'BATCH-2026-TO01')}
            >
              <Text style={[styles.tactileBtnText, { color: '#ffffff' }]}>Check Batch</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.tactileBtn} onPress={openCameraScanner}>
              <Text style={styles.tactileBtnText}>Scan QR / Barcode with Camera</Text>
            </TouchableOpacity>

            <Text style={styles.dividerLabel}>or pick a batch</Text>

            {QUICK_OPTIONS.map((opt) => (
              <TouchableOpacity
                key={opt.code}
                style={styles.tactileBtn}
                onPress={() => handleScanCode(opt.code)}
              >
                <Text style={styles.tactileBtnText}>{opt.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : (
          <View style={styles.actionsStack}>
            {scanResult.verdict === 'PENDING_RESPONSE' && (
              <>
                <TouchableOpacity
                  style={styles.tactileBtn}
                  onPress={() => handleRespond(scanResult.batch_number)}
                >
                  <Text style={[styles.tactileBtnText, { color: PALETTE.safe }]}>
                    Respond & Save Batch ({scanResult.sla_remaining_min}m left)
                  </Text>
                </TouchableOpacity>

                {scanResult.source !== 'live_database' && (
                  <TouchableOpacity
                    style={styles.tactileBtn}
                    onPress={() => handleSimulateTimeout(scanResult.batch_number)}
                  >
                    <Text style={[styles.tactileBtnText, { color: PALETTE.spoiled }]}>
                      Simulate No-Response Timeout (20m)
                    </Text>
                  </TouchableOpacity>
                )}
              </>
            )}

            <TouchableOpacity
              style={styles.tactileBtn}
              onPress={() => {
                setScanResult(null);
                setErrorMsg(null);
              }}
            >
              <Text style={styles.tactileBtnText}>Scan Another Batch</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      {/* Camera QR / Barcode Modal */}
      <Modal visible={scannerOpen} animationType="slide">
        <SafeAreaView style={styles.cameraModal}>
          <CameraView
            style={StyleSheet.absoluteFill}
            barcodeScannerSettings={{
              barcodeTypes: ['qr', 'code128', 'ean13', 'code39'],
            }}
            onBarcodeScanned={({ data }: { data: string }) => {
              if (scanLockRef.current || !data) return;
              scanLockRef.current = true;
              setScannerOpen(false);
              handleScanCode(data);
            }}
          />
          <View style={styles.cameraOverlay}>
            <Text style={styles.cameraPrompt}>Point at Batch / Box / Truck Barcode</Text>
            <TouchableOpacity
              style={[styles.tactileBtn, { paddingHorizontal: 28 }]}
              onPress={() => setScannerOpen(false)}
            >
              <Text style={styles.tactileBtnText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: PALETTE.cream,
    paddingTop: Platform.OS === 'android' ? (RNStatusBar.currentHeight ?? 32) + 6 : 0,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
    gap: 14,
  },
  closeBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeIcon: {
    fontSize: 22,
    color: PALETTE.muted,
    fontWeight: '400',
  },
  progressTrack: {
    flex: 1,
    height: 11,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: PALETTE.border,
    backgroundColor: '#ffffff',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  serverLink: {
    fontSize: 13,
    fontWeight: '600',
    color: PALETTE.muted,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 38,
  },
  settingsBox: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: PALETTE.softBorder,
    padding: 12,
    marginBottom: 14,
  },
  settingsLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: PALETTE.muted,
    marginBottom: 4,
  },
  settingsInput: {
    fontSize: 14,
    color: PALETTE.ink,
    borderBottomWidth: 1,
    borderBottomColor: PALETTE.softBorder,
    paddingVertical: 4,
  },
  deckWrapper: {
    position: 'relative',
    marginTop: 6,
    marginBottom: 24,
  },
  deckUnderCard: {
    position: 'absolute',
    left: 6,
    right: 6,
    top: 6,
    bottom: -6,
    backgroundColor: PALETTE.cardBack,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#ebe6dc',
  },
  deckUnderOne: {
    transform: [{ rotate: '-1.4deg' }],
  },
  deckUnderTwo: {
    transform: [{ rotate: '1.3deg' }],
    top: 8,
    bottom: -8,
  },
  mainCard: {
    backgroundColor: PALETTE.card,
    borderRadius: 22,
    paddingVertical: 28,
    paddingHorizontal: 22,
    minHeight: 200,
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  cardPrompt: {
    fontSize: 19,
    fontWeight: '500',
    color: PALETTE.ink,
    textAlign: 'center',
    lineHeight: 26,
    marginBottom: 18,
  },
  cardInput: {
    backgroundColor: '#faf8f3',
    borderWidth: 1.5,
    borderColor: '#d6d1c4',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
    fontWeight: '600',
    color: PALETTE.ink,
    textAlign: 'center',
  },
  verdictTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  verdictPill: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
  },
  verdictPillText: {
    fontSize: 12,
    fontWeight: '800',
  },
  truckTag: {
    fontSize: 12,
    fontWeight: '700',
    color: PALETTE.muted,
  },
  resultHeading: {
    fontSize: 20,
    fontWeight: '800',
    color: PALETTE.ink,
  },
  resultDrug: {
    fontSize: 14,
    fontWeight: '600',
    color: PALETTE.muted,
    marginTop: 2,
    marginBottom: 8,
  },
  resultReason: {
    fontSize: 14,
    color: '#27272a',
    lineHeight: 20,
    marginBottom: 12,
  },
  boxList: {
    borderTopWidth: 1,
    borderTopColor: '#f1ede4',
    paddingTop: 8,
    gap: 6,
  },
  boxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  boxId: {
    fontSize: 13,
    fontWeight: '600',
    color: PALETTE.ink,
    flex: 1.1,
  },
  boxTemp: {
    fontSize: 13,
    color: PALETTE.muted,
    flex: 0.6,
  },
  boxStatus: {
    fontSize: 12,
    fontWeight: '800',
    flex: 1.2,
    textAlign: 'right',
  },
  errorBanner: {
    backgroundColor: PALETTE.spoiledBg,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  errorText: {
    color: PALETTE.spoiled,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  actionsStack: {
    gap: 11,
  },
  tactileBtn: {
    backgroundColor: '#ffffff',
    borderRadius: 999,
    borderWidth: 2,
    borderBottomWidth: 5,
    borderColor: PALETTE.border,
    paddingVertical: 14,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tactileBtnDark: {
    backgroundColor: PALETTE.ink,
  },
  tactileBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: PALETTE.ink,
  },
  dividerLabel: {
    textAlign: 'center',
    fontSize: 12,
    color: PALETTE.muted,
    fontWeight: '600',
    marginTop: 4,
  },
  cameraModal: {
    flex: 1,
    backgroundColor: '#000',
  },
  cameraOverlay: {
    position: 'absolute',
    bottom: 44,
    left: 20,
    right: 20,
    alignItems: 'center',
    gap: 12,
  },
  cameraPrompt: {
    color: '#ffffff',
    backgroundColor: 'rgba(24, 24, 27, 0.8)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    fontSize: 14,
    fontWeight: '600',
  },
});
