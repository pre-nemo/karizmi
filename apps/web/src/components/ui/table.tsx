import * as React from 'react';
import { cn } from '@/lib/utils';

export function TableContainer({
  children,
  footer,
  className,
}: {
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('min-w-0 border-t border-border', className)}>
      <div className="w-full overflow-x-auto">{children}</div>
      {footer ? (
        <div className="border-t border-border bg-background/50 px-3 py-3.5 text-xs text-muted-foreground tabular-nums">
          {footer}
        </div>
      ) : null}
    </div>
  );
}

export function DataTable({ className, ...props }: React.TableHTMLAttributes<HTMLTableElement>) {
  return (
    <table className={cn('w-full tabular-nums border-collapse text-left text-sm', className)} {...props} />
  );
}

export function Th({ className, ...props }: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      scope="col"
      className={cn(
        'border-b border-border bg-muted px-3 py-4 text-xs font-medium text-muted-foreground whitespace-nowrap',
        className,
      )}
      {...props}
    />
  );
}

export function Td({ className, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      className={cn('border-b border-border/60 px-3 py-4 text-sm text-foreground align-middle', className)}
      {...props}
    />
  );
}

export function TableHeader(props: React.ComponentProps<'thead'>) {
  return <thead data-slot="table-header" {...props} />;
}
export function TableBody(props: React.ComponentProps<'tbody'>) {
  return <tbody data-slot="table-body" {...props} />;
}
export function TableRow(props: React.ComponentProps<'tr'>) {
  return <tr data-slot="table-row" {...props} />;
}
