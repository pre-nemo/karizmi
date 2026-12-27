'use client';

import { Field, FieldLabel, FieldError } from './field';
import * as React from 'react';
import { cn } from '@/lib/utils';
import { CheckIcon, ChevronDownIcon } from 'lucide-react';
import { Select as SelectPrimitive } from 'radix-ui';

// Radix mencadangkan string kosong untuk placeholder. Nilai kosong pada soal
// menjodohkan dan pilihan tanpa kelas harus tetap dapat dipilih.
const encodeValue = (value?: string) => (value === undefined ? undefined : ':' + value);

function Select({
  value,
  defaultValue,
  onValueChange,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Root>) {
  return (
    <SelectPrimitive.Root
      data-slot="select"
      {...props}
      value={encodeValue(value)}
      defaultValue={encodeValue(defaultValue)}
      onValueChange={(key) => {
        if (key.startsWith(':')) onValueChange?.(key.slice(1));
      }}
    />
  );
}

function SelectGroup({
  label,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Group> & { label?: string }) {
  return (
    <SelectPrimitive.Group data-slot="select-group" {...props}>
      {label && <SelectLabel>{label}</SelectLabel>}
      {children}
    </SelectPrimitive.Group>
  );
}

function SelectValue({ ...props }: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />;
}

function SelectTrigger({
  className,
  size = 'default',
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger> & {
  size?: 'sm' | 'default';
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        'krz-field-control group/select flex w-full min-w-0 items-center justify-between text-left cursor-pointer gap-2 data-[placeholder]:text-muted-foreground [&_[data-slot=select-value]]:whitespace-normal [&_[data-slot=select-value]]:[overflow-wrap:anywhere]',
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDownIcon className="size-4 text-muted-foreground shrink-0 transition-transform duration-150 group-data-[state=open]/select:rotate-180" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({
  className,
  children,
  position = 'popper',
  align = 'start',
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        data-slot="select-content"
        data-karizmi-safe="true"
        sideOffset={6}
        collisionPadding={8}
        className={cn(
          'krz-select-content relative z-[60] overflow-hidden rounded-[20px] border border-border bg-popover text-popover-foreground',
          className,
        )}
        position={position}
        align={align}
        {...props}
      >
        <SelectPrimitive.Viewport className="w-full p-1.5">{children}</SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

function SelectLabel({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      data-slot="select-label"
      className={cn('px-3 pt-3 pb-1 text-xs font-medium text-muted-foreground', className)}
      {...props}
    />
  );
}

function SelectItem({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        'krz-select-item relative flex w-full cursor-pointer items-center min-h-11 gap-2 rounded-[13px] py-2.5 pl-3 pr-9 text-sm outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[state=checked]:bg-secondary data-[state=checked]:text-secondary-foreground data-[state=checked]:font-medium',
        className,
      )}
      {...props}
      value={':' + props.value}
    >
      <span
        data-slot="select-item-indicator"
        className="absolute right-3 flex size-3.5 items-center justify-center"
      >
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="size-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

function SelectSeparator({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn('pointer-events-none -mx-1 my-1 h-px bg-border', className)}
      {...props}
    />
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
};

export function SelectField({
  label,
  id,
  value,
  onValueChange,
  disabled,
  children,
  'aria-label': ariaLabel,
  error,
}: {
  id?: string;
  label?: string;
  'aria-label'?: string;
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
  children: React.ReactNode;
  error?: string;
}) {
  const generated = React.useId();
  const control = id ?? generated;
  return (
    <Field data-invalid={!!error}>
      {label && <FieldLabel htmlFor={control}>{label}</FieldLabel>}
      <Select value={value} onValueChange={onValueChange} disabled={disabled}>
        <SelectTrigger
          id={control}
          aria-label={ariaLabel}
          aria-invalid={!!error}
          aria-describedby={error ? control + '-error' : undefined}
        >
          <SelectValue placeholder="Pilih…" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>{children}</SelectGroup>
        </SelectContent>
      </Select>
      {error && <FieldError id={control + '-error'}>{error}</FieldError>}
    </Field>
  );
}
