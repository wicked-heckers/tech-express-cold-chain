import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { CheckCircle2, Lock, ShieldAlert, X } from 'lucide-react';
import type { QaDossier, QaSignOffRequest } from '../../api/types';
import { cn } from '../../lib/cn';

/** Props for {@link QaSignOffModal}. */
export interface QaSignOffModalProps {
  dossier: QaDossier;
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (body: QaSignOffRequest) => Promise<void> | void;
}

type DispositionOption = QaSignOffRequest['disposition'];

const MIN_JUSTIFICATION_LENGTH = 8;

function resolveInitialDisposition(dossier: QaDossier): DispositionOption {
  if (dossier.freezeLocked) {
    return 'REJECT_DESTROY';
  }
  return dossier.lsfoEligible ? 'APPROVE_LSFO' : 'REJECT_DESTROY';
}

/**
 * Accessible EU GMP Annex 16 / FDA 21 CFR Part 11 electronic signature modal
 * enforcing freeze-lockout safety and mandatory justification attribution.
 */
export function QaSignOffModal({
  dossier,
  isOpen,
  onClose,
  onSubmit,
}: QaSignOffModalProps) {
  const titleId = useId();
  const subtitleId = useId();
  const officerInputId = useId();
  const licenseInputId = useId();
  const noteInputId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const latestDossierRef = useRef(dossier);
  latestDossierRef.current = dossier;

  const [qaOfficerName, setQaOfficerName] = useState('');
  const [qpLicenseId, setQpLicenseId] = useState('CDSCO-QP-LIVE');
  const [disposition, setDisposition] = useState<DispositionOption>(() =>
    resolveInitialDisposition(dossier),
  );
  const [justification, setJustification] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setQaOfficerName('');
    setQpLicenseId('CDSCO-QP-LIVE');
    setDisposition(resolveInitialDisposition(latestDossierRef.current));
    setJustification('');
    setValidationError(null);
    setIsSubmitting(false);

    const frame = requestAnimationFrame(() => {
      nameInputRef.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      const triggerEl = previousFocusRef.current;
      previousFocusRef.current = null;
      if (triggerEl && triggerEl.isConnected) {
        triggerEl.focus();
      }
    };
  }, [isOpen, dossier.shipmentId]);

  useEffect(() => {
    if (isOpen && dossier.freezeLocked) {
      setDisposition('REJECT_DESTROY');
    }
  }, [isOpen, dossier.freezeLocked]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleWindowKeyDown);
    return () => window.removeEventListener('keydown', handleWindowKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen) {
    return null;
  }

  const handleDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && !isSubmitting) {
      event.stopPropagation();
      onClose();
      return;
    }

    if (event.key === 'Tab' && dialogRef.current) {
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = qaOfficerName.trim();
    const trimmedNote = justification.trim();

    if (trimmedName.length < 2) {
      setValidationError(
        'QA Officer Name must be at least 2 characters for 21 CFR Part 11 attribution.',
      );
      return;
    }
    if (dossier.freezeLocked && disposition === 'APPROVE_LSFO') {
      setValidationError(
        'Hard freeze lockout prohibits Approve w/ LSFO disposition.',
      );
      return;
    }
    if (trimmedNote.length < MIN_JUSTIFICATION_LENGTH) {
      setValidationError(
        `Mandatory Justification Note must be at least ${MIN_JUSTIFICATION_LENGTH} characters.`,
      );
      return;
    }

    setValidationError(null);
    setIsSubmitting(true);
    try {
      await onSubmit({
        qaOfficerName: trimmedName,
        qpLicenseId: qpLicenseId.trim() || undefined,
        disposition,
        justification: trimmedNote,
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Failed to submit QA electronic signature.';
      setValidationError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-sm"
      onClick={() => {
        if (!isSubmitting) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitleId}
        onKeyDown={handleDialogKeyDown}
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-lg rounded-3xl border border-white/90 bg-white/95 backdrop-blur-xl shadow-[0_28px_60px_-20px_rgba(15,23,42,0.3)]"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <p
              id={subtitleId}
              className="text-[11px] font-mono font-semibold uppercase tracking-wider text-emerald-700"
            >
              EU GMP Annex 16 / FDA 21 CFR Part 11 Electronic Signature
            </p>
            <h2
              id={titleId}
              className="mt-1 text-lg font-semibold tracking-tight text-slate-950"
            >
              Human QA Electronic Sign-Off
            </h2>
            <p className="mt-1 text-xs font-mono text-slate-600">
              {dossier.shipmentId} • {dossier.biologicName} • {dossier.lotId}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close sign-off modal"
            disabled={isSubmitting}
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4 px-6 py-5">
          {validationError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-900"
            >
              <ShieldAlert
                className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]"
                aria-hidden="true"
              />
              <span>{validationError}</span>
            </div>
          ) : null}

          <div>
            <label
              htmlFor={officerInputId}
              className="block text-xs font-semibold uppercase tracking-wider text-slate-700"
            >
              QA Officer Name
            </label>
            <input
              ref={nameInputRef}
              id={officerInputId}
              type="text"
              required
              value={qaOfficerName}
              onChange={(event) => {
                setQaOfficerName(event.target.value);
                if (validationError) {
                  setValidationError(null);
                }
              }}
              placeholder="e.g., Dr. Ananya Sen (Qualified Person)"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
            />
          </div>

          <div>
            <label
              htmlFor={licenseInputId}
              className="block text-xs font-semibold uppercase tracking-wider text-slate-700"
            >
              CDSCO / EU Annex 16 QP License ID
            </label>
            <input
              id={licenseInputId}
              type="text"
              value={qpLicenseId}
              onChange={(event) => setQpLicenseId(event.target.value)}
              placeholder="CDSCO-QP-LIVE"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
              Disposition
            </legend>

            <label
              className={cn(
                'flex items-start gap-3 rounded-lg border p-3 transition-colors',
                dossier.freezeLocked
                  ? 'cursor-not-allowed border-slate-200 bg-slate-100/80 opacity-75'
                  : disposition === 'APPROVE_LSFO'
                    ? 'cursor-pointer border-emerald-500 bg-emerald-50/70'
                    : 'cursor-pointer border-slate-200 bg-white hover:border-slate-300',
              )}
            >
              <input
                type="radio"
                name="qa-disposition"
                value="APPROVE_LSFO"
                checked={disposition === 'APPROVE_LSFO'}
                disabled={dossier.freezeLocked}
                onChange={() => {
                  setDisposition('APPROVE_LSFO');
                  setValidationError(null);
                }}
                className="mt-0.5 h-4 w-4 accent-[#059669]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-950">
                  <span>Approve w/ LSFO</span>
                  {!dossier.freezeLocked && dossier.lsfoEligible ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-mono font-semibold text-emerald-800">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      TOR Eligible
                    </span>
                  ) : null}
                </div>
                {dossier.freezeLocked ? (
                  <p className="mt-0.5 text-xs font-medium text-[#DC2626]">
                    Disabled: Hard freeze lockout causes irreversible biologic
                    aggregation; LSFO dispatch is prohibited.
                  </p>
                ) : (
                  <p className="mt-0.5 text-xs text-slate-600">
                    Authorize Least-Shelf-Life-First-Out dispatch to verified
                    clinical hub within validated TOR envelope.
                  </p>
                )}
              </div>
            </label>

            <label
              className={cn(
                'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                disposition === 'REJECT_DESTROY'
                  ? 'border-red-500 bg-red-50/60'
                  : 'border-slate-200 bg-white hover:border-slate-300',
              )}
            >
              <input
                type="radio"
                name="qa-disposition"
                value="REJECT_DESTROY"
                checked={disposition === 'REJECT_DESTROY'}
                onChange={() => {
                  setDisposition('REJECT_DESTROY');
                  setValidationError(null);
                }}
                className="mt-0.5 h-4 w-4 accent-[#DC2626]"
              />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-slate-950">
                  Reject &amp; Destroy
                </div>
                <p className="mt-0.5 text-xs text-slate-600">
                  Place lot under permanent quarantine for regulated biomedical
                  destruction and ALCOA+ disposal attribution.
                </p>
              </div>
            </label>
          </fieldset>

          <div>
            <label
              htmlFor={noteInputId}
              className="block text-xs font-semibold uppercase tracking-wider text-slate-700"
            >
              Mandatory Justification Note
            </label>
            <textarea
              id={noteInputId}
              rows={3}
              required
              value={justification}
              onChange={(event) => {
                setJustification(event.target.value);
                if (validationError) {
                  setValidationError(null);
                }
              }}
              placeholder="Document clinical stability basis, TOR % / freeze threshold evidence, and destination decision..."
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Minimum {MIN_JUSTIFICATION_LENGTH} characters required; permanently
              sealed into SHA-256 hash chain as{' '}
              <span className="font-mono font-semibold text-slate-700">
                QA_ESIGNATURE
              </span>
              .
            </p>
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-4">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f172a] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              {isSubmitting
                ? 'Signing & Locking…'
                : 'Sign & Lock Batch Disposition'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
