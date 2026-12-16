import { cn } from '@/lib/cn';
import { fmt } from '@/lib/format';
import { RISK_CLASS, RISK_LABEL, riskLevel } from '@/lib/risk';

interface Props {
  prob: number;
  pStar: number;
  showValue?: boolean;
  size?: 'sm' | 'md';
}

/** Level text + value + color; the dot pulses when prob ≥ P* (disabled under reduced motion). */
export function RiskBadge({ prob, pStar, showValue = true, size = 'sm' }: Props) {
  const level = riskLevel(prob, pStar);
  const c = RISK_CLASS[level];
  const alert = prob >= pStar;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full font-medium',
        c.text,
        c.bg,
        size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-sm',
      )}
      title={alert ? 'At or above decision threshold P*' : 'Below decision threshold P*'}
    >
      <span
        aria-hidden="true"
        data-testid={alert ? 'pulse' : undefined}
        className={cn('inline-block h-2 w-2 rounded-full bg-current', alert && 'pulse-dot')}
      />
      {RISK_LABEL[level]}
      {showValue && <span className="num">{fmt.pct(prob)}</span>}
      {alert && <span className="sr-only">, alert</span>}
    </span>
  );
}
