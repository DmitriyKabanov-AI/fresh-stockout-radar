import { cn } from '@/lib/cn';
import { fmt } from '@/lib/format';
import { RISK_CLASS, riskLevel } from '@/lib/risk';

/** Horizontal bar 0–1 with a P* tick. Purely visual; the number is rendered next to it. */
export function ProbabilityBar({
  prob,
  pStar,
  className,
}: {
  prob: number;
  pStar: number;
  className?: string;
}) {
  const level = riskLevel(prob, pStar);
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <div
        className="relative h-1.5 w-full min-w-[64px] overflow-hidden rounded-full bg-surface-2"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={1}
        aria-valuenow={Number(prob.toFixed(3))}
        aria-label={`Stockout probability ${fmt.pct(prob)}`}
      >
        <div
          className={cn('h-full rounded-full', RISK_CLASS[level].bar)}
          style={{ width: `${Math.max(2, prob * 100)}%` }}
        />
        <div
          aria-hidden="true"
          className="absolute inset-y-0 w-px bg-text/60"
          style={{ left: `${pStar * 100}%` }}
        />
      </div>
      <span className={cn('num w-10 shrink-0 text-right text-xs font-medium', RISK_CLASS[level].text)}>
        {fmt.pct(prob)}
      </span>
    </div>
  );
}
