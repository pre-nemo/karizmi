import { ClassOptions } from './ClassOptions';
import * as React from 'react';
import type { UserRole } from '@karizmi/shared';
import { apiRequest } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SelectField, SelectItem } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { className, failure, roleNames, type Classroom, type Person } from './directory-data';

export type Action =
  | { type: 'class' }
  | { type: 'new'; role: UserRole }
  | { type: 'edit'; person: Person }
  | { type: 'status'; person: Person }
  | { type: 'assign'; ids: string[] }
  | { type: 'enroll' };
const actions = {
  class: 'Tambah kelas',
  new: 'Tambah akun',
  edit: 'Edit akun',
  assign: 'Atur kelas',
  enroll: 'Tambahkan siswa',
  status: 'Status akun',
};

export function DirectoryDialog({
  action,
  classes,
  users,
  selected,
  close,
  done,
}: {
  action: Action;
  classes: Classroom[];
  users: Person[];
  selected?: Classroom;
  close: () => void;
  done: (message: string, role?: UserRole) => void;
}) {
  const person = 'person' in action ? action.person : undefined;
  const [role, setRole] = React.useState<UserRole>(
    action.type === 'new' ? action.role : (person?.role ?? 'STUDENT'),
  );
  const [minor, setMinor] = React.useState(person?.is_minor ?? true);
  const [target, setTarget] = React.useState(action.type === 'assign' ? 'choose' : (selected?.id ?? ''));
  const [ids, setIds] = React.useState(action.type === 'assign' ? action.ids : ([] as string[]));
  const [query, setQuery] = React.useState('');
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState('');
  const status = action.type === 'status';
  const assigning = action.type === 'assign' || action.type === 'enroll';
  const creating = action.type === 'new';
  const dest = classes.find((c) => c.id === target);
  const student = role === 'STUDENT';
  const candidates = users.filter(
    (u) =>
      u.role === 'STUDENT' &&
      u.active &&
      u.class_id !== selected?.id &&
      (u.full_name + ' ' + u.identifier + ' ' + (u.class_name ?? ''))
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const changes = users.filter((u) => ids.includes(u.id) && (u.class_id ?? '') !== target);
  const moving = changes.filter((u) => u.class_id).length;
  const title =
    action.type === 'class' && selected
      ? 'Edit kelas'
      : status
        ? person?.active
          ? 'Nonaktifkan akun'
          : 'Aktifkan akun'
        : actions[action.type];
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const data = new FormData(e.currentTarget);
    const value = (k: string) => String(data.get(k) ?? '').trim();
    setError('');
    setPending(true);
    try {
      if (action.type === 'class') {
        await apiRequest(selected ? '/classes/' + selected.id : '/classes', {
          method: selected ? 'PATCH' : 'POST',
          body: JSON.stringify({
            name: value('name'),
            gradeLevel: value('grade'),
            academicYear: value('year'),
          }),
        });
        done(selected ? 'Kelas diperbarui.' : 'Kelas ditambahkan.');
      } else if (assigning) {
        if (!changes.length || target === 'choose') return;
        const res = await apiRequest<{ changed: number }>('/users/assign-class', {
          method: 'POST',
          body: JSON.stringify({ userIds: changes.map((u) => u.id), classId: target || null }),
        });
        done(res.changed + ' penempatan siswa diperbarui.');
      } else if (status && person) {
        await apiRequest('/users/' + person.id, {
          method: 'PATCH',
          body: JSON.stringify({ active: !person.active }),
        });
        done(person.active ? 'Akun dinonaktifkan.' : 'Akun diaktifkan.');
      } else {
        const fields = {
          fullName: value('name'),
          email: value('email') || null,
          isMinor: student ? minor : undefined,
        };
        await apiRequest(creating ? '/users' : '/users/' + person?.id, {
          method: creating ? 'POST' : 'PATCH',
          body: JSON.stringify(
            creating
              ? {
                  ...fields,
                  identifier: value('identifier'),
                  password: data.get('password'),
                  role,
                  classId: student ? target || null : null,
                }
              : fields,
          ),
        });
        done(creating ? 'Akun ditambahkan.' : 'Akun diperbarui.', creating ? role : undefined);
      }
    } catch (err) {
      setError(failure(err));
    } finally {
      setPending(false);
    }
  }
  const selector = (
    <SelectField label={assigning ? 'Kelas tujuan' : 'Kelas'} value={target} onValueChange={setTarget}>
      {assigning && (
        <SelectItem value="choose" disabled>
          Pilih kelas
        </SelectItem>
      )}
      <SelectItem value="">Tanpa kelas</SelectItem>
      <ClassOptions classes={classes} />
    </SelectField>
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogContent title={title} hideClose={pending} className="max-w-lg">
        <form onSubmit={submit} className="space-y-5">
          <fieldset disabled={pending} className="min-w-0 space-y-4">
            {action.type === 'class' ? (
              <>
                <Input
                  label="Nama kelas"
                  name="name"
                  defaultValue={selected?.name}
                  placeholder="XI IPA 1"
                  maxLength={80}
                  required
                />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Input
                    label="Tingkat"
                    name="grade"
                    defaultValue={selected?.grade_level}
                    placeholder="XI"
                    maxLength={40}
                    required
                  />
                  <Input
                    label="Tahun ajaran"
                    name="year"
                    defaultValue={selected?.academic_year}
                    placeholder="2026/2027"
                    required
                    minLength={4}
                    maxLength={20}
                  />
                </div>
              </>
            ) : assigning ? (
              <>
                {action.type === 'enroll' ? (
                  <>
                    <h3 className="font-semibold [overflow-wrap:anywhere]">
                      {selected && className(selected)}
                    </h3>
                    <Input
                      label="Cari siswa aktif"
                      type="search"
                      placeholder="Nama, ID atau kelas"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                    <div className="max-h-64 py-1 overflow-y-auto divide-y divide-border [scrollbar-gutter:stable] scroll-py-2">
                      {candidates.map((u) => (
                        <Label
                          className="flex w-full items-center gap-1 cursor-pointer py-1 px-1.5"
                          key={u.id}
                        >
                          <Checkbox
                            checked={ids.includes(u.id)}
                            disabled={ids.length >= 200 && !ids.includes(u.id)}
                            onCheckedChange={(val) =>
                              setIds((prev) => (val ? [...prev, u.id] : prev.filter((id) => id !== u.id)))
                            }
                          />
                          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                            {u.full_name}
                            <span className="block text-sm text-muted-foreground">{u.identifier}</span>
                          </span>
                          <Badge className="max-w-[40%] [overflow-wrap:anywhere]">
                            {u.class_name ?? 'Tanpa kelas'}
                          </Badge>
                        </Label>
                      ))}
                      {!candidates.length && (
                        <p className="text-sm text-muted-foreground">
                          Tidak ada siswa yang dapat ditambahkan.
                        </p>
                      )}
                    </div>
                  </>
                ) : (
                  selector
                )}
                <div
                  className="rounded-control bg-muted p-4 text-sm space-y-1 [overflow-wrap:anywhere]"
                  role="status"
                >
                  <p className="font-semibold">{ids.length} siswa dipilih</p>
                  {ids.length === 1 && <p>{users.find((u) => u.id === ids[0])?.full_name}</p>}
                  {target !== 'choose' && ids.length > 0 && (
                    <p>
                      {changes.length === 0
                        ? 'Semua siswa sudah di kelas ini.'
                        : dest
                          ? changes.length + ' siswa akan masuk ke ' + className(dest) + '.'
                          : 'Siswa akan dikeluarkan dari kelas tanpa menghapus akun.'}
                    </p>
                  )}
                  {target !== 'choose' && moving > 0 && (
                    <p>
                      Jadwal berbasis kelas dapat berubah untuk {moving} siswa yang keluar dari kelas lama.
                    </p>
                  )}
                </div>
              </>
            ) : status ? (
              <>
                <p className="font-semibold [overflow-wrap:anywhere]">{person?.full_name}</p>
                <p className="text-sm text-muted-foreground">
                  {person?.active
                    ? 'Semua sesi akun ini akan berakhir dan akses masuk ditutup. Riwayat ujian tetap ada.'
                    : 'Pemilik akun dapat masuk kembali.'}
                </p>
              </>
            ) : (
              <>
                {creating ? (
                  <SelectField label="Peran" value={role} onValueChange={(v) => setRole(v as UserRole)}>
                    {Object.entries(roleNames)
                      .filter(([key]) => key !== 'PLATFORM_ADMIN')
                      .map(([key, name]) => (
                        <SelectItem key={key} value={key}>
                          {name}
                        </SelectItem>
                      ))}
                  </SelectField>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Badge>{roleNames[role]}</Badge>
                    <Badge className="[overflow-wrap:anywhere]">{person?.identifier}</Badge>
                  </div>
                )}
                {creating && role === 'INSTITUTION_ADMIN' && (
                  <p className="text-sm text-muted-foreground">
                    Admin dapat mengelola akun dan mengubah pengamanan seluruh sekolah.
                  </p>
                )}
                <Input
                  label="Nama lengkap"
                  name="name"
                  defaultValue={person?.full_name}
                  minLength={2}
                  maxLength={120}
                  required
                />
                {creating && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Input label="ID masuk" name="identifier" maxLength={80} autoComplete="off" required />
                    <Input
                      key={role}
                      type="password"
                      label={student ? 'PIN' : 'Kata sandi'}
                      name="password"
                      placeholder="Min. 6 karakter"
                      minLength={6}
                      maxLength={student ? 64 : 128}
                      autoComplete="new-password"
                      required
                    />
                  </div>
                )}
                {student && creating && selector}
                <Input
                  label="Email (opsional)"
                  name="email"
                  type="email"
                  defaultValue={person?.email ?? ''}
                  maxLength={160}
                />
                {student && (
                  <Label className="flex items-center">
                    <Checkbox checked={minor} onCheckedChange={(v) => setMinor(v === true)} />
                    Siswa berusia di bawah 18 tahun
                  </Label>
                )}
              </>
            )}
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={pending} onClick={close}>
              Batal
            </Button>
            <Button
              type="submit"
              size="lg"
              variant={status && person?.active ? 'destructive' : 'primary'}
              disabled={assigning && (target === 'choose' || !changes.length)}
              pending={pending}
            >
              {status
                ? title
                : assigning
                  ? 'Simpan penempatan'
                  : action.type === 'edit' || (action.type === 'class' && selected)
                    ? 'Simpan perubahan'
                    : title}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
