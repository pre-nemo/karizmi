import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

// Dialog yang dibuka dari aksi programatik tidak selalu punya DialogTrigger.
export function useDialogFocus() {
  const trigger = React.useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus() {
      const active = document.activeElement;
      const menuId = active?.closest('[role="menu"]')?.getAttribute('aria-labelledby');
      trigger.current = menuId
        ? document.getElementById(menuId)
        : active instanceof HTMLElement
          ? active
          : null;
    },
    onCloseAutoFocus(event: Event) {
      if (!trigger.current?.isConnected || trigger.current === document.body) return;
      event.preventDefault();
      trigger.current.focus({ preventScroll: true });
    },
  };
}

export function DialogContent({
  className,
  children,
  title,
  description,
  hideClose = false,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
  title: string;
  description?: string;
  hideClose?: boolean;
}) {
  const focus = useDialogFocus();
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="krz-dialog-overlay fixed inset-0 z-50" />
      <DialogPrimitive.Content
        {...focus}
        data-karizmi-safe="true"
        className={cn(
          'krz-dialog-content fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-[500px] max-h-[86dvh] overflow-y-auto rounded-[28px] border border-border bg-card p-6 sm:p-8',
          className,
        )}
        {...props}
      >
        <div className="flex items-start justify-between gap-4 mb-5">
          <DialogPrimitive.Title className="text-[21px] font-semibold text-foreground leading-snug tracking-[-0.02em]">
            {title}
          </DialogPrimitive.Title>
          {!hideClose ? (
            <DialogPrimitive.Close
              aria-label="Tutup dialog"
              className="krz-pressable krz-hover-muted -mt-1.5 -mr-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="h-5 w-5" />
            </DialogPrimitive.Close>
          ) : null}
        </div>
        {description ? (
          <DialogPrimitive.Description className="text-sm text-muted-foreground mb-5 leading-relaxed">
            {description}
          </DialogPrimitive.Description>
        ) : (
          <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
        )}
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
