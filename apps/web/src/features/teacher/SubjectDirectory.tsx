import * as React from 'react';
import { BookOpen, ChevronRight, Files, Library, ListChecks } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Empty } from '@/components/ui/empty';
import { Button } from '@/components/ui/button';
import { ItemGroup, Item, ItemContent, ItemTitle, ItemMedia } from '@/components/ui/item';

export function subjectKey(name: string) {
  return name.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('id');
}

type Subject = { name: string; questions: number; banks: number };
export function collectSubjects(
  questions: { subject: string }[],
  banks: { subject: string }[],
  exams: { subject: string }[],
) {
  const subjects = new Map<string, Subject>();
  function add(name: string, kind?: 'banks' | 'questions') {
    if (!name?.trim()) return;
    const key = subjectKey(name);
    const item = subjects.get(key) ?? { name: name.trim(), questions: 0, banks: 0 };
    if (kind) item[kind]++;
    subjects.set(key, item);
  }
  banks.forEach((b) => add(b.subject, 'banks'));
  questions.forEach((q) => add(q.subject, 'questions'));
  exams.forEach((e) => add(e.subject));
  return [...subjects.values()].sort((a, b) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }));
}

export function SubjectDirectory({
  subjects,
  query,
  onQuery,
  onSelect,
}: {
  subjects: Subject[];
  query: string;
  onQuery: (v: string) => void;
  onSelect: (name: string) => void;
}) {
  const [limit, setLimit] = React.useState(16);
  const shown = subjects.filter((s) => subjectKey(s.name).includes(subjectKey(query)));
  return (
    <section className="space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="font-semibold text-lg flex items-center gap-2">
          Semua mapel <Badge>{subjects.length}</Badge>
        </h2>
        <div className="min-w-0 w-full sm:w-72">
          <Input
            type="search"
            aria-label="Cari mata pelajaran"
            placeholder="Cari mata pelajaran"
            value={query}
            onChange={(e) => {
              onQuery(e.target.value);
              setLimit(16);
            }}
          />
        </div>
      </div>
      {!subjects.length ? (
        <Empty
          art={false}
          title="Belum ada mata pelajaran"
          description="Pilih Tambah mata pelajaran untuk memulai."
        />
      ) : !shown.length ? (
        <Empty art={false} title="Mapel tidak ditemukan">
          <Button variant="outline" onClick={() => onQuery('')}>
            Hapus pencarian
          </Button>
        </Empty>
      ) : (
        <ItemGroup className="grid grid-cols-1 xl:grid-cols-2 gap-x-8">
          {shown.slice(0, limit).map((subject) => (
            <div role="listitem" key={subject.name} className="border-t border-border py-2">
              <Item asChild className="px-1 sm:px-2">
                <Button variant="plain" onClick={() => onSelect(subject.name)}>
                  <ItemMedia className="shrink-0 rounded-subpanel bg-secondary text-secondary-foreground size-12">
                    <BookOpen aria-hidden size={23} />
                  </ItemMedia>
                  <ItemContent className="gap-2">
                    <ItemTitle className="text-lg">{subject.name}</ItemTitle>
                    <span className="flex flex-wrap gap-x-4 gap-y-1">
                      <Badge variant="plain">
                        <ListChecks aria-hidden />
                        {subject.questions} soal
                      </Badge>
                      <Badge variant="plain">
                        <Library aria-hidden />
                        {subject.banks} bank
                      </Badge>
                    </span>
                  </ItemContent>
                  <ChevronRight className="shrink-0 text-muted-foreground" size={18} />
                </Button>
              </Item>
            </div>
          ))}
        </ItemGroup>
      )}
      {shown.length > limit && (
        <Button variant="outline" onClick={() => setLimit((n) => n + 16)}>
          <Files size={16} />
          Tampilkan lebih banyak
        </Button>
      )}
    </section>
  );
}
