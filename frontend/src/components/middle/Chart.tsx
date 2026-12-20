import { BarChart, HeatmapChart, LineChart, ScatterChart } from 'echarts/charts';
import { AriaComponent, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, VisualMapComponent } from 'echarts/components';
import * as echarts from 'echarts/core';
import type { EChartsCoreOption } from 'echarts/core';
import { SVGRenderer } from 'echarts/renderers';
import { useReducedMotion } from 'framer-motion';
import { useEffect, useMemo, useRef } from 'react';
import { chartColors, useTheme, type ChartColors } from '../../lib/theme';

echarts.use([BarChart, LineChart, ScatterChart, HeatmapChart, GridComponent, TooltipComponent, LegendComponent,
  MarkLineComponent, VisualMapComponent, AriaComponent, SVGRenderer]);

const tick = (v: number) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 }).format(v);

/** Общий вид осей: тонкая сетка, подписи приглушённым цветом. */
export function axis(c: ChartColors, extra: object = {}) {
  return {
    axisLine: { lineStyle: { color: c.line } }, axisTick: { show: false },
    axisLabel: { color: c.muted, fontSize: 12, hideOverlap: true, ...('type' in extra && extra.type === 'value' ? { formatter: tick } : {}) },
    splitLine: { lineStyle: { color: c.line, width: 1 } },
    nameTextStyle: { color: c.muted, fontSize: 12 }, ...extra,
  };
}

export function Chart({ option, label, height = 260, onSelect }: {
  /** Функция от палитры. Оборачивайте в useCallback. */
  option: (c: ChartColors) => EChartsCoreOption;
  label: string; height?: number; onSelect?: (index: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts>();
  const select = useRef(onSelect);
  select.current = onSelect;
  const theme = useTheme();
  const still = useReducedMotion();
  const resolved = useMemo(() => {
    const c = chartColors(theme);
    const base = option(c) as Record<string, unknown>;
    return {
      animation: !still, animationDuration: 500, animationDurationUpdate: 250, animationEasing: 'cubicOut' as const,
      textStyle: { fontFamily: "'Golos Text Variable', sans-serif" },
      grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
      ...base,
      tooltip: {
        backgroundColor: c.surface, borderColor: c.line, padding: [8, 12], confine: true,
        textStyle: { color: c.ink, fontSize: 13 }, axisPointer: { lineStyle: { color: c.muted } },
        ...(base.tooltip as object),
      },
    };
  }, [option, theme, still]);

  useEffect(() => {
    const instance = echarts.init(box.current!, undefined, { renderer: 'svg' });
    chart.current = instance;
    instance.on('click', (p) => select.current?.(p.dataIndex));
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(box.current!);
    return () => {
      observer.disconnect();
      instance.dispose();
    };
  }, []);
  useEffect(() => { chart.current?.setOption(resolved, { notMerge: true }); }, [resolved]);

  return <div ref={box} role="img" aria-label={label} style={{ height }} className="w-full" />;
}
