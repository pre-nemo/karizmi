import * as React from 'react';
import { ArrowLeft, ChevronRight, Clock3, DoorOpen, FileCheck2, RefreshCw, LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Empty, LoadError } from '@/components/ui/empty';
import { Item, ItemGroup, ItemContent, ItemTitle, ItemMedia } from '@/components/ui/item';
import { apiRequest } from '@/lib/api';
import { formatTimeShort } from '@/lib/utils';
import { Schedule } from './Schedule';

export interface EventExam {
  id: string;
  title: string;
  subject: string;
  room_code: string;
  status: string;
  starts_at: string;
  ends_at: string;
  attempt_count: number;
  submitted_count: number;
  locked_count: number;
}
type Group = 'scheduled' | 'next' | 'past' | 'draft' | 'unknown';
const groups = {
  scheduled: 'Dalam jadwal',
  next: 'Akan datang',
  past: 'Jadwal berakhir',
  draft: 'Draf',
  unknown: 'Jadwal belum tersedia',
};
function groupOf(exam: EventExam, at: number): Group {
  if (exam.status === 'DRAFT') return 'draft';
  if (exam.status === 'CLOSED' || exam.status === 'RESULTS_RELEASED') return 'past';
  const start = Date.parse(exam.starts_at),
    end = Date.parse(exam.ends_at);
  if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(at) || exam.status !== 'PUBLISHED')
    return 'unknown';
  return start > at ? 'next' : end <= at ? 'past' : 'scheduled';
}

