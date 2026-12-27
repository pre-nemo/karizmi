import { CalendarDays } from 'lucide-react';
import { formatDateTime } from '@/lib/utils';

export function Schedule({ start, end }: { start: string; end: string }) {
  const a = new Date(start),
    b = new Date(end);
  return (
    <span className="inline-flex min-w-0 items-center gap-2 text-muted-foreground tabular-nums">
      <CalendarDays size={16} aria-hidden />
      <span>
        <time dateTime={start}>{formatDateTime(start)}</time> –{' '}
        <time dateTime={end}>
          {a.toDateString() === b.toDateString()
            ? b.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
            : formatDateTime(end)}
        </time>
      </span>
    </span>
  );
}
