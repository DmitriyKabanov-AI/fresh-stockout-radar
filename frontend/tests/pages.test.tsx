import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderRoute } from './utils';

describe('pages render with mock API', () => {
  it('Overview shows KPIs, top risks and cities', async () => {
    renderRoute('/');
    expect(await screen.findByRole('heading', { name: 'Overview', level: 1 })).toBeInTheDocument();
    const kpis = screen.getByLabelText('Key figures');
    expect(within(kpis).getByText('Stores')).toBeInTheDocument();
    expect(await within(kpis).findByLabelText('898')).toBeInTheDocument();
    const top = await screen.findByRole('table', { name: /top 10/i });
    expect(await within(top).findAllByRole('row')).toHaveLength(11);
    expect(
      await screen.findByRole('list', { name: /cities ranked/i }, { timeout: 4000 }),
    ).toBeInTheDocument();
  });

  it('Risk list renders table and pagination', async () => {
    renderRoute('/risks');
    expect(await screen.findByRole('heading', { name: 'Risk list' })).toBeInTheDocument();
    expect(await screen.findByRole('navigation', { name: 'Pagination' })).toBeInTheDocument();
  });

  it('Store detail shows unavailable heatmap notice and top products', async () => {
    renderRoute('/stores/214');
    expect(await screen.findByRole('heading', { name: 'Store 214' })).toBeInTheDocument();
    expect(screen.getByText('Not available in this API version')).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: /top products/i })).toBeInTheDocument();
  });

  it('Product detail shows prediction and charts', async () => {
    renderRoute('/stores/214/products/457');
    expect(await screen.findByRole('heading', { name: 'Product 457' })).toBeInTheDocument();
    expect(await screen.findByText('Stockout probability')).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: /daily observed sales/i })).toBeInTheDocument();
  });

  it('Monitoring shows metrics and Airflow run', async () => {
    renderRoute('/monitoring');
    expect(await screen.findByText('PR-AUC')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: /airflow/i })).toBeInTheDocument();
    expect(screen.getByText('Success')).toBeInTheDocument();
  });

  it('About shows dataset license', async () => {
    renderRoute('/about');
    expect(screen.getByRole('link', { name: 'CC BY 4.0' })).toHaveAttribute(
      'href',
      'https://creativecommons.org/licenses/by/4.0/',
    );
  });

  it('Unknown route shows 404', async () => {
    renderRoute('/nope');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });
});
