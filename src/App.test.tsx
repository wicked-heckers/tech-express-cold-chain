import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import App from './App';
import { cn } from './lib/cn';

describe('TX-BPH-02 BioShield East workspace smoke test', () => {
  it('renders the TX-BPH-02 BioShield East shell root', async () => {
    render(<App initialMode="REPLAY" />);

    await waitFor(() => {
      expect(screen.getByLabelText(/pending quarantine/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/TX-BPH-02 BioShield East/i)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /Live Control Tower/i }),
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
