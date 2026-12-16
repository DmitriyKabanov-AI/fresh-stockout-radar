import { motion } from 'framer-motion';
import { itemVariants } from '@/lib/motion';
import { cn } from '@/lib/cn';
import { AnimatedNumber } from './AnimatedNumber';
import { Skeleton } from './Skeleton';

interface Props {
  label: string;
  value: number | undefined;
  format: (v: number) => string;
  hint?: string;
  tone?: 'default' | 'risk';
  loading?: boolean;
}

export function KpiCard({ label, value, format, hint, tone = 'default', loading }: Props) {
  return (
    <motion.div
      variants={itemVariants}
      className="card flex min-h-[112px] min-w-[150px] flex-col justify-between p-4"
    >
      <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-2">
        {loading || value === undefined ? (
          <Skeleton className="h-8 w-24" />
        ) : (
          <span
            className={cn(
              'text-[28px] font-semibold leading-8',
              tone === 'risk' ? 'text-risk-high' : 'text-text',
            )}
          >
            <AnimatedNumber value={value} format={format} />
          </span>
        )}
        {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
      </dd>
    </motion.div>
  );
}
