import * as React from 'react';
import { Slot } from 'radix-ui';
import { cn } from '@/lib/utils';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
  variant?: 'plain' | 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive';
  size?: 'default' | 'lg' | 'sm';
  pending?: boolean;
}

const variantClasses: Record<NonNullable<ButtonProps['variant']>, string> = {
  plain: 'disabled:opacity-50',
  primary:
    'bg-primary text-primary-foreground border border-transparent krz-hover-primary shadow-[0_1px_2px_rgba(37,72,63,0.18)] disabled:opacity-50',
  secondary:
    'bg-secondary text-secondary-foreground border border-transparent krz-hover-secondary disabled:opacity-50',
  outline:
    'bg-card text-foreground border border-border krz-hover-surface shadow-[0_1px_2px_rgba(32,42,39,0.03)] disabled:opacity-50',
  ghost: 'bg-transparent text-foreground border border-transparent krz-hover-muted disabled:opacity-50',
  destructive:
    'bg-destructive text-destructive-foreground border border-transparent krz-hover-destructive disabled:opacity-50',
};

const sizeClasses: Record<NonNullable<ButtonProps['size']>, string> = {
  sm: 'min-h-11 px-4 text-sm font-medium',
  default: 'min-h-11 px-5 text-sm font-medium',
  lg: 'min-h-12 px-6 text-[15px] font-medium',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      asChild,
      className,
      variant = 'primary',
      size,
      pending = false,
      disabled,
      children,
      type = 'button',
      ...props
    },
    ref,
  ) => {
    const resolvedSize = size ?? (variant === 'primary' ? 'lg' : 'default');
    const Comp = asChild ? Slot.Root : 'button';
    return (
      <Comp
        data-slot="button"
        data-variant={variant}
        ref={ref}
        type={asChild ? undefined : type}
        disabled={asChild ? undefined : disabled || pending}
        aria-busy={pending || undefined}
        className={cn(
          'krz-pressable min-h-11 min-w-11 cursor-pointer disabled:cursor-not-allowed',
          variant !== 'plain' &&
            'inline-flex items-center justify-center gap-2 rounded-control select-none text-center',
          variantClasses[variant],
          variant !== 'plain' && sizeClasses[resolvedSize],
          className,
        )}
        {...props}
      >
        {pending && !asChild ? (
          <>
            <span
              aria-hidden="true"
              className="h-4 w-4 shrink-0 border-2 border-current border-t-transparent rounded-full animate-spin"
            />
            {children}
          </>
        ) : (
          children
        )}
      </Comp>
    );
  },
);
Button.displayName = 'Button';
