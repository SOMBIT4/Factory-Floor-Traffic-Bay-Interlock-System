import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CreateJunctionForm } from '@/components/console/create-junction-form';
import { ApiError } from '@/lib/api/client';

afterEach(cleanup);

function fill(label: string, value: string) {
  fireEvent.input(screen.getByLabelText(label), { target: { value } });
}

function submit() {
  fireEvent.click(screen.getByRole('button', { name: 'Create junction' }));
}

describe('CreateJunctionForm', () => {
  it('sends the request with timings converted from seconds to milliseconds', async () => {
    const onSubmit = vi.fn().mockResolvedValue({ junction_id: 'JUNCTION_D' });
    render(<CreateJunctionForm onSubmit={onSubmit} />);

    fill('Junction id', 'JUNCTION_D');
    fill('Name', '  Dispatch  ');
    fill('Yellow (s)', '6');
    submit();

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        junction_id: 'JUNCTION_D',
        name: 'Dispatch',
        config: { yellow_ms: 6000, all_red_ms: 2000, min_green_ms: 10000, max_green_ms: 60000 },
      });
    });
  });

  it('blocks invalid input before calling the backend, including the safety minimums', async () => {
    const onSubmit = vi.fn();
    render(<CreateJunctionForm onSubmit={onSubmit} />);

    fill('Junction id', 'junction d');
    fill('Name', 'D');
    fill('Yellow (s)', '4');
    fill('All-red (s)', '1');
    fill('Minimum green (s)', '30');
    fill('Maximum green (s)', '20');
    submit();

    expect(await screen.findByText(/2–32 characters/)).toBeTruthy();
    expect(screen.getByText('Must be at least 5 s')).toBeTruthy();
    expect(screen.getByText('Must be at least 2 s')).toBeTruthy();
    expect(screen.getByText('Must be at least the minimum green')).toBeTruthy();
    expect(screen.getByLabelText('Yellow (s)').getAttribute('aria-invalid')).toBe('true');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('shows a duplicate id from the server on the id field', async () => {
    const onSubmit = vi.fn().mockRejectedValue(
      new ApiError({
        kind: 'http',
        status: 409,
        code: 'JUNCTION_ALREADY_EXISTS',
        message: 'Junction JUNCTION_A already exists',
      }),
    );
    render(<CreateJunctionForm onSubmit={onSubmit} />);

    fill('Junction id', 'JUNCTION_A');
    fill('Name', 'Duplicate');
    submit();

    expect(await screen.findByText('A junction with this id already exists')).toBeTruthy();
  });

  it('maps server validation details onto the matching fields', async () => {
    const onSubmit = vi.fn().mockRejectedValue(
      new ApiError({
        kind: 'http',
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: [{ location: 'body', path: 'config.all_red_ms', message: 'server says no' }],
      }),
    );
    render(<CreateJunctionForm onSubmit={onSubmit} />);

    fill('Junction id', 'JUNCTION_E');
    fill('Name', 'E');
    submit();

    expect(await screen.findByText('server says no')).toBeTruthy();
  });

  it('shows an unreachable backend as a banner and keeps the form usable', async () => {
    const onSubmit = vi.fn().mockRejectedValue(
      new ApiError({
        kind: 'unreachable',
        code: 'UNREACHABLE',
        message: 'Cannot reach the backend',
      }),
    );
    render(<CreateJunctionForm onSubmit={onSubmit} />);

    fill('Junction id', 'JUNCTION_F');
    fill('Name', 'F');
    submit();

    expect(await screen.findByText('Could not create junction')).toBeTruthy();
    expect(screen.getByText('Cannot reach the backend')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Create junction' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });
});
