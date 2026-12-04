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

// BioShield East / TX-BPH-02 Design Tokens (synced with Techy-Buggy web theme)
const THEME = {
  shell: '#0b0f17',
  shellBorder: '#1e293b',
  canvas: '#f4f6f9',
  card: '#ffffff',
  cardBorder: '#e2e8f0',
  ink: '#0f172a',
  muted: '#64748b',
  subtle: '#f8fafc',
  accent: '#f97316',
  safe: '#059669',
  safeBg: '#ecfdf5',
  safeBorder: '#a7f3d0',
  warning: '#d97706',
  warningBg: '#fffbeb',
  warningBorder: '#fde68a',
  lockout: '#dc2626',
  lockoutBg: '#fef2f2',
  lockoutBorder: '#fecaca',
};

const MONO = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

function getDefaultApiUrl(): string {
  if (Platform.OS === 'web') return 'http://localhost:8080';
  // In Expo Go on a physical phone, scriptURL contains the PC's LAN IP (e.g. http://192.168.x.x:8081/...)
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

const QUICK_CODES = [
  { label: 'Good Batch', code: 'BATCH-2026-GD01', color: THEME.safe, bg: THEME.safeBg },
  { label: 'Frozen Spoiled', code: 'BATCH-2026-SP01', color: THEME.lockout, bg: THEME.lockoutBg },
  { label: 'Timeout Spoiled', code: 'BATCH-2026-TO01', color: THEME.lockout, bg: THEME.lockoutBg },
  { label: 'Pending SLA', code: 'BATCH-2026-PD01', color: THEME.warning, bg: THEME.warningBg },
  { label: 'Good Box in Timeout', code: 'BOX-TO01-B', color: '#7c3aed', bg: '#f5f3ff' },
  { label: 'Truck Tag', code: 'TRK-OD-309', color: '#0284c7', bg: '#f0f9ff' },
];

export default function App() {
  const [apiUrl, setApiUrl] = useState(DEFAULT_API_URL);
  const [codeInput, setCodeInput] = useState('BATCH-2026-TO01');
  const [scanResult, setScanResult] = useState<BatchResult | null>(null);
  const [allBatches, setAllBatches] = useState<BatchResult[]>([]);
  const [apiConnected, setApiConnected] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();

  const fetchAllBatches = useCallback(async () => {
    try {
      const res = await fetch(`${apiUrl.replace(/\/$/, '')}/api/v1/scanner/batches`);
      if (!res.ok) {
        setApiConnected(false);
        return;
      }
      const data = await res.json();
      setAllBatches(data.batches || []);
      setApiConnected(true);
    } catch {
      setApiConnected(false);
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
        setErrorMsg(data.detail || `Scan failed (${res.status})`);
        setScanResult(null);
      } else {
        setScanResult(data);
        setApiConnected(true);
      }
      await fetchAllBatches();
    } catch {
      setApiConnected(false);
      setErrorMsg(
        `Cannot reach backend at ${apiUrl}. On a physical phone, set your PC's Wi-Fi IP (e.g. http://192.168.x.x:8080).`
      );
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
            responder_name: 'Field QA Officer (Mobile)',
            action_taken: 'Restored cooling & verified box probes',
            outcome: 'GOOD',
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.detail || 'Failed to respond');
      } else {
        setScanResult(data);
      }
      await fetchAllBatches();
    } catch {
      setErrorMsg('Network error while responding to alert.');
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
        setErrorMsg(data.detail || 'Timeout simulation failed');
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
      setErrorMsg('Network error while resetting demo batches.');
    } finally {
      setLoading(false);
    }
  };

  const openCameraScanner = async () => {
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        setErrorMsg('Camera permission is required to scan QR/barcodes.');
        return;
      }
    }
    setScannerOpen(true);
  };

  const statusTokens = (verdict: BatchResult['verdict']) => {
    if (verdict === 'GOOD') {
      return { color: THEME.safe, bg: THEME.safeBg, border: THEME.safeBorder, label: 'GOOD — SAFE TO USE' };
    }
    if (verdict === 'SPOILED') {
      return { color: THEME.lockout, bg: THEME.lockoutBg, border: THEME.lockoutBorder, label: 'SPOILED — QUARANTINED' };
    }
    return { color: THEME.warning, bg: THEME.warningBg, border: THEME.warningBorder, label: 'PENDING SLA RESPONSE' };
  };

  const goodCount = allBatches.filter((b) => b.verdict === 'GOOD').length;
  const spoiledCount = allBatches.filter((b) => b.is_spoiled).length;
  const pendingCount = allBatches.filter((b) => b.verdict === 'PENDING_RESPONSE').length;

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />

      {/* Dark Shell Header matching BioShield East Control Tower */}
      <View style={styles.shellHeader}>
        <View style={styles.shellTopRow}>
          <View style={styles.brandRow}>
            <View style={styles.brandDot} />
            <View>
              <Text style={styles.brandTitle}>BioShield East</Text>
              <Text style={styles.brandSub}>TX-BPH-02 • Mobile Batch Scanner</Text>
            </View>
          </View>
          <View
            style={[
              styles.connPill,
              {
                borderColor: apiConnected ? THEME.safe : '#475569',
                backgroundColor: apiConnected ? 'rgba(5, 150, 105, 0.16)' : 'rgba(71, 85, 105, 0.25)',
              },
            ]}
          >
            <Text style={[styles.connText, { color: apiConnected ? '#34d399' : '#cbd5e1' }]}>
              {apiConnected ? 'LIVE API' : 'OFFLINE'}
            </Text>
          </View>
        </View>

        <View style={styles.summaryStrip}>
          <View style={styles.summaryChip}>
            <Text style={styles.summaryNum}>{goodCount}</Text>
            <Text style={[styles.summaryLbl, { color: '#34d399' }]}>GOOD</Text>
          </View>
          <View style={styles.summaryChip}>
            <Text style={styles.summaryNum}>{spoiledCount}</Text>
            <Text style={[styles.summaryLbl, { color: '#f87171' }]}>SPOILED</Text>
          </View>
          <View style={styles.summaryChip}>
            <Text style={styles.summaryNum}>{pendingCount}</Text>
            <Text style={[styles.summaryLbl, { color: '#fbbf24' }]}>PENDING SLA</Text>
          </View>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.container}>
        {/* Scanner Input Card */}
        <View style={styles.surfaceCard}>
          <Text style={styles.sectionKicker}>VERIFY MEDICINE BATCH, BOX OR TRUCK</Text>
          <View style={styles.row}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={codeInput}
              onChangeText={setCodeInput}
              autoCapitalize="characters"
              placeholder="BATCH-2026-TO01"
              placeholderTextColor="#94a3b8"
            />
            <TouchableOpacity style={styles.accentBtn} onPress={() => handleScanCode(codeInput)}>
              <Text style={styles.accentBtnText}>Scan</Text>
            </TouchableOpacity>
          </View>

          <View style={[styles.row, { marginTop: 10 }]}>
            <TouchableOpacity style={[styles.darkBtn, { flex: 1 }]} onPress={openCameraScanner}>
              <Text style={styles.darkBtnText}>Open Camera QR / Barcode</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.ghostBtn} onPress={handleReset}>
              <Text style={styles.ghostBtnText}>Reset</Text>
            </TouchableOpacity>
          </View>

          <Text style={[styles.sectionKicker, { marginTop: 14 }]}>QUICK DEMO TAGS</Text>
          <View style={styles.pillsWrap}>
            {QUICK_CODES.map((q) => (
              <TouchableOpacity
                key={q.code}
                style={[styles.pill, { backgroundColor: q.bg, borderColor: q.color }]}
                onPress={() => handleScanCode(q.code)}
              >
                <Text style={[styles.pillTitle, { color: q.color }]}>{q.label}</Text>
                <Text style={styles.pillCode}>{q.code}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {loading && <ActivityIndicator size="large" color={THEME.accent} style={{ marginVertical: 10 }} />}

        {errorMsg && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        )}

        {/* Verdict Card */}
        {scanResult && (
          <View
            style={[
              styles.surfaceCard,
              {
                borderColor: statusTokens(scanResult.verdict).border,
                borderWidth: 1.5,
              },
            ]}
          >
            <View
              style={[
                styles.verdictBanner,
                {
                  backgroundColor: statusTokens(scanResult.verdict).bg,
                  borderColor: statusTokens(scanResult.verdict).border,
                },
              ]}
            >
              <Text style={[styles.verdictText, { color: statusTokens(scanResult.verdict).color }]}>
                {statusTokens(scanResult.verdict).label}
              </Text>
              {scanResult.sla_remaining_min > 0 && (
                <Text style={[styles.slaPill, { color: THEME.warning }]}>
                  {scanResult.sla_remaining_min}m LEFT
                </Text>
              )}
            </View>

            <Text style={styles.resultTitle}>
              {scanResult.batch_number} • {scanResult.drug_name}
            </Text>
            <Text style={styles.metaText}>
              Truck {scanResult.truck_id}  |  {scanResult.route}
            </Text>

            {scanResult.matched_box && (
              <View style={styles.matchedBanner}>
                <Text style={styles.matchedText}>
                  Scanned Box {scanResult.matched_box.box_id}: Probe {scanResult.matched_box.core_temp_c}°C (
                  {scanResult.matched_box.individual_status}) → Final Box Status:{' '}
                  <Text style={{ fontWeight: '800' }}>{scanResult.matched_box.box_status}</Text>
                </Text>
              </View>
            )}

            <Text style={styles.reasonText}>{scanResult.spoilage_reason}</Text>

            <Text style={[styles.sectionKicker, { marginTop: 14 }]}>
              ALL TAGGED BOXES ({scanResult.boxes.length})
            </Text>
            {scanResult.boxes.map((b) => {
              const boxColor =
                b.box_status === 'GOOD'
                  ? THEME.safe
                  : b.box_status === 'SPOILED'
                  ? THEME.lockout
                  : THEME.warning;
              return (
                <View key={b.box_id} style={styles.boxRow}>
                  <Text style={styles.boxId}>{b.box_id}</Text>
                  <Text style={styles.boxTemp}>{b.core_temp_c}°C</Text>
                  <Text style={styles.boxInd}>Probe: {b.individual_status}</Text>
                  <Text style={[styles.boxFinal, { color: boxColor }]}>{b.box_status}</Text>
                </View>
              );
            })}

            {scanResult.verdict === 'PENDING_RESPONSE' && (
              <View style={[styles.row, { marginTop: 14 }]}>
                <TouchableOpacity
                  style={[styles.actionBtn, { flex: 1, backgroundColor: THEME.safe }]}
                  onPress={() => handleRespond(scanResult.batch_number)}
                >
                  <Text style={styles.actionBtnText}>Respond & Save Batch</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { flex: 1, backgroundColor: THEME.lockout }]}
                  onPress={() => handleSimulateTimeout(scanResult.batch_number)}
                >
                  <Text style={styles.actionBtnText}>Simulate SLA Timeout</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}

        {/* Fleet List Card */}
        <View style={styles.surfaceCard}>
          <Text style={styles.sectionKicker}>ACTIVE FLEET BATCH REGISTRY ({allBatches.length})</Text>
          {allBatches.map((b) => {
            const tok = statusTokens(b.verdict);
            return (
              <TouchableOpacity
                key={b.batch_number}
                style={styles.listItem}
                onPress={() => handleScanCode(b.batch_number)}
              >
                <View style={[styles.statusDot, { backgroundColor: tok.color }]} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.listTitle}>
                    {b.batch_number} • {b.truck_id}
                  </Text>
                  <Text style={styles.listSub}>
                    {b.drug_name} ({b.boxes.length} boxes)
                  </Text>
                </View>
                <View style={[styles.miniBadge, { backgroundColor: tok.bg, borderColor: tok.border }]}>
                  <Text style={[styles.miniBadgeText, { color: tok.color }]}>{b.verdict}</Text>
                </View>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Endpoint Configuration */}
        <View style={styles.surfaceCard}>
          <Text style={styles.sectionKicker}>BACKEND ENDPOINT (HOTSPOT / LAN)</Text>
          <TextInput
            style={styles.input}
            value={apiUrl}
            onChangeText={setApiUrl}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="http://192.168.x.x:8080"
            placeholderTextColor="#94a3b8"
          />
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
            <Text style={styles.cameraPrompt}>Align Batch / Box / Truck QR or Barcode</Text>
            <TouchableOpacity style={styles.closeCamBtn} onPress={() => setScannerOpen(false)}>
              <Text style={styles.actionBtnText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: THEME.shell },
  shellHeader: {
    backgroundColor: THEME.shell,
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? (RNStatusBar.currentHeight ?? 34) + 12 : 12,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: THEME.shellBorder,
  },
  shellTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: THEME.accent },
  brandTitle: { color: '#f8fafc', fontSize: 17, fontWeight: '800', letterSpacing: 0.2 },
  brandSub: { color: '#94a3b8', fontSize: 11, fontFamily: MONO },
  connPill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  connText: { fontSize: 11, fontWeight: '800', fontFamily: MONO },
  summaryStrip: { flexDirection: 'row', gap: 8, marginTop: 12 },
  summaryChip: {
    flex: 1,
    backgroundColor: '#131b29',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: '#1e293b',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  summaryNum: { color: '#ffffff', fontSize: 16, fontWeight: '800', fontFamily: MONO },
  summaryLbl: { fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
  container: { backgroundColor: THEME.canvas, padding: 14, paddingBottom: 36, gap: 12, flexGrow: 1 },
  surfaceCard: {
    backgroundColor: THEME.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.cardBorder,
    padding: 14,
    shadowColor: '#0f172a',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  sectionKicker: {
    fontSize: 11,
    fontWeight: '800',
    color: THEME.muted,
    letterSpacing: 0.7,
    marginBottom: 8,
  },
  input: {
    backgroundColor: THEME.subtle,
    color: THEME.ink,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    fontFamily: MONO,
  },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  accentBtn: {
    backgroundColor: THEME.accent,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
  accentBtnText: { color: '#ffffff', fontWeight: '800', fontSize: 14 },
  darkBtn: {
    backgroundColor: THEME.shell,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
  darkBtnText: { color: '#ffffff', fontWeight: '700', fontSize: 13 },
  ghostBtn: {
    backgroundColor: '#e2e8f0',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
  ghostBtnText: { color: THEME.ink, fontWeight: '700', fontSize: 13 },
  pillsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  pillTitle: { fontSize: 11, fontWeight: '800' },
  pillCode: { fontSize: 11, color: '#334155', fontFamily: MONO, marginTop: 1 },
  errorBox: {
    backgroundColor: THEME.lockoutBg,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: THEME.lockoutBorder,
  },
  errorText: { color: THEME.lockout, fontSize: 13, fontWeight: '600' },
  verdictBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 10,
  },
  verdictText: { fontSize: 12, fontWeight: '800', letterSpacing: 0.4 },
  slaPill: { fontSize: 12, fontWeight: '800', fontFamily: MONO },
  resultTitle: { color: THEME.ink, fontSize: 16, fontWeight: '800', fontFamily: MONO },
  metaText: { color: THEME.muted, fontSize: 12, marginTop: 3 },
  matchedBanner: {
    backgroundColor: '#f0f9ff',
    borderColor: '#bae6fd',
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    marginTop: 8,
  },
  matchedText: { color: '#0369a1', fontSize: 12, lineHeight: 17 },
  reasonText: { color: '#334155', fontSize: 13, marginTop: 8, lineHeight: 19 },
  boxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.subtle,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 9,
    borderRadius: 8,
    marginTop: 6,
  },
  boxId: { color: THEME.ink, fontWeight: '700', fontSize: 12, fontFamily: MONO, flex: 1.3 },
  boxTemp: { color: THEME.ink, fontSize: 12, fontFamily: MONO, flex: 0.7 },
  boxInd: { color: THEME.muted, fontSize: 11, flex: 1.1 },
  boxFinal: { fontWeight: '800', fontSize: 11, fontFamily: MONO, flex: 1, textAlign: 'right' },
  actionBtn: { paddingVertical: 11, borderRadius: 10, alignItems: 'center' },
  actionBtnText: { color: '#ffffff', fontWeight: '800', fontSize: 12 },
  listItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  listTitle: { color: THEME.ink, fontWeight: '700', fontSize: 13, fontFamily: MONO },
  listSub: { color: THEME.muted, fontSize: 12, marginTop: 1 },
  miniBadge: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  miniBadgeText: { fontSize: 10, fontWeight: '800', fontFamily: MONO },
  cameraModal: { flex: 1, backgroundColor: '#000' },
  cameraOverlay: {
    position: 'absolute',
    bottom: 40,
    left: 20,
    right: 20,
    alignItems: 'center',
    gap: 12,
  },
  cameraPrompt: {
    color: '#fff',
    backgroundColor: 'rgba(11, 15, 23, 0.85)',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
    fontSize: 14,
    fontWeight: '700',
  },
  closeCamBtn: {
    backgroundColor: THEME.lockout,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 10,
  },
});
