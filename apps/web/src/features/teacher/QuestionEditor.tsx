import { BankAssignment } from './BankAssignment';
import { SettingsSection } from './BankCreator';
import { BookOpen, Folder, ListChecks } from 'lucide-react';
import * as React from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Check,
  CircleAlert,
  ImagePlus,
  List,
  Plus,
  Settings2,
  Trash2,
  Copy,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogAction,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog';
import { Input, InputControl } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { SelectField, SelectItem } from '@/components/ui/select';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { MathField, type FormulaInsert } from '@/components/ui/math-field';
import { MathText } from '@/components/ui/math-text';
import { ApiError, apiRequest, apiUploadFormData } from '@/lib/api';
import type { QuestionType, DifficultyLevel } from '@karizmi/shared';
import {
  makeDraft,
  draftKey,
  toPayload,
  TYPE_LABELS,
  OPTION_LETTERS,
  type Draft,
  type QuestionRow,
  type CollectionRow,
} from './question-drafts';
import { SubjectChoice, BankChoices, questionTypeOptions } from './QuestionControls';

const formulas = [
  ['Pecahan', 'a/b'],
  ['Pangkat', 'x^2'],
  ['Akar', '√x'],
  ['Pi', 'π'],
  ['Derajat', '°'],
  ['Kurang dari atau sama dengan', '≤'],
  ['Lebih dari atau sama dengan', '≥'],
];

