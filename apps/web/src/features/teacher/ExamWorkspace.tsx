import * as React from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Eye, List, NotebookPen, Users } from 'lucide-react';
import { toast } from 'sonner';
import type { AnswerPayload } from '@karizmi/shared';
import { apiRequest } from '@/lib/api';
import { AlertDialog, AlertDialogCancel, AlertDialogContent } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, LoadError } from '@/components/ui/empty';
import { MathText } from '@/components/ui/math-text';
import { Input } from '@/components/ui/input';
import { Sheet, SheetTrigger, SheetContent } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ExamParticipants } from './ExamParticipants';
import { ExamRevision } from './ExamRevision';
import { ExamPreview } from './ExamPreview';
import { TYPE_LABELS } from './question-drafts';
import {
  asQuestion,
  checkRevision,
  revisionBody,
  revisionOf,
  revisionStem,
  type Revision,
  type Snapshot,
} from './exam-revision';
import './exam-workspace.css';

export type ExamTab = 'questions' | 'participants' | 'preview';
interface Props {
  exam: {
    id: string;
    title: string;
    room_code: string;
    duration_minutes: number;
    status: string;
    instructions?: string;
  };
  initial: ExamTab;
  classes: { id: string; name: string }[];
  onClose: (changed: boolean) => void;
}
type Confirm = 'save' | 'discard' | 'leave';
export function ExamWorkspace({ exam, classes, initial, onClose }: Props) {
  const [tab, setTab] = React.useState(initial);
  const [questions, setQuestions] = React.useState<Snapshot[]>();
  const [status, setStatus] = React.useState(exam.status);
  const [failed, setFailed] = React.useState(false);
  const [index, setIndex] = React.useState(0);
  const [drawer, setDrawer] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const [drafts, setDrafts] = React.useState<Record<string, Revision>>({});
  const [answers, setAnswers] = React.useState<Record<string, AnswerPayload>>({});
  const [rosterDirty, setRosterDirty] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [confirm, setConfirm] = React.useState<Confirm | null>(null);
  const [error, setError] = React.useState('');
  const [changed, setChanged] = React.useState(false);
  const heading = React.useRef<HTMLHeadingElement>(null);
  const nav = React.useRef<HTMLDivElement>(null);
  const q = questions?.[index];
  const draft = q ? (drafts[q.id] ?? revisionOf(q)) : undefined;
  const dirtyCount = Object.keys(drafts).length;
  const dirty = dirtyCount > 0 || rosterDirty;
  const released = status === 'RESULTS_RELEASED';
  const canEdit = tab === 'questions' && !released;
  const current = q && drafts[q.id] ? asQuestion(drafts[q.id]) : q;
  const showQuestions = tab !== 'participants';

  React.useEffect(() => {
    if (!showQuestions || questions || failed) return;
    let stale = false;
    apiRequest<{ snapshots: Snapshot[]; exam: { status: string } }>('/exams/' + exam.id + '/snapshots')
      .then((res) => {
        if (!stale) {
          setStatus(res.exam.status);
          setQuestions(res.snapshots);
        }
      })
      .catch(() => {
        if (!stale) setFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [exam.id, failed, questions, showQuestions]);

  const onBack = React.useRef(() => {});
  onBack.current = () => {
    if (!busy) {
      if (dirty) setConfirm('leave');
      else leave();
    }
  };
  React.useEffect(() => {
    const url = '#ujian/' + exam.id + '/' + tab;
    const state = { examWorkspace: exam.id };
    const enter = () => window.history.pushState(state, '', url);
    const back = () => {
      if (dirty || busy) enter();
      onBack.current();
    };
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty || busy) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    if (history.state?.examWorkspace !== exam.id) {
      // Tautan langsung tetap memiliki satu langkah kembali ke daftar ujian.
      if (location.hash.startsWith('#ujian/'))
        history.replaceState(null, '', location.pathname + location.search);
      enter();
    } else if (location.hash !== url) {
      history.replaceState(state, '', url);
    }
    window.addEventListener('popstate', back);
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('popstate', back);
      window.removeEventListener('beforeunload', warn);
    };
  }, [exam.id, tab, dirty, busy]);
  React.useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);
  React.useEffect(() => {
    const selected = nav.current?.querySelector<HTMLElement>('[aria-current=true]');
    if (selected && nav.current) nav.current.scrollTop = selected.offsetTop - nav.current.clientHeight / 2;
  }, [q?.id, search, showQuestions]);
  function leave() {
    if (history.state?.examWorkspace === exam.id) history.back();
    onClose(changed);
  }
  function go(next: number) {
    setDrawer(false);
    setError('');
    setIndex(next);
    window.scrollTo(0, 0);
  }
  function update(patch: Partial<Revision>) {
    if (!q || !draft || busy) return;
    setError('');
    setDrafts((old) => ({ ...old, [q.id]: { ...draft, ...patch } }));
  }
  function clear(id: string) {
    setDrafts((old) => {
      const copy = { ...old };
      delete copy[id];
      return copy;
    });
    setAnswers((old) => {
      const copy = { ...old };
      delete copy[id];
      return copy;
    });
    setError('');
    setConfirm(null);
  }
  function requestSave() {
    if (!draft) return;
    const issue = checkRevision(draft);
    if (issue) {
      setError(issue);
      window.scrollTo(0, 0);
      return;
    }
    setConfirm('save');
  }
  async function save() {
    if (!q || !draft || busy) return;
    const revised = asQuestion(draft);
    setBusy(true);
    try {
      const result = await apiRequest<{ version: number; regradedCount: number }>(
        `/exams/${exam.id}/snapshots/${q.id}`,
        { method: 'PATCH', body: JSON.stringify(revisionBody(draft, revised)) },
      );
      setQuestions((prev) => prev?.map((s) => (s.id === q.id ? { ...revised, version: result.version } : s)));
      clear(q.id);
      toast.success(
        'Revisi soal ' +
          (index + 1) +
          ' tersimpan.' +
          (result.regradedCount ? ' ' + result.regradedCount + ' hasil dihitung ulang.' : ''),
      );
    } catch (e) {
      setConfirm(null);
      window.scrollTo(0, 0);
      setError(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : 'Penyimpanan belum terkonfirmasi. Periksa koneksi dan coba lagi.',
      );
    } finally {
      setBusy(false);
    }
  }
  const visible = questions
    ?.map((s, i) => ({ s, i }))
    .filter(({ s, i }) => {
      const term = search.trim().toLowerCase();
      return !term || String(i + 1) === term || (drafts[s.id]?.stem ?? s.stem).toLowerCase().includes(term);
    });
  const rail = questions && (
    <nav aria-label="Navigasi soal" className="draft-rail">
      <div className="flex gap-2 items-center justify-between">
        <h2 className="font-semibold">Daftar soal</h2>
        <Badge>{dirtyCount ? dirtyCount + ' draf' : questions.length + ' soal'}</Badge>
      </div>
      <Input
        type="search"
        aria-label="Cari soal"
        value={search}
        placeholder="Cari nomor atau isi soal"
        onChange={(e) => setSearch(e.target.value)}
      />
      <div ref={nav} className="draft-list session-index">
        {!visible?.length && (
          <Button variant="outline" onClick={() => setSearch('')}>
            Hapus pencarian
          </Button>
        )}
        {visible?.map(({ s, i }) => (
          <Button
            variant="plain"
            className="draft-index"
            key={s.id}
            aria-current={index === i ? 'true' : undefined}
            aria-label={'Soal ' + (i + 1) + (drafts[s.id] ? ', draf' : '')}
            disabled={busy}
            onClick={() => go(i)}
          >
            <span>{i + 1}</span>
            <span className="min-w-0">
              <span className="line-clamp-2">
                <MathText text={drafts[s.id] ? revisionStem(drafts[s.id]) || 'Tanpa teks' : s.stem} />
              </span>
              {drafts[s.id] && <span className="text-primary text-xs font-semibold">Draf revisi</span>}
            </span>
          </Button>
        ))}
      </div>
    </nav>
  );
  const questionTools = (
    <div className="session-steps">
      <Button
        variant="ghost"
        className="px-2"
        aria-label="Soal sebelumnya"
        disabled={!index || busy}
        onClick={() => go(index - 1)}
      >
        <ChevronLeft size={18} />
      </Button>
      <Button
        variant="ghost"
        className="px-2"
        aria-label="Soal berikutnya"
        disabled={busy || index + 1 === (questions?.length ?? 0)}
        onClick={() => go(index + 1)}
      >
        <ChevronRight size={18} />
      </Button>
    </div>
  );
  return (
    <div className="exam-workspace question-editor">
      <Tabs
        value={tab}
        onValueChange={(t) => {
          setTab(t as ExamTab);
          window.scrollTo(0, 0);
        }}
      >
        <header className="editor-header session-head">
          <Button variant="ghost" className="px-2" onClick={() => onBack.current()} disabled={busy}>
            <ArrowLeft size={18} /> Ujian
          </Button>
          <div className="session-identity min-w-0">
            <h1 ref={heading} tabIndex={-1} className="font-semibold outline-none leading-snug">
              {exam.title}
            </h1>
            <div className="mt-1 flex items-center gap-3 text-sm text-muted-foreground">
              <span>{exam.room_code}</span>
              <Badge>{exam.duration_minutes} menit</Badge>
            </div>
          </div>
          <TabsList aria-label="Kelola ujian" className="session-tabs">
            <TabsTrigger
              value="questions"
              disabled={busy}
              aria-label={released ? 'Soal' : 'Revisi soal'}
              aria-description={dirtyCount ? dirtyCount + ' draf belum disimpan' : undefined}
            >
              <NotebookPen size={17} />
              {released ? 'Soal' : 'Revisi soal'}
              {dirtyCount > 0 && <span className="session-dirty" aria-hidden />}
            </TabsTrigger>
            <TabsTrigger
              value="participants"
              disabled={busy}
              aria-label="Peserta"
              aria-description={rosterDirty ? 'Perubahan belum disimpan' : undefined}
            >
              <Users size={17} />
              Peserta
              {rosterDirty && <span className="session-dirty" aria-hidden />}
            </TabsTrigger>
            <TabsTrigger value="preview" disabled={busy}>
              <Eye size={17} />
              Pratinjau<span className="hidden sm:inline"> sebagai siswa</span>
            </TabsTrigger>
          </TabsList>
          {canEdit && q && (
            <Button
              className="session-commit"
              disabled={!drafts[q.id] || busy}
              pending={busy}
              onClick={requestSave}
            >
              Simpan revisi
            </Button>
          )}
        </header>
        <TabsContent value="participants" forceMount className="session-participants">
          <ExamParticipants
            id={exam.id}
            classes={classes}
            active={!showQuestions}
            onDirty={setRosterDirty}
            onBusy={setBusy}
            onSaved={() => setChanged(true)}
          />
        </TabsContent>
        {showQuestions && (
          <TabsContent value={tab} key={tab} className="session-content">
            {failed ? (
              <LoadError retry={() => setFailed(false)}>
                Soal belum dapat dimuat. Periksa koneksi dan akses Anda.
              </LoadError>
            ) : !questions ? (
              <p role="status">Memuat soal…</p>
            ) : !q || !draft || !current ? (
              <Empty title="Belum ada soal di sesi ini" art={false} />
            ) : (
              <div className="editor-layout">
                <aside className="desktop-drafts">{rail}</aside>
                <section className="session-question editor-body" aria-label="Soal aktif">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex gap-2 items-center">
                      <Sheet open={drawer} onOpenChange={setDrawer}>
                        <SheetTrigger asChild>
                          <Button variant="outline" aria-label="Daftar soal" className="mobile-drafts px-2">
                            <List size={19} />
                          </Button>
                        </SheetTrigger>
                        <SheetContent side="left" title="Pilih soal">
                          {drawer && rail}
                        </SheetContent>
                      </Sheet>
                      <h2 aria-live="polite" className="text-[1.8rem] font-semibold">
                        Soal {index + 1}{' '}
                        <span className="text-base font-normal text-muted-foreground">
                          dari {questions.length}
                        </span>
                      </h2>
                    </div>
                    {questionTools}
                  </div>
                  <div className="flex gap-2 flex-wrap items-center text-sm text-muted-foreground">
                    <span>{TYPE_LABELS[q.type]}</span>
                    {tab === 'questions' && <Badge>Versi {q.version}</Badge>}
                    {!canEdit && (
                      <Badge>
                        {current.points >= 0.5 && current.points <= 1000
                          ? current.points + ' poin'
                          : 'Periksa poin'}
                      </Badge>
                    )}
                    {draft.is_bonus && <Badge>Bonus</Badge>}
                    {!canEdit && drafts[q.id] && <Badge variant="secondary">Draf revisi</Badge>}
                  </div>

                  {tab === 'questions' && released && (
                    <p className="text-sm text-muted-foreground">
                      Nilai sudah dirilis. Soal hanya dapat dibaca.
                    </p>
                  )}
                  {tab === 'preview' && exam.instructions && (
                    <p className="text-sm text-muted-foreground whitespace-pre-wrap">{exam.instructions}</p>
                  )}
                  {canEdit && error && (
                    <p
                      role="alert"
                      className="text-sm text-error-foreground bg-error-surface rounded-control p-3"
                    >
                      {error}
                    </p>
                  )}
                  {canEdit ? (
                    <ExamRevision
                      key={q.id + ':' + q.version}
                      draft={draft}
                      update={update}
                      dirty={!!drafts[q.id]}
                      busy={busy}

                      onSave={requestSave}
                      onDiscard={() => setConfirm('discard')}
                    />
                  ) : (
                    <ExamPreview
                      key={q.id}
                      q={current}
                      answer={answers[q.id] ?? {}}
                      change={(a) => setAnswers((old) => ({ ...old, [q.id]: a }))}
                    />
                  )}
                </section>
              </div>
            )}
          </TabsContent>
        )}
      </Tabs>
      <AlertDialog
        open={!!confirm}
        onOpenChange={(v) => {
          if (!v && !busy) setConfirm(null);
        }}
      >
        <AlertDialogContent
          title={
            confirm === 'save'
              ? 'Simpan revisi soal ' + (index + 1) + '?'
              : confirm === 'discard'
                ? 'Batalkan perubahan soal ' + (index + 1) + '?'
                : 'Keluar tanpa menyimpan?'
          }
          description={
            confirm === 'save'
              ? (status === 'DRAFT'
                  ? 'Perubahan hanya berlaku pada sesi ini. Soal di bank tetap sama.'
                  : 'Perubahan berlaku untuk sesi ini. Hasil yang sudah masuk dapat dihitung ulang.') +
                (draft?.reset
                  ? ' Jawaban siswa yang aktif, dijeda, atau terkunci untuk soal ini akan dihapus.'
                  : '')
              : confirm === 'discard'
                ? 'Isi soal ini akan kembali ke versi tersimpan.'
                : 'Perubahan soal atau peserta yang belum disimpan akan hilang.'
          }
        >
          <div className="flex flex-wrap justify-end gap-2">
            <AlertDialogCancel disabled={busy}>Kembali</AlertDialogCancel>
            <Button
              variant={confirm === 'save' && !draft?.reset ? 'primary' : 'destructive'}
              pending={busy}
              disabled={busy}
              onClick={() => {
                if (confirm === 'save') void save();
                else if (confirm === 'discard' && q) clear(q.id);
                else leave();
              }}
            >
              {confirm === 'save'
                ? draft?.reset
                  ? 'Simpan dan hapus jawaban'
                  : 'Simpan revisi'
                : confirm === 'discard'
                  ? 'Batalkan perubahan'
                  : 'Keluar'}
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
