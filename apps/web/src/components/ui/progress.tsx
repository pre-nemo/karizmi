import { Progress as ProgressPrimitive } from 'radix-ui';
import { cn } from '@/lib/utils';

/** Determinate progress bar — requires real numerator/denominator, smooth ease-out, zero shimmer */
export function Progress({
  value,
  max,
  label,
  className,
}: {
  value: number;
  max: number;
  label?: string;
  className?: string;
}) {
  const safeMax = Math.max(1, max);
  const pct = Math.min(100, Math.max(0, Math.round((value / safeMax) * 100)));

  return (
    <div className={cn('space-y-2', className)}>
      {label ? (
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground tabular-nums">
          <span>{label}</span>
          <span>
            {value} / {max}
          </span>
        </div>
      ) : null}
      <ProgressPrimitive.Root
        data-slot="progress"
        aria-label={label ?? 'Progres'}
        value={value}
        max={safeMax}
        className="h-2 w-full overflow-hidden rounded-[6px] bg-muted"
      >
        <ProgressPrimitive.Indicator
          className="h-full rounded-[6px] bg-primary origin-left transition-transform duration-160 ease-out"
          style={{ transform: `scaleX(${pct / 100})` }}
        />
      </ProgressPrimitive.Root>
    </div>
  );
}
