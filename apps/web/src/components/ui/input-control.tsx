import * as React from 'react';
import { cn } from '@/lib/utils';

function InputControl({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'min-w-0 selection:bg-primary selection:text-primary-foreground placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-60',
        !['radio', 'checkbox', 'file'].includes(type ?? '') && 'krz-field-control',
        className,
      )}
      {...props}
    />
  );
}

export { InputControl };
