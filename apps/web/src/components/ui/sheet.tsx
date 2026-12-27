import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export const Sheet = DialogPrimitive.Root;
export const SheetTrigger = DialogPrimitive.Trigger;
export const SheetClose = DialogPrimitive.Close;

export function SheetContent({
  className,
  children,
  title,
  side = 'right',
}: {
  className?: string;
  children: React.ReactNode;
  title: string;
  side?: 'right' | 'left';
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="krz-dialog-overlay fixed inset-0 z-50" />
      <DialogPrimitive.Content
        data-side={side}
        data-karizmi-safe="true"
        className={cn(
          'krz-sheet-content fixed inset-y-2 z-50 flex w-[min(368px,calc(100vw-1rem))] flex-col bg-card border border-border p-6 overflow-y-auto rounded-[28px]',
          side === 'right' ? 'right-2' : 'left-2',
          className,
        )}
      >
        <div className="flex items-center justify-between gap-3 mb-6">
          <DialogPrimitive.Title className="text-lg font-semibold text-foreground tracking-[-0.015em]">
            {title}
          </DialogPrimitive.Title>
          <DialogPrimitive.Close
            aria-label="Tutup panel"
            className="krz-pressable krz-hover-muted flex h-11 w-11 items-center justify-center rounded-[14px] text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <X className="h-5 w-5" />
          </DialogPrimitive.Close>
        </div>
        <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
        <div className="flex-1">{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
