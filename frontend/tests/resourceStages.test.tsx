import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Eda, Report } from '../src/api/types';
import { SparkPanel } from '../src/features/monitoring/SparkPanel';
import raw from '../src/mocks/fixtures/report.json';
import analysis from '../src/mocks/fixtures/eda.json';

vi.mock('../src/api/client', () => ({ useLinks: () => ({ data: { spark: '/master' } }) }));

describe('Ресурсы этапов', () => {
  it('показывает фактические ресурсы и пропуск измерения старой стадии', () => {
    const report = raw as unknown as Report;
    const runtime = {
      ...report, training: { ...report.training, fast_in_memory: true },
      stages: [
        { ...report.stages[0], stage: 'Старый этап' },
        { ...report.stages[0], stage: 'Изолированная модель', resources: {
          cpu_avg_pct: 75, cpu_peak_pct: 99, ram_peak_bytes: 10*2**30, ram_end_bytes: 2*2**30,
          ram_limit_bytes: 28*2**30, disk_start_free_bytes: 40*2**30, disk_min_free_bytes: 35*2**30,
          disk_end_free_bytes: 38*2**30, cpu_cores: 8,
        }},
      ],
      after_pipeline: { ram_bytes: 2**30, disk_free_bytes: 55*2**30 },
    };
    render(<SparkPanel eda={analysis as unknown as Eda} report={runtime}/>);
    const table = screen.getByRole('table', { name: 'Ресурсы и время по этапам' });
    const row = within(table).getByText('Изолированная модель').closest('tr')!;
    expect(row).toHaveTextContent('75');
    expect(row).toHaveTextContent('99');
    expect(row).toHaveTextContent('10');
    expect(within(table).getByText('Старый этап').closest('tr')).toHaveTextContent('—');
    expect(screen.getByText('RAM после выхода Spark')).toBeVisible();
    expect(screen.getByText('In-memory · процессы')).toBeVisible();
  });
});
