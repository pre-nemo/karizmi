import { Dialog, DialogContent, DialogTrigger } from './dialog';
import * as React from 'react';
import { CalendarDays, ChevronDown, Clock3 } from 'lucide-react';
import { format } from 'date-fns';
import { Calendar } from './calendar';
import { Popover, PopoverTrigger, PopoverContent } from './popover';
import { Button } from './button';
import { Field, FieldLabel } from './field';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectGroup, SelectItem } from './select';

const hourOptions = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const minuteOptions = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

function TimePart({
  label,
  value,
  items,
  onChange,
}: {
  label: string;
  value: string;
  items: string[];
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="krz-time-part tabular-nums">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="center" className="krz-time-menu tabular-nums">
        <SelectGroup>
          {items.map((item) => (
            <SelectItem key={item} value={item}>
              {item}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

export function DateTimePicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
}) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState(value);
  const [date, time] = draft.split('T');
  const [hour, minute] = time.split(':');
  const picked = new Date(date + 'T12:00');
  const [month, setMonth] = React.useState(picked);
  const choose = (day: Date) => setDraft(format(day, 'yyyy-MM-dd') + 'T' + time);
  const [currentDate, currentTime] = value.split('T');

  const [compact, setCompact] = React.useState(
    () => window.matchMedia('(max-width: 40rem), (max-height: 44rem)').matches,
  );
  React.useEffect(() => {
    const query = window.matchMedia('(max-width: 40rem), (max-height: 44rem)');
    const handleChange = () => setCompact(query.matches);
    query.addEventListener('change', handleChange);
    return () => query.removeEventListener('change', handleChange);
  }, []);
  const onOpenChange = (next: boolean) => {
    if (next) {
      setDraft(value);
      setMonth(new Date(currentDate + 'T12:00'));
    }
    setOpen(next);
  };
  const trigger = (
    <Button variant="plain" id={id} className="krz-field-control flex items-center gap-2 text-left">
      <CalendarDays size={17} aria-hidden className="text-muted-foreground" />
      <span className="flex flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-[0.9375rem]">
        {new Date(currentDate + 'T12:00').toLocaleDateString('id-ID', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        })}
        <span className="text-muted-foreground tabular-nums">{currentTime}</span>
      </span>
      <ChevronDown size={16} aria-hidden className="text-muted-foreground" />
    </Button>
  );
  const content = (
    <>
      <Calendar
        mode="single"
        required
        autoFocus
        selected={picked}
        month={month}
        onMonthChange={setMonth}
        onSelect={choose}
      />
      <div className="krz-time-section mt-2 border-t border-border pt-3 px-2">
        <div className="flex items-center justify-between flex-wrap gap-2 text-sm font-medium">
          <span className="inline-flex items-center gap-2 text-muted-foreground">
            <Clock3 size={17} />
            Waktu
          </span>
          <div className="flex items-center gap-1">
            <TimePart
              label={'Jam ' + label.toLowerCase()}
              value={hour}
              items={hourOptions}
              onChange={(h) => setDraft(date + 'T' + h + ':' + minute)}
            />
            <span aria-hidden>:</span>
            <TimePart
              label={'Menit ' + label.toLowerCase()}
              value={minute}
              items={minuteOptions}
              onChange={(m) => setDraft(date + 'T' + hour + ':' + m)}
            />
          </div>
        </div>
        <div className="flex flex-wrap justify-between items-center gap-1 py-2">
          <Button
            variant="ghost"
            className="px-3"
            onClick={() => {
              const today = new Date();
              setMonth(today);
              choose(today);
            }}
          >
            Hari ini
          </Button>
          <Button
            onClick={() => {
              onChange(draft);
              setOpen(false);
            }}
          >
            Terapkan
          </Button>
        </div>
      </div>
    </>
  );
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {compact ? (
        <Dialog open={open} onOpenChange={onOpenChange}>
          <DialogTrigger asChild>{trigger}</DialogTrigger>
          <DialogContent title={label} className="krz-calendar-dialog">
            {content}
          </DialogContent>
        </Dialog>
      ) : (
        <Popover open={open} onOpenChange={onOpenChange} modal>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
          <PopoverContent
            aria-label={'Atur ' + label.toLowerCase()}
            collisionPadding={3}
            className="krz-calendar-popover w-fit max-h-[var(--radix-popover-content-available-height)] overflow-auto p-2"
          >
            {content}
          </PopoverContent>
        </Popover>
      )}
    </Field>
  );
}
