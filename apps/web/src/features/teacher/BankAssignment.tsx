import * as React from 'react';
import { Check } from 'lucide-react';
import { apiRequest, ApiError } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { MathText } from '@/components/ui/math-text';
import { SelectField, SelectItem, SelectGroup } from '@/components/ui/select';
import { subjectKey } from './SubjectDirectory';
import { TYPE_LABELS, type CollectionRow, type QuestionRow } from './question-drafts';

export async function setBankMembership(bankId: string, questionIds: string[], action: 'add' | 'remove') {
  const result = await apiRequest<{ ok: boolean; count: number }>(
    '/question-collections/' + bankId + '/questions',
    {
      method: 'PATCH',
      body: JSON.stringify({ questionIds, action }),
    },
  );
  if (!result.ok || result.count !== questionIds.length) throw new Error('Belum ada konfirmasi. Coba lagi.');
}

export function BankAssignment({
  questions,
  banks,
  bank,
  question,
  subject,
  onClose,
  onAdded,
  onCreated,
}: {
  questions: QuestionRow[];
  banks: CollectionRow[];
  bank?: CollectionRow;
  question?: Pick<QuestionRow, 'id' | 'subject' | 'stem' | 'collection_ids'>;
  subject?: string;
  onClose: () => void;
  onAdded: (b: CollectionRow, count: number) => void;
  onCreated: (b: CollectionRow) => void;
}) {
  const match = subject ?? question?.subject ?? bank?.subject ?? '';
  const same = (name: string) => subjectKey(name) === subjectKey(match);
  const [destination, setDestination] = React.useState(bank?.id ?? (banks.length ? '' : 'new'));
  const [name, setName] = React.useState('');
  const [newSubject, setNewSubject] = React.useState(match);
  const [filter, setFilter] = React.useState(
    bank && questions.some((q) => same(q.subject) && !q.collection_ids.includes(bank.id))
      ? subjectKey(bank.subject)
      : '',
  );
  const [query, setQuery] = React.useState('');
  const [selected, setSelected] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [created, setCreated] = React.useState(false);
  const [error, setError] = React.useState('');
  const [limit, setLimit] = React.useState(20);
  const target = banks.find((b) => b.id === destination);
  const existing = (id: string) => !!question?.collection_ids.includes(id);
  const available = questions.filter((q) => !q.collection_ids.includes(destination));
  const term = subjectKey(query);
  const shown = available.filter(
    (q) =>
      (!filter || subjectKey(q.subject) === filter) &&
      (!term || subjectKey([q.stem, q.topic, q.subject, ...q.tags].join(' ')).includes(term)),
  );
  const ids = question ? [question.id] : selected;
  const subjects = [...new Map(available.map((q) => [subjectKey(q.subject), q.subject])).entries()];
  const matches = banks.filter((b) => same(b.subject));
  const remaining = banks.filter((b) => !same(b.subject));
  function toggle(values: string[], add: boolean) {
    setSelected((old) =>
      add ? [...new Set([...old, ...values])] : old.filter((id) => !values.includes(id)),
    );
    setError('');
  }
  const shownIds = shown.map((q) => q.id);
  const checked = new Set(selected);
  const allSelected = shown.length > 0 && shownIds.every((id) => checked.has(id));
  const changeTarget = (id: string) => {
    setDestination(id);
    setSelected((prev) =>
      prev.filter((qid) => !questions.find((q) => q.id === qid)?.collection_ids.includes(id)),
    );
    setError('');
  };
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !ids.length || ids.length > 500 || existing(destination)) return;
    setBusy(true);
    setError('');
    try {
      let dest = target;
      if (destination === 'new') {
        const res = await apiRequest<{ collection: CollectionRow }>('/question-collections', {
          method: 'POST',
          body: JSON.stringify({ name: name.trim(), subject: newSubject.trim() }),
        });
        dest = { ...res.collection, question_count: 0 };
        if (!dest.id) throw new Error('Pembuatan bank belum dikonfirmasi.');
        onCreated(dest);
        setCreated(true);
        setDestination(dest.id);
      }
      if (!dest) throw new Error('Pilih bank tujuan.');
      await setBankMembership(dest.id, ids, 'add');
      onAdded(dest, ids.length);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Perubahan belum dikonfirmasi. Periksa koneksi dan coba lagi.',
      );
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) onClose();
      }}
    >
      <DialogContent
        title={bank ? 'Pilih soal' : 'Tambah ke bank'}
        hideClose={busy}
        className="bank-assignment max-w-[42rem] p-4 sm:p-6"
      >
        <form onSubmit={submit} className="space-y-4">
          <div className="bank-picker space-y-4">
            {question && (
              <div className="space-y-2">
                <MathText className="line-clamp-3 font-medium" text={question.stem} />
                <div className="flex flex-wrap gap-2">
                  {banks
                    .filter((b) => existing(b.id))
                    .map((b) => (
                      <Badge key={b.id}>
                        <Check aria-hidden />
                        {b.name}
                      </Badge>
                    ))}
                </div>
              </div>
            )}
            {bank ? (
              <p className="font-medium text-primary">{bank.name}</p>
            ) : (
              <div className="space-y-3">
                <SelectField
                  disabled={busy}
                  label="Bank tujuan"
                  value={destination}
                  onValueChange={changeTarget}
                >
                  <SelectItem value="">Pilih bank</SelectItem>
                  <SelectItem value="new">Buat bank baru</SelectItem>
                  {[matches, remaining].map(
                    (list, i) =>
                      list.length > 0 && (
                        <SelectGroup
                          key={i}
                          label={i ? (matches.length ? 'Bank lain' : 'Semua bank') : match}
                        >
                          {list.map((b) => (
                            <SelectItem value={b.id} key={b.id} disabled={existing(b.id)}>
                              {b.name}
                              {existing(b.id) ? ' (sudah ada)' : ''}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      ),
                  )}
                </SelectField>
                {destination === 'new' && (
                  <div className="grid sm:grid-cols-2 gap-3">
                    <Input
                      label="Nama bank"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      minLength={2}
                      maxLength={100}
                      disabled={busy}
                      required
                    />
                    <Input
                      label="Mata pelajaran"
                      value={newSubject}
                      onChange={(e) => setNewSubject(e.target.value)}
                      required
                      maxLength={80}
                      disabled={busy}
                    />
                  </div>
                )}
              </div>
            )}
            {!question && (
              <div className="space-y-3">
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <Input
                    type="search"
                    aria-label="Cari soal untuk bank"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.preventDefault();
                    }}
                    placeholder="Cari soal atau topik"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setLimit(20);
                    }}
                  />
                  {!subject &&
                    (subjects.length > 1 || (filter && !subjects.some(([key]) => key === filter))) && (
                      <SelectField
                        aria-label="Filter mata pelajaran"
                        value={filter}
                        onValueChange={(v) => {
                          setFilter(v);
                          setLimit(20);
                        }}
                      >
                        <SelectItem value="">Semua mapel</SelectItem>
                        {subjects.map(([key, label]) => (
                          <SelectItem key={key} value={key}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectField>
                    )}
                </div>
                {shown.length > 0 && (
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <Button
                      variant="ghost"
                      className="text-primary px-2"
                      disabled={busy || shown.length > 500}
                      onClick={() => toggle(shownIds, !allSelected)}
                    >
                      {allSelected ? 'Batalkan pilihan' : 'Pilih semua'} ({shown.length})
                    </Button>
                    <Badge>{ids.length} dipilih</Badge>
                  </div>
                )}
                <div className="relative max-h-[33dvh] overflow-y-auto divide-y divide-border px-1">
                  {shown.slice(0, limit).map((q) => (
                    <Label className="relative flex items-start gap-2 py-2 cursor-pointer" key={q.id}>
                      <Checkbox
                        checked={checked.has(q.id)}
                        onCheckedChange={(v) => toggle([q.id], v === true)}
                        disabled={busy}
                      />
                      <span className="min-w-0 py-1 space-y-1">
                        <MathText className="line-clamp-2 text-base" text={q.stem} />
                        <span className="flex flex-wrap gap-2 text-muted-foreground font-normal">
                          <span>{TYPE_LABELS[q.type]}</span>
                          {!subject && !filter && <Badge>{q.subject}</Badge>}
                        </span>
                      </span>
                    </Label>
                  ))}
                  {limit < shown.length && (
                    <Button variant="ghost" onClick={() => setLimit((n) => n + 20)}>
                      Tampilkan lebih banyak
                    </Button>
                  )}
                  {!shown.length && (
                    <div className="text-sm text-muted-foreground py-5 text-center">
                      {!questions.length
                        ? 'Belum ada soal yang bisa dipilih.'
                        : !available.length
                          ? 'Semua soal sudah ada di bank ini.'
                          : 'Tidak ada soal yang cocok.'}
                      {(query || filter) && (
                        <Button
                          variant="ghost"
                          onClick={() => {
                            setFilter('');
                            setQuery('');
                          }}
                        >
                          Hapus filter
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
            <p className="text-sm text-muted-foreground">
              Soal tetap memakai mapel asal. Jika diedit, semua bank terhubung ikut diperbarui.
            </p>
          </div>
          {(error || ids.length > 500) && (
            <p role="alert" className="text-sm text-destructive">
              {created && 'Bank baru sudah dibuat. '}
              {error || 'Pilih hingga 500 soal sekaligus.'}
            </p>
          )}
          <div className="bank-submit flex flex-wrap items-center justify-end gap-2">
            <Button variant="ghost" disabled={busy} onClick={onClose}>
              Batal
            </Button>
            <Button
              type="submit"
              disabled={
                !destination ||
                !ids.length ||
                ids.length > 500 ||
                existing(destination) ||
                (destination === 'new' && (name.trim().length < 2 || !newSubject.trim()))
              }
              pending={busy}
            >
              {destination === 'new'
                ? 'Buat bank dan tambahkan'
                : ids.length
                  ? 'Tambahkan ' + ids.length + ' soal'
                  : 'Tambahkan soal'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