export function ExamDirectory({
  results = false,
  selected,
  onSelect,
  children,
}: {
  results?: boolean;
  selected: string | null;
  onSelect: (id: string | null) => void;
  children: (exam: EventExam) => React.ReactNode;
}) {
  const title = results ? 'Hasil' : 'Pantau ruang';
  const [data, setData] = React.useState<{ exams: EventExam[]; serverTime?: string }>();
  const [state, setState] = React.useState<'loading' | 'ready' | 'failed'>('loading');
  const [query, setQuery] = React.useState('');
  const [expanded, setExpanded] = React.useState<Group[]>([]);
  const [version, refresh] = React.useReducer((n) => n + 1, 0);
  const last = React.useRef<string | null>(null);
  const heading = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => {
    const controller = new AbortController();
    setState('loading');
    apiRequest<{ exams: EventExam[]; serverTime?: string }>('/exams', { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) {
          setData(value);
          setState('ready');
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setState('failed');
      });
    return () => controller.abort();
  }, [version]);
  const exams = data?.exams ?? [];
  const selectedExam = exams.find((e) => e.id === selected);
  React.useEffect(() => {
    if (state !== 'ready') return;
    if (selectedExam) {
      last.current = selectedExam.id;
      window.scrollTo(0, 0);
      heading.current?.focus({ preventScroll: true });
    } else if (last.current && !selected) {
      const button = document.getElementById('event-' + last.current);
      (button ?? heading.current)?.focus();
      last.current = null;
    }
  }, [state, selectedExam, selected]);
  function back() {
    setState('loading');
    onSelect(null);
    refresh();
  }
  const headingClass = 'text-3xl sm:text-4xl font-semibold outline-none';
  if (selectedExam && state === 'ready')
    return (
      <div className="space-y-5">
        <header>
          <Button variant="ghost" onClick={back} className="-ml-2 px-2 text-muted-foreground">
            <ArrowLeft size={16} />
            {title}
          </Button>
          <h1 ref={heading} tabIndex={-1} className={headingClass}>
            {selectedExam.title}
          </h1>
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
            <Badge>
              <DoorOpen aria-hidden />
              Ruang {selectedExam.room_code}
            </Badge>
            <span className="text-sm">
              <Schedule start={selectedExam.starts_at} end={selectedExam.ends_at} />
            </span>
          </div>
        </header>
        <React.Fragment key={selectedExam.id}>{children(selectedExam)}</React.Fragment>
      </div>
    );
  const at = Date.parse(data?.serverTime ?? '');
  const term = query.trim().toLocaleLowerCase('id');
  const matches = exams.filter((e) =>
    [e.title, e.subject, e.room_code].some((v) => v?.toLocaleLowerCase('id').includes(term)),
  );
  const order: Group[] = results
    ? ['scheduled', 'past', 'next', 'draft', 'unknown']
    : ['scheduled', 'next', 'past', 'draft', 'unknown'];
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap gap-4 items-center justify-between">
        <h1 ref={heading} tabIndex={-1} className={headingClass}>
          {title}
        </h1>
        <div className="flex items-center min-w-0 gap-2 w-full sm:w-[22rem]">
          <Input
            type="search"
            aria-label="Cari ujian"
            placeholder="Cari ujian, mapel, atau kode"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Button
            variant="ghost"
            className="px-2"
            aria-label="Perbarui daftar ujian"
            onClick={refresh}
            disabled={state === 'loading'}
          >
            <RefreshCw size={17} />
          </Button>
        </div>
      </header>
      {state === 'failed' ? (
        <LoadError retry={refresh}>Daftar ujian belum tersedia.</LoadError>
      ) : state === 'loading' ? (
        <p role="status">Memuat daftar ujian…</p>
      ) : selected ? (
        <Empty title="Ujian tidak tersedia" art={false}>
          <Button variant="outline" onClick={back}>
            Kembali ke daftar
          </Button>
        </Empty>
      ) : !exams.length ? (
        <Empty
          art={results ? 'grading' : 'room'}
          title={results ? 'Belum ada ujian untuk dinilai' : 'Belum ada ruang ujian'}
        />
      ) : !matches.length ? (
        <Empty title="Tidak ada ujian yang cocok" art={false}>
          <Button variant="outline" onClick={() => setQuery('')}>
            Hapus pencarian
          </Button>
        </Empty>
      ) : (
        <>
          {Number.isFinite(at) && (
            <p className="text-sm text-muted-foreground tabular-nums" role="status">
              Diperbarui {formatTimeShort(data?.serverTime)}
            </p>
          )}
          {order.map((group) => {
            const list = matches
              .filter((e) => groupOf(e, at) === group)
              .sort((a, b) =>
                group === 'next'
                  ? Date.parse(a.starts_at) - Date.parse(b.starts_at)
                  : Date.parse(b.starts_at) - Date.parse(a.starts_at),
              );
            if (!list.length) return null;
            const limit = expanded.includes(group) ? list.length : 5;
            return (
              <section key={group} className="space-y-2">
                <h2 className="flex gap-2 items-center flex-wrap text-lg font-semibold">
                  {groups[group]}{' '}
                  <Badge variant={group === 'scheduled' ? 'secondary' : 'muted'}>{list.length}</Badge>
                </h2>
                <ItemGroup className="divide-y divide-border">
                  {list.slice(0, limit).map((exam) => {
                    const date = new Date(exam.starts_at);
                    const valid = Number.isFinite(date.getTime());
                    const active = group === 'scheduled';
                    return (
                      <div role="listitem" key={exam.id} className="py-1">
                        <Item asChild className="px-1 sm:px-2">
                          <Button id={'event-' + exam.id} variant="plain" onClick={() => onSelect(exam.id)}>
                            <ItemMedia
                              aria-hidden
                              className={
                                'hidden min-[380px]:flex flex-col size-14 rounded-subpanel ' +
                                (active
                                  ? 'bg-secondary text-secondary-foreground'
                                  : 'bg-muted text-muted-foreground')
                              }
                            >
                              {valid ? (
                                <>
                                  <strong className="text-xl font-semibold leading-6 tabular-nums">
                                    {date.getDate()}
                                  </strong>
                                  <span className="text-xs font-medium">
                                    {date.toLocaleDateString('id-ID', { month: 'short' })}
                                  </span>
                                </>
                              ) : (
                                <Clock3 size={19} />
                              )}
                            </ItemMedia>
                            <ItemContent className="gap-2">
                              <ItemTitle className="flex-wrap text-[1.0625rem]">
                                {exam.title}
                                {exam.status === 'RESULTS_RELEASED' && (
                                  <Badge variant="secondary">Nilai dirilis</Badge>
                                )}
                                {exam.locked_count > 0 && !results && (
                                  <Badge className="bg-error-surface text-error-foreground">
                                    <LockKeyhole aria-hidden />
                                    {exam.locked_count} terkunci
                                  </Badge>
                                )}
                              </ItemTitle>
                              <span className="flex flex-wrap items-center gap-x-5 gap-y-1 text-muted-foreground">
                                {valid && (
                                  <Badge variant="plain">
                                    <Clock3 aria-hidden />
                                    <time dateTime={exam.starts_at}>
                                      <span
                                        className={
                                          date.getFullYear() === new Date(at).getFullYear()
                                            ? 'min-[380px]:sr-only'
                                            : ''
                                        }
                                      >
                                        {date.toLocaleDateString('id-ID', {
                                          day: 'numeric',
                                          month: 'short',
                                          year: 'numeric',
                                        })}{' '}
                                      </span>
                                      {formatTimeShort(exam.starts_at)}
                                    </time>
                                    {new Date(exam.ends_at).toDateString() === date.toDateString() && (
                                      <>
                                        – <time dateTime={exam.ends_at}>{formatTimeShort(exam.ends_at)}</time>
                                      </>
                                    )}
                                  </Badge>
                                )}
                                {results ? (
                                  <Badge variant="plain">
                                    <FileCheck2 aria-hidden />
                                    {exam.attempt_count === 0
                                      ? 'Belum ada upaya'
                                      : exam.submitted_count +
                                        ' dari ' +
                                        exam.attempt_count +
                                        ' upaya terkumpul'}
                                  </Badge>
                                ) : (
                                  <Badge variant="plain">
                                    <DoorOpen aria-hidden />
                                    {exam.room_code}
                                  </Badge>
                                )}
                              </span>
                            </ItemContent>
                            <ChevronRight aria-hidden className="text-muted-foreground shrink-0" size={18} />
                          </Button>
                        </Item>
                      </div>
                    );
                  })}
                </ItemGroup>
                {list.length > limit && (
                  <Button variant="ghost" onClick={() => setExpanded((prev) => [...prev, group])}>
                    Lihat {list.length - limit} lainnya
                  </Button>
                )}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}
