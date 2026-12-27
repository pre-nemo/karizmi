import { useDialogFocus } from './dialog';
import * as React from 'react';
import { AlertDialog as AlertDialogPrimitive } from 'radix-ui';
import { cn } from '@/lib/utils';

export const AlertDialog = AlertDialogPrimitive.Root;
export const AlertDialogTrigger = AlertDialogPrimitive.Trigger;

export function AlertDialogContent({
  className,
  title,
  description,
  children,
  ...props
}: React.ComponentPropsWithoutRef<typeof AlertDialogPrimitive.Content> & {
  title: string;
  description?: string;
}) {
  const focus = useDialogFocus();
  return (
    <AlertDialogPrimitive.Portal>
      <AlertDialogPrimitive.Overlay className="krz-dialog-overlay fixed inset-0 z-50" />
      <AlertDialogPrimitive.Content
        {...focus}
        data-karizmi-safe="true"
        className={cn(
          'krz-dialog-content fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-[460px] max-h-[88dvh] overflow-y-auto rounded-[28px] border border-border bg-card p-6 sm:p-7 outline-none',
          className,
        )}
        {...props}
      >
        <AlertDialogPrimitive.Title className="text-lg font-semibold text-foreground tracking-[-0.02em]">
          {title}
        </AlertDialogPrimitive.Title>
        {description ? (
          <AlertDialogPrimitive.Description className="mt-2 text-sm text-muted-foreground leading-relaxed">
            {description}
          </AlertDialogPrimitive.Description>
        ) : (
          <AlertDialogPrimitive.Description className="sr-only">{title}</AlertDialogPrimitive.Description>
        )}
        <div className="mt-6">{children}</div>
      </AlertDialogPrimitive.Content>
    </AlertDialogPrimitive.Portal>
  );
}

export const AlertDialogAction = React.forwardRef<
  React.ComponentRef<typeof AlertDialogPrimitive.Action>,
  React.ComponentPropsWithoutRef<typeof AlertDialogPrimitive.Action> & {
    variant?: 'primary' | 'destructive';
  }
>(({ className, variant = 'primary', ...props }, ref) => (
  <AlertDialogPrimitive.Action
    ref={ref}
    className={cn(
      'krz-pressable inline-flex min-h-12 items-center justify-center gap-2 rounded-[14px] px-5 text-sm font-medium cursor-pointer disabled:opacity-50',
      variant === 'destructive'
        ? 'bg-destructive text-destructive-foreground krz-hover-destructive'
        : 'bg-primary text-primary-foreground krz-hover-primary',
      className,
    )}
    {...props}
  />
));
AlertDialogAction.displayName = 'AlertDialogAction';

export const AlertDialogCancel = React.forwardRef<
  React.ComponentRef<typeof AlertDialogPrimitive.Cancel>,
  React.ComponentPropsWithoutRef<typeof AlertDialogPrimitive.Cancel>
>(({ className, ...props }, ref) => (
  <AlertDialogPrimitive.Cancel
    ref={ref}
    className={cn(
      'krz-pressable inline-flex min-h-11 items-center justify-center gap-2 rounded-[14px] border border-border bg-card px-5 text-sm font-medium text-foreground krz-hover-surface cursor-pointer',
      className,
    )}
    {...props}
  />
));
AlertDialogCancel.displayName = 'AlertDialogCancel';
