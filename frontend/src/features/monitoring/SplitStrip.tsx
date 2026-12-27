import { Database, Layers3 } from 'lucide-react';
import type { Report } from '../../api/types';
import { compact, formatFull, number, percent, plural } from '../../lib/format';
import { splitParts } from './selection';

export function SplitStrip({ report, validRows }: { report: Report; validRows?: number }) {
  const parts = splitParts(report.splits);
  const total = parts.reduce((sum, p) => sum + p.rows, 0);
  const features = report.training.features;
  const dataset = report.source === 'demo' ? 'FreshRetailNet-LT · синтетика' : report.dataset;
  return (
    <div className="split-strip num">
      <div className="pill-row">
        <span className="pill">
          <Database size={14} aria-hidden />
          {dataset}
        </span>
        {validRows != null && (
          <span className="pill" title={number(validRows) + ' строк после проверки'}>
            {compact(validRows)} строк после проверки
          </span>
        )}
        <span className="pill split-short" title={number(total) + ' строк в выборках'}>
          {parts.map((p) => p.name + ' ' + compact(p.rows)).join(' · ')}
        </span>
        <span className="pill sky">
          <Layers3 size={14} aria-hidden />
          {number(features)} {plural(features, 'признак', 'признака', 'признаков')}
        </span>
      </div>
      {report.holdout && (
        <p className="text-xs text-muted">
          {report.holdout.refit
            ? <>Доли по использованным строкам. Calibration включает калибровку и выбор модели.
                Прогноз за {formatFull(report.holdout.first)} – {formatFull(report.holdout.last)} учтён отдельно.</>
            : <>Train : Calibration = 8 : 1 по календарю до отсечения · Test — последние 30 дней. Доли ниже рассчитаны по строкам.</>}
        </p>
      )}
      <div className="split-legend">
        {parts.map((p) => (
          <span
            key={p.key}
            title={
              p.label +
              ' · ' +
              formatFull(p.start) +
              ' – ' +
              formatFull(p.end) +
              ' · доступно ' +
              number(p.rows_available)
            }
          >
            <i style={{ background: p.color }} />
            {p.name} <b>{number(p.rows)}</b> · {percent(p.share, 1)}
          </span>
        ))}
      </div>
      <div
        className="split-bar"
        role="img"
        aria-label={parts.map((p) => p.name + ' ' + percent(p.share, 1)).join(', ')}
      >
        {parts.map((p) => (
          <span key={p.key} style={{ width: p.share * 100 + '%', background: p.color }} />
        ))}
      </div>
    </div>
  );
}
