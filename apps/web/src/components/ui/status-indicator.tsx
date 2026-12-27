import { Badge } from './badge';
import { cn } from '@/lib/utils';

export type StatusTone = 'ok' | 'warning' | 'error' | 'info' | 'neutral';

const toneStyles: Record<StatusTone, { dot: string; text: string }> = {
  ok: { dot: 'bg-primary', text: 'text-primary' },
  warning: { dot: 'bg-warning-foreground', text: 'text-warning-foreground' },
  error: { dot: 'bg-error-foreground', text: 'text-error-foreground' },
  info: { dot: 'bg-info-foreground', text: 'text-info-foreground' },
  neutral: { dot: 'bg-muted-foreground', text: 'text-muted-foreground' },
};

// Varian Badge shadcn untuk status singkat.
export function StatusIndicator({
  tone = 'neutral',
  label,
  className,
}: {
  tone?: StatusTone;
  label: string;
  className?: string;
}) {
  const s = toneStyles[tone];
  return (
    <Badge
      variant="plain"
      className={cn('inline-flex items-center gap-1.5 text-sm font-medium', s.text, className)}
    >
      <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', s.dot)} />
      <span>{label}</span>
    </Badge>
  );
}
