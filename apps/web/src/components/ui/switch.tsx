import * as React from 'react';
import { Switch as SwitchPrimitive } from 'radix-ui';
import { cn } from '@/lib/utils';

export const Switch = React.forwardRef<
  React.ComponentRef<typeof SwitchPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitive.Root
    ref={ref}
    className={cn(
      'relative peer inline-flex h-11 w-12 shrink-0 cursor-pointer items-center rounded-full px-1 before:absolute before:inset-x-0 before:inset-y-2 before:rounded-full before:border before:border-[var(--control-mark)] before:bg-muted before:transition-colors before:duration-150 data-[state=checked]:before:border-primary data-[state=checked]:before:bg-primary disabled:cursor-not-allowed disabled:opacity-45',
      className,
    )}
    {...props}
  >
    <SwitchPrimitive.Thumb
      className={cn(
        'pointer-events-none relative block h-5 w-5 rounded-full bg-[var(--control-mark)] data-[state=checked]:bg-card shadow-[0_1px_3px_rgba(32,42,39,0.22)] transition-transform duration-160 ease-[cubic-bezier(0.23,1,0.32,1)] data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0',
      )}
    />
  </SwitchPrimitive.Root>
));
Switch.displayName = 'Switch';
