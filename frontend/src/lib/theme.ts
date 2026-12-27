import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';
const listeners = new Set<() => void>();
const read = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

export function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem('radar-theme', theme);
  } catch { /* выбор просто не сохранится */ }
  listeners.forEach((fn) => fn());
}

export const useTheme = () =>
  useSyncExternalStore((fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, read, read);

export interface ChartColors {
  ink: string; muted: string; line: string; surface: string;
  series: [string, string, string, string];
  tag: string; beet: string;
  /** Одна шкала для тепловой карты: от «почти нет» к «почти всегда». */
  ramp: string[];
}

const series = { light: ['#0f8a63', '#d9830f', '#3f6fd8', '#c2305a'], dark: ['#1fa87c', '#cf8420', '#5b8bea', '#dd5b80'] };

export function chartColors(theme: Theme): ChartColors {
  const dark = theme === 'dark';
  return {
    ink: dark ? '#e6f1ef' : '#12312e', muted: dark ? '#9db7b3' : '#526b68',
    line: dark ? '#2c4a46' : '#d3dfde', surface: dark ? '#17312e' : '#ffffff',
    series: series[theme] as ChartColors['series'], tag: '#ffcf24', beet: dark ? '#dd5b80' : '#c2305a',
    ramp: dark ? ['#203c39', '#5a2f40', '#94405b', '#c9567a', '#f08fab', '#ffd3de']
               : ['#f4f1f3', '#f3cfda', '#e596ad', '#d05b7f', '#a92a52', '#6d1233'],
  };
}

/** Цвет закреплён за моделью, а не за местом в таблице. */
const MODEL_SLOT: Record<string, number> = { catboost: 0, lightgbm: 1, xgboost: 2, logreg: 3 };
export const modelColor = (key: string, c: ChartColors) =>
  key === 'decision_tree' ? (c.surface === '#ffffff' ? '#657d22' : '#b0c76b') :
  key === 'sklearn_rf' ? (c.surface === '#ffffff' ? '#347b9b' : '#76b4d2') :
  key === 'extra_trees' ? (c.surface === '#ffffff' ? '#966e34' : '#dbb878') :
  key === 'sgd' ? (c.surface === '#ffffff' ? '#8065a6' : '#b8a1e4') :
  key === 'gaussian_nb' ? (c.surface === '#ffffff' ? '#64748b' : '#a9b8cb') :
  key === 'random_forest' ? (c.surface === '#ffffff' ? '#8550c8' : '#bc9df3') : c.series[MODEL_SLOT[key] ?? 0];
