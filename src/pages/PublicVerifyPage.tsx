import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  QrCode,
  Search,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
  Truck,
  Waves,
} from 'lucide-react';
import { verifyPublicBatch } from '../api/client';
import type { PublicVerifyCheckTile, PublicVerifyResponse } from '../api/types';
import { cn } from '../lib/cn';

const DEMO_LOT_CHIPS = [
  'LOT-ADA-TOR-OK',
  'LOT-BEV-BREACH-01',
  'LOT-INS-FREEZE-02',
  'LOT-PEG-BUMP-03',
] as const;

function tileTone(status: PublicVerifyCheckTile['status']) {
  if (status === 'PASS') {
    return 'border-emerald-200 bg-emerald-50/70 text-[#059669]';
  }
  if (status === 'WARN') {
    return 'border-amber-200 bg-amber-50/70 text-[#D97706]';
  }
  if (status === 'FAIL') {
    return 'border-red-200 bg-red-50/80 text-[#DC2626]';
  }
  return 'border-slate-200 bg-slate-50 text-slate-600';
}

export function PublicVerifyPage() {
  const [query, setQuery] = useState('LOT-ADA-TOR-OK');
  const [result, setResult] = useState<PublicVerifyResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qrFileInputRef = useRef<HTMLInputElement | null>(null);

  async function handleQrImageSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    const Detector = (
      window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => {
          detect: (src: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
        };
      }
    ).BarcodeDetector;
    if (!Detector || typeof createImageBitmap === 'undefined') {
      setError('Camera/QR image decoding is unavailable in this browser; please enter the Lot No. manually.');
      return;
    }
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file);
      const detector = new Detector({ formats: ['qr_code', 'code_128'] });
      const codes = await detector.detect(bitmap);
      const decoded = codes[0]?.rawValue?.trim();
      if (!decoded) {
        setError('No QR or barcode detected in the selected image.');
        return;
      }
      setQuery(decoded);
      void runLookup(decoded);
    } catch {
      setError('Unable to decode QR image; please enter the Lot No. manually.');
    } finally {
      bitmap?.close();
    }
  }

  async function runLookup(target: string) {
    const cleaned = target.trim();
    if (!cleaned) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await verifyPublicBatch(cleaned);
      setResult(res);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Unable to verify batch right now.',
      );
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runLookup(query);
  }

  const verdict = result?.verdict;
  const bannerClass =
    verdict === 'VERIFIED_SAFE'
      ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
      : verdict === 'TOR_ACTIVE_QA_CLEARED'
        ? 'border-amber-300 bg-amber-50 text-amber-950'
        : verdict === 'QUARANTINED_DO_NOT_DISPENSE'
          ? 'border-red-300 bg-red-50 text-red-950'
          : 'border-slate-200 bg-slate-50 text-slate-800';

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <header className="surface-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-[#059669]">
              <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
              <span>PUBLIC PHARMACY &amp; HOSPITAL VERIFICATION</span>
            </div>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-950">
              Biologic Batch &amp; Lot Cold-Chain Verifier
            </h1>
            <p className="mt-1 text-xs text-slate-600">
              Enter a carton Lot Number or Shipment ID to verify 1-minute thermal stability, freeze lockout, IMU agitation, and ALCOA+ SHA-256 hash-chain integrity.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2.5 sm:flex-row">
          <label htmlFor="lot-verify-input" className="sr-only">
            Batch or Lot Number
          </label>
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="lot-verify-input"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Enter Lot No. or Shipment ID (e.g., LOT-ADA-TOR-OK)"
              className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm font-mono text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-950 px-5 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <span>{loading ? 'Verifying…' : 'Verify Batch'}</span>
          </button>
          <input
            ref={qrFileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            aria-label="Scan Carton QR Image"
            onChange={(e) => void handleQrImageSelected(e)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => qrFileInputRef.current?.click()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <QrCode className="h-4 w-4" aria-hidden="true" />
            <span>Scan QR</span>
          </button>
        </form>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold text-slate-500">
            Quick-fill demo lots:
          </span>
          {DEMO_LOT_CHIPS.map((lot) => (
            <button
              key={lot}
              type="button"
              onClick={() => {
                setQuery(lot);
                void runLookup(lot);
              }}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-mono font-semibold text-slate-700 hover:border-slate-400 hover:bg-white"
            >
              {lot}
            </button>
          ))}
        </div>
      </header>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs font-semibold text-[#DC2626]">
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-4">
          <section
            aria-label="Verification Verdict"
            className={cn('rounded-2xl border p-5 shadow-xs', bannerClass)}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {verdict === 'QUARANTINED_DO_NOT_DISPENSE' ? (
                  <ShieldAlert className="h-7 w-7 text-[#DC2626]" aria-hidden="true" />
                ) : verdict === 'TOR_ACTIVE_QA_CLEARED' ? (
                  <AlertTriangle className="h-7 w-7 text-[#D97706]" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-7 w-7 text-[#059669]" aria-hidden="true" />
                )}
                <div>
                  <div className="text-xs font-mono uppercase tracking-wider opacity-80">
                    Lot: {result.lot_number || result.query}
                  </div>
                  <h2 className="text-lg font-bold tracking-tight">
                    {result.verdict_label}
                  </h2>
                  {result.drug_name && (
                    <p className="text-xs font-medium opacity-85">
                      Biologic: {result.drug_name}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </section>

          <section
            aria-label="Cold Chain Verification Checks"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
          >
            {[
              {
                key: 'thermal_tor',
                title: 'Thermal & TOR',
                icon: AlertTriangle,
                tile: result.checks.thermal_tor,
              },
              {
                key: 'freeze_lock',
                title: 'Freeze Lockout',
                icon: Snowflake,
                tile: result.checks.freeze_lock,
              },
              {
                key: 'road_bump_imu',
                title: 'Road-Bump IMU',
                icon: Waves,
                tile: result.checks.road_bump_imu,
              },
              {
                key: 'sha256_chain',
                title: 'SHA-256 Chain',
                icon: ShieldCheck,
                tile: result.checks.sha256_chain,
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <article
                  key={item.key}
                  className={cn('rounded-xl border p-3.5', tileTone(item.tile.status))}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      {item.title}
                    </span>
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  </div>
                  <div className="mt-1.5 font-mono text-sm font-bold">
                    {item.tile.status}
                  </div>
                  <p className="mt-1 text-[11px] leading-snug text-slate-700">
                    {item.tile.detail}
                  </p>
                </article>
              );
            })}
          </section>

          {result.legs.length > 0 && (
            <section className="surface-card p-4">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
                <Truck className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h3 className="text-sm font-bold text-slate-950">
                  Sanitized Multi-Leg Chain of Custody ({result.legs.length})
                </h3>
              </div>
              <div className="mt-3 space-y-2.5">
                {result.legs.map((leg) => (
                  <div
                    key={leg.shipment_id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-xs"
                  >
                    <div>
                      <div className="font-bold text-slate-950">
                        {leg.shipment_id} • {leg.corridor}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-600">
                        Tier: {leg.packaging_tier} • {leg.verified_records} ALCOA+ records verified
                      </div>
                    </div>
                    <div className="text-right font-mono text-[11px]">
                      <div className="font-bold text-slate-900">
                        {leg.usability_verdict.replaceAll('_', ' ')}
                      </div>
                      <div className="text-slate-600">
                        TOR Left: {leg.tor_remaining_pct}% • QA: {leg.qa_decision ?? 'PENDING'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
