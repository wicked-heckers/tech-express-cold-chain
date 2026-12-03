import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as apiClient from '../../api/client';
import type { QaDossier } from '../../api/types';
import { QaSignOffModal } from '../../components/qa/QaSignOffModal';
import { AppStateProvider, useAppState } from '../../context/AppStateContext';
import { QaAuditPage } from '../QaAuditPage';

function QaProbe({
  targetEscalateId,
}: {
  targetEscalateId?: string;
}) {
  const { isLoading, activeShipmentId, toast, escalateToQa, setActiveShipmentId } =
    useAppState();

  return (
    <div data-testid="qa-test-probe">
      <span data-testid="probe-loading">{isLoading ? 'loading' : 'ready'}</span>
      <span data-testid="probe-active-shipment">{activeShipmentId}</span>
      <span data-testid="probe-toast">{toast?.message ?? 'none'}</span>
      {targetEscalateId ? (
        <button
          type="button"
          onClick={() => escalateToQa(targetEscalateId)}
        >
          Probe Escalate
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => setActiveShipmentId('SHP-NH16-004')}
      >
        Probe Select 004
      </button>
    </div>
  );
}

async function renderQaAuditPage(options?: { targetEscalateId?: string }) {
  render(
    <AppStateProvider initialMode="REPLAY">
      <MemoryRouter initialEntries={['/qa-audit']}>
        <QaProbe targetEscalateId={options?.targetEscalateId} />
        <Routes>
          <Route path="/qa-audit" element={<QaAuditPage />} />
        </Routes>
      </MemoryRouter>
    </AppStateProvider>,
  );

  await waitFor(() => {
    expect(screen.getByTestId('probe-loading')).toHaveTextContent('ready');
    expect(screen.getByTestId('qa-dossier-panel')).toBeInTheDocument();
  });
}

describe('QaAuditPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders Lane 1 and Lane 2 tabs, defaults to Lane 2 first item, and allows switching to Lane 1', async () => {
    await renderQaAuditPage();

    const lane1Tab = screen.getByRole('tab', {
      name: /Lane 1 — Deterministic Zero-Touch Released/i,
    });
    const lane2Tab = screen.getByRole('tab', {
      name: /Lane 2 — Mandatory Quarantine Hold/i,
    });

    expect(lane2Tab).toHaveAttribute('aria-selected', 'true');
    expect(lane1Tab).toHaveAttribute('aria-selected', 'false');

    const queueList = screen.getByTestId('qa-queue-list');
    expect(within(queueList).getByText('SHP-NH16-007')).toBeInTheDocument();
    expect(within(queueList).getByText('SHP-NH16-004')).toBeInTheDocument();
    expect(within(queueList).queryByText('SHP-NH19-002')).not.toBeInTheDocument();

    // Default dossier is Lane 2 first item (SHP-NH16-007)
    const dossierPanel = screen.getByTestId('qa-dossier-panel');
    expect(within(dossierPanel).getByText('SHP-NH16-007')).toBeInTheDocument();
    expect(within(dossierPanel).getByText('LOT-ADA-2026-389')).toBeInTheDocument();
    expect(within(dossierPanel).getByText('NABL-TC-6408-KOL')).toBeInTheDocument();
    expect(within(dossierPanel).getByText('2027-02-28')).toBeInTheDocument();
    expect(within(dossierPanel).getByText('NO FREEZE BREACH')).toBeInTheDocument();
    expect(within(dossierPanel).getByText('28%')).toBeInTheDocument();
    expect(within(dossierPanel).getAllByText('PENDING_QA').length).toBeGreaterThan(0);
    expect(within(dossierPanel).getByText(/6\.12°C/)).toBeInTheDocument();
    expect(
      within(dossierPanel).getByText('Secondary Audit Metric Only'),
    ).toBeInTheDocument();

    // Switch to Lane 1
    fireEvent.click(lane1Tab);
    expect(lane1Tab).toHaveAttribute('aria-selected', 'true');
    expect(lane2Tab).toHaveAttribute('aria-selected', 'false');

    expect(within(queueList).getByText('SHP-NH19-002')).toBeInTheDocument();
    expect(within(queueList).getByText('SHP-NH12-003')).toBeInTheDocument();
    expect(within(queueList).queryByText('SHP-NH16-007')).not.toBeInTheDocument();

    expect(within(dossierPanel).getByText('SHP-NH19-002')).toBeInTheDocument();
    expect(
      within(dossierPanel).getAllByText('RELEASED_ZERO_TOUCH').length,
    ).toBeGreaterThan(0);

    const signOffBtn = screen.getByRole('button', {
      name: /Human QA Electronic Sign-Off/i,
    });
    expect(signOffBtn).toBeDisabled();
  });

  it('auto-selects Lane 2 and activeShipmentId dossier when activeShipmentId exists in Lane 2 (including escalated shipments)', async () => {
    await renderQaAuditPage({ targetEscalateId: 'SHP-NH16-001' });

    // Switch to Lane 1 first to verify auto-selection switches back to Lane 2
    fireEvent.click(
      screen.getByRole('tab', {
        name: /Lane 1 — Deterministic Zero-Touch Released/i,
      }),
    );
    expect(
      screen.getByRole('tab', {
        name: /Lane 1 — Deterministic Zero-Touch Released/i,
      }),
    ).toHaveAttribute('aria-selected', 'true');

    // Select an existing Lane 2 item via activeShipmentId
    fireEvent.click(screen.getByRole('button', { name: 'Probe Select 004' }));

    await waitFor(() => {
      expect(
        screen.getByRole('tab', {
          name: /Lane 2 — Mandatory Quarantine Hold/i,
        }),
      ).toHaveAttribute('aria-selected', 'true');
      expect(
        within(screen.getByTestId('qa-dossier-panel')).getByText('SHP-NH16-004'),
      ).toBeInTheDocument();
    });

    // Escalate SHP-NH16-001 into Lane 2 and ensure it auto-selects SHP-NH16-001
    fireEvent.click(screen.getByRole('button', { name: 'Probe Escalate' }));

    await waitFor(() => {
      const dossierPanel = screen.getByTestId('qa-dossier-panel');
      expect(within(dossierPanel).getByText('SHP-NH16-001')).toBeInTheDocument();
      expect(within(dossierPanel).getAllByText('Trastuzumab').length).toBeGreaterThan(0);
      expect(screen.getByText('CHAIN INTEGRITY VERIFIED')).toBeInTheDocument();
    });
  });

  it('displays dynamic LSFO routing badges for warm TOR vs hard freeze lockout batches', async () => {
    await renderQaAuditPage();

    // Warm TOR batch (SHP-NH16-007)
    const lsfoBadge = screen.getByTestId('lsfo-routing-badge');
    expect(lsfoBadge).toHaveTextContent(
      /LSFO Eligible \(Warm TOR 28% \/ 336h envelope\) → Route to Tata Medical Center Kolkata \/ AHPGIC Cuttack/i,
    );

    // Select Freeze-locked batch (SHP-NH16-004)
    const queueList = screen.getByTestId('qa-queue-list');
    fireEvent.click(within(queueList).getByRole('button', { name: /SHP-NH16-004/i }));

    const dossierPanel = screen.getByTestId('qa-dossier-panel');
    expect(within(dossierPanel).getByText('HARD FREEZE LOCKOUT')).toBeInTheDocument();
    expect(screen.getByTestId('lsfo-routing-badge')).toHaveTextContent(
      'IRREVERSIBLE FREEZE DAMAGE → Reject & Destroy (LSFO Ineligible)',
    );
  });

  it('renders the tamper-evident SHA-256 hash chain table with CHAIN INTEGRITY VERIFIED badge and full hash titles', async () => {
    await renderQaAuditPage();

    expect(screen.getByText('CHAIN INTEGRITY VERIFIED')).toBeInTheDocument();

    const table = screen.getByRole('table', {
      name: /Tamper-Evident SHA-256 Audit Chain/i,
    });
    expect(within(table).getByText('Timestamp (IST)')).toBeInTheDocument();
    expect(within(table).getByText('Event Type')).toBeInTheDocument();
    expect(within(table).getByText('Summary')).toBeInTheDocument();
    expect(within(table).getByText('Prev Hash')).toBeInTheDocument();
    expect(within(table).getByText('SHA-256 Hash')).toBeInTheDocument();

    expect(within(table).getByText('PRE_DISPATCH_GATE')).toBeInTheDocument();
    expect(within(table).getByText('WARM_TOR_EXCURSION')).toBeInTheDocument();
    expect(within(table).getByText('LSFO_QA_QUARANTINE_HOLD')).toBeInTheDocument();

    // Full 64-char hash exposed via title attribute
    expect(
      within(table).getByTitle(
        'e865381150ebe1360470bb478cb9e99620432c3ef2ace0a6a16f309461d27147',
      ),
    ).toBeInTheDocument();
  });

  it('downloads ALCOA+ Audit PDF, revokes object URL cleanly, and shows confirmation toast', async () => {
    const revokeSpy = vi.fn();
    const downloadSpy = vi
      .spyOn(apiClient, 'downloadAuditPdf')
      .mockResolvedValue({
        url: 'blob:http://localhost/alcoa-007',
        filename: 'ALCOA_Audit_SHP-NH16-007.pdf',
        revoke: revokeSpy,
      });
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    await renderQaAuditPage();

    fireEvent.click(
      screen.getByRole('button', { name: /Download ALCOA\+ Audit PDF/i }),
    );

    await waitFor(() => {
      expect(downloadSpy).toHaveBeenCalledWith('SHP-NH16-007');
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(revokeSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('probe-toast')).toHaveTextContent(
        /ALCOA\+ Audit PDF.*SHP-NH16-007/i,
      );
    });
  });

  it('enforces freeze safety and validation in QaSignOffModal, and signs/locks warm LSFO batch with QA_ESIGNATURE entry', async () => {
    await renderQaAuditPage();

    // 1. Check freeze-locked batch disables Approve w/ LSFO inside modal
    const queueList = screen.getByTestId('qa-queue-list');
    fireEvent.click(within(queueList).getByRole('button', { name: /SHP-NH16-004/i }));
    fireEvent.click(
      screen.getByRole('button', { name: /Human QA Electronic Sign-Off/i }),
    );

    const freezeDialog = screen.getByRole('dialog');
    expect(freezeDialog).toHaveAttribute('aria-modal', 'true');
    expect(
      within(freezeDialog).getByText(
        /EU GMP Annex 16 \/ FDA 21 CFR Part 11 Electronic Signature/i,
      ),
    ).toBeInTheDocument();

    const approveRadioFreeze = within(freezeDialog).getByRole('radio', {
      name: /Approve w\/ LSFO/i,
    });
    const rejectRadioFreeze = within(freezeDialog).getByRole('radio', {
      name: /Reject & Destroy/i,
    });
    expect(approveRadioFreeze).toBeDisabled();
    expect(rejectRadioFreeze).toBeChecked();

    // Escape closes modal
    fireEvent.keyDown(freezeDialog, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // 2. Select warm LSFO batch SHP-NH16-007 and sign off
    fireEvent.click(within(queueList).getByRole('button', { name: /SHP-NH16-007/i }));
    fireEvent.click(
      screen.getByRole('button', { name: /Human QA Electronic Sign-Off/i }),
    );

    const dialog = screen.getByRole('dialog');
    const nameInput = within(dialog).getByLabelText(/QA Officer Name/i);
    const noteInput = within(dialog).getByLabelText(/Mandatory Justification Note/i);
    const approveRadio = within(dialog).getByRole('radio', {
      name: /Approve w\/ LSFO/i,
    });
    const submitBtn = within(dialog).getByRole('button', {
      name: /Sign & Lock Batch Disposition/i,
    });

    expect(approveRadio).toBeEnabled();
    expect(approveRadio).toBeChecked();

    // Too-short justification triggers validation and keeps modal open
    fireEvent.change(nameInput, { target: { value: 'Dr. Ananya Sen (QP)' } });
    fireEvent.change(noteInput, { target: { value: 'Short' } });
    fireEvent.click(submitBtn);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(
      within(dialog).getByText(/at least 8 characters/i),
    ).toBeInTheDocument();

    // Valid justification submits and locks batch
    fireEvent.change(noteInput, {
      target: {
        value:
          'Verified 28% warm TOR within 336h Adalimumab envelope; approved for LSFO dispatch to Tata Medical Center Kolkata.',
      },
    });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const dossierPanel = screen.getByTestId('qa-dossier-panel');
    expect(
      within(dossierPanel).getAllByText('SIGNED & LOCKED').length,
    ).toBeGreaterThan(0);
    expect(
      within(dossierPanel).getByText(/Dr\. Ananya Sen \(QP\)/i),
    ).toBeInTheDocument();
    expect(screen.getByText('CHAIN INTEGRITY VERIFIED')).toBeInTheDocument();

    const table = screen.getByRole('table', {
      name: /Tamper-Evident SHA-256 Audit Chain/i,
    });
    expect(within(table).getByText('QA_ESIGNATURE')).toBeInTheDocument();

    expect(
      screen.getByRole('button', { name: /Human QA Electronic Sign-Off/i }),
    ).toBeDisabled();
  });

  it('keeps an empty lane tab active without snapping back when clicked', async () => {
    const lane2OnlyDossier: QaDossier = {
      shipmentId: 'SHP-NH16-007',
      lotId: 'LOT-ADA-2026-389',
      biologicId: 'adalimumab',
      biologicName: 'Adalimumab',
      corridorId: 'NH-16',
      lane: 'MANDATORY_QUARANTINE_HOLD',
      status: 'PENDING_QA',
      nablCertId: 'NABL-TC-6408-KOL',
      nablExpiry: '2027-02-28',
      nablValid: true,
      freezeLocked: false,
      torConsumedPct: 28,
      uspMktC: 6.12,
      lsfoEligible: true,
      lsfoRoutingText:
        'LSFO Eligible (Warm TOR 28% / 336h envelope) → Route to Tata Medical Center Kolkata / AHPGIC Cuttack',
      chainIntegrityVerified: true,
      hashChain: [
        {
          index: 0,
          timestampIst: '2026-05-14 08:00 IST',
          eventType: 'PRE_DISPATCH_GATE',
          summary: 'Dispatched on NH-16.',
          prevHash: '0'.repeat(64),
          sha256Hash: 'a'.repeat(64),
        },
      ],
    };
    vi.spyOn(apiClient, 'getQaQueue').mockResolvedValue([lane2OnlyDossier]);

    await renderQaAuditPage();

    const lane1Tab = screen.getByRole('tab', {
      name: /Lane 1 — Deterministic Zero-Touch Released/i,
    });
    const lane2Tab = screen.getByRole('tab', {
      name: /Lane 2 — Mandatory Quarantine Hold/i,
    });

    expect(lane2Tab).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(lane1Tab);

    expect(lane1Tab).toHaveAttribute('aria-selected', 'true');
    expect(lane2Tab).toHaveAttribute('aria-selected', 'false');
    expect(
      screen.getByText(/No batch dossiers currently queued in this lane\./i),
    ).toBeInTheDocument();
  });

  it('preserves typed QA Officer Name and Justification Note when dossier object reference updates while modal is open', () => {
    const baseDossier: QaDossier = {
      shipmentId: 'SHP-NH16-007',
      lotId: 'LOT-ADA-2026-389',
      biologicId: 'adalimumab',
      biologicName: 'Adalimumab',
      corridorId: 'NH-16',
      lane: 'MANDATORY_QUARANTINE_HOLD',
      status: 'PENDING_QA',
      nablCertId: 'NABL-TC-6408-KOL',
      nablExpiry: '2027-02-28',
      nablValid: true,
      freezeLocked: false,
      torConsumedPct: 28,
      uspMktC: 6.12,
      lsfoEligible: true,
      lsfoRoutingText: 'LSFO Eligible',
      chainIntegrityVerified: true,
      hashChain: [],
    };

    const { rerender } = render(
      <QaSignOffModal
        dossier={baseDossier}
        isOpen
        onClose={() => {}}
        onSubmit={() => {}}
      />,
    );

    const nameInput = screen.getByLabelText(/QA Officer Name/i);
    const noteInput = screen.getByLabelText(/Mandatory Justification Note/i);

    fireEvent.change(nameInput, { target: { value: 'Dr. Ananya Sen (QP)' } });
    fireEvent.change(noteInput, {
      target: { value: 'Warm TOR verified within 336h stability window.' },
    });

    // Simulate async hash entry update while modal remains open on same shipmentId
    const updatedDossierWithHash: QaDossier = {
      ...baseDossier,
      hashChain: [
        {
          index: 0,
          timestampIst: '2026-05-14 08:00 IST',
          eventType: 'LSFO_QA_QUARANTINE_HOLD',
          summary: 'Genesis chain sealed',
          prevHash: '0'.repeat(64),
          sha256Hash: 'b'.repeat(64),
        },
      ],
    };

    rerender(
      <QaSignOffModal
        dossier={updatedDossierWithHash}
        isOpen
        onClose={() => {}}
        onSubmit={() => {}}
      />,
    );

    expect(screen.getByLabelText(/QA Officer Name/i)).toHaveValue(
      'Dr. Ananya Sen (QP)',
    );
    expect(screen.getByLabelText(/Mandatory Justification Note/i)).toHaveValue(
      'Warm TOR verified within 336h stability window.',
    );

    // If freezeLocked flips to true while open, disposition flips to REJECT_DESTROY without wiping typed inputs
    rerender(
      <QaSignOffModal
        dossier={{ ...updatedDossierWithHash, freezeLocked: true }}
        isOpen
        onClose={() => {}}
        onSubmit={() => {}}
      />,
    );

    expect(screen.getByLabelText(/QA Officer Name/i)).toHaveValue(
      'Dr. Ananya Sen (QP)',
    );
    expect(screen.getByLabelText(/Mandatory Justification Note/i)).toHaveValue(
      'Warm TOR verified within 336h stability window.',
    );
    expect(
      screen.getByRole('radio', { name: /Reject & Destroy/i }),
    ).toBeChecked();
  });
});
