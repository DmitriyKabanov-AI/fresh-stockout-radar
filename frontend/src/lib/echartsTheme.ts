/** Resolve CSS design tokens into concrete colors for ECharts (canvas cannot read CSS vars). */
export interface ChartPalette {
  text: string;
  muted: string;
  border: string;
  surface: string;
  series: string[];
  risk: { low: string; mid: string; high: string; critical: string };
  zone: string;
  accent: string;
}

function token(name: string, alpha = 1): string {
  if (typeof window === 'undefined') return '#888';
  const v = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
  if (!v) return '#888';
  const [r, g, b] = v.split(/\s+/);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function readPalette(): ChartPalette {
  return {
    text: token('text'),
    muted: token('text-muted'),
    border: token('border'),
    surface: token('surface'),
    accent: token('accent'),
    series: ['chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5'].map((n) => token(n)),
    risk: {
      low: token('risk-low'),
      mid: token('risk-mid'),
      high: token('risk-high'),
      critical: token('risk-critical'),
    },
    zone: token('stockout-zone', 0.14),
  };
}

export function baseOption(p: ChartPalette) {
  return {
    textStyle: { fontFamily: 'Inter, system-ui, sans-serif', color: p.text, fontSize: 12 },
    color: p.series,
    grid: { left: 8, right: 16, top: 28, bottom: 8, containLabel: true },
    tooltip: {
      backgroundColor: p.surface,
      borderColor: p.border,
      textStyle: { color: p.text, fontSize: 12 },
      extraCssText: 'box-shadow: 0 4px 16px rgba(0,0,0,.12); border-radius: 8px;',
    },
    legend: {
      textStyle: { color: p.muted },
      icon: 'roundRect',
      itemWidth: 12,
      itemHeight: 8,
      top: 0,
      left: 0,
    },
    aria: { enabled: true },
  };
}

export function axis(p: ChartPalette) {
  return {
    axisLine: { lineStyle: { color: p.border } },
    axisTick: { show: false },
    axisLabel: { color: p.muted, fontSize: 11 },
    splitLine: { lineStyle: { color: p.border, type: 'dashed' as const } },
  };
}
