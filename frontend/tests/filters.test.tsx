import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { API_URL } from '@/lib/env';
import { renderRoute } from './utils';

function captureRequests() {
  const urls: URL[] = [];
  server.events.on('request:start', ({ request }) => {
    const u = new URL(request.url);
    if (u.pathname.endsWith('/predictions')) urls.push(u);
  });
  return urls;
}

describe('risk list filters', () => {
  it('uses P* from the report as default threshold', async () => {
    const urls = captureRequests();
    renderRoute('/risks');
    await screen.findByRole('navigation', { name: 'Pagination' });
    expect(Number(urls.at(-1)!.searchParams.get('min_risk'))).toBeCloseTo(1 / 6, 3);
    expect(screen.getByText('P* = 16.7%')).toBeInTheDocument();
  });

  it('city filter is sent to the API and stored in the URL', async () => {
    const user = userEvent.setup();
    const urls = captureRequests();
    const { router } = renderRoute('/risks');
    await screen.findByRole('navigation', { name: 'Pagination' });
    await user.selectOptions(screen.getByLabelText('City'), '3');
    await waitFor(() => expect(urls.at(-1)!.searchParams.get('city')).toBe('3'));
    expect(router.state.location.search).toContain('city=3');
    const rows = await screen.findAllByRole('row', { name: /open details/i });
    rows.forEach((r) => expect(r).toHaveTextContent('City 3'));
  });

  it('sorting by header changes sort param', async () => {
    const user = userEvent.setup();
    const urls = captureRequests();
    renderRoute('/risks');
    await screen.findByRole('navigation', { name: 'Pagination' });
    await user.click(screen.getByRole('button', { name: /sort by lost demand/i }));
    await waitFor(() => expect(urls.at(-1)!.searchParams.get('sort')).toBe('lost_demand'));
  });

  it('threshold slider updates min_risk', async () => {
    const urls = captureRequests();
    renderRoute('/risks?min=0.8');
    await screen.findByRole('navigation', { name: 'Pagination' });
    expect(urls.at(-1)!.searchParams.get('min_risk')).toBe('0.8');
    expect(screen.getByRole('button', { name: 'Use P*' })).toBeInTheDocument();
  });

  it('shows empty state when nothing matches', async () => {
    server.use(
      http.get(`${API_URL}/predictions`, () =>
        HttpResponse.json({ total: 0, rows: [], run_id: '7f3c9a12b4e64d0b9a51c2e8f0d4a6b1', source: 'demo' }),
      ),
    );
    renderRoute('/risks');
    expect(await screen.findByText('No items match')).toBeInTheDocument();
  });
});
