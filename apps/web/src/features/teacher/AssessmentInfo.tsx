import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import {
  ChevronDown,
  CircleHelp,
  Clock3,
  ListChecks,
  FilePenLine,
  ListOrdered,
  TextCursorInput,
  ToggleLeft,
  UnfoldVertical,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Schedule } from '@/components/Schedule';
import { TYPE_LABELS, type QuestionRow } from './question-drafts';

function Details({ values }: { values: [string, ReactNode][] }) {
  return (
    <CollapsibleContent>
      <dl className="grid gap-x-6 gap-y-3 grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] pt-2 pb-4 text-sm">
        {values
          .filter(([, value]) => !!value)
          .map(([key, value]) => (
            <div key={key}>
              <dt className="text-muted-foreground text-xs mb-1">{key}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
      </dl>
    </CollapsibleContent>
  );
}
function DetailButton() {
  return (
    <CollapsibleTrigger asChild>
      <Button variant="ghost" className="text-muted-foreground group gap-1 px-2 font-normal">
        Detail{' '}
        <ChevronDown
          aria-hidden
          size={15}
          className="transition-transform duration-150 group-data-[state=open]:rotate-180"
        />
      </Button>
    </CollapsibleTrigger>
  );
}
const icons = {
  MULTIPLE_CHOICE: CircleHelp,
  MULTIPLE_SELECT: ListChecks,
  TRUE_FALSE: ToggleLeft,
  SHORT_ANSWER: TextCursorInput,
  ESSAY: FilePenLine,
  MATCHING: UnfoldVertical,
  ORDERING: ListOrdered,
};
export function QuestionRowInfo({ question: q }: { question: QuestionRow }) {
  const Icon = icons[q.type];
  return (
    <Collapsible>
      <div className="flex flex-wrap items-center gap-x-4 text-sm text-muted-foreground">
        <span className="flex items-center gap-2">
          <Icon aria-hidden size={15} />
          {TYPE_LABELS[q.type]}
        </span>
        <span className="tabular-nums">{q.points} poin</span>
        <DetailButton />
      </div>
      <Details
        values={[
          ['Mata pelajaran', q.subject],
          ['Topik', q.topic],
          ['Kesulitan', { EASY: 'Mudah', MEDIUM: 'Sedang', HARD: 'Sulit' }[q.difficulty]],
          [
            'Bank',
            q.collection_names?.length ? (
              <div className="flex flex-wrap gap-1">
                {q.collection_names.map((n) => (
                  <Badge key={n}>{n}</Badge>
                ))}
              </div>
            ) : (
              q.collection_name || 'Tanpa bank'
            ),
          ],
          ['Gambar', q.image_url ? 'Ada gambar' : ''],
          [
            'Tag',
            q.tags?.length ? (
              <span className="flex flex-wrap gap-1">
                {q.tags.map((tag, i) => (
                  <Badge key={i}>{tag}</Badge>
                ))}
              </span>
            ) : null,
          ],
        ]}
      />
    </Collapsible>
  );
}
export function ExamRowInfo({
  start,
  end,
  minutes,
  details,
}: {
  start: string;
  end: string;
  minutes: number;
  details: [string, string][];
}) {
  return (
    <Collapsible>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <Schedule start={start} end={end} />
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <Clock3 size={15} aria-hidden />
          {minutes} menit
        </span>
        <DetailButton />
      </div>
      <Details values={details} />
    </Collapsible>
  );
}
