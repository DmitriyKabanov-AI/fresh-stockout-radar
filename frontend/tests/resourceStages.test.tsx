import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Eda, Report } from '../src/api/types';
import { SparkPanel } from '../src/features/monitoring/SparkPanel';
import raw from '../src/mocks/fixtures/report.json';
import analysis from '../src/mocks/fixtures/eda.json';

vi.mock('../src/api/client', () => ({ useLinks: () => ({ data: { spark: '/master' } }) }));

describe('Ресурсы этапов', () => {
  it('показывает фактические ресурсы и пропуск измерения старой стадии', async () => {
    const report = raw as unknown as Report;
    const runtime = {
      ...report, training: { ...report.training, fast_in_memory: true },
      stages: [
        { ...report.stages[0], stage: 'Старый этап', seconds: 60 },
        { ...report.stages[0], stage: 'Изолированная модель', seconds: 120, resources: {
          cpu_avg_pct: 75, cpu_peak_pct: 99, ram_peak_bytes: 10*2**30, ram_end_bytes: 2*2**30,
          ram_limit_bytes: 28*2**30, disk_start_free_bytes: 40*2**30, disk_min_free_bytes: 35*2**30,
          disk_end_free_bytes: 38*2**30, cpu_cores: 8,
        }},
      ],
      after_pipeline: { ram_bytes: 2**30, disk_free_bytes: 55*2**30 },
    };
    render(<SparkPanel eda={analysis as unknown as Eda} report={runtime}/>);
    const list = screen.getByRole('list', { name: 'Ресурсы и время по этапам' });
    const [row, legacy] = within(list).getAllByRole('listitem');
    expect(row).toHaveTextContent('Изолированная модель');
    expect(row).toHaveTextContent('2 мин');
    expect(row.querySelector('.spark-track .bar-grow')).toHaveStyle({ width: '100%' });
    expect(legacy.querySelector('.spark-track .bar-grow')).toHaveStyle({ width: '50%' });
    expect(row).toHaveTextContent('75,0% / 99,0%');
    expect(row).toHaveTextContent('RAM пик10,00 ГиБ');
    expect(row).toHaveTextContent('RAM конец2,00 ГиБ');
    expect(row).toHaveTextContent('Диск + пик5,00 ГиБ');
    expect(row).toHaveTextContent('Свободно в конце38,00 ГиБ');
    expect(legacy).toHaveTextContent('Старый этап');
    expect(legacy).toHaveTextContent('—');
    const user = userEvent.setup();
    expect(list.querySelector('details')).toBeNull();
    expect(list.querySelector('.spark-detail')).toBeNull();
    expect(within(list).queryByText('Формула')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'По порядку' }));
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('Старый этап');
    expect(screen.getByText('RAM после выхода Spark')).toBeVisible();
    expect(screen.getByText('In-memory · процессы')).toBeVisible();
  });
});
