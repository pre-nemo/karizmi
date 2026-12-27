import type * as React from 'react';
import { cn } from '@/lib/utils';

// Badge shadcn untuk keterangan ringkas, dengan atau tanpa ikon.
export function Badge({
  className,
  variant = 'muted',
  ...props
}: React.ComponentProps<'span'> & { variant?: 'muted' | 'plain' | 'secondary' }) {
  return (
    <span
      data-slot="badge"
      className={cn(
        'inline-flex min-w-0 items-center gap-1.5 text-sm tabular-nums [&>svg]:size-4 [&>svg]:shrink-0',
        variant === 'plain' ? 'text-muted-foreground' : 'rounded-lg px-2 py-1 text-[.8125rem] font-medium',
        variant === 'muted'
          ? 'bg-muted text-muted-foreground'
          : variant === 'secondary'
            ? 'bg-secondary text-secondary-foreground'
            : '',
        className,
      )}
      {...props}
    />
  );
}
