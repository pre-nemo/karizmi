import { Field, FieldLabel, FieldError } from './field';
import * as React from 'react';
import { cn } from '@/lib/utils';

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, label, error, id, ...props }, ref) => {
    const autoId = React.useId();
    const areaId = id ?? autoId;
    const errId = error ? `${areaId}-err` : undefined;

    return (
      <Field data-invalid={!!error}>
        {label ? (
          <FieldLabel htmlFor={areaId} className="block text-sm font-medium text-foreground">
            {label}
          </FieldLabel>
        ) : null}
        <textarea
          data-slot="textarea"
          ref={ref}
          id={areaId}
          aria-invalid={error ? true : undefined}
          aria-describedby={errId}
          className={cn(
            'krz-field-control min-h-28 w-full rounded-[16px] border bg-card px-4 py-3 text-base leading-relaxed text-foreground placeholder:text-muted-foreground transition-[border-color] duration-100 ease-out',
            error ? 'border-destructive' : 'border-input focus:border-primary',
            'disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60',
            className,
          )}
          {...props}
        />
        {error ? <FieldError id={errId}>{error}</FieldError> : null}
      </Field>
    );
  },
);
Textarea.displayName = 'Textarea';
