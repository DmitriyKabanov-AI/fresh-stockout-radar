import ReactEChartsCore from 'echarts-for-react/lib/core';
import * as echarts from 'echarts/core';
import { BarChart, HeatmapChart, LineChart, ScatterChart } from 'echarts/charts';
import {
  AriaComponent,
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  MarkLineComponent,
  TooltipComponent,
  VisualMapComponent,
} from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { useReducedMotion } from 'framer-motion';
import { useMemo } from 'react';
import { useTheme } from '@/app/theme';
import { baseOption, readPalette, type ChartPalette } from '@/lib/echartsTheme';

echarts.use([
  BarChart,
  LineChart,
  HeatmapChart,
  ScatterChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  MarkLineComponent,
  MarkAreaComponent,
  VisualMapComponent,
  AriaComponent,
  SVGRenderer,
]);

interface Props {
  /** Build the option from the resolved palette so charts follow the theme. */
  build: (p: ChartPalette) => Record<string, unknown>;
  height?: number;
  deps?: unknown[];
}

/**
 * Thin ECharts wrapper. notMerge=false keeps series identity, so changing filters animates
 * values smoothly (300 ms). Reduced motion turns all chart animation off.
 */
export function EChart({ build, height = 300, deps = [] }: Props) {
  const { theme } = useTheme();
  const reduce = useReducedMotion();
  const option = useMemo(() => {
    const p = readPalette();
    return {
      ...baseOption(p),
      animation: !reduce,
      animationDuration: 400,
      animationDurationUpdate: 300,
      animationEasingUpdate: 'cubicOut',
      ...build(p),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, reduce, ...deps]);

  return (
    <ReactEChartsCore
      echarts={echarts}
      option={option}
      style={{ height, width: '100%' }}
      opts={{ renderer: 'svg' }}
      notMerge={false}
      lazyUpdate
    />
  );
}
