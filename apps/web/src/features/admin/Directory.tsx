import { ClassOptions } from './ClassOptions';
import * as React from 'react';
import {
  ArrowLeft,
  ChevronRight,
  ChevronLeft,
  Ellipsis,
  GraduationCap,
  Plus,
  Upload,
  Users,
  School,
  ShieldCheck,
  Pencil,
  UserRoundCog,
  UserRoundPlus,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiRequest } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SelectField, SelectItem } from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { Empty, LoadError } from '@/components/ui/empty';
import { Item, ItemContent, ItemMedia, ItemTitle } from '@/components/ui/item';
import { DirectoryDialog, type Action } from './DirectoryDialog';
import { ImportDirectory } from './ImportDirectory';
import { roleNames, useSchoolData, type Classroom, type Person } from './directory-data';

const sections = [
  { id: 'classes', label: 'Kelas', icon: School },
  { id: 'students', label: 'Siswa', icon: GraduationCap },
  { id: 'staff', label: 'Staf', icon: Users },
] as const;
type Section = (typeof sections)[number]['id'];
const pageSize = 20;
async function loadDirectory() {
  const [{ classes }, { users }] = await Promise.all([
    apiRequest<{ classes: Classroom[] }>('/classes'),
    apiRequest<{ users: Person[] }>('/users'),
  ]);
  return { classes, users };
}
export function Directory({
  self,
  mfa,
  onSelfChange,
}: {
  self: string;
  mfa: boolean;
  onSelfChange: (name: string) => void;
}) {
  const { data, busy, error, refresh } = useSchoolData(loadDirectory);
  React.useEffect(() => {
    const me = data?.users.find((u) => u.id === self);
    if (me) onSelfChange(me.full_name);
  }, [data, self, onSelfChange]);
  const [section, setSection] = React.useState<Section>('classes');
  const [classId, setClass] = React.useState('');
  const [filter, setFilter] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [ids, setIds] = React.useState<string[]>([]);
  const [page, setPage] = React.useState(0);
  const [modal, setModal] = React.useState<Action | 'csv'>();
  const { classes = [], users = [] } = data ?? {};
  const selected = classes.find((c) => c.id === classId);
  const groups = section === 'classes' && !selected;
  const staff = section === 'staff';
  const search = query.trim().toLowerCase();
  const students = users.filter((u) => u.role === 'STUDENT');
  const counts = {
    classes: classes.length,
    students: students.length,
    staff: users.length - students.length,
  };
  const filteredClasses = classes.filter(
    (c) =>
      (!filter || c.academic_year === filter) &&
      [c.name, c.grade_level, c.academic_year].join(' ').toLowerCase().includes(search),
  );
  const filteredPeople = users.filter(
    (u) =>
      (selected
        ? u.role === 'STUDENT' && u.class_id === selected.id && u.active
        : staff
          ? u.role !== 'STUDENT'
          : u.role === 'STUDENT') &&
      (!filter || (staff ? u.role === filter : (u.class_id ?? 'none') === filter)) &&
      (u.full_name + ' ' + u.identifier).toLowerCase().includes(search),
  );
  const total = groups ? filteredClasses.length : filteredPeople.length;
  const start = Math.min(page, Math.max(0, Math.ceil(total / pageSize) - 1)) * pageSize;
  const people = filteredPeople.slice(start, start + pageSize);
  const selectable = people.filter((u) => u.active).map((u) => u.id);
  const all = selectable.length > 0 && selectable.every((id) => ids.includes(id));
  const ref = React.useRef<HTMLHeadingElement>(null);
  const returnTo = React.useRef({ page: 0, filter: '', query: '' });
  const list = React.useRef<HTMLElement>(null);
  function back() {
    setClass('');
    setIds([]);
    setPage(returnTo.current.page);
    setFilter(returnTo.current.filter);
    setQuery(returnTo.current.query);
    requestAnimationFrame(() => {
      list.current?.querySelector<HTMLButtonElement>('[data-group="' + classId + '"]')?.focus();
    });
  }
  function reset() {
    setPage(0);
    setIds([]);
  }
  function navigate(to: Section, group = '') {
    if (group && !classId) returnTo.current = { page, filter, query };
    setSection(to);
    setClass(group);
    setFilter('');
    setQuery('');
    reset();
    if (group)
      requestAnimationFrame(() => {
        ref.current?.focus({ preventScroll: true });
        list.current?.scrollIntoView({ block: 'nearest' });
      });
  }
  const close = () => setModal(undefined);
  const years = Array.from(new Set(classes.map((c) => c.academic_year)));
  const empty = !!query || !!filter;
  const noAccess = !!error || busy;
  if (!data)
    return error ? <LoadError retry={refresh}>{error}</LoadError> : <p role="status">Memuat direktori…</p>;
  return (
    <section ref={list} className="space-y-5 min-w-0 scroll-mt-20" aria-busy={busy}>
      {error && <LoadError retry={refresh}>{error} Daftar sebelumnya hanya dapat dibaca.</LoadError>}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        {selected ? (
          <div className="flex items-center gap-2 min-w-0">
            <Button variant="ghost" aria-label="Semua kelas" className="p-0" onClick={back}>
              <ArrowLeft size={19} />
            </Button>
            <h2 ref={ref} tabIndex={-1} className="text-xl font-semibold [overflow-wrap:anywhere]">
              {selected.name} <Badge>{selected.academic_year}</Badge>
            </h2>
            <Button
              variant="ghost"
              disabled={noAccess}
              className="p-0 shrink-0"
              aria-label="Edit kelas"
              onClick={() => setModal({ type: 'class' })}
            >
              <Pencil size={16} />
            </Button>
          </div>
        ) : (
          <>
            <h2 className="sr-only">{sections.find((s) => s.id === section)?.label}</h2>
            <div role="group" aria-label="Direktori" className="flex flex-wrap gap-1">
              {sections.map(({ id, label, icon: Icon }) => (
                <Button
                  key={id}
                  size="sm"
                  variant={section === id ? 'secondary' : 'ghost'}
                  className="px-2.5 sm:px-4"
                  aria-pressed={section === id}
                  onClick={() => navigate(id)}
                >
                  <Icon size={17} className="hidden sm:inline" />
                  {label}
                  <span className="text-xs tabular-nums">{counts[id]}</span>
                </Button>
              ))}
            </div>
          </>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            disabled={noAccess}
            className="px-3 sm:px-4"
            onClick={() => setModal('csv')}
          >
            <Upload size={16} />
            Impor CSV
          </Button>
          {selected ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button disabled={noAccess} className="px-4">
                  <Plus size={18} />
                  Tambah siswa
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => setModal({ type: 'enroll' })}>
                  Pilih siswa yang ada
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setModal({ type: 'new', role: 'STUDENT' })}>
                  Buat akun siswa
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Button
              className="px-4 sm:px-5"
              disabled={noAccess}
              onClick={() =>
                setModal(groups ? { type: 'class' } : { type: 'new', role: staff ? 'TEACHER' : 'STUDENT' })
              }
            >
              <Plus size={18} />
              {groups ? 'Tambah kelas' : staff ? 'Tambah staf' : 'Tambah siswa'}
            </Button>
          )}
        </div>
      </div>
      <div className="flex gap-3 flex-wrap">
        <div className="min-w-0 flex-[1_1_16rem]">
          <Input
            type="search"
            aria-label={groups ? 'Cari kelas' : 'Cari akun'}
            placeholder={groups ? 'Cari kelas atau tingkat' : 'Cari nama atau ID'}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              reset();
            }}
          />
        </div>
        {!selected && (
          <div className="min-w-0 flex-[1_1_12rem] sm:max-w-64">
            <SelectField
              aria-label={groups ? 'Tahun ajaran' : staff ? 'Peran' : 'Kelas'}
              value={filter}
              onValueChange={(v) => {
                setFilter(v);
                reset();
              }}
            >
              <SelectItem value="">
                {groups ? 'Semua tahun ajaran' : staff ? 'Semua peran' : 'Semua kelas'}
              </SelectItem>
              {groups ? (
                years.map((y) => (
                  <SelectItem key={y} value={y}>
                    {y}
                  </SelectItem>
                ))
              ) : staff ? (
                Object.entries(roleNames)
                  .filter(([k]) => k !== 'STUDENT' && users.some((u) => u.role === k))
                  .map(([k, label]) => (
                    <SelectItem key={k} value={k}>
                      {label}
                    </SelectItem>
                  ))
              ) : (
                <>
                  <SelectItem value="none">Tanpa kelas</SelectItem>
                  <ClassOptions classes={classes} />
                </>
              )}
            </SelectField>
          </div>
        )}
      </div>
      {!groups && !staff && !!selectable.length && (
        <div className="flex flex-wrap items-center gap-2 justify-between bg-background sticky top-16 lg:top-0 z-10 py-1">
          <Label className="flex items-center cursor-pointer text-sm">
            <Checkbox
              disabled={noAccess}
              checked={all}
              onCheckedChange={(v) => setIds(v ? selectable : [])}
            />
            {ids.length ? ids.length + ' siswa dipilih' : 'Pilih semua di halaman ini'}
          </Label>
          {ids.length > 0 && (
            <Button variant="secondary" disabled={noAccess} onClick={() => setModal({ type: 'assign', ids })}>
              <School size={16} />
              Atur kelas
            </Button>
          )}
        </div>
      )}
      {!total ? (
        <Empty
          art={empty ? false : 'accounts'}
          title={
            empty
              ? 'Tidak ada hasil'
              : groups
                ? 'Belum ada kelas'
                : staff
                  ? 'Belum ada staf'
                  : 'Belum ada siswa'
          }
          description={
            empty
              ? 'Coba nama lain atau hapus filter.'
              : groups
                ? 'Tambahkan kelas pertama atau impor daftar kelas sekolah.'
                : selected
                  ? 'Pilih akun siswa yang sudah ada atau buat akun baru.'
                  : undefined
          }
        >
          {empty && (
            <Button variant="outline" onClick={() => navigate(section, classId)}>
              Hapus filter
            </Button>
          )}
        </Empty>
      ) : (
        <ul className="divide-y divide-border [overflow-wrap:anywhere]">
          {groups
            ? filteredClasses.slice(start, start + pageSize).map((c) => (
                <li key={c.id}>
                  <Item asChild className="px-1 sm:px-3">
                    <Button variant="plain" data-group={c.id} onClick={() => navigate('classes', c.id)}>
                      <ItemMedia className="bg-secondary text-primary rounded-control size-11 max-sm:hidden">
                        <School size={20} />
                      </ItemMedia>
                      <ItemContent>
                        <ItemTitle>{c.name}</ItemTitle>
                        <span className="text-sm text-muted-foreground">{c.academic_year}</span>
                      </ItemContent>
                      <Badge className="max-w-[25%] max-sm:hidden">{c.grade_level}</Badge>
                      <Badge variant="plain" className="justify-end sm:w-28">
                        <Users />
                        {c.student_count} siswa
                      </Badge>
                      <ChevronRight size={17} className="shrink-0 text-muted-foreground" />
                    </Button>
                  </Item>
                </li>
              ))
            : people.map((u) => (
                <li key={u.id} className="flex gap-1 sm:gap-4 items-center py-3">
                  {!staff && (
                    <Checkbox
                      aria-label={'Pilih ' + u.full_name}
                      checked={ids.includes(u.id)}
                      disabled={noAccess || !u.active}
                      onCheckedChange={(v) =>
                        setIds((prev) => (v ? [...prev, u.id] : prev.filter((id) => id !== u.id)))
                      }
                    />
                  )}
                  <div className="min-w-0 flex-1 flex flex-wrap gap-x-4 gap-y-1 items-center">
                    <div className="flex-[1_1_13rem] min-w-0">
                      <p className="font-medium">{u.full_name}</p>
                      <p className="text-sm text-muted-foreground">{u.identifier}</p>
                    </div>
                    {!u.active && <Badge>Nonaktif</Badge>}
                    {staff ? (
                      <>
                        <Badge>{roleNames[u.role]}</Badge>
                        <Badge className="sm:w-36" variant="plain">
                          <ShieldCheck />
                          {(u.id === self ? mfa : u.mfa_enabled) ? 'MFA aktif' : 'MFA belum aktif'}
                        </Badge>
                      </>
                    ) : (
                      !selected && <Badge className="max-w-full">{u.class_name ?? 'Tanpa kelas'}</Badge>
                    )}
                  </div>
                  {u.role !== 'PLATFORM_ADMIN' && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          disabled={noAccess}
                          aria-label={'Kelola ' + u.full_name}
                          className="px-0"
                        >
                          <Ellipsis size={19} />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setModal({ type: 'edit', person: u })}>
                          <Pencil size={16} />
                          Edit akun
                        </DropdownMenuItem>
                        {!staff && u.active && (
                          <DropdownMenuItem onSelect={() => setModal({ type: 'assign', ids: [u.id] })}>
                            <UserRoundPlus size={16} />
                            Atur kelas
                          </DropdownMenuItem>
                        )}
                        {u.id !== self && (
                          <DropdownMenuItem onSelect={() => setModal({ type: 'status', person: u })}>
                            <UserRoundCog size={16} />
                            {u.active ? 'Nonaktifkan akun' : 'Aktifkan akun'}
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </li>
              ))}
        </ul>
      )}
      {total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <span role="status">
            {start + 1}–{Math.min(total, start + pageSize)} dari {total}{' '}
            {groups ? 'kelas' : staff ? 'staf' : 'siswa'}
          </span>
          {total > pageSize && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="px-0"
                aria-label="Sebelumnya"
                disabled={start === 0}
                onClick={() => {
                  setIds([]);
                  setPage(start / pageSize - 1);
                  list.current?.scrollIntoView({ block: 'start' });
                }}
              >
                <ChevronLeft size={17} />
              </Button>
              <Button
                variant="outline"
                className="px-0"
                aria-label="Berikutnya"
                disabled={start + pageSize >= total}
                onClick={() => {
                  setIds([]);
                  setPage(start / pageSize + 1);
                  list.current?.scrollIntoView({ block: 'start' });
                }}
              >
                <ChevronRight size={17} />
              </Button>
            </div>
          )}
        </div>
      )}
      {modal === 'csv' ? (
        <ImportDirectory
          initial={groups ? 'CLASS' : staff ? 'TEACHER' : 'STUDENT'}
          classes={classes}
          selected={selected?.id}
          onClose={close}
          onDone={(n, kind) => {
            toast.success(n + ' data berhasil diimpor.');
            close();
            if (!selected || kind !== 'STUDENT')
              navigate(kind === 'CLASS' ? 'classes' : kind === 'STUDENT' ? 'students' : 'staff');
            refresh();
          }}
        />
      ) : (
        modal && (
          <DirectoryDialog
            action={modal}
            users={users}
            classes={classes}
            selected={selected}
            close={close}
            done={(msg, role) => {
              toast.success(msg);
              close();
              setIds([]);
              if (role && !(selected && role === 'STUDENT'))
                navigate(role === 'STUDENT' ? 'students' : 'staff');
              if (modal.type === 'class' && !selected) navigate('classes');
              refresh();
            }}
          />
        )
      )}
    </section>
  );
}
