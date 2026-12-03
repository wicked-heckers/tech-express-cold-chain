import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import App from './App';
import { cn } from './lib/cn';

vi.mock('react-map-gl/mapbox', () => {
  const Map = ({ children }: { children?: ReactNode }) => (
    <div data-testid="mapbox-map">{children}</div>
  );
  const Source = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const Layer = () => <div />;
  const Marker = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const Popup = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const NavigationControl = () => <div />;

  return {
    default: Map,
    Map,
    Source,
    Layer,
    Marker,
    Popup,
    NavigationControl,
  };
});

describe('TX-BPH-02 BioShield East workspace smoke test', () => {
  it('renders the TX-BPH-02 BioShield East shell root and live ControlTowerPage', async () => {
    render(<App initialMode="REPLAY" />);

    await waitFor(() => {
      expect(screen.getByLabelText(/pending quarantine/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/TX-BPH-02 BioShield East/i)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /Live Control Tower/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('Active Shipments')).toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: /Live Shipment Feed/i }),
    ).toBeInTheDocument();
  });

  it('merges conditional and conflicting Tailwind classes via cn', () => {
    const isLocked = true;
    const isSafe = false;
    expect(
      cn(
        'px-4 py-2 bg-slate-950 text-slate-50',
        isLocked && 'bg-red-600',
        isSafe && 'bg-emerald-600',
      ),
    ).toBe('px-4 py-2 text-slate-50 bg-red-600');
  });
});
