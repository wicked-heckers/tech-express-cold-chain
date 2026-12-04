import React, { useCallback, useEffect, useState } from 'react';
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
  drug_name: string;
  truck_id: string;
  route: string;
  verdict: 'GOOD' | 'SPOILED' | 'PENDING_RESPONSE';
  is_spoiled: boolean;
  spoilage_reason: string;
  sla_remaining_min: number;
  responded_by: string | null;
  scanned_code?: string;
  matched_box?: BoxItem;
  boxes: BoxItem[];
}

// Editorial Cold-Chain Palette
const PALETTE = {
  bg: '#FFFFFF',
  ink: '#18181B',
  muted: '#6B7280',
  hairline: '#E5E7EB',
  mantis: '#84BE52', // GOOD / Safe
  elm: '#1E7B74', // Primary / Pending / Action
  rose: '#EF4281', // SPOILED / Alert / Lockout
};

const MONO = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

function getDefaultApiUrl(): string {
  if (Platform.OS === 'web') return 'http://localhost:8080';
  const scriptUrl: string | undefined = NativeModules?.SourceCode?.scriptURL;
  if (scriptUrl) {
    const match = scriptUrl.match(/^https?:\/\/([^/:]+)/);
    const host = match?.[1];
    // Only use scriptURL host if it is a private LAN IP (ignore exp.direct / ngrok tunnel hosts)
    if (
      host &&
      /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
    ) {
      return `http://${host}:8080`;
    }
  }
  return 'http://192.168.29.131:8080';
}

const DEFAULT_API_URL = getDefaultApiUrl();

const QUICK_TAGS = [
  { code: 'BATCH-2026-GD01', tag: 'GOOD' },
  { code: 'BATCH-2026-SP01', tag: 'FROZEN' },
  { code: 'BATCH-2026-TO01', tag: 'TIMEOUT' },
  { code: 'BATCH-2026-PD01', tag: 'PENDING' },
  { code: 'BOX-TO01-B', tag: 'BOX IN TIMEOUT' },
  { code: 'TRK-OD-309', tag: 'TRUCK TAG' },
];

