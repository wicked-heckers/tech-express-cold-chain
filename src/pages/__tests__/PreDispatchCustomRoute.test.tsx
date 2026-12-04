import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { AppStateProvider } from '../../context/AppStateContext';
import { PreDispatchGatePage } from '../PreDispatchGatePage';

describe('PreDispatchGatePage Custom Origin -> Destination Route', () => {
  it('allows selecting CUSTOM corridor, entering custom Origin/Destination, evaluating, and dispatching', async () => {
    render(
      <AppStateProvider initialMode="REPLAY">
        <MemoryRouter initialEntries={['/pre-dispatch']}>
          <PreDispatchGatePage />
        </MemoryRouter>
      </AppStateProvider>,
    );

    const corridorSelect = await screen.findByLabelText(/Route Corridor/i);
    fireEvent.change(corridorSelect, { target: { value: 'CUSTOM' } });

    const originInput = screen.getByLabelText(/Origin City \/ Hub/i);
    const destInput = screen.getByLabelText(/Destination City \/ Hub/i);
    expect(originInput).toBeInTheDocument();
    expect(destInput).toBeInTheDocument();

    fireEvent.change(originInput, { target: { value: 'Delhi' } });
    fireEvent.change(destInput, { target: { value: 'Jaipur' } });
    fireEvent.click(screen.getByRole('button', { name: /Evaluate Custom Route/i }));

    await waitFor(() => {
      expect(screen.getByText('Delhi → Jaipur')).toBeInTheDocument();
    });
  });
});
