import * as React from 'react';
import { Checkbox as CheckboxPrimitive } from 'radix-ui';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export const Checkbox = React.forwardRef<
  React.ComponentRef<typeof CheckboxPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>
>(({ className, ...props }, ref) => (
  <CheckboxPrimitive.Root
    ref={ref}
    className={cn(
      'krz-pressable peer relative flex size-11 shrink-0 items-center justify-center rounded-control text-primary-foreground cursor-pointer before:absolute before:size-5 before:rounded-[6px] before:border-[1.5px] before:border-[var(--control-mark)] before:bg-card before:transition-colors before:duration-120 data-[state=checked]:before:border-primary data-[state=checked]:before:bg-primary disabled:cursor-not-allowed disabled:opacity-45',
      className,
    )}
    {...props}
  >
    <CheckboxPrimitive.Indicator className="relative flex items-center justify-center text-current">
      <Check className="h-3.5 w-3.5 stroke-[2.5]" />
    </CheckboxPrimitive.Indicator>
  </CheckboxPrimitive.Root>
));
Checkbox.displayName = 'Checkbox';