export default function App() {
  const [apiUrl, setApiUrl] = useState(DEFAULT_API_URL);
  const [codeInput, setCodeInput] = useState('BATCH-2026-TO01');
  const [scanResult, setScanResult] = useState<BatchResult | null>(null);
  const [allBatches, setAllBatches] = useState<BatchResult[]>([]);
  const [showServer, setShowServer] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();

  const fetchAllBatches = useCallback(async () => {
    try {
      const res = await fetch(`${apiUrl.replace(/\/$/, '')}/api/v1/scanner/batches`);
      if (!res.ok) return;
      const data = await res.json();
      setAllBatches(data.batches || []);
    } catch {
      // Ignore silent background refresh failure
    }
  }, [apiUrl]);

  useEffect(() => {
    fetchAllBatches();
  }, [fetchAllBatches]);

  const handleScanCode = async (targetCode: string) => {
    const trimmed = targetCode.trim();
    if (!trimmed) return;
    setCodeInput(trimmed);
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `${apiUrl.replace(/\/$/, '')}/api/v1/scanner/scan/${encodeURIComponent(trimmed)}`
      );
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || `Batch "${trimmed}" does not exist.`);
        setScanResult(null);
      } else {
        setScanResult(data);
      }
      await fetchAllBatches();
    } catch {
      setErrorMsg(`Server unreachable at ${apiUrl}. Tap SERVER CONFIG to update LAN IP.`);
    } finally {
      setLoading(false);
    }
  };

  const handleRespond = async (batchNumber: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `${apiUrl.replace(/\/$/, '')}/api/v1/scanner/respond/${encodeURIComponent(batchNumber)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            responder_name: 'Field QA Officer',
            action_taken: 'Cooling restored & boxes inspected',
            outcome: 'GOOD',
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || 'Unable to save response.');
      } else {
        setScanResult(data);
      }
      await fetchAllBatches();
    } catch {
      setErrorMsg('Network error while saving response.');
    } finally {
      setLoading(false);
    }
  };

  const handleSimulateTimeout = async (batchNumber: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `${apiUrl.replace(/\/$/, '')}/api/v1/scanner/simulate-timeout/${encodeURIComponent(batchNumber)}?elapsed_min=20`,
        { method: 'POST' }
      );
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || 'Timeout simulation failed.');
      } else {
        setScanResult(data);
      }
      await fetchAllBatches();
    } catch {
      setErrorMsg('Network error while simulating timeout.');
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      await fetch(`${apiUrl.replace(/\/$/, '')}/api/v1/scanner/reset`, { method: 'POST' });
      setScanResult(null);
      await fetchAllBatches();
    } catch {
      setErrorMsg('Network error while resetting batches.');
    } finally {
      setLoading(false);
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
    setScannerOpen(true);
  };

  const verdictColor = (verdict: BatchResult['verdict']) => {
    if (verdict === 'GOOD') return PALETTE.mantis;
    if (verdict === 'SPOILED') return PALETTE.rose;
    return PALETTE.elm;
  };

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="dark" />

      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        {/* Top Brand Line */}
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.brandMark}>TX-BPH-02</Text>
            <Text style={styles.brandSub}>COLD-CHAIN BATCH VERIFICATION</Text>
          </View>
          <View style={styles.elmAccentBar} />
        </View>

        {/* Underline Input + Inline Action (Editorial Style) */}
        <View style={styles.underlineRow}>
          <TextInput
            style={styles.underlineInput}
            value={codeInput}
            onChangeText={setCodeInput}
            autoCapitalize="characters"
            placeholder="ENTER BATCH / BOX / TRUCK"
            placeholderTextColor={PALETTE.muted}
            onSubmitEditing={() => handleScanCode(codeInput)}
          />
          <TouchableOpacity onPress={() => handleScanCode(codeInput)}>
            <Text style={styles.inlineAction}>VERIFY CODE</Text>
          </TouchableOpacity>
        </View>

        {errorMsg && <Text style={styles.inlineFeedback}>{errorMsg}</Text>}

        {/* Two Underlined Text Controls */}
        <View style={styles.controlsRow}>
          <TouchableOpacity style={styles.underlinedLinkWrap} onPress={handleReset}>
            <Text style={styles.underlinedLinkText}>RESET DEMO</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.underlinedLinkWrap}
            onPress={() => setShowServer((s) => !s)}
          >
            <Text style={styles.underlinedLinkText}>
              {showServer ? 'HIDE SERVER' : 'SERVER CONFIG'}
            </Text>
          </TouchableOpacity>
        </View>

        {showServer && (
          <View style={styles.serverBox}>
            <Text style={styles.serverLabel}>BACKEND URL</Text>
            <TextInput
              style={styles.serverInput}
              value={apiUrl}
              onChangeText={setApiUrl}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="http://192.168.x.x:8080"
              placeholderTextColor={PALETTE.muted}
            />
          </View>
        )}

        {loading && <ActivityIndicator size="small" color={PALETTE.elm} style={{ marginVertical: 10 }} />}

        {/* Main Crisp Rectangular Ledger Box */}
        <View style={styles.ledgerBox}>
          {scanResult ? (
            <>
              <View style={styles.ledgerHeader}>
                <Text style={styles.ledgerTitle}>Batch verdict</Text>
                <View
                  style={[
                    styles.statusTag,
                    { backgroundColor: verdictColor(scanResult.verdict) },
                  ]}
                >
                  <Text style={styles.statusTagText}>{scanResult.verdict}</Text>
                </View>
              </View>

              <View style={styles.ledgerRow}>
                <Text style={styles.ledgerKey}>BATCH NUMBER</Text>
                <Text style={styles.ledgerVal}>{scanResult.batch_number}</Text>
              </View>

              <View style={styles.ledgerRow}>
                <Text style={styles.ledgerKey}>MEDICINE</Text>
                <Text style={styles.ledgerVal}>{scanResult.drug_name}</Text>
              </View>

              <View style={styles.ledgerRow}>
                <Text style={styles.ledgerKey}>TRUCK / ROUTE</Text>
                <Text style={styles.ledgerVal}>{scanResult.truck_id}</Text>
              </View>

              {scanResult.sla_remaining_min > 0 && (
                <View style={styles.ledgerRow}>
                  <Text style={styles.ledgerKey}>RESPONSE SLA LEFT</Text>
                  <Text style={[styles.ledgerVal, { color: PALETTE.elm }]}>
                    {scanResult.sla_remaining_min} min
                  </Text>
                </View>
              )}

              <Text style={styles.reasonCopy}>{scanResult.spoilage_reason}</Text>

              {/* Per-box ledger rows */}
              <Text style={styles.subSectionTitle}>BOX INSPECTION LEDGER</Text>
              {scanResult.boxes.map((b) => (
                <View key={b.box_id} style={styles.boxLedgerRow}>
                  <Text style={styles.boxCode}>{b.box_id}</Text>
                  <Text style={styles.boxTemp}>{b.core_temp_c}°C</Text>
                  <Text
                    style={[
                      styles.boxState,
                      {
                        color:
                          b.box_status === 'GOOD'
                            ? PALETTE.mantis
                            : b.box_status === 'SPOILED'
                            ? PALETTE.rose
                            : PALETTE.elm,
                      },
                    ]}
                  >
                    {b.individual_status === 'GOOD' && b.box_status === 'SPOILED'
                      ? 'GOOD → SPOILED'
                      : b.box_status}
                  </Text>
                </View>
              ))}

              {scanResult.verdict === 'PENDING_RESPONSE' && (
                <View style={styles.slaActions}>
                  <TouchableOpacity
                    style={[styles.ctaBtn, { backgroundColor: PALETTE.mantis }]}
                    onPress={() => handleRespond(scanResult.batch_number)}
                  >
                    <Text style={styles.ctaBtnText}>RESPOND & SAVE BATCH</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.ctaBtn, { backgroundColor: PALETTE.rose, marginTop: 8 }]}
                    onPress={() => handleSimulateTimeout(scanResult.batch_number)}
                  >
                    <Text style={styles.ctaBtnText}>SIMULATE NO-RESPONSE TIMEOUT</Text>
                  </TouchableOpacity>
                </View>
              )}

              <TouchableOpacity
                style={[styles.ctaBtn, { backgroundColor: PALETTE.elm, marginTop: 14 }]}
                onPress={openCameraScanner}
              >
                <Text style={styles.ctaBtnText}>SCAN NEXT QR / BARCODE</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <Text style={styles.ledgerTitle}>Fleet summary</Text>
              <View style={styles.ledgerRow}>
                <Text style={styles.ledgerKey}>GOOD BATCHES</Text>
                <Text style={[styles.ledgerVal, { color: PALETTE.mantis }]}>
                  {allBatches.filter((b) => b.verdict === 'GOOD').length}
                </Text>
              </View>
              <View style={styles.ledgerRow}>
                <Text style={styles.ledgerKey}>SPOILED / LOCKED</Text>
                <Text style={[styles.ledgerVal, { color: PALETTE.rose }]}>
                  {allBatches.filter((b) => b.is_spoiled).length}
                </Text>
              </View>
              <View style={styles.ledgerRow}>
                <Text style={styles.ledgerKey}>PENDING SLA RESPONSE</Text>
                <Text style={[styles.ledgerVal, { color: PALETTE.elm }]}>
                  {allBatches.filter((b) => b.verdict === 'PENDING_RESPONSE').length}
                </Text>
              </View>

              <TouchableOpacity
                style={[styles.ctaBtn, { backgroundColor: PALETTE.elm, marginTop: 18 }]}
                onPress={openCameraScanner}
              >
                <Text style={styles.ctaBtnText}>OPEN CAMERA QR / BARCODE</Text>
              </TouchableOpacity>
            </>
          )}
        </View>

        {/* Quick-Scan Editorial List */}
        <Text style={styles.subSectionTitle}>QUICK BATCH LOOKUP</Text>
        <View style={styles.quickGrid}>
          {QUICK_TAGS.map((item) => (
            <TouchableOpacity
              key={item.code}
              style={styles.quickItem}
              onPress={() => handleScanCode(item.code)}
            >
              <Text style={styles.quickCode}>{item.code}</Text>
              <Text style={styles.quickTag}>{item.tag}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>

      {/* Camera QR / Barcode Modal */}
      <Modal visible={scannerOpen} animationType="slide">
        <SafeAreaView style={styles.cameraModal}>
          <CameraView
            style={StyleSheet.absoluteFill}
            barcodeScannerSettings={{
              barcodeTypes: ['qr', 'code128', 'ean13', 'code39'],
            }}
            onBarcodeScanned={({ data }) => {
              setScannerOpen(false);
              handleScanCode(data);
            }}
          />
          <View style={styles.cameraOverlay}>
            <Text style={styles.cameraPrompt}>ALIGN BATCH / BOX / TRUCK BARCODE</Text>
            <TouchableOpacity
              style={[styles.ctaBtn, { backgroundColor: PALETTE.rose, paddingHorizontal: 28 }]}
              onPress={() => setScannerOpen(false)}
            >
              <Text style={styles.ctaBtnText}>CANCEL</Text>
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
    backgroundColor: PALETTE.bg,
    paddingTop: Platform.OS === 'android' ? (RNStatusBar.currentHeight ?? 32) + 8 : 8,
  },
  container: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 42,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 24,
  },
  brandMark: {
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: 1.2,
    color: PALETTE.ink,
  },
  brandSub: {
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1.4,
    color: PALETTE.muted,
    marginTop: 2,
  },
  elmAccentBar: {
    width: 28,
    height: 4,
    backgroundColor: PALETTE.elm,
  },
  underlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1.5,
    borderBottomColor: PALETTE.ink,
    paddingBottom: 8,
  },
  underlineInput: {
    flex: 1,
    fontSize: 15,
    fontFamily: MONO,
    color: PALETTE.ink,
    paddingVertical: 2,
  },
  inlineAction: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.0,
    color: PALETTE.elm,
    paddingLeft: 12,
  },
  inlineFeedback: {
    marginTop: 10,
    fontSize: 13,
    color: PALETTE.rose,
    fontWeight: '500',
  },
  controlsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 22,
    marginBottom: 20,
  },
  underlinedLinkWrap: {
    borderBottomWidth: 1.5,
    borderBottomColor: PALETTE.ink,
    paddingBottom: 4,
  },
  underlinedLinkText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.0,
    color: PALETTE.ink,
  },
  serverBox: {
    borderWidth: 1,
    borderColor: PALETTE.hairline,
    padding: 12,
    marginBottom: 18,
  },
  serverLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.0,
    color: PALETTE.muted,
    marginBottom: 4,
  },
  serverInput: {
    fontSize: 13,
    fontFamily: MONO,
    color: PALETTE.ink,
    borderBottomWidth: 1,
    borderBottomColor: PALETTE.ink,
    paddingVertical: 4,
  },
  ledgerBox: {
    borderWidth: 1,
    borderColor: PALETTE.ink,
    backgroundColor: PALETTE.bg,
    padding: 20,
    marginBottom: 22,
  },
  ledgerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  ledgerTitle: {
    fontSize: 21,
    fontWeight: '600',
    color: PALETTE.ink,
  },
  statusTag: {
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusTagText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  ledgerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: PALETTE.hairline,
    paddingVertical: 12,
  },
  ledgerKey: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.9,
    color: PALETTE.ink,
  },
  ledgerVal: {
    fontSize: 14,
    fontWeight: '600',
    fontFamily: MONO,
    color: PALETTE.ink,
  },
  reasonCopy: {
    fontSize: 13,
    color: '#374151',
    lineHeight: 19,
    marginTop: 14,
    marginBottom: 14,
  },
  subSectionTitle: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.2,
    color: PALETTE.muted,
    marginBottom: 8,
    marginTop: 4,
  },
  boxLedgerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: PALETTE.hairline,
    paddingVertical: 8,
  },
  boxCode: {
    fontSize: 12,
    fontFamily: MONO,
    fontWeight: '600',
    color: PALETTE.ink,
    flex: 1.2,
  },
  boxTemp: {
    fontSize: 12,
    fontFamily: MONO,
    color: PALETTE.muted,
    flex: 0.7,
  },
  boxState: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    flex: 1.1,
    textAlign: 'right',
  },
  slaActions: {
    marginTop: 14,
  },
  ctaBtn: {
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.3,
  },
  quickGrid: {
    borderTopWidth: 1,
    borderTopColor: PALETTE.hairline,
  },
  quickItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: PALETTE.hairline,
    paddingVertical: 12,
  },
  quickCode: {
    fontSize: 13,
    fontFamily: MONO,
    fontWeight: '600',
    color: PALETTE.ink,
  },
  quickTag: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: PALETTE.elm,
  },
  cameraModal: {
    flex: 1,
    backgroundColor: '#000000',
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
    color: '#FFFFFF',
    backgroundColor: 'rgba(24, 24, 27, 0.85)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.0,
  },
});
