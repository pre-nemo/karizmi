import * as React from 'react';
import { cn } from '@/lib/utils';
import { InputControl } from './input-control';
import { Button } from './button';

export function InputGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      role="group"
      data-slot="input-group"
      className={cn('krz-field-control group/input-group relative flex items-center gap-2', className)}
      {...props}
    />
  );
}

export function InputGroupAddon({
  className,
  align = 'inline-start',
  ...props
}: React.ComponentProps<'div'> & { align?: 'inline-start' | 'inline-end' }) {
  return (
    <div
      data-slot="input-group-addon"
      data-align={align}
      className={cn(
        'flex items-center justify-center gap-2 text-sm font-medium text-muted-foreground select-none',
        align === 'inline-start' ? 'order-first pl-3.5' : 'order-last pr-0.5',
        className,
      )}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('button'))
          e.currentTarget.parentElement?.querySelector('input')?.focus();
      }}
      {...props}
    />
  );
}
export function InputGroupButton({ className, ...props }: React.ComponentProps<typeof Button>) {
  return (
    <Button
      variant="ghost"
      type="button"
      className={cn('size-11 rounded-[12px] p-0', className)}
      {...props}
    />
  );
}
export function InputGroupInput({ className, ...props }: React.ComponentProps<typeof InputControl>) {
  return <InputControl data-slot="input-group-control" className={cn('flex-1', className)} {...props} />;
}
