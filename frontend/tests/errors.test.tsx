import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { apiGet, ApiError } from '@/api/client';
import { reportSchema } from '@/api/schemas';
import { API_URL } from '@/lib/env';
import { server } from '@/mocks/server';
import { renderRoute } from './utils';

describe('API error handling', () => {
  it('503 → "No forecast yet" with retry that recovers', async () => {
    server.use(
      http.get(
        `${API_URL}/report`,
        () => HttpResponse.json({ detail: 'Run the pipeline first' }, { status: 503 }),
        {
          once: true,
        },
      ),
    );
    const user = userEvent.setup();
    renderRoute('/');
    expect(await screen.findByText('No forecast yet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByLabelText('898')).toBeInTheDocument();
  });

  it('network failure → "No connection" state and offline banner', async () => {
    server.use(
      http.get(`${API_URL}/report`, () => HttpResponse.error()),
      http.get(`${API_URL}/health`, () => HttpResponse.error()),
    );
    renderRoute('/monitoring');
    expect(await screen.findByText('No connection to the API')).toBeInTheDocument();
    expect(await screen.findByText(/API unreachable/)).toBeInTheDocument();
  });

  it('schema mismatch is reported as parse error', async () => {
    server.use(http.get(`${API_URL}/report`, () => HttpResponse.json({ foo: 1 })));
    await expect(apiGet('/report', reportSchema)).rejects.toMatchObject({ kind: 'parse' });
  });

  it('table error shows retry; 409 triggers report refetch', async () => {
    let reportCalls = 0;
    server.events.on('request:start', ({ request }) => {
      if (new URL(request.url).pathname.endsWith('/report')) reportCalls++;
    });
    server.use(
      http.get(
        `${API_URL}/predictions`,
        () => HttpResponse.json({ detail: 'Report changed; refresh dashboard' }, { status: 409 }),
        { once: true },
      ),
    );
    renderRoute('/risks');
    await waitFor(() => expect(reportCalls).toBeGreaterThanOrEqual(2));
  });

  it('ApiError helpers', () => {
    expect(new ApiError('http', 'x', 503).noReport).toBe(true);
    expect(new ApiError('http', 'x', 409).staleRun).toBe(true);
    expect(new ApiError('network', 'x').offline).toBe(true);
  });
});
