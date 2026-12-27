import { Dialog, DialogTrigger, DialogContent } from '@/components/ui/dialog';
import * as React from 'react';
import { Users } from 'lucide-react';
import { toast } from 'sonner';
import type { EligibilityMode } from '@karizmi/shared';
import { apiRequest } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { LoadError, Empty } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SelectField, SelectItem } from '@/components/ui/select';

interface Student {
  id: string;
  full_name: string;
  identifier: string;
  class_name: string | null;
  class_id: string | null;
}
interface Roster {
  exam: { eligibility_mode: EligibilityMode; class_ids: string[]; class_id: string | null };
  selectedUserIds: string[];
  students: Student[];
}
type Selection = { mode: EligibilityMode; classes: string[]; students: string[] };
const modes = { ALL_STUDENTS: 'Semua siswa', CLASS: 'Kelas tertentu', SELECTED: 'Siswa tertentu' } as const;

export function ExamParticipants({
  id,
  classes,
  active,
  onDirty,
  onBusy,
  onSaved,
}: {
  id: string;
  classes: { id: string; name: string }[];
  active: boolean;
  onDirty: (b: boolean) => void;
  onBusy: (b: boolean) => void;
  onSaved: () => void;
}) {
  const [pool, setPool] = React.useState<Student[]>([]);
  const [base, setBase] = React.useState<Selection>();
  const [draft, setDraft] = React.useState<Selection>();
  const [search, setSearch] = React.useState('');
  const [group, setGroup] = React.useState('');
  const [failed, setFailed] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');
  const endpoint = '/exams/' + id + '/participants';
  React.useEffect(() => {
    if (!active || base || failed) return;
    let stale = false;
    apiRequest<Roster>(endpoint)
      .then(({ exam, students, selectedUserIds }) => {
        if (stale) return;
        const initial = {
          mode: exam.eligibility_mode,
          classes: exam.class_ids?.length ? exam.class_ids : exam.class_id ? [exam.class_id] : [],
          students: selectedUserIds,
        };
        setPool(students);
        setBase(initial);
        setDraft(initial);
      })
      .catch(() => {
        if (!stale) setFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [active, base, endpoint, failed]);
  const perClass = draft?.mode === 'CLASS';
  const all = draft?.mode === 'ALL_STUDENTS';
  const ids = perClass ? (draft?.classes ?? []) : (draft?.students ?? []);
  const chosen = new Set(ids);
  const previous = perClass ? base?.classes : base?.students;
  const dirty =
    !!draft &&
    !!base &&
    (draft.mode !== base.mode ||
      (!all && (chosen.size !== previous?.length || !previous?.every((id) => chosen.has(id)))));
  React.useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  if (!active) return null;
  if (failed) return <LoadError retry={() => setFailed(false)}>Daftar peserta belum dapat dimuat.</LoadError>;
  if (!draft || !base) return <p role="status">Memuat peserta…</p>;
  const counts = new Map<string, number>();
  for (const s of pool) if (s.class_id) counts.set(s.class_id, (counts.get(s.class_id) ?? 0) + 1);
  const rows = perClass
    ? classes.map((c) => ({ id: c.id, name: c.name, hint: (counts.get(c.id) ?? 0) + ' siswa', group: null }))
    : pool
        .filter((s) => !group || s.class_id === group)
        .map((s) => ({
          id: s.id,
          name: s.full_name,
          hint: s.identifier,
          group: s.class_name,
        }));
  const shown = rows.filter((r) =>
    [r.name, r.hint, r.group].join(' ').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );
  const selected = shown.filter((r) => chosen.has(r.id)).length;
  const allowed = pool.filter(
    (s) => all || (perClass ? !!s.class_id && chosen.has(s.class_id) : chosen.has(s.id)),
  ).length;
  function toggle(values: string[], check: boolean) {
    const next = new Set(ids);
    for (const id of values) {
      if (check) next.add(id);
      else next.delete(id);
    }
    setDraft((old) => old && { ...old, [perClass ? 'classes' : 'students']: [...next] });
    setError('');
  }
  async function save() {
    if (!draft || saving) return;
    setSaving(true);
    onBusy(true);
    setError('');
    const next = {
      mode: draft.mode,
      classes: perClass ? ids : [],
      students: draft.mode === 'SELECTED' ? ids : [],
    };
    try {
      await apiRequest(endpoint, {
        method: 'PUT',
        body: JSON.stringify({
          eligibilityMode: next.mode,
          classIds: next.classes,
          participantUserIds: next.students,
        }),
      });
      setDraft(next);
      setBase(next);
      onSaved();
      toast.success('Peserta ujian diperbarui.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Peserta belum tersimpan. Coba lagi.');
    } finally {
      setSaving(false);
      onBusy(false);
    }
  }
  return (
    <div className="exam-roster editor-layout">
      <aside className="session-access">
        <div className="draft-rail">
          <h2 className="text-xl font-semibold">Akses ujian</h2>
          <SelectField
            aria-label="Akses ujian"
            disabled={saving}
            value={draft.mode}
            onValueChange={(mode) => {
              setDraft({ ...draft, mode: mode as EligibilityMode });
              setSearch('');
              setGroup('');
              setError('');
            }}
          >
            {Object.entries(modes).map(([key, name]) => (
              <SelectItem value={key} key={key}>
                {name}
              </SelectItem>
            ))}
          </SelectField>
          <Badge variant="secondary">
            <Users aria-hidden />
            {allowed} dari {pool.length} siswa aktif
          </Badge>
          {error && (
            <p role="alert" className="text-sm text-error-foreground">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={!dirty || saving || (!all && !ids.length)} pending={saving} onClick={save}>
              Simpan peserta
            </Button>
            {dirty && (
              <Button
                variant="ghost"
                disabled={saving}
                onClick={() => {
                  setDraft(base);
                  setError('');
                }}
              >
                Batal
              </Button>
            )}
          </div>
          <RoomProctors key={id} examId={id} />
        </div>
      </aside>
      <div className="editor-body">
        <h2 className="text-[1.8rem] font-semibold">{perClass ? 'Daftar kelas' : 'Daftar siswa'}</h2>
        <div className="flex flex-wrap gap-2">
          <div className="flex-1 min-w-36">
            <Input
              type="search"
              aria-label="Cari peserta"
              placeholder={perClass ? 'Cari kelas' : 'Cari nama atau nomor siswa'}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {!perClass && (
            <SelectField aria-label="Filter kelas" value={group} onValueChange={setGroup}>
              <SelectItem value="">Semua kelas</SelectItem>
              {classes.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectField>
          )}
        </div>
        {!shown.length ? (
          <Empty art={false} title={search || group ? 'Tidak ada hasil' : 'Daftar masih kosong'}>
            {(search || group) && (
              <Button
                variant="outline"
                onClick={() => {
                  setGroup('');
                  setSearch('');
                }}
              >
                Hapus filter
              </Button>
            )}
          </Empty>
        ) : (
          <>
            {!all && (
              <Label className="roster-row bg-muted rounded-xl">
                <Checkbox
                  disabled={saving}
                  checked={selected === shown.length ? true : selected ? 'indeterminate' : false}
                  onCheckedChange={(v) =>
                    toggle(
                      shown.map((r) => r.id),
                      v === true,
                    )
                  }
                />
                Pilih semua yang tampil ({shown.length})
              </Label>
            )}
            <div className="divide-y divide-border">
              {shown.map((row) => {
                const content = (
                  <>
                    <span className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="grow basis-40">{row.name}</span>
                      <span className="font-normal text-muted-foreground">{row.hint}</span>
                      {row.group && <Badge>{row.group}</Badge>}
                    </span>
                  </>
                );
                return all ? (
                  <div key={row.id} className="roster-row text-sm">
                    {content}
                  </div>
                ) : (
                  <Label key={row.id} className="roster-row">
                    <Checkbox
                      disabled={saving}
                      checked={chosen.has(row.id)}
                      onCheckedChange={(v) => toggle([row.id], v === true)}
                    />
                    {content}
                  </Label>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

type Proctor = { id: string; full_name: string; assigned: boolean };
function RoomProctors({ examId }: { examId: string }) {
  const [open, setOpen] = React.useState(false);
  const [choices, setChoices] = React.useState<Proctor[]>();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [retry, setRetry] = React.useState(0);
  const endpoint = '/exams/' + examId + '/proctors';
  React.useEffect(() => {
    if (!open) return;
    let gone = false;
    setChoices(undefined);
    setError('');
    setSearch('');
    void apiRequest<{ proctors: Proctor[] }>(endpoint)
      .then(({ proctors }) => {
        if (!gone) setChoices(proctors);
      })
      .catch(() => {
        if (!gone) setError('Daftar pengawas belum dapat dimuat.');
      });
    return () => {
      gone = true;
    };
  }, [endpoint, open, retry]);
  const selected = choices?.filter((p) => p.assigned).map((p) => p.id) ?? [];
  async function save() {
    setError('');
    setBusy(true);
    try {
      await apiRequest(endpoint, { method: 'PUT', body: JSON.stringify({ userIds: selected }) });
      setOpen(false);
      toast.success('Akses pengawas diperbarui.');
    } catch {
      setError('Akses belum diperbarui. Periksa koneksi lalu coba lagi.');
    } finally {
      setBusy(false);
    }
  }
  const visible = choices?.filter((p) => p.full_name.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!busy) setOpen(v);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="secondary" className="min-h-12">
          Atur pengawas
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Pengawas ruang"
        description="Hanya pengawas yang dipilih yang dapat memantau ruang ini. Jika pilihan dilepas, aksesnya berakhir saat disimpan."
      >
        {error && (
          <p role="alert" className="my-3 text-sm text-error-foreground">
            {error}
          </p>
        )}
        {!choices ? (
          error ? (
            <Button variant="secondary" onClick={() => setRetry((n) => n + 1)}>
              Coba lagi
            </Button>
          ) : (
            <p role="status">Memuat pengawas…</p>
          )
        ) : choices.length === 0 ? (
          <p className="text-sm">Belum ada pengawas aktif. Hubungi admin sekolah untuk menambahkan akun.</p>
        ) : (
          <div className="space-y-4">
            {choices.length > 6 && (
              <Input
                type="search"
                aria-label="Cari pengawas"
                placeholder="Cari pengawas"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            )}
            <div className="max-h-[42dvh] overflow-y-auto p-1">
              {visible?.length === 0 && <p role="status">Nama tidak ditemukan.</p>}
              {visible?.map((p) => (
                <Label key={p.id} className="flex min-h-12 items-center gap-3 py-2">
                  <Checkbox
                    disabled={busy}
                    checked={p.assigned}
                    onCheckedChange={(checked) =>
                      setChoices(
                        choices.map((row) =>
                          row.id === p.id ? { ...row, assigned: checked === true } : row,
                        ),
                      )
                    }
                  />
                  <span className="min-w-0 break-words">{p.full_name}</span>
                </Label>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span role="status" className="text-sm text-muted-foreground">
                {selected.length} dari {choices.length} dipilih
              </span>
              <Button pending={busy} disabled={busy} onClick={save} className="min-h-12">
                Simpan pengawas
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