interface Props {
  banks: CollectionRow[];
  subjects: string[];
  initial: QuestionRow[];
  startId?: string;
  bank?: CollectionRow;
  initialSubject?: string;
  onClose: () => void;
}
export function QuestionEditor({
  initial,
  startId,
  banks: initialBanks,
  subjects,
  bank,
  initialSubject,
  onClose,
}: Props) {
  const [banks, setBanks] = React.useState(initialBanks);
  const [showBank, setShowBank] = React.useState(false);
  const [assign, setAssign] = React.useState(false);

  const [drafts, setDrafts] = React.useState(() =>
    initial.length
      ? initial.map((q) => makeDraft(bank, q))
      : [makeDraft(bank ?? (initialSubject ? { subject: initialSubject, id: '' } : undefined))],
  );
  const [index, setIndex] = React.useState(() =>
    Math.max(
      0,
      initial.findIndex((q) => q.id === startId),
    ),
  );
  const [busy, setBusy] = React.useState(false);
  const [uploadingImage, setUploadingImage] = React.useState(false);
  const [drawer, setDrawer] = React.useState(false);
  const [confirm, setConfirm] = React.useState<'close' | 'remove' | null>(null);
  const [search, setSearch] = React.useState('');
  const [message, setMessage] = React.useState('');
  const [settings, setSettings] = React.useState(false);
  const pendingFormula = React.useRef<string | null>(null);
  const insertFormula = React.useRef<FormulaInsert>(null);
  const title = React.useRef<HTMLHeadingElement>(null);
  const draft = drafts[index];
  const dirty = drafts.filter((d) => d.dirty);
  const locked = busy || uploadingImage;
  const {
    subject,
    topic,
    collectionId,
    difficulty,
    type,
    stem,
    mediaUrl,
    mediaAlt,
    options,
    correctIds,
    shortAnswers,
    caseSensitive,
    matchingPairs,
    orderingItems,
    points,
    rubric,
    automatic,
  } = draft;
  const patch = (key: string, changes: Partial<Draft>) =>
    setDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, ...changes } : d)));
  function change<K extends keyof Draft>(name: K) {
    return (next: React.SetStateAction<Draft[K]>) => {
      setMessage('');
      setDrafts((prev) =>
        prev.map((d) =>
          d.key === draft.key
            ? { ...d, [name]: typeof next === 'function' ? next(d[name]) : next, dirty: true, error: '' }
            : d,
        ),
      );
    };
  }
  const setOptions = change('options'),
    setCorrectIds = change('correctIds'),
    setCaseSensitive = change('caseSensitive'),
    setShortAnswers = change('shortAnswers'),
    setMatchingPairs = change('matchingPairs'),
    setOrderingItems = change('orderingItems'),
    setRubric = change('rubric'),
    setMediaUrl = change('mediaUrl'),
    setMediaAlt = change('mediaAlt');
  const blocked = React.useRef(false);
  blocked.current = dirty.length > 0 || locked;
  const savingRef = React.useRef(false);
  const closeRef = React.useRef(onClose);
  closeRef.current = onClose;
  const wasBusy = React.useRef(false);
  wasBusy.current = locked;
  React.useEffect(() => {
    const protect = (event: BeforeUnloadEvent) => {
      if (blocked.current) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    const back = () => {
      if (blocked.current) {
        window.history.pushState({ questionEditor: true }, '', '#bank-soal/editor');
        if (!wasBusy.current) setConfirm('close');
      } else closeRef.current();
    };
    if (!window.history.state?.questionEditor)
      window.history.pushState({ questionEditor: true }, '', '#bank-soal/editor');
    window.addEventListener('beforeunload', protect);
    window.addEventListener('popstate', back);
    return () => {
      window.removeEventListener('beforeunload', protect);
      window.removeEventListener('popstate', back);
    };
  }, []);
  function leave() {
    if (window.history.state?.questionEditor) window.history.back();
    onClose();
  }
  React.useEffect(() => {
    window.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
    document.getElementById('draft-' + draft.key)?.scrollIntoView({ block: 'nearest' });
  }, [draft.key]);
  function go(n: number) {
    setIndex(n);
    setDrawer(false);
    setMessage('');
    setSettings(false);
  }
  function append(copy = false) {
    const next = copy
      ? {
          ...draft,
          key: draftKey(),
          id: undefined,
          memberships: [],
          collectionId: destination?.id ?? '',
          error: '',
          dirty: true,
        }
      : { ...makeDraft({ id: destination?.id ?? '', subject }), topic, difficulty, points };
    setSearch('');
    setDrafts((prev) => [...prev, next]);
    go(drafts.length);
  }
  function changeType(v: string) {
    const next = v as QuestionType;
    if (type === next) return;
    change('type')(next);
    if (next === 'TRUE_FALSE') setCorrectIds(['T']);
    if (next === 'MULTIPLE_CHOICE' || next === 'MULTIPLE_SELECT') {
      const valid = correctIds.filter((id) => options.some((o) => o.id === id));
      setCorrectIds(
        valid.length ? (next === 'MULTIPLE_CHOICE' ? valid.slice(0, 1) : valid) : [options[0].id],
      );
    }
  }
  async function save() {
    if (savingRef.current || locked || !dirty.length) return;
    const batch = [];
    for (const d of dirty) {
      try {
        batch.push({ d, body: JSON.stringify(toPayload(d)) });
      } catch (error) {
        patch(d.key, { error: error instanceof Error ? error.message : 'Periksa data soal.' });
        go(drafts.indexOf(d));
        return;
      }
    }
    savingRef.current = true;
    setBusy(true);
    let done = 0;
    try {
      for (const { d, body } of batch) {
        setMessage('Menyimpan ' + (done + 1) + ' dari ' + batch.length + '…');
        try {
          const response = await apiRequest<{ question: { id: string } }>(
            d.id ? '/questions/' + d.id : '/questions',
            { method: d.id ? 'PUT' : 'POST', body },
          );
          if (!response.question?.id || (d.id && d.id !== response.question.id))
            throw new Error('Server belum mengonfirmasi soal. Periksa bank sebelum mencoba lagi.');
          patch(d.key, {
            id: response.question.id,
            dirty: false,
            error: '',
            memberships: d.id ? d.memberships : d.collectionId ? [d.collectionId] : [],
          });
          done++;
        } catch (error) {
          const rejected = error instanceof ApiError && error.status >= 400 && error.status < 500;
          patch(d.key, {
            error: rejected
              ? error.message
              : d.id
                ? 'Perubahan belum dikonfirmasi. Periksa koneksi lalu coba simpan lagi.'
                : 'Soal baru belum dikonfirmasi. Cek bank soal di tab lain sebelum menyimpan ulang agar tidak ada duplikat.',
          });
          go(drafts.indexOf(d));
          setMessage(done + ' dari ' + batch.length + ' perubahan tersimpan');
          return;
        }
      }
      setMessage(done + ' soal tersimpan');
    } finally {
      savingRef.current = false;
      setBusy(false);
    }
  }
  const handleImageUpload = async (file: File) => {
    setUploadingImage(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiUploadFormData<{ imageUrl: string }>('/media/question-image', fd);
      setMediaUrl(res.imageUrl);
      if (!mediaAlt) setMediaAlt(file.name.replace(/\.[^.]+$/, ''));
    } catch (err) {
      patch(draft.key, { error: err instanceof Error ? err.message : 'Gagal mengunggah gambar.' });
    } finally {
      setUploadingImage(false);
    }
  };
  const joined = banks.filter((b) => draft.memberships.includes(b.id));
  const destination = draft.id
    ? (joined.find((b) => b.id === bank?.id) ?? joined[0])
    : banks.find((b) => b.id === collectionId);
  const matches = drafts
    .map((d, i) => ({ d, i }))
    .filter(({ d, i }) =>
      (String(i + 1) + ' ' + d.stem + ' ' + TYPE_LABELS[d.type])
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
    );
  const rail = (
    <nav className="draft-rail" aria-label="Navigasi soal">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">
          Daftar soal <span className="text-muted-foreground tabular-nums ml-1">{drafts.length}</span>
        </h2>
        <Button
          variant="ghost"
          className="px-2"
          aria-label="Tambah soal baru"
          disabled={locked}
          onClick={() => append()}
        >
          <Plus size={19} />
        </Button>
      </div>
      {drafts.length > 7 && (
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Cari dalam editor"
          placeholder="Cari soal"
        />
      )}
      <div className="draft-list">
        {!matches.length && (
          <Button variant="ghost" onClick={() => setSearch('')}>
            Hapus pencarian
          </Button>
        )}
        {matches.map(({ d, i }) => (
          <Button
            key={d.key}
            id={drawer ? undefined : 'draft-' + d.key}
            variant="plain"
            disabled={locked}
            aria-current={index === i ? 'step' : undefined}
            className="draft-index"
            onClick={() => go(i)}
          >
            <span className="tabular-nums">{i + 1}</span>
            <span className="line-clamp-2 min-w-0">
              {d.stem.trim() ? <MathText text={d.stem} /> : 'Soal baru'}
            </span>
            {d.error ? (
              <CircleAlert aria-label="Periksa" size={15} className="text-destructive" />
            ) : d.dirty ? (
              <span className="size-2 rounded-full bg-primary" role="img" aria-label="Draf" />
            ) : (
              <Check aria-label="Tersimpan" size={15} />
            )}
          </Button>
        ))}
      </div>
    </nav>
  );
  return (
    <div className="question-editor">
      <header className="editor-header">
        <Button
          variant="ghost"
          className="px-2"
          disabled={locked}
          onClick={() => (dirty.length ? setConfirm('close') : leave())}
        >
          <ArrowLeft size={18} />
          {initialSubject ? 'Mata pelajaran' : 'Bank soal'}
        </Button>
        <div className="hidden sm:block min-w-0 truncate font-medium text-sm">
          {joined.length > 1
            ? joined.length + ' bank terhubung'
            : (destination?.name ?? (initialSubject ? subject : 'Tanpa bank'))}
        </div>
        <div className="ml-auto flex gap-3 items-center">
          <span role="status" className="editor-status text-sm text-muted-foreground">
            {message || (dirty.length ? dirty.length + ' draf' : 'Tersimpan')}
          </span>
          <Button disabled={!dirty.length || uploadingImage} pending={busy} onClick={save}>
            {dirty.length > 1 ? 'Simpan semua' : 'Simpan soal'}
          </Button>
        </div>
      </header>
      <div className="editor-layout">
        <aside className="desktop-drafts">{rail}</aside>
        <section className="editor-body">
          <div className="flex flex-wrap gap-2 items-center justify-between">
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
              <h1 ref={title} tabIndex={-1} className="text-[1.8rem] font-semibold outline-none">
                Soal {index + 1}
              </h1>
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                className="px-2"
                aria-label="Soal sebelumnya"
                disabled={locked || index === 0}
                onClick={() => go(index - 1)}
              >
                <ChevronLeft size={18} />
              </Button>
              <Button
                variant="ghost"
                className="px-2"
                aria-label="Soal berikutnya"
                disabled={locked || index === drafts.length - 1}
                onClick={() => go(index + 1)}
              >
                <ChevronRight size={18} />
              </Button>
            </div>
          </div>
          {draft.error && (
            <p role="alert" className="bg-error-surface rounded-control p-3 text-error-foreground text-sm">
              {draft.error}
            </p>
          )}
          <fieldset disabled={locked} key={draft.key} className="min-w-0 space-y-6">
            <div className="editor-tools">
              <SelectField aria-label="Jenis soal" value={type} onValueChange={changeType}>
                {questionTypeOptions}
              </SelectField>
              <Button variant="ghost" aria-expanded={settings} onClick={() => setSettings(!settings)}>
                <Settings2 size={17} />
                Pengaturan
              </Button>
            </div>
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2 items-center">
                <Button
                  variant="ghost"
                  className="px-2 text-primary"
                  onClick={() => (draft.id ? setAssign(true) : setShowBank(!showBank))}
                >
                  <Folder size={17} />
                  {draft.id
                    ? joined.length
                      ? 'Tambah ke bank lain'
                      : 'Tambah ke bank'
                    : (destination?.name ?? 'Pilih bank')}
                </Button>
                {draft.id &&
                  joined.map((b) => (
                    <span key={b.id} className="text-sm text-muted-foreground">
                      {b.name}
                    </span>
                  ))}
              </div>
              {draft.id && joined.length > 1 && (
                <p className="text-sm text-muted-foreground">
                  Perubahan berlaku di semua bank yang terhubung.
                </p>
              )}
              {!draft.id && showBank && (
                <BankChoices
                  value={collectionId}
                  banks={banks}
                  onChange={(id) => {
                    change('collectionId')(id);
                    setShowBank(false);
                  }}
                />
              )}
              {draft.id && assign && (
                <BankAssignment
                  question={{ id: draft.id, stem: draft.stem, subject, collection_ids: draft.memberships }}
                  questions={[]}
                  banks={banks}
                  onClose={() => setAssign(false)}
                  onCreated={(b) => setBanks((prev) => [b, ...prev])}
                  onAdded={(b) => {
                    patch(draft.key, { memberships: [...draft.memberships, b.id] });
                    setAssign(false);
                    setMessage(
                      'Ditambahkan ke ' + b.name + (draft.dirty ? ' (perubahan soal belum disimpan)' : ''),
                    );
                  }}
                />
              )}
            </div>
            {settings && (
              <div className="space-y-5">
                <SettingsSection icon={BookOpen} title="Materi">
                  <div className="grid sm:grid-cols-2 gap-4">
                    {' '}
                    <SubjectChoice value={subject} onChange={change('subject')} subjects={subjects} />
                    <Input
                      label="Topik"
                      value={topic}
                      maxLength={80}
                      onChange={(e) => change('topic')(e.target.value)}
                    />
                  </div>
                  <Input
                    label="Tag"
                    value={draft.tags}
                    placeholder="Pisahkan dengan koma"
                    onChange={(e) => change('tags')(e.target.value)}
                  />

                  <div className="flex justify-between items-center gap-3">
                    <Label htmlFor="automath">Ubah rumus otomatis</Label>
                    <Switch id="automath" checked={automatic} onCheckedChange={change('automatic')} />
                  </div>
                </SettingsSection>
                <SettingsSection icon={ListChecks} title="Penilaian">
                  <div className="grid sm:grid-cols-2 gap-4">
                    {' '}
                    <Input
                      type="number"
                      label="Bobot poin"
                      min={0.5}
                      max={1000}
                      step="any"
                      value={points}
                      onChange={(e) => change('points')(e.target.value)}
                    />
                    <SelectField
                      label="Tingkat kesulitan"
                      value={difficulty}
                      onValueChange={(v) => change('difficulty')(v as DifficultyLevel)}
                    >
                      <SelectItem value="EASY">Mudah</SelectItem>
                      <SelectItem value="MEDIUM">Sedang</SelectItem>
                      <SelectItem value="HARD">Sulit</SelectItem>
                    </SelectField>
                  </div>
                  <Textarea
                    label="Pembahasan"
                    value={draft.explanation}
                    maxLength={3000}
                    onChange={(e) => change('explanation')(e.target.value)}
                  />
                </SettingsSection>
              </div>
            )}
            <div className="space-y-2">
              <MathField
                insertRef={insertFormula}
                id="q-stem"
                label="Pertanyaan"
                placeholder="Tulis pertanyaan atau rumus, misalnya x kuadrat + 2x = 8"
                value={stem}
                disabled={locked}
                onValueChange={change('stem')}
                automatic={automatic}
                multiline
              />
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground text-sm self-center mr-auto">
                  {points || '—'} poin
                </span>

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" className="px-2">
                      Rumus <ChevronDown size={15} />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    onCloseAutoFocus={(event) => {
                      const formula = pendingFormula.current;
                      if (!formula) return;
                      event.preventDefault();
                      pendingFormula.current = null;
                      insertFormula.current?.(formula);
                    }}
                  >
                    {formulas.map(([name, symbol], i) => (
                      <React.Fragment key={name}>
                        {i === 3 && <DropdownMenuSeparator />}
                        <DropdownMenuItem
                          onSelect={() => {
                            pendingFormula.current = symbol;
                          }}
                        >
                          {name}
                          <span className="ml-auto text-muted-foreground">{symbol}</span>
                        </DropdownMenuItem>
                      </React.Fragment>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
                <Label className="krz-pressable krz-hover-surface inline-flex items-center gap-2 min-h-11 rounded-[12px] text-muted-foreground px-3.5 text-sm font-medium text-foreground cursor-pointer">
                  <ImagePlus className="h-4 w-4 text-primary" />
                  {uploadingImage ? 'Mengunggah...' : mediaUrl ? 'Ganti gambar' : 'Tambah gambar'}
                  <InputControl
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    disabled={uploadingImage}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleImageUpload(f);
                      e.target.value = '';
                    }}
                  />
                </Label>
              </div>
              {mediaUrl ? (
                <div className="space-y-3">
                  <div className="relative inline-block">
                    <img
                      src={mediaUrl}
                      alt={mediaAlt || 'Gambar soal'}
                      className="max-h-44 rounded-[12px] border border-border object-contain bg-card"
                    />
                    <Button
                      variant="plain"
                      type="button"
                      aria-label="Hapus gambar"
                      onClick={() => {
                        setMediaUrl(null);
                        setMediaAlt('');
                      }}
                      className="absolute -top-2 -right-2 flex h-11 w-11 items-center justify-center rounded-full bg-card border border-border text-foreground shadow-sm cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                  <Input
                    label="Deskripsi gambar (untuk aksesibilitas)"
                    placeholder="Contoh: Grafik fungsi kuadrat"
                    value={mediaAlt}
                    onChange={(e) => setMediaAlt(e.target.value)}
                  />
                </div>
              ) : null}
            </div>

            {/* Dynamic Answer Section per Question Type */}
            {type === 'MULTIPLE_CHOICE' || type === 'MULTIPLE_SELECT' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-sm font-medium text-foreground">
                    Pilihan jawaban{' '}
                    <span className="text-xs font-normal text-muted-foreground">
                      ({type === 'MULTIPLE_CHOICE' ? 'pilih satu' : 'pilih semua yang benar'})
                    </span>
                  </span>
                  {options.length < OPTION_LETTERS.length ? (
                    <Button
                      variant="plain"
                      type="button"
                      onClick={() => {
                        const nextLetter = Array.from(OPTION_LETTERS).find(
                          (id) => !options.some((o) => o.id === id),
                        );
                        if (nextLetter) setOptions((o) => [...o, { id: nextLetter, text: '' }]);
                      }}
                      className="text-xs font-medium text-primary hover:underline cursor-pointer"
                    >
                      + Tambah opsi
                    </Button>
                  ) : null}
                </div>

                <div className="space-y-2.5">
                  {options.map((opt, idx) => {
                    const isCorrect = correctIds.includes(opt.id);
                    return (
                      <div key={opt.id} className="flex items-center gap-2.5">
                        {type === 'MULTIPLE_CHOICE' ? (
                          <Button
                            variant="plain"
                            type="button"
                            aria-label={`Tandai opsi ${OPTION_LETTERS[idx]} sebagai benar`}
                            aria-pressed={isCorrect}
                            onClick={() => setCorrectIds([opt.id])}
                            className={`krz-pressable flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border text-sm font-semibold cursor-pointer ${
                              isCorrect
                                ? 'bg-primary text-primary-foreground border-primary'
                                : 'bg-card border-border text-muted-foreground'
                            }`}
                          >
                            {OPTION_LETTERS[idx]}
                          </Button>
                        ) : (
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center">
                            <Checkbox
                              checked={isCorrect}
                              aria-label={`Tandai opsi ${OPTION_LETTERS[idx]} sebagai benar`}
                              onCheckedChange={(checked) =>
                                setCorrectIds((prev) =>
                                  checked
                                    ? [...new Set([...prev, opt.id])]
                                    : prev.filter((x) => x !== opt.id),
                                )
                              }
                            />
                          </div>
                        )}
                        <MathField
                          disabled={locked}
                          automatic={automatic}
                          aria-label={`Isi pilihan ${OPTION_LETTERS[idx]}`}
                          value={opt.text}
                          placeholder={`Isi pilihan ${OPTION_LETTERS[idx]}`}

                          onValueChange={(value) =>
                            setOptions((prev) => prev.map((p, i) => (i === idx ? { ...p, text: value } : p)))
                          }
                          className="flex-1"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {type === 'TRUE_FALSE' ? (
              <div className="space-y-2">
                <span className="text-sm font-medium text-foreground">Kunci jawaban</span>
                <div className="grid grid-cols-2 gap-3">
                  {[
                    { id: 'T', label: 'Benar' },
                    { id: 'F', label: 'Salah' },
                  ].map((item) => {
                    const active = correctIds[0] === item.id;
                    return (
                      <Button
                        variant="plain"
                        key={item.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setCorrectIds([item.id])}
                        className={`krz-pressable min-h-12 rounded-[14px] border text-sm font-medium cursor-pointer ${
                          active
                            ? 'bg-secondary border-primary text-primary font-semibold'
                            : 'bg-card border-border text-foreground'
                        }`}
                      >
                        {item.label}
                      </Button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {type === 'SHORT_ANSWER' ? (
              <div className="space-y-3">
                <Input
                  label="Jawaban benar (pisahkan dengan titik koma)"
                  placeholder="Contoh: 7; tujuh"
                  value={shortAnswers}
                  onChange={(e) => setShortAnswers(e.target.value)}
                  required
                />
                <div className="flex items-center justify-between rounded-[14px] border border-border bg-background/60 px-4 py-3">
                  <span className="text-sm text-foreground">Bedakan huruf besar dan kecil</span>
                  <Switch
                    aria-label="Bedakan huruf besar dan kecil"
                    checked={caseSensitive}
                    onCheckedChange={setCaseSensitive}
                  />
                </div>
              </div>
            ) : null}

            {type === 'MATCHING' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-sm font-medium text-foreground">Pasangan jawaban</span>
                  <Button
                    variant="plain"
                    type="button"
                    disabled={matchingPairs.length >= 12}
                    onClick={() =>
                      setMatchingPairs((p) => {
                        const maxN = p.reduce(
                          (acc, item) => Math.max(acc, Number(item.id.replace(/\D/g, '')) || 0),
                          0,
                        );
                        return [...p, { id: `P${maxN + 1}`, left: '', right: '' }];
                      })
                    }
                    className="min-h-11 px-2 text-xs font-medium text-primary hover:underline cursor-pointer"
                  >
                    + Tambah pasangan
                  </Button>
                </div>
                <div className="space-y-2.5">
                  {matchingPairs.map((pair, idx) => (
                    <div key={pair.id} className="grid grid-cols-1 sm:grid-cols-11 gap-2 items-center">
                      <MathField
                        disabled={locked}
                        automatic={automatic}
                        aria-label={`Pernyataan ${idx + 1}`}
                        placeholder={`Pernyataan ${idx + 1}`}
                        value={pair.left}
                        onValueChange={(value) =>
                          setMatchingPairs((prev) =>
                            prev.map((p, i) => (i === idx ? { ...p, left: value } : p)),
                          )
                        }
                        className="sm:col-span-5"
                      />
                      <MathField
                        disabled={locked}
                        automatic={automatic}
                        aria-label={`Pasangan ${idx + 1}`}
                        placeholder={`Pasangan ${idx + 1}`}
                        value={pair.right}
                        onValueChange={(value) =>
                          setMatchingPairs((prev) =>
                            prev.map((p, i) => (i === idx ? { ...p, right: value } : p)),
                          )
                        }
                        className="sm:col-span-5"
                      />
                      <Button
                        variant="plain"
                        type="button"
                        aria-label="Hapus pasangan"
                        disabled={matchingPairs.length <= 2}
                        onClick={() => setMatchingPairs((prev) => prev.filter((_, i) => i !== idx))}
                        className="sm:col-span-1 flex h-11 w-11 items-center justify-center rounded-[12px] text-muted-foreground hover:text-destructive disabled:opacity-35 cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {type === 'ORDERING' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-sm font-medium text-foreground">Urutan yang benar</span>
                  <Button
                    variant="plain"
                    type="button"
                    disabled={orderingItems.length >= 12}
                    onClick={() =>
                      setOrderingItems((o) => {
                        const maxN = o.reduce(
                          (acc, item) => Math.max(acc, Number(item.id.replace(/\D/g, '')) || 0),
                          0,
                        );
                        return [...o, { id: `O${maxN + 1}`, text: '' }];
                      })
                    }
                    className="min-h-11 px-2 text-xs font-medium text-primary hover:underline cursor-pointer"
                  >
                    + Tambah langkah
                  </Button>
                </div>
                <div className="space-y-2.5">
                  {orderingItems.map((item, idx) => (
                    <div key={item.id} className="flex items-center gap-2.5">
                      <span className="flex h-11 w-9 shrink-0 items-center justify-center rounded-[10px] bg-muted text-xs font-semibold tabular-nums">
                        {idx + 1}
                      </span>
                      <MathField
                        disabled={locked}
                        automatic={automatic}
                        aria-label={`Langkah ke-${idx + 1}`}
                        placeholder={`Langkah ke-${idx + 1}`}
                        value={item.text}
                        onValueChange={(value) =>
                          setOrderingItems((prev) =>
                            prev.map((it, i) => (i === idx ? { ...it, text: value } : it)),
                          )
                        }
                        className="flex-1"
                      />
                      <Button
                        variant="plain"
                        type="button"
                        aria-label="Hapus langkah"
                        disabled={orderingItems.length <= 2}
                        onClick={() => setOrderingItems((prev) => prev.filter((_, i) => i !== idx))}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-muted-foreground hover:text-destructive disabled:opacity-35 cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {type === 'ESSAY' ? (
              <Textarea
                label="Rubrik penilaian"
                maxLength={2000}
                placeholder="Contoh: 10 poin rumus benar, 10 poin hasil akhir benar"
                value={rubric}
                onChange={(e) => setRubric(e.target.value)}
              />
            ) : null}
          </fieldset>
          <footer className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
            <Button variant="ghost" className="px-2" disabled={locked} onClick={() => append(true)}>
              <Copy size={16} />
              Salin
            </Button>
            {!draft.id && (
              <Button
                variant="ghost"
                disabled={locked}
                className="px-2 text-muted-foreground"
                onClick={() => setConfirm('remove')}
              >
                <Trash2 size={16} />
                Buang draf
              </Button>
            )}
            <Button variant="secondary" disabled={locked} onClick={() => append()} className="ml-auto">
              <Plus size={17} />
              Tambah soal
            </Button>
          </footer>
        </section>
      </div>
      <AlertDialog
        open={!!confirm}
        onOpenChange={(v) => {
          if (!v) setConfirm(null);
        }}
      >
        <AlertDialogContent
          title={confirm === 'remove' ? 'Buang draf ini?' : 'Keluar tanpa menyimpan?'}
          description={
            confirm === 'remove'
              ? 'Soal lain tetap ada di editor.'
              : dirty.length + ' perubahan belum disimpan ke bank soal.'
          }
        >
          <div className="flex flex-wrap justify-end gap-2">
            <AlertDialogCancel>Lanjut mengedit</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (confirm === 'remove' && drafts.length > 1) {
                  setDrafts((prev) => prev.filter((d) => d.key !== draft.key));
                  go(Math.max(0, index - 1));
                  setConfirm(null);
                } else leave();
              }}
            >
              {confirm === 'remove' ? 'Buang draf' : 'Keluar'}
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
