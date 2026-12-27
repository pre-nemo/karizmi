import * as React from 'react';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import { cn } from '@/lib/utils';

export const Tabs = TabsPrimitive.Root;

/**
 * Apple macOS / iOS segmented control with exact concentric math:
 * Outer track: rounded-[16px] + p-1 (4px) -> active thumb: rounded-[12px] (16 - 4 = 12).
 */
export function TabsList({ className, ...props }: React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn(
        'inline-flex flex-wrap items-stretch gap-1 rounded-[16px] bg-muted p-1 max-w-full',
        className,
      )}
      {...props}
    />
  );
}

export function TabsTrigger({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        'krz-pressable min-h-11 px-3 py-2 rounded-[12px] text-sm font-medium text-muted-foreground min-w-11 cursor-pointer data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-[0_1px_3px_rgba(32,42,39,0.08)]',
        className,
      )}
      {...props}
    />
  );
}

export const TabsContent = TabsPrimitive.Content;
