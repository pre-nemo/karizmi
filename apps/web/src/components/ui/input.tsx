import * as React from 'react';
import { Eye, EyeOff, Search } from 'lucide-react';
import { Field, FieldLabel, FieldError } from './field';
import { InputControl } from './input-control';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from './input-group';

export { InputControl };
export interface InputProps extends React.ComponentPropsWithoutRef<'input'> {
  label?: string;
  error?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, error, id, type, ...props }, ref) => {
    const generated = React.useId();
    const inputId = id ?? generated;
    const [reveal, setReveal] = React.useState(false);
    const control = {
      id: inputId,
      ref,
      type: type === 'password' && reveal ? 'text' : type,
      'aria-invalid': error ? true : undefined,
      'aria-describedby': error ? inputId + '-error' : undefined,
      ...props,
    };
    const element =
      type === 'password' || type === 'search' ? (
        <InputGroup className={className} data-invalid={!!error}>
          {type === 'search' && (
            <InputGroupAddon>
              <Search size={17} aria-hidden />
            </InputGroupAddon>
          )}
          <InputGroupInput {...control} />
          {type === 'password' && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                aria-label={
                  (reveal ? 'Sembunyikan ' : 'Tampilkan ') + (label === 'PIN' ? 'PIN' : 'kata sandi')
                }
                aria-pressed={reveal}
                disabled={props.disabled}
                onClick={() => setReveal((v) => !v)}
              >
                {reveal ? <EyeOff size={18} /> : <Eye size={18} />}
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
      ) : (
        <InputControl className={className} {...control} />
      );
    if (!label && !error) return element;
    return (
      <Field data-invalid={!!error}>
        {label && <FieldLabel htmlFor={inputId}>{label}</FieldLabel>}
        {element}
        {error && <FieldError id={inputId + '-error'}>{error}</FieldError>}
      </Field>
    );
  },
);
Input.displayName = 'Input';
