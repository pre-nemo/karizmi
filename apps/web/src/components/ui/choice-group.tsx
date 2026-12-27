import { FieldSet, FieldLegend } from './field';
import { InputControl } from './input';
import { Label } from './label';
import * as React from 'react';
import { Check } from 'lucide-react';
import type { QuestionOption } from '@karizmi/shared';
import { cn } from '@/lib/utils';
import { MathText } from './math-text';

export interface ChoiceGroupProps {
  legend: React.ReactNode;
  legendRef?: React.RefObject<HTMLLegendElement | null>;
  name: string;
  mode: 'single' | 'multiple';
  options: QuestionOption[];
  selectedIds: string[];
  disabled?: boolean;
  onChange: (nextSelected: string[]) => void;
}

/**
 * Native accessible <fieldset>/<legend>/<input type="radio|checkbox"> option rows.
 * Baris Field shadcn menjaga pilihan radio dan checkbox tetap native.
 */
export function ChoiceGroup({
  legend,
  legendRef,
  name,
  mode,
  options,
  selectedIds,
  disabled = false,
  onChange,
}: ChoiceGroupProps) {
  const toggleOption = (optionId: string) => {
    if (disabled) return;
    if (mode === 'single') {
      onChange([optionId]);
    } else {
      const exists = selectedIds.includes(optionId);
      onChange(exists ? selectedIds.filter((id) => id !== optionId) : [...selectedIds, optionId]);
    }
  };

  return (
    <FieldSet className="min-w-0 border-0 p-0 m-0 gap-5">
      <FieldLegend
        ref={legendRef}
        tabIndex={-1}
        className="w-full text-xl sm:text-2xl leading-[1.52] font-medium text-foreground mb-6 focus:outline-none tracking-[-0.012em]"
      >
        {legend}
      </FieldLegend>

      <div className="space-y-3">
        {options.map((opt) => {
          const checked = selectedIds.includes(opt.id);
          const inputId = `${name}-${opt.id}`;
          return (
            <Label
              key={opt.id}
              htmlFor={inputId}
              className={cn(
                'flex items-start gap-4 min-h-14 w-full rounded-[16px] border px-4 py-3.5 cursor-pointer select-none transition-[border-color,background-color,box-shadow] duration-100 has-[:focus-visible]:border-ring has-[:focus-visible]:shadow-[inset_0_0_0_1px_var(--ring)]',
                checked
                  ? 'bg-secondary border-primary text-foreground'
                  : 'bg-card border-border krz-hover-surface text-foreground',
                disabled && 'cursor-default opacity-80',
              )}
            >
              <InputControl
                id={inputId}
                type={mode === 'single' ? 'radio' : 'checkbox'}
                name={name}
                value={opt.id}
                checked={checked}
                disabled={disabled}
                onChange={() => toggleOption(opt.id)}
                className="sr-only peer"
              />
              <span
                aria-hidden="true"
                className={cn(
                  'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[10px] border text-xs font-semibold tabular-nums transition-[background-color,border-color,color] duration-100 ease-out',
                  checked
                    ? 'bg-primary border-primary text-primary-foreground'
                    : 'bg-background border-input text-muted-foreground',
                )}
              >
                {checked ? <Check className="h-3.5 w-3.5 stroke-[2.6]" /> : opt.label}
              </span>
              <span className="flex-1 text-base leading-[1.55] pt-0.5">
                <MathText text={opt.text} />
              </span>
            </Label>
          );
        })}
      </div>
    </FieldSet>
  );
}
