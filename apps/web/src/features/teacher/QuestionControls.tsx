import * as React from 'react';
import { Input } from '@/components/ui/input';
import { Check, Folder } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SelectField, SelectGroup, SelectItem } from '@/components/ui/select';
import { Field } from '@/components/ui/field';
import type { CollectionRow } from './question-drafts';

export const questionTypeOptions = (
  <>
    <SelectGroup label="Memilih jawaban">
      <SelectItem value="MULTIPLE_CHOICE">Pilihan ganda</SelectItem>
      <SelectItem value="MULTIPLE_SELECT">Pilihan ganda kompleks</SelectItem>
      <SelectItem value="TRUE_FALSE">Benar / Salah</SelectItem>
    </SelectGroup>
    <SelectGroup label="Menyusun jawaban">
      <SelectItem value="MATCHING">Menjodohkan</SelectItem>
      <SelectItem value="ORDERING">Mengurutkan langkah</SelectItem>
    </SelectGroup>
    <SelectGroup label="Menulis jawaban">
      <SelectItem value="SHORT_ANSWER">Isian singkat</SelectItem>
      <SelectItem value="ESSAY">Uraian (koreksi manual)</SelectItem>
    </SelectGroup>
  </>
);

export function BankChoices({
  banks,
  value,
  onChange,
}: {
  banks: CollectionRow[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <Field aria-label="Bank tujuan">
      <p className="text-sm font-medium">Bank tujuan</p>
      <div className="max-h-52 overflow-auto divide-y divide-border py-1 px-1">
        {[{ id: '', name: 'Tanpa bank' }, ...banks].map((bank) => (
          <Button
            variant="plain"
            key={bank.id}
            aria-pressed={bank.id === value}
            onClick={() => onChange(bank.id)}
            className="flex items-center text-left gap-3 px-3 text-sm w-full rounded-control aria-pressed:bg-secondary aria-pressed:text-secondary-foreground krz-hover-muted"
          >
            <Folder size={16} />
            <span className="flex-1">{bank.name}</span>
            {value === bank.id && <Check size={16} />}
          </Button>
        ))}
      </div>
    </Field>
  );
}

export function SubjectChoice({
  subjects,
  value,
  onChange,
  label = 'Mata pelajaran',
}: {
  subjects: string[];
  value: string;
  onChange: (s: string) => void;
  label?: string;
}) {
  const [typing, setTyping] = React.useState(false);
  const custom = typing || !subjects.includes(value);
  return (
    <div className="space-y-2 min-w-0">
      {subjects.length > 0 && (
        <SelectField
          label={label}
          value={custom ? 'new' : 's' + value}
          onValueChange={(v) => {
            setTyping(v === 'new');
            onChange(v === 'new' ? '' : v.slice(1));
          }}
        >
          <SelectItem value="new">Ketik nama lain</SelectItem>
          <SelectGroup label="Tersedia">
            {subjects.map((s) => (
              <SelectItem key={s} value={'s' + s}>
                {s}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectField>
      )}
      {custom && (
        <Input
          label={subjects.length ? undefined : label}
          aria-label={subjects.length ? 'Nama mata pelajaran' : label}
          value={value}
          maxLength={80}
          required
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}
