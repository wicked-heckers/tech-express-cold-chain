import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { AppStateProvider } from '../../context/AppStateContext';
import { PublicVerifyPage } from '../PublicVerifyPage';

function renderVerifyPage() {
  return render(
    <AppStateProvider initialMode="REPLAY">
      <MemoryRouter initialEntries={['/verify']}>
        <Routes>
          <Route path="/verify" element={<PublicVerifyPage />} />
        </Routes>
      </MemoryRouter>
    </AppStateProvider>,
  );
}

describe('PublicVerifyPage (/verify)', () => {
  it('verifies a TOR-active lot via quick-fill chip and displays 4 check tiles', async () => {
    renderVerifyPage();

    fireEvent.click(screen.getByRole('button', { name: 'LOT-ADA-TOR-OK' }));

    await waitFor(() => {
      expect(
        screen.getByText(/TOR ACTIVE — WITHIN LABELED STABILITY ENVELOPE/i),
      ).toBeInTheDocument();
    });
    const checks = screen.getByLabelText('Cold Chain Verification Checks');
    expect(within(checks).getByText(/Thermal & TOR/i)).toBeInTheDocument();
    expect(within(checks).getByText(/Freeze Lockout/i)).toBeInTheDocument();
    expect(within(checks).getByText(/Road-Bump IMU/i)).toBeInTheDocument();
    expect(within(checks).getByText(/SHA-256 Chain/i)).toBeInTheDocument();
  });

  it('flags frozen insulin lot as QUARANTINED — DO NOT DISPENSE', async () => {
    renderVerifyPage();

    fireEvent.click(screen.getByRole('button', { name: 'LOT-INS-FREEZE-02' }));

    await waitFor(() => {
      expect(
        screen.getByText(/QUARANTINED — DO NOT DISPENSE/i),
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/Hard freeze \(-2\.5°C\) locked/i)).toBeInTheDocument();
  });

  it('flags agitated pegfilgrastim lot (LOT-PEG-BUMP-03) as QUARANTINED — DO NOT DISPENSE', async () => {
    renderVerifyPage();

    fireEvent.click(screen.getByRole('button', { name: 'LOT-PEG-BUMP-03' }));

    await waitFor(() => {
      expect(
        screen.getByText(/QUARANTINED — DO NOT DISPENSE/i),
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/High-G agitation shock/i)).toBeInTheDocument();
  });

  it('reports NOT TRACKED for unknown lot numbers', async () => {
    renderVerifyPage();

    const input = screen.getByLabelText(/Batch or Lot Number/i);
    fireEvent.change(input, { target: { value: 'LOT-UNKNOWN-999' } });
    fireEvent.click(screen.getByRole('button', { name: /Verify Batch/i }));

    await waitFor(() => {
      expect(screen.getByText(/NOT TRACKED/i)).toBeInTheDocument();
    });
  });
});
