import { BankAssignment, setBankMembership } from './BankAssignment';
import { BankCreator } from './BankCreator';
import { SubjectDirectory, collectSubjects, subjectKey } from './SubjectDirectory';
import { Badge } from '@/components/ui/badge';
import { ListChecks, BookOpen } from 'lucide-react';
import './question-editor.css';
import * as React from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Copy,
  Download,
  FileSpreadsheet,
  FolderPlus,
  FolderClosed,
  Files,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiRequest, apiUploadFormData, getApiUrl } from '@/lib/api';
import type { QuestionType } from '@karizmi/shared';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogAction,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog';
import { Empty, LoadError } from '@/components/ui/empty';
import { Label } from '@/components/ui/label';
import { TYPE_LABELS, type QuestionRow, type CollectionRow } from './question-drafts';
import { SubjectChoice, BankChoices, questionTypeOptions } from './QuestionControls';
import { QuestionRowInfo } from './AssessmentInfo';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input, InputControl } from '@/components/ui/input';
import { MathText } from '@/components/ui/math-text';
import { SelectField, SelectItem } from '@/components/ui/select';

const QuestionEditor = React.lazy(() =>
  import('./QuestionEditor').then((m) => ({ default: m.QuestionEditor })),
);
export function QuestionBank({
  subjectsOnly: directory = false,
  initialAction,
  onEditorChange,
  onClearInitialAction,
}: {
  subjectsOnly?: boolean;
  onEditorChange: (open: boolean) => void;
  initialAction?: 'create' | 'import' | null;
  onClearInitialAction?: () => void;
}) {
  const [questions, setQuestions] = React.useState<QuestionRow[]>([]);
  const [collections, setCollections] = React.useState<CollectionRow[]>([]);
  const [selectedCollectionId, setSelectedCollectionId] = React.useState<string>('');
  const [filterType, setFilterType] = React.useState<string>('ALL');
  const [search, setSearch] = React.useState('');
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [loading, setLoading] = React.useState(true);

  const [parentSubject, setParentSubject] = React.useState('');
  const subjectsOnly = directory && !parentSubject;
  const feedback = React.useRef<string | number | undefined>(undefined);
  function notify(message: string) {
    feedback.current = toast.success(message);
  }
  const [assign, setAssign] = React.useState<{ question?: QuestionRow; bank?: CollectionRow } | null>(null);
  const [unlink, setUnlink] = React.useState<QuestionRow | null>(null);
  const [removing, setRemoving] = React.useState(false);
  const [removeError, setRemoveError] = React.useState('');
  const [subjectOpen, setSubjectOpen] = React.useState(false);
  React.useEffect(() => {
    if ((assign || subjectOpen) && feedback.current !== undefined) toast.dismiss(feedback.current);
  }, [assign, subjectOpen]);
  const [subjectName, setSubjectName] = React.useState('');
  const [subjectError, setSubjectError] = React.useState('');
  const [subjectBusy, setSubjectBusy] = React.useState(false);

  const [archive, setArchive] = React.useState<QuestionRow | null>(null);
  const [colOpen, setColOpen] = React.useState(false);
  const [catalog, setCatalog] = React.useState<{ subject: string }[]>([]);
  const [missingSubjects, setMissingSubjects] = React.useState(false);
  const subjects = React.useMemo(
    () => collectSubjects(questions, collections, catalog),
    [questions, collections, catalog],
  );
  const sectionName = subjectsOnly ? 'Mata pelajaran' : 'Bank soal';
  const [editor, setEditor] = React.useState<{ initial: QuestionRow[]; startId?: string } | null>(null);
  const [bankQuery, setBankQuery] = React.useState('');
  const [limit, setLimit] = React.useState(15);
  const selectedBank = subjectsOnly ? undefined : collections.find((b) => b.id === selectedCollectionId);
  const inBank = !!selectedCollectionId;
  const currentBank = subjectsOnly
    ? selectedCollectionId
    : (selectedBank?.name ?? (selectedCollectionId === 'none' ? 'Tanpa bank' : 'Semua soal'));
  const bankId = selectedBank?.id ?? '';
  function openBank(id: string) {
    setSearch('');
    setFilterType('ALL');
    setSelectedCollectionId(id);
    setLimit(15);
  }

  function visitBank(id: string) {
    if (subjectsOnly) setParentSubject(selectedCollectionId);
    openBank(id);
  }
  function startBank() {
    setColOpen(true);
    onEditorChange(true);
  }
  const matchingBanks =
    subjectsOnly && inBank
      ? collections.filter((b) => subjectKey(b.subject) === subjectKey(currentBank))
      : [];

  const sameSubject = subjects.find((s) => subjectKey(s.name) === subjectKey(subjectName));
  async function createSubject(event: React.FormEvent) {
    event.preventDefault();
    if (subjectBusy || !subjectName.trim()) return;
    const name = subjectName.normalize('NFC').trim().replace(/\s+/g, ' ');
    if (sameSubject) {
      setSubjectOpen(false);
      setBankQuery('');
      openBank(sameSubject.name);
      return;
    }
    setSubjectBusy(true);
    setSubjectError('');
    try {
      const res = await apiRequest<{ subject: { name: string } }>('/subjects', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      setCatalog((prev) => [...prev, { subject: res.subject.name }]);
      setSubjectOpen(false);
      setBankQuery('');
      openBank(res.subject.name);
      notify('Mata pelajaran ditambahkan.');
    } catch (err) {
      setSubjectError(
        err instanceof Error && !(err instanceof TypeError)
          ? err.message
          : 'Mata pelajaran belum tersimpan. Coba lagi.',
      );
    } finally {
      setSubjectBusy(false);
    }
  }
  async function detach() {
    if (!selectedBank || !unlink || removing) return;
    setRemoving(true);
    setRemoveError('');
    try {
      await setBankMembership(selectedBank.id, [unlink.id], 'remove');
      setUnlink(null);
      notify('Soal dikeluarkan dari bank ini.');
      void loadAll();
    } catch {
      setRemoveError('Soal belum dapat dikeluarkan. Periksa koneksi dan coba lagi.');
    } finally {
      setRemoving(false);
    }
  }
  function openEditor(question?: QuestionRow) {
    setEditor({ initial: question ? visible : [], startId: question?.id });
    onEditorChange(true);
  }
  function closeEditor() {
    setEditor(null);
    onEditorChange(false);
    void loadAll();
  }
  // Multi-format Drag-and-Drop File Importer Dialog
  const [importOpen, setImportOpen] = React.useState(false);
  const [importFile, setImportFile] = React.useState<File | null>(null);
  const [importSubject, setImportSubject] = React.useState('Matematika');
  const [importColId, setImportColId] = React.useState('');
  const [dragActive, setDragActive] = React.useState(false);
  const [importBusy, setImportBusy] = React.useState(false);
  const [importResult, setImportResult] = React.useState<{
    filename?: string;
    validCount?: number;
    inserted?: number;
    sample?: Array<{ subject: string; type: QuestionType; stem: string; points: number }>;
    errors: Array<{ row: number; message: string }>;
  } | null>(null);

  const requestId = React.useRef(0);
  const loadAll = React.useCallback(async () => {
    const id = ++requestId.current;
    setLoadFailed(false);
    setLoading(true);
    try {
      const [qRes, cRes, eRes] = await Promise.all([
        apiRequest<{ questions: QuestionRow[] }>('/questions'),
        apiRequest<{ collections: CollectionRow[] }>('/question-collections'),
        apiRequest<{ subjects: { subject: string }[] }>('/subjects').catch(() => null),
      ]);
      if (requestId.current !== id) return;
      setMissingSubjects(eRes === null);
      if (eRes) setCatalog(eRes.subjects);
      setCollections(cRes.collections);
      const names = new Map(cRes.collections.map((bank) => [bank.id, bank.name]));
      setQuestions(
        qRes.questions.map((q) => {
          const ids = q.collection_ids ?? (q.collection_id ? [q.collection_id] : []);
          return {
            ...q,
            collection_ids: ids,
            collection_names: ids.map((id) => names.get(id)).filter((n): n is string => !!n),
          };
        }),
      );
    } catch {
      if (requestId.current === id) setLoadFailed(true);
    } finally {
      if (requestId.current === id) setLoading(false);
    }
  }, []);
  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);
  const visible = React.useMemo(() => {
    const term = search.trim().toLowerCase();
    return questions.filter(
      (q) =>
        (subjectsOnly
          ? subjectKey(q.subject) === subjectKey(selectedCollectionId)
          : selectedCollectionId === 'ALL' ||
            (selectedCollectionId === 'none'
              ? !q.collection_ids.length
              : q.collection_ids.includes(selectedCollectionId))) &&
        (filterType === 'ALL' || q.type === filterType) &&
        (!term ||
          [q.stem, q.topic, q.subject, ...(q.collection_names ?? []), ...(q.tags ?? [])].some((t) =>
            t?.toLowerCase().includes(term),
          )),
    );
  }, [questions, selectedCollectionId, filterType, search, subjectsOnly]);
  const shownBanks = collections.filter((c) =>
    (c.name + ' ' + c.subject).toLowerCase().includes(bankQuery.trim().toLowerCase()),
  );
  const uncategorized = questions.filter((q) => !q.collection_ids.length).length;
  React.useEffect(() => {
    if (initialAction === 'create') {
      setEditor({ initial: [] });
      onEditorChange(true);
      onClearInitialAction?.();
    }
    if (initialAction === 'import') {
      setImportOpen(true);
      onClearInitialAction?.();
    }
  }, [initialAction, onClearInitialAction, onEditorChange]);
  const handleDuplicate = async (id: string) => {
    try {
      await apiRequest(`/questions/${id}/duplicate`, { method: 'POST' });
      notify('Soal berhasil diduplikasi.');
      void loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menduplikasi soal.');
    }
  };

  const handleArchive = async (id: string) => {
    try {
      await apiRequest(`/questions/${id}`, { method: 'DELETE' });
      notify('Soal diarsipkan.');
      void loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengarsipkan soal.');
    }
  };

  const runFileImport = async (commit: boolean) => {
    if (!importFile) return;
    setImportBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', importFile);
      const params = new URLSearchParams({
        commit: commit ? 'true' : 'false',
        defaultSubject: importSubject.trim() || 'Umum',
      });
      if (importColId) params.set('collectionId', importColId);

      const res = await apiUploadFormData<{
        filename?: string;
        validCount?: number;
        inserted?: number;
        sample?: Array<{ subject: string; type: QuestionType; stem: string; points: number }>;
        errors: Array<{ row: number; message: string }>;
      }>(`/questions/import-file?${params.toString()}`, fd);
      setImportResult(res);
      if (commit && (res.inserted ?? 0) > 0) {
        toast.success(`${res.inserted} soal berhasil diimpor ke bank soal.`);
        void loadAll();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal membaca berkas soal.');
    } finally {
      setImportBusy(false);
    }
  };

  if (colOpen)
    return (
      <div className="p-4 sm:p-8">
        <BankCreator
          subjects={subjects.map((s) => s.name)}
          initialSubject={subjectsOnly ? currentBank : undefined}
          onBack={() => {
            setColOpen(false);
            onEditorChange(false);
          }}
          onCreated={(created) => {
            setCollections((prev) => [created, ...prev]);
            setColOpen(false);
            onEditorChange(false);
            visitBank(created.id);
            setBankQuery('');
            notify('Bank soal dibuat.');
            void loadAll();
          }}
        />
      </div>
    );
  if (editor)
    return (
      <React.Suspense
        fallback={
          <p role="status" className="p-8">
            Membuka editor…
          </p>
        }
      >
        <QuestionEditor
          {...editor}
          banks={collections}
          bank={selectedBank}
          subjects={subjects.map((s) => s.name)}
          initialSubject={subjectsOnly ? selectedCollectionId : undefined}
          onClose={closeEditor}
        />
      </React.Suspense>
    );
  return (
    <div className="teacher-library space-y-8">
      <header className="flex flex-wrap items-center gap-4 justify-between">
        <div className="min-w-0 max-sm:w-full">
          {inBank && (
            <Button
              className="-ml-2 mb-1 px-2 text-muted-foreground"
              variant="ghost"
              onClick={() => {
                openBank(parentSubject);
                setParentSubject('');
              }}
            >
              <ArrowLeft size={16} />
              {parentSubject || sectionName}
            </Button>
          )}
          <h1 className="text-3xl sm:text-4xl font-semibold">{inBank ? currentBank : sectionName}</h1>
          {selectedBank && (
            <div className="mt-3 space-y-2">
              <Badge variant="plain">
                <BookOpen aria-hidden />
                {selectedBank.subject}
              </Badge>
              {selectedBank.description && (
                <p className="text-sm text-muted-foreground max-w-prose">{selectedBank.description}</p>
              )}
            </div>
          )}
        </div>
        <div className="bank-actions flex flex-wrap items-center gap-2">
          {!subjectsOnly && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  <Upload size={16} />
                  Berkas
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() => {
                    setImportColId(bankId);
                    setImportSubject(selectedBank?.subject ?? 'Matematika');
                    setImportFile(null);
                    setImportResult(null);
                    setImportOpen(true);
                  }}
                >
                  <Upload size={16} />
                  Impor berkas
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    const colQ = bankId ? `&collectionId=${bankId}` : '';
                    window.location.href = getApiUrl(`/questions/export?format=xlsx${colQ}`);
                  }}
                >
                  <FileSpreadsheet className="h-4 w-4 text-primary" />
                  {bankId ? 'Unduh Excel' : 'Unduh semua soal (Excel)'}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    const colQ = bankId ? `&collectionId=${bankId}` : '';
                    window.location.href = getApiUrl(`/questions/export?format=json${colQ}`);
                  }}
                >
                  <Download className="h-4 w-4 text-muted-foreground" />
                  {bankId ? 'Unduh JSON' : 'Unduh semua soal (JSON)'}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {inBank ? (
            <>
              {selectedBank ? (
                <Button
                  variant="outline"
                  disabled={loading || loadFailed}
                  onClick={() => setAssign({ bank: selectedBank })}
                >
                  <ListChecks size={17} />
                  Pilih soal yang ada
                </Button>
              ) : (
                <Button
                  variant="outline"
                  disabled={loading || loadFailed || !visible.length}
                  onClick={() => setAssign({})}
                >
                  <FolderPlus size={17} />
                  Tambah ke bank
                </Button>
              )}
              <Button onClick={() => openEditor()}>
                <Plus size={18} />
                Tulis soal
              </Button>
            </>
          ) : subjectsOnly ? (
            <Button
              disabled={loading || loadFailed}
              onClick={() => {
                setSubjectName(bankQuery.slice(0, 80));
                setSubjectError('');
                setSubjectOpen(true);
              }}
            >
              <Plus size={18} />
              Tambah mata pelajaran
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => openEditor()}>
                <Plus size={17} /> Tulis soal
              </Button>
              <Button onClick={startBank}>
                <FolderPlus size={18} /> Buat bank
              </Button>
            </>
          )}
        </div>
      </header>
      {loadFailed ? (
        <LoadError retry={loadAll}>{sectionName} gagal dimuat.</LoadError>
      ) : loading ? (
        <p role="status">Memuat daftar…</p>
      ) : subjectsOnly && !inBank ? (
        <>
          {missingSubjects && (
            <LoadError retry={loadAll}>
              Sebagian mata pelajaran belum dimuat. Daftar ini hanya mencakup bank dan soal.
            </LoadError>
          )}
          <SubjectDirectory
            subjects={subjects}
            query={bankQuery}
            onQuery={setBankQuery}
            onSelect={openBank}
          />
        </>
      ) : !inBank ? (
        <section className="space-y-6">
          <div className="flex flex-wrap gap-3 justify-between items-center">
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => openBank('ALL')}>
                <Files size={17} />
                Semua soal <span className="tabular-nums">{questions.length}</span>
              </Button>
              {uncategorized > 0 && (
                <Button variant="ghost" onClick={() => openBank('none')}>
                  Tanpa bank <span className="tabular-nums">{uncategorized}</span>
                </Button>
              )}
            </div>
            {collections.length > 0 && (
              <div className="w-full min-w-0 sm:w-64">
                <Input
                  type="search"
                  aria-label="Cari bank"
                  placeholder="Cari bank atau mapel"
                  value={bankQuery}
                  onChange={(e) => setBankQuery(e.target.value)}
                />
              </div>
            )}
          </div>
          {shownBanks.length > 0 ? (
            <ul className="bank-catalog">
              {shownBanks.map((bank) => (
                <li key={bank.id}>
                  <Button variant="plain" className="bank-folder" onClick={() => openBank(bank.id)}>
                    <span className="bank-icon">
                      <FolderClosed size={28} strokeWidth={1.5} />
                    </span>
                    <span className="flex-1 min-w-0 space-y-1.5">
                      <span className="block text-lg font-semibold">{bank.name}</span>
                      <span className="flex flex-wrap gap-2 text-sm text-muted-foreground">
                        <Badge variant="plain">
                          <BookOpen aria-hidden />
                          {bank.subject}
                        </Badge>
                        <Badge variant="plain">
                          <ListChecks aria-hidden />
                          {bank.question_count} soal
                        </Badge>
                      </span>
                    </span>
                    <ChevronRight size={18} className="text-muted-foreground" />
                  </Button>
                </li>
              ))}
            </ul>
          ) : bankQuery ? (
            <Empty art={false} title="Bank tidak ditemukan">
              <Button variant="outline" onClick={() => setBankQuery('')}>
                Hapus pencarian
              </Button>
            </Empty>
          ) : (
            <Empty
              art="questions"
              title="Belum ada bank soal"
              description="Buat bank pertama untuk mengelompokkan soal per kelas atau mata pelajaran."
            />
          )}
        </section>
      ) : (
        <section className="space-y-5">
          {subjectsOnly && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2 items-center">
                <h2 className="text-lg font-semibold mr-2">Bank soal</h2>
                {matchingBanks.length <= 3 ? (
                  matchingBanks.map((b) => (
                    <Button key={b.id} variant="secondary" onClick={() => visitBank(b.id)}>
                      <FolderClosed size={16} />
                      {b.name}
                    </Button>
                  ))
                ) : (
                  <SelectField
                    aria-label="Buka bank soal"
                    value=""
                    onValueChange={(id) => {
                      if (id) visitBank(id);
                    }}
                  >
                    <SelectItem value="">Buka bank ({matchingBanks.length})</SelectItem>
                    {matchingBanks.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectField>
                )}
                <Button variant="ghost" className="text-primary" onClick={startBank}>
                  <FolderPlus size={16} />
                  Buat bank
                </Button>
              </div>
              <h2 className="text-lg font-semibold">Daftar soal</h2>
            </div>
          )}
          <div className="bank-filters flex flex-wrap gap-3">
            <Input
              type="search"
              aria-label="Cari soal"
              placeholder="Cari pertanyaan atau topik"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setLimit(15);
              }}
            />
            <SelectField
              aria-label="Saring jenis soal"
              value={filterType}
              onValueChange={(v) => {
                setFilterType(v);
                setLimit(15);
              }}
            >
              <SelectItem value="ALL">Semua jenis soal</SelectItem>
              {questionTypeOptions}
            </SelectField>
          </div>
          {!visible.length ? (
            search || filterType !== 'ALL' ? (
              <Empty art={false} title="Tidak ada soal yang cocok">
                <Button variant="outline" onClick={() => openBank(selectedCollectionId)}>
                  Hapus filter
                </Button>
              </Empty>
            ) : (
              <Empty
                art={false}
                title="Belum ada soal"
                description={
                  subjectsOnly
                    ? 'Pilih Tulis soal untuk membuat soal pertama.'
                    : 'Pilih soal yang ada, tulis soal baru, atau impor dari menu Berkas.'
                }
              />
            )
          ) : (
            <>
              <ul className="border-y border-border divide-y divide-border">
                {visible.slice(0, limit).map((q, i) => (
                  <li key={q.id} className="py-4 flex gap-2 items-start">
                    <span className="min-w-6 text-sm text-muted-foreground tabular-nums pt-3">{i + 1}</span>
                    <div className="flex-1 min-w-0">
                      <Button
                        variant="plain"
                        aria-label={'Edit soal ' + (i + 1)}
                        onClick={() => openEditor(q)}
                        className="block text-left w-full font-medium leading-relaxed hover:text-primary"
                      >
                        <MathText className="line-clamp-2" text={q.stem} />
                      </Button>
                      <div className="flex items-center flex-wrap gap-x-3">
                        <QuestionRowInfo question={q} />
                        <Button
                          variant="ghost"
                          className="text-primary px-2 text-sm"
                          onClick={() => setAssign({ question: q })}
                        >
                          <FolderPlus size={16} />
                          {q.collection_ids.length ? 'Tambah ke bank lain' : 'Tambah ke bank'}
                        </Button>
                      </div>
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="plain"
                          type="button"
                          aria-label="Menu aksi soal"
                          className="krz-pressable krz-hover-muted flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-muted-foreground hover:text-foreground cursor-pointer"
                        >
                          <MoreHorizontal className="h-5 w-5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => openEditor(q)}>
                          <Pencil className="h-4 w-4" />
                          Edit soal
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => void handleDuplicate(q.id)}>
                          <Copy className="h-4 w-4" />
                          Duplikat
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        {selectedBank && (
                          <DropdownMenuItem
                            onSelect={() => {
                              setUnlink(q);
                              setRemoveError('');
                            }}
                          >
                            Keluarkan dari bank ini
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem destructive onSelect={() => setArchive(q)}>
                          <Trash2 className="h-4 w-4" />
                          Arsipkan
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <p role="status" className="text-sm text-muted-foreground">
                  {Math.min(limit, visible.length)} dari {visible.length} soal
                </p>
                {visible.length > limit && (
                  <Button variant="outline" onClick={() => setLimit((n) => n + 15)}>
                    Tampilkan lebih banyak
                  </Button>
                )}
              </div>
            </>
          )}
        </section>
      )}
      <Dialog
        open={subjectOpen}
        onOpenChange={(v) => {
          if (!subjectBusy) setSubjectOpen(v);
        }}
      >
        <DialogContent title="Tambah mata pelajaran" hideClose className="subject-create p-5 sm:p-7">
          <form onSubmit={createSubject} className="space-y-5">
            <Input
              label="Nama mata pelajaran"
              autoComplete="off"
              placeholder="Misalnya Biologi"
              maxLength={80}
              required
              value={subjectName}
              disabled={subjectBusy}
              onChange={(e) => {
                setSubjectName(e.target.value);
                setSubjectError('');
              }}
            />
            {sameSubject && (
              <p className="text-sm text-muted-foreground">Mata pelajaran ini sudah tersedia.</p>
            )}
            {subjectError && (
              <p role="alert" className="text-destructive text-sm">
                {subjectError}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" disabled={subjectBusy} onClick={() => setSubjectOpen(false)}>
                Batal
              </Button>
              <Button type="submit" pending={subjectBusy} disabled={!subjectName.trim()}>
                {sameSubject ? 'Buka mata pelajaran' : 'Simpan mata pelajaran'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {assign && (
        <BankAssignment
          {...assign}
          banks={collections}
          questions={assign.question ? [] : assign.bank ? questions : visible}
          subject={subjectsOnly ? currentBank : undefined}
          onCreated={(created) => setCollections((prev) => [created, ...prev])}
          onClose={() => setAssign(null)}
          onAdded={(b, count) => {
            setAssign(null);
            notify(count + ' soal ditambahkan ke ' + b.name + '.');
            if (assign.bank) openBank(b.id);
            void loadAll();
          }}
        />
      )}
      <AlertDialog
        open={!!unlink}
        onOpenChange={(open) => {
          if (!open && !removing) setUnlink(null);
        }}
      >
        <AlertDialogContent
          title="Keluarkan soal dari bank ini?"
          description={
            'Soal tetap tersedia di Semua soal dan bank lain. Isi ujian yang sudah dibuat tidak berubah.'
          }
        >
          <Badge>{selectedBank?.name}</Badge>
          <MathText className="line-clamp-3 mt-3" text={unlink?.stem ?? ''} />
          {removeError && (
            <p role="alert" className="text-destructive text-sm">
              {removeError}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2 mt-5">
            <AlertDialogCancel disabled={removing}>Batal</AlertDialogCancel>
            <Button variant="destructive" pending={removing} onClick={() => void detach()}>
              Keluarkan soal
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={!!archive}
        onOpenChange={(open) => {
          if (!open) setArchive(null);
        }}
      >
        <AlertDialogContent
          title="Arsipkan soal?"
          description="Soal ini akan hilang dari semua bank dan daftar soal aktif."
        >
          <p className="text-sm line-clamp-3">{archive?.stem}</p>
          <div className="flex flex-wrap justify-end gap-3 mt-5">
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => archive && void handleArchive(archive.id)}
            >
              Arsipkan
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>

      {/* Drag-and-Drop Multi-Format Importer Dialog */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent title="Impor soal dari berkas" className="max-w-[620px]">
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-4 rounded-[18px] bg-muted p-4">
              <div className="space-y-1">
                <div className="text-sm font-semibold text-foreground">
                  Mendukung Excel, Word, CSV, XML, dan JSON
                </div>
                <p className="text-xs text-muted-foreground">
                  Unduh template Excel agar format kolom otomatis terbaca.
                </p>
                <Button variant="plain" asChild>
                  <a
                    href={getApiUrl('/questions/template.xlsx')}
                    className="inline-flex items-center gap-1.5 pt-1 text-xs font-semibold text-primary hover:underline"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Unduh template Excel (.xlsx)
                  </a>
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <SubjectChoice
                label="Mapel bawaan"
                subjects={subjects.map((s) => s.name)}
                value={importSubject}
                onChange={setImportSubject}
              />
              <BankChoices value={importColId} banks={collections} onChange={setImportColId} />
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                const f = e.dataTransfer.files?.[0];
                if (f) {
                  setImportFile(f);
                  setImportResult(null);
                }
              }}
              className={`rounded-[20px] border-2 border-dashed p-7 text-center transition-colors ${
                dragActive ? 'border-primary bg-secondary/40' : 'border-border bg-background/60'
              }`}
            >
              <Upload className="h-6 w-6 text-primary mx-auto mb-2.5" />
              <div className="text-sm font-medium text-foreground">
                {importFile ? importFile.name : 'Seret berkas soal ke sini atau pilih dari komputer'}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Format: .xlsx, .docx (Word bernomor), .csv, .xml, .json (maks 5 MB)
              </p>
              <Label className="krz-pressable krz-hover-surface mt-4 inline-flex items-center justify-center min-h-11 rounded-[14px] border border-border bg-card px-4 text-sm font-medium text-foreground cursor-pointer">
                Pilih berkas
                <InputControl
                  type="file"
                  accept=".xlsx,.docx,.csv,.xml,.json"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setImportFile(f);
                      setImportResult(null);
                    }
                    e.target.value = '';
                  }}
                />
              </Label>
            </div>

            {importResult ? (
              <div className="rounded-[18px] border border-border bg-background p-4 space-y-3 text-sm">
                <div className="font-semibold text-foreground tabular-nums">
                  {importResult.inserted !== undefined ? (
                    `${importResult.inserted} soal berhasil masuk ke bank soal.`
                  ) : (
                    <span className="flex flex-wrap gap-2">
                      <Badge variant="secondary">{importResult.validCount ?? 0} soal siap diimpor</Badge>
                      <Badge>{importResult.errors.length} galat</Badge>
                    </span>
                  )}
                </div>

                {importResult.sample && importResult.sample.length > 0 ? (
                  <div className="divide-y divide-border rounded-[12px] border border-border bg-card max-h-44 overflow-y-auto">
                    {importResult.sample.slice(0, 6).map((p, idx) => (
                      <div key={idx} className="px-3.5 py-2.5 text-xs flex flex-wrap justify-between gap-3">
                        <span className="truncate text-foreground">{p.stem}</span>
                        <span className="flex flex-wrap gap-2 text-muted-foreground">
                          <Badge>{TYPE_LABELS[p.type]}</Badge> <Badge variant="plain">{p.points} poin</Badge>
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}

                {importResult.errors.slice(0, 5).map((err) => (
                  <p key={`${err.row}-${err.message}`} className="text-xs text-error-foreground">
                    Baris {err.row}: {err.message}
                  </p>
                ))}
              </div>
            ) : null}

            <div className="flex flex-wrap justify-end gap-3 pt-1">
              <Button
                variant="outline"
                disabled={!importFile || importBusy}
                onClick={() => void runFileImport(false)}
              >
                Periksa berkas
              </Button>
              <Button
                variant="primary"
                pending={importBusy}
                disabled={!importFile}
                onClick={() => void runFileImport(true)}
              >
                Impor ke bank soal
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
