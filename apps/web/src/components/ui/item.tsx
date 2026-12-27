import type * as React from 'react';
import { cn } from '@/lib/utils';
import { Slot } from 'radix-ui';

function ItemGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      role="list"
      data-slot="item-group"
      className={cn('group/item-group flex flex-col', className)}
      {...props}
    />
  );
}

export function Item({
  className,
  asChild = false,
  ...props
}: React.ComponentProps<'div'> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'div';
  return (
    <Comp
      data-slot="item"
      className={cn(
        'group/item flex w-full min-w-0 items-center text-left gap-3 sm:gap-4 rounded-control p-3 sm:px-4 sm:py-4 krz-hover-muted',
        className,
      )}
      {...props}
    />
  );
}

export function ItemMedia({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="item-media"
      className={cn('shrink-0 inline-flex items-center justify-center', className)}
      {...props}
    />
  );
}
export function ItemContent({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="item-content"
      className={cn('flex min-w-0 flex-1 flex-col gap-1 [&+[data-slot=item-content]]:flex-none', className)}
      {...props}
    />
  );
}

export function ItemTitle({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="item-title"
      className={cn('flex w-fit items-center gap-2 text-base leading-snug font-semibold', className)}
      {...props}
    />
  );
}

export { ItemGroup };
