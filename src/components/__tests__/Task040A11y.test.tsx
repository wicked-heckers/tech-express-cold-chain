import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppStateProvider } from '../../context/AppStateContext';
import { AppShell } from '../layout/AppShell';
import { QaSignOffModal } from '../qa/QaSignOffModal';
import replaySnapshotsRaw from '../../data/replaySnapshots.json';
import type { ReplaySnapshotsData } from '../../api/types';
import { PreDispatchGatePage } from '../../pages/PreDispatchGatePage';
import { QaAuditPage } from '../../pages/QaAuditPage';
import { ShipmentSimulatorPage } from '../../pages/ShipmentSimulatorPage';

function QaModalHarness() {
  const [isOpen, setIsOpen] = useState(false);
  const dossier = (replaySnapshotsRaw as unknown as ReplaySnapshotsData).qaQueue[0];

  return (
    <div>
      <button type="button" onClick={() => setIsOpen(true)}>
        Launch QP Sign-Off
      </button>
      <QaSignOffModal
        dossier={dossier}
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        onSubmit={vi.fn()}
      />
    </div>
  );
}

describe('TASK-040 A11y & Interactive Controls', () => {
  it('traps Tab/Shift+Tab inside QaSignOffModal and restores focus on close', () => {
    render(<QaModalHarness />);

    const launchBtn = screen.getByRole('button', { name: 'Launch QP Sign-Off' });
    launchBtn.focus();
    fireEvent.click(launchBtn);

    const dialog = screen.getByRole('dialog');
    const closeBtn = screen.getByRole('button', { name: 'Close sign-off modal' });
    const submitBtn = screen.getByRole('button', {
      name: /Sign & Lock Batch Disposition/i,
    });

    closeBtn.focus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(submitBtn);

    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(closeBtn);

    fireEvent.click(closeBtn);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(launchBtn);
  });

  it('toggles EU GMP Annex 22 tooltip on click/tap and opens/closes AppShell mobile drawer', async () => {
    render(
      <AppStateProvider initialMode="REPLAY">
        <MemoryRouter initialEntries={['/']}>
          <AppShell>
            <div>Workspace Content</div>
          </AppShell>
        </MemoryRouter>
      </AppStateProvider>,
    );

    const pillBtn = await screen.findByRole('button', {
      name: /Physics ODE \+ Static ML v1\.0 \(Frozen\)/i,
    });
    await screen.findByText('REPLAY SNAPSHOT');
    expect(pillBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(pillBtn);
    expect(pillBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    fireEvent.click(pillBtn);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    const openMenuBtn = screen.getByRole('button', {
      name: 'Open navigation menu',
    });
    fireEvent.click(openMenuBtn);
    expect(
      screen.getByRole('dialog', { name: 'Mobile navigation' }),
    ).toBeInTheDocument();

    const closeMenuBtn = screen.getByRole('button', {
      name: 'Close navigation menu',
    });
    fireEvent.click(closeMenuBtn);
    expect(
      screen.queryByRole('dialog', { name: 'Mobile navigation' }),
    ).not.toBeInTheDocument();
  });

  it('supports ArrowLeft/ArrowRight/Home/End navigation across QaAuditPage and ShipmentSimulatorPage tablists', async () => {
    const { unmount } = render(
      <AppStateProvider initialMode="REPLAY">
        <MemoryRouter initialEntries={['/qa-audit']}>
          <QaAuditPage />
        </MemoryRouter>
      </AppStateProvider>,
    );

    const laneTabs = screen.getAllByRole('tab');
    expect(laneTabs).toHaveLength(2);
    laneTabs[0].focus();
    fireEvent.keyDown(laneTabs[0], { key: 'ArrowRight' });
    expect(laneTabs[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(laneTabs[1], { key: 'Home' });
    expect(laneTabs[0]).toHaveAttribute('aria-selected', 'true');
    unmount();

    render(
      <AppStateProvider initialMode="REPLAY">
        <MemoryRouter initialEntries={['/shipments/SHP-NH16-001']}>
          <ShipmentSimulatorPage />
        </MemoryRouter>
      </AppStateProvider>,
    );

    const driverTabs = await screen.findAllByRole('tab');
    expect(driverTabs).toHaveLength(3);
    fireEvent.keyDown(driverTabs[0], { key: 'ArrowRight' });
    expect(driverTabs[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(driverTabs[1], { key: 'End' });
    expect(driverTabs[2]).toHaveAttribute('aria-selected', 'true');
  });

  it('exposes role="progressbar" with ARIA metrics on PreDispatchGatePage cooling runway bars', async () => {
    render(
      <AppStateProvider initialMode="REPLAY">
        <MemoryRouter initialEntries={['/pre-dispatch']}>
          <PreDispatchGatePage />
        </MemoryRouter>
      </AppStateProvider>,
    );

    const holdoverBar = await screen.findByRole('progressbar', {
      name: 'Box Thermal Holdover',
    });
    const bars = screen.getAllByRole('progressbar');
    expect(bars.length).toBeGreaterThanOrEqual(2);
    expect(holdoverBar).toHaveAttribute('aria-valuemin', '0');
    expect(
      screen.getByRole('progressbar', {
        name: 'Trip Duration and Safety Buffer',
      }),
    ).toHaveAttribute('aria-valuemax', '100');
  });
});
