import { Badge } from '@/components/ui/badge';
import { BookOpen, DoorOpen, Clock3, ListChecks } from 'lucide-react';
import * as React from 'react';
import {
  ArrowRight,
  ChevronDown,
  FilePlus2,
  FileSpreadsheet,
  Plus,
  Radio,
  CalendarDays,
  RefreshCw,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Empty, LoadError } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import type { AuthUser } from '@karizmi/shared';
import { apiRequest } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { StatusIndicator } from '@/components/ui/status-indicator';

interface HomeExamSummary {
  id: string;
  title: string;
  subject: string;
  starts_at: string;
  room_code: string;
  status: string;
  duration_minutes: number;
  question_count: number;
  attempt_count: number;
  locked_count: number;
}

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 11) return 'Selamat pagi';
  if (hour < 15) return 'Selamat siang';
  if (hour < 18) return 'Selamat sore';
  return 'Selamat malam';
}

export function TeacherHome({
  user,
  onCreateQuestion,
  onImportQuestions,
  onCreateExam,
  onOpenExams,
  onOpenProctor,
  onOpenGrading,
}: {
  user: AuthUser;
  onCreateQuestion: () => void;
  onImportQuestions: () => void;
  onCreateExam: () => void;
  onOpenExams: () => void;
  onOpenProctor: (examId: string) => void;
  onOpenGrading: (examId: string) => void;
}) {
  const [exams, setExams] = React.useState<HomeExamSummary[]>([]);
  const [questionTotal, setQuestionTotal] = React.useState<number | null>(null);
  const [search, setSearch] = React.useState('');
  const [limit, setLimit] = React.useState(6);
  const [loading, setLoading] = React.useState(true);

  const [failed, setFailed] = React.useState(false);
  const [updatedAt, setUpdatedAt] = React.useState<Date | null>(null);
  const [revision, reload] = React.useReducer((n) => n + 1, 0);

  React.useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setFailed(false);
    apiRequest<{ exams: HomeExamSummary[] }>('/exams', { signal })
      .then(({ exams }) => {
        if (signal.aborted) return;
        setExams(exams);
        setUpdatedAt(new Date());
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    apiRequest<{ questions: unknown[] }>('/questions', { signal })
      .then(({ questions }) => {
        if (!signal.aborted) setQuestionTotal(questions.length);
      })
      .catch(() => {
        if (!signal.aborted) setQuestionTotal(null);
      });
    return () => controller.abort();
  }, [revision]);

  const firstName = user.fullName.trim().split(/\s+/)[0] || 'Guru';
  const published = exams.filter((e) => e.status === 'PUBLISHED');
  const query = search.trim().toLowerCase();
  const matching = exams.filter((e) =>
    [e.title, e.subject, e.room_code].some((v) => v?.toLowerCase().includes(query)),
  );
  const visible = matching.slice(0, limit);
  const stamp = updatedAt?.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="space-y-10 sm:space-y-14">
      <section className="welcome">
        <div>
          <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground mb-5">
            <CalendarDays size={17} />
            {new Date().toLocaleDateString('id-ID', { dateStyle: 'full' })}
          </p>
          <h1>
            {getTimeGreeting()}, <span>{firstName}</span>
          </h1>
          {(exams.length > 0 || !updatedAt || failed) && (
            <p className="mt-4 flex flex-wrap gap-2 text-muted-foreground">
              <Badge variant="secondary">
                {updatedAt && !failed
                  ? `${published.length} dari ${exams.length} ujian diterbitkan`
                  : failed
                    ? 'Jadwal belum diperbarui'
                    : 'Memuat jadwal…'}
              </Badge>
              {questionTotal !== null && (
                <Badge>
                  <BookOpen aria-hidden />
                  {questionTotal} soal di bank
                </Badge>
              )}
            </p>
          )}
          <div className="flex flex-wrap gap-2.5 mt-6">
            <Button onClick={onCreateExam}>
              <Plus size={18} />
              Buat ujian
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  Tambah soal <ChevronDown size={16} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onSelect={onCreateQuestion}>
                  <FilePlus2 size={16} />
                  Tulis soal
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onImportQuestions}>
                  <FileSpreadsheet size={16} />
                  Impor berkas
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        {exams.length > 0 && (
          <img src="/art/planning.webp" alt="" width="512" height="345" className="welcome-art planning-art" />
        )}
      </section>
      <section>
        {exams.length > 0 && (
          <div className="flex flex-wrap gap-3 items-center justify-between mb-5">
            <div>
              <h2 className="font-semibold text-2xl">Daftar ujian</h2>
              {updatedAt && (
                <p role="status" className="text-sm text-muted-foreground mt-1 tabular-nums">
                  <span>Diperbarui {stamp}</span>{' '}
                  <Badge className="ml-2">
                    {matching.length
                      ? visible.length + ' dari ' + matching.length + (query ? ' hasil' : ' ujian')
                      : 'Tidak ada hasil'}
                  </Badge>
                </p>
              )}
            </div>
            <div className="flex gap-1 items-center min-w-0">
              <div className="relative min-w-0 sm:w-64">
                <Input
                  type="search"
                  aria-label="Cari ujian"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setLimit(6);
                  }}
                  placeholder="Cari ujian atau kode"
                />
              </div>
              <Button
                variant="ghost"
                aria-label="Perbarui daftar"
                disabled={loading}
                onClick={reload}
                className="px-2"
              >
                <RefreshCw size={17} />
              </Button>
            </div>
          </div>
        )}
        {failed && (
          <LoadError retry={reload}>
            {updatedAt
              ? 'Daftar ini belum diperbarui. Periksa koneksi Anda.'
              : 'Daftar ujian tidak dapat dimuat.'}
          </LoadError>
        )}
        {loading && !updatedAt && <p role="status">Memuat ujian…</p>}
        {updatedAt &&
          (exams.length === 0 ? (
            <Empty
              art="draft"
              title="Belum ada ujian"
              description="Pilih Buat ujian untuk menjadwalkan sesi pertama."
            >
              <Button variant="ghost" onClick={reload} disabled={loading}>
                <RefreshCw size={16} />
                Perbarui daftar
              </Button>
            </Empty>
          ) : !visible.length ? (
            <Empty art={false} title="Tidak ada ujian yang cocok">
              <Button
                variant="outline"
                onClick={() => {
                  setSearch('');
                  setLimit(6);
                }}
              >
                Hapus pencarian
              </Button>
            </Empty>
          ) : (
            <ul className="divide-y divide-border border-y border-border">
              {visible.map((ex) => {
                const published = ex.status === 'PUBLISHED';
                const draft = ex.status === 'DRAFT';
                const date = new Date(ex.starts_at);
                return (
                  <li key={ex.id} className="flex items-center flex-wrap gap-4 py-5">
                    {!isNaN(+date) && (
                      <time dateTime={ex.starts_at} className="text-center min-w-14">
                        <span className="block font-semibold text-xl tabular-nums">{date.getDate()}</span>
                        <span className="text-muted-foreground text-sm">
                          {date.toLocaleDateString('id-ID', { month: 'short' })}
                        </span>
                      </time>
                    )}
                    <div className="flex-1 basis-60 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                        <h3 className="text-base font-semibold">{ex.title}</h3>
                        <StatusIndicator
                          className="text-xs"
                          tone={draft ? 'warning' : published ? 'ok' : 'neutral'}
                          label={
                            draft
                              ? 'Draf'
                              : published
                                ? 'Diterbitkan'
                                : ex.status === 'RESULTS_RELEASED'
                                  ? 'Nilai dirilis'
                                  : 'Ditutup'
                          }
                        />
                      </div>
                      <p className="text-sm text-muted-foreground mt-2 flex flex-wrap gap-x-4 gap-y-1">
                        <Badge variant="plain">
                          <ListChecks aria-hidden />
                          {ex.question_count} soal
                        </Badge>
                        <Badge variant="plain">
                          <Clock3 aria-hidden />
                          {ex.duration_minutes} menit
                        </Badge>
                        <Badge variant="plain">
                          <DoorOpen aria-hidden />
                          Ruang {ex.room_code}
                        </Badge>
                      </p>
                      {published && ex.locked_count > 0 && (
                        <p className="text-sm mt-1">
                          {ex.locked_count} dari {ex.attempt_count} upaya terkunci
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {published && (
                        <Button variant="secondary" onClick={() => onOpenProctor(ex.id)}>
                          <Radio size={16} />
                          Pantau
                        </Button>
                      )}
                      {!draft && (
                        <Button variant="ghost" onClick={() => onOpenGrading(ex.id)}>
                          Hasil
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          ))}
        {visible.length < matching.length && (
          <Button variant="outline" className="my-4 w-full" onClick={() => setLimit((n) => n + 6)}>
            Tampilkan lebih banyak
          </Button>
        )}
        {exams.length > 0 && (
          <Button variant="ghost" onClick={onOpenExams} className="mt-3 text-primary px-1">
            Kelola semua ujian
            <ArrowRight size={16} />
          </Button>
        )}
      </section>
    </div>
  );
}
