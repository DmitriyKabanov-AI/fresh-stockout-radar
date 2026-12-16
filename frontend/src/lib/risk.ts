export type RiskLevel = 'low' | 'watch' | 'high' | 'critical';

/**
 * Levels are relative to the cost-based threshold P*:
 *   below half of P* → low, below P* → watch, P*..midpoint(P*,1) → high, above → critical.
 */
export function riskLevel(p: number, pStar: number): RiskLevel {
  if (p < pStar / 2) return 'low';
  if (p < pStar) return 'watch';
  if (p < pStar + (1 - pStar) / 2) return 'high';
  return 'critical';
}

export const RISK_LABEL: Record<RiskLevel, string> = {
  low: 'Low',
  watch: 'Watch',
  high: 'High',
  critical: 'Critical',
};

/** Tailwind class fragments per level (text + subtle background). */
export const RISK_CLASS: Record<RiskLevel, { text: string; bg: string; bar: string }> = {
  low: { text: 'text-risk-low', bg: 'bg-risk-low/10', bar: 'bg-risk-low' },
  watch: { text: 'text-risk-mid', bg: 'bg-risk-mid/10', bar: 'bg-risk-mid' },
  high: { text: 'text-risk-high', bg: 'bg-risk-high/10', bar: 'bg-risk-high' },
  critical: { text: 'text-risk-critical', bg: 'bg-risk-critical/10', bar: 'bg-risk-critical' },
};

/** PSI interpretation commonly used in credit-risk monitoring. */
export function psiStatus(v: number | null | undefined): { label: string; level: RiskLevel } {
  if (v == null || !Number.isFinite(v)) return { label: 'n/a', level: 'low' };
  if (v < 0.1) return { label: 'Stable', level: 'low' };
  if (v < 0.25) return { label: 'Watch', level: 'watch' };
  return { label: 'Drift', level: 'critical' };
}
