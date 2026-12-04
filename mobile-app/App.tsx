import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  SafeAreaView,
  ScrollView,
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

const DEFAULT_API_URL =
  Platform.OS === 'android' ? 'http://10.0.2.2:8080' : 'http://localhost:8080';

const QUICK_CODES = [
  { label: 'Good Batch', code: 'BATCH-2026-GD01', tone: '#10b981' },
  { label: 'Frozen Spoiled', code: 'BATCH-2026-SP01', tone: '#ef4444' },
  { label: 'Timeout Spoiled', code: 'BATCH-2026-TO01', tone: '#dc2626' },
  { label: 'Pending Alert', code: 'BATCH-2026-PD01', tone: '#f59e0b' },
  { label: 'Good Box in Timeout', code: 'BOX-TO01-B', tone: '#8b5cf6' },
  { label: 'Truck Tag', code: 'TRK-OD-309', tone: '#38bdf8' },
];

export default function App() {
  const [apiUrl, setApiUrl] = useState(DEFAULT_API_URL);
  const [codeInput, setCodeInput] = useState('BATCH-2026-TO01');
  const [scanResult, setScanResult] = useState<BatchResult | null>(null);
  const [allBatches, setAllBatches] = useState<BatchResult[]>([]);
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
      // Ignore background refresh error until user triggers scan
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
      }
      await fetchAllBatches();
    } catch (err) {
      setErrorMsg(
        `Cannot reach backend at ${apiUrl}. If using a physical phone, set your PC's Wi-Fi IP (e.g. http://192.168.1.10:8080).`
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

  const verdictColor = (verdict: BatchResult['verdict']) => {
    if (verdict === 'GOOD') return '#10b981';
    if (verdict === 'SPOILED') return '#ef4444';
    return '#f59e0b';
  };

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>TX-BPH-02 Medicine Batch Scanner</Text>
        <Text style={styles.subtitle}>
          Scan any medicine box, truck, or batch number to check if it is GOOD or SPOILED
        </Text>

        {/* Backend URL Config */}
        <View style={styles.card}>
          <Text style={styles.label}>Backend Server URL</Text>
          <TextInput
            style={styles.input}
            value={apiUrl}
            onChangeText={setApiUrl}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="http://192.168.x.x:8080"
            placeholderTextColor="#64748b"
          />
        </View>

        {/* Scanner Input & Camera Trigger */}
        <View style={styles.card}>
          <Text style={styles.label}>Batch / Box / Truck Code</Text>
          <View style={styles.row}>
            <TextInput
              style={[styles.input, { flex: 1, marginBottom: 0 }]}
              value={codeInput}
              onChangeText={setCodeInput}
              autoCapitalize="characters"
              placeholder="BATCH-2026-TO01"
              placeholderTextColor="#64748b"
            />
            <TouchableOpacity style={styles.primaryBtn} onPress={() => handleScanCode(codeInput)}>
              <Text style={styles.btnText}>Check</Text>
            </TouchableOpacity>
          </View>

          <View style={[styles.row, { marginTop: 10 }]}>
            <TouchableOpacity style={[styles.cameraBtn, { flex: 1 }]} onPress={openCameraScanner}>
              <Text style={styles.btnText}>Scan QR / Barcode with Camera</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.resetBtn} onPress={handleReset}>
              <Text style={styles.btnText}>Reset</Text>
            </TouchableOpacity>
          </View>

          <Text style={[styles.label, { marginTop: 12 }]}>Quick Demo Scans</Text>
          <View style={styles.pillsWrap}>
            {QUICK_CODES.map((q) => (
              <TouchableOpacity
                key={q.code}
                style={[styles.pill, { borderColor: q.tone }]}
                onPress={() => handleScanCode(q.code)}
              >
                <Text style={[styles.pillTitle, { color: q.tone }]}>{q.label}</Text>
                <Text style={styles.pillCode}>{q.code}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {loading && <ActivityIndicator size="large" color="#38bdf8" style={{ marginVertical: 12 }} />}

        {errorMsg && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        )}

        {/* Scan Result Card */}
        {scanResult && (
          <View style={[styles.card, { borderColor: verdictColor(scanResult.verdict), borderWidth: 2 }]}>
            <View style={styles.verdictRow}>
              <View style={[styles.badge, { backgroundColor: verdictColor(scanResult.verdict) }]}>
                <Text style={styles.badgeText}>
                  {scanResult.verdict === 'GOOD'
                    ? 'GOOD — SAFE TO USE'
                    : scanResult.verdict === 'SPOILED'
                    ? 'SPOILED — DO NOT USE'
                    : 'PENDING RESPONSE'}
                </Text>
              </View>
              {scanResult.sla_remaining_min > 0 && (
                <Text style={styles.slaText}>{scanResult.sla_remaining_min}m SLA left</Text>
              )}
            </View>

            <Text style={styles.resultTitle}>
              {scanResult.batch_number} • {scanResult.drug_name}
            </Text>
            <Text style={styles.metaText}>
              Truck: {scanResult.truck_id} | Route: {scanResult.route}
            </Text>
            {scanResult.matched_box && (
              <Text style={styles.highlightText}>
                Scanned Box {scanResult.matched_box.box_id}: Individual Temp{' '}
                {scanResult.matched_box.core_temp_c}°C ({scanResult.matched_box.individual_status}) →
                Final Box Verdict: {scanResult.matched_box.box_status}
              </Text>
            )}
            <Text style={styles.reasonText}>{scanResult.spoilage_reason}</Text>

            {/* Per-box breakdown */}
            <Text style={[styles.label, { marginTop: 10 }]}>All Boxes in This Batch / Truck</Text>
            {scanResult.boxes.map((b) => (
              <View key={b.box_id} style={styles.boxRow}>
                <Text style={styles.boxId}>{b.box_id}</Text>
                <Text style={styles.boxTemp}>{b.core_temp_c}°C</Text>
                <Text style={styles.boxInd}>Sensor: {b.individual_status}</Text>
                <Text
                  style={[
                    styles.boxFinal,
                    {
                      color:
                        b.box_status === 'GOOD'
                          ? '#10b981'
                          : b.box_status === 'SPOILED'
                          ? '#ef4444'
                          : '#f59e0b',
                    },
                  ]}
                >
                  {b.box_status}
                </Text>
              </View>
            ))}

            {scanResult.verdict === 'PENDING_RESPONSE' && (
              <View style={[styles.row, { marginTop: 12 }]}>
                <TouchableOpacity
                  style={[styles.primaryBtn, { flex: 1, backgroundColor: '#10b981' }]}
                  onPress={() => handleRespond(scanResult.batch_number)}
                >
                  <Text style={styles.btnText}>Respond & Save Batch</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.primaryBtn, { flex: 1, backgroundColor: '#ef4444' }]}
                  onPress={() => handleSimulateTimeout(scanResult.batch_number)}
                >
                  <Text style={styles.btnText}>Simulate No-Response Timeout</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}

        {/* Overview of All Tagged Batches */}
        <View style={styles.card}>
          <Text style={styles.label}>All Tagged Trucks & Medicine Batches ({allBatches.length})</Text>
          {allBatches.map((b) => (
            <TouchableOpacity
              key={b.batch_number}
              style={styles.listItem}
              onPress={() => handleScanCode(b.batch_number)}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.listTitle}>
                  {b.batch_number} ({b.truck_id})
                </Text>
                <Text style={styles.listSub}>
                  {b.drug_name} • {b.boxes.length} boxes
                </Text>
              </View>
              <Text style={[styles.listVerdict, { color: verdictColor(b.verdict) }]}>{b.verdict}</Text>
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
            <Text style={styles.cameraPrompt}>Point camera at Batch / Box / Truck QR or Barcode</Text>
            <TouchableOpacity style={styles.closeCamBtn} onPress={() => setScannerOpen(false)}>
              <Text style={styles.btnText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0b1117' },
  container: { padding: 16, gap: 12 },
  title: { fontSize: 21, fontWeight: '700', color: '#e6edf3' },
  subtitle: { fontSize: 13, color: '#8b9bb0', marginBottom: 4 },
  card: {
    backgroundColor: '#121b24',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#243242',
    padding: 14,
  },
  label: { fontSize: 12, fontWeight: '600', color: '#38bdf8', marginBottom: 6, textTransform: 'uppercase' },
  input: {
    backgroundColor: '#0a1016',
    color: '#e6edf3',
    borderWidth: 1,
    borderColor: '#243242',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    marginBottom: 4,
  },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  primaryBtn: {
    backgroundColor: '#0284c7',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  cameraBtn: {
    backgroundColor: '#1e3a5f',
    borderWidth: 1,
    borderColor: '#38bdf8',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  resetBtn: {
    backgroundColor: '#334155',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  btnText: { color: '#ffffff', fontWeight: '700', fontSize: 13 },
  pillsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: {
    backgroundColor: '#0d151d',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  pillTitle: { fontSize: 11, fontWeight: '700' },
  pillCode: { fontSize: 11, color: '#cbd5e1' },
  errorBox: { backgroundColor: '#451a1a', borderRadius: 8, padding: 12, borderWidth: 1, borderColor: '#ef4444' },
  errorText: { color: '#fecaca', fontSize: 13 },
  verdictRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  badgeText: { color: '#ffffff', fontWeight: '800', fontSize: 12 },
  slaText: { color: '#fbbf24', fontWeight: '700', fontSize: 13 },
  resultTitle: { color: '#f8fafc', fontSize: 16, fontWeight: '700' },
  metaText: { color: '#94a3b8', fontSize: 12, marginTop: 2 },
  highlightText: { color: '#38bdf8', fontSize: 13, fontWeight: '600', marginTop: 6 },
  reasonText: { color: '#e2e8f0', fontSize: 13, marginTop: 6, lineHeight: 18 },
  boxRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#0a1016',
    padding: 8,
    borderRadius: 6,
    marginTop: 5,
  },
  boxId: { color: '#e2e8f0', fontWeight: '600', fontSize: 12, flex: 1.2 },
  boxTemp: { color: '#cbd5e1', fontSize: 12, flex: 0.7 },
  boxInd: { color: '#94a3b8', fontSize: 12, flex: 1.2 },
  boxFinal: { fontWeight: '700', fontSize: 12, flex: 1, textAlign: 'right' },
  listItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#1e293b',
  },
  listTitle: { color: '#f1f5f9', fontWeight: '600', fontSize: 13 },
  listSub: { color: '#94a3b8', fontSize: 12 },
  listVerdict: { fontWeight: '800', fontSize: 12 },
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
    backgroundColor: 'rgba(0,0,0,0.7)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    fontSize: 14,
    fontWeight: '600',
  },
  closeCamBtn: {
    backgroundColor: '#ef4444',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 8,
  },
});
