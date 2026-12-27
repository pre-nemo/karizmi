import * as React from 'react';
import {
  Building2,
  ShieldCheck,
  MonitorCheck,
  KeyRound,
  ChevronDown,
  ChartNoAxesColumn,
  ChevronRight,
  BookOpenCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  getPresetWebGuardPolicy,
  PROFILE_LABELS_ID,
  SECURITY_PROFILES,
  VIOLATION_LABELS_ID,
  type AuthUser,
  type SecurityProfile,
  type ViolationType,
  type WebGuardPolicy,
} from '@karizmi/shared';
import { apiRequest } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@/components/ui/collapsible';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SelectField, SelectItem } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { LoadError } from '@/components/ui/empty';
import { failure, useSchoolData } from './directory-data';

interface Settings {
  name: string;
  timezone: string;
  default_locale: string;
  retention_days: number;
  default_security_profile: SecurityProfile;
  default_web_guard_policy: WebGuardPolicy;
  proctor_can_unlock: boolean;
  max_proctor_unlocks: number;
}
interface Integrity {
  totals: {
    total_violations: number;
    total_locks: number;
    dismissed_false_positives: number;
    total_exemptions: number;
  };
  byType: Array<{ violation_type: ViolationType; is_exemption: boolean; total: number; dismissed: number }>;
}
const panels = {
  exam: { name: 'Ujian baru', icon: BookOpenCheck },
  browser: { name: 'Kontrol browser', icon: MonitorCheck },
  unlock: { name: 'Izin pengawas', icon: KeyRound },
  school: { name: 'Profil sekolah', icon: Building2 },
};
const guards = {
  requireFullscreen: 'Minta layar penuh',
  blockClipboard: 'Batasi salin dan tempel',
  blockContextMenu: 'Batasi menu klik kanan',
  enableWatermark: 'Tampilkan tanda air',
  detectSplitScreen: 'Perubahan ukuran jendela',
  detectMultiMonitor: 'Indikasi layar tambahan',
  detectDevtools: 'Indikasi alat pengembang',
  detectDomTampering: 'Perubahan struktur halaman',
};
type Panel = keyof typeof panels;
const loadSettings = async () => {
  const r = await apiRequest<{ tenant: Settings }>('/tenant/settings');
  if (!r.tenant) throw new Error();
  return r.tenant;
};
const loadSummary = () => apiRequest<Integrity>('/admin/integrity-summary');
function Summary() {
  const { data, error, refresh } = useSchoolData(loadSummary);
  if (error) return <LoadError retry={refresh}>{error}</LoadError>;
  if (!data) return <p role="status">Memuat ringkasan…</p>;
  const t = data.totals;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Badge>{t.total_violations} sinyal</Badge>
        <Badge>{t.total_locks} penguncian</Badge>
        <Badge>{t.dismissed_false_positives} sinyal dibatalkan</Badge>
        <Badge>{t.total_exemptions} pengecualian</Badge>
      </div>
      <ul className="divide-y divide-border">
        {data.byType.map((row) => (
          <li key={row.violation_type + row.is_exemption} className="flex gap-2 flex-wrap py-2 text-sm">
            <span className="flex-1">{VIOLATION_LABELS_ID[row.violation_type] ?? row.violation_type}</span>
            <Badge>
              {row.total} {row.is_exemption ? 'pengecualian' : 'kejadian'}
            </Badge>
            {row.dismissed > 0 && <Badge>{row.dismissed} dibatalkan</Badge>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SchoolSecurity({
  user,
  onMfa,
  onName,
}: {
  user: AuthUser;
  onMfa: () => void;
  onName: (name: string) => void;
}) {
  const { data, error, refresh, setData } = useSchoolData(loadSettings);
  const [edit, setEdit] = React.useState<Panel>();
  const [expanded, setExpanded] = React.useState(false);
  const active = data?.proctor_can_unlock && data.max_proctor_unlocks > 0;
  const practice = data?.default_security_profile === 'WEB_PRACTICE';
  const details = {
    school: data?.name,
    exam: data && PROFILE_LABELS_ID[data.default_security_profile],
    browser: practice
      ? 'Dinonaktifkan untuk latihan'
      : data &&
        Object.keys(guards).filter((k) => data.default_web_guard_policy[k as keyof typeof guards]).length +
          ' dari 8 kontrol aktif',
    unlock: active
      ? 'Buka kunci hingga ' + data?.max_proctor_unlocks + ' kali per sesi'
      : 'Hanya guru dan admin yang dapat membuka kunci',
  };
  return (
    <section className="space-y-7">
      <Card className="bg-[#edf4ff]">
        <CardContent className="flex flex-wrap items-center gap-4">
          <ShieldCheck className="text-primary shrink-0 hidden sm:block" size={30} strokeWidth={1.65} />
          <div className="min-w-0 flex-[1_1_15rem] space-y-1">
            <CardTitle>Verifikasi dua langkah</CardTitle>
            <CardDescription className="[overflow-wrap:anywhere]">{user.fullName}</CardDescription>
          </div>
          <div className="flex gap-3 items-center flex-wrap">
            <Badge variant="plain">{user.mfaEnabled ? 'MFA aktif' : 'MFA belum aktif'}</Badge>
            <Button variant={user.mfaEnabled ? 'outline' : 'primary'} onClick={onMfa}>
              {user.mfaEnabled ? 'Lihat detail' : 'Aktifkan MFA'}
            </Button>
          </div>
        </CardContent>
      </Card>
      <div className="space-y-4">
        <h2 className="text-xl font-semibold">Pengaturan CBT</h2>
        {error ? (
          <LoadError retry={refresh}>{error}</LoadError>
        ) : !data ? (
          <p role="status">Memuat pengaturan…</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {(Object.keys(panels) as Panel[]).map((key) => {
              const { icon: Icon, name } = panels[key];
              return (
                <Card key={key} className="relative py-0 sm:py-0">
                  <CardHeader className="p-0 sm:p-0 gap-0 h-full">
                    <CardTitle className="h-full text-base">
                      <Button
                        variant="plain"
                        className="rounded-panel flex items-center w-full h-full py-5 px-4 sm:p-6 gap-3 sm:gap-4 text-left krz-hover-muted"
                        onClick={() => setEdit(key)}
                      >
                        <Icon size={22} strokeWidth={1.8} className="text-primary shrink-0" />
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                          {name}
                          <span className="block mt-1 font-normal text-sm text-muted-foreground">
                            {details[key]}
                          </span>
                        </span>
                        <ChevronRight className="shrink-0 text-muted-foreground" size={18} />
                      </Button>
                    </CardTitle>
                  </CardHeader>
                </Card>
              );
            })}
          </div>
        )}
      </div>
      <Collapsible open={expanded} onOpenChange={setExpanded}>
        <CollapsibleTrigger asChild>
          <Button variant="ghost" className="group px-1">
            <ChartNoAxesColumn size={18} />
            Ringkasan kejadian
            <ChevronDown
              className="group-data-[state=open]:rotate-180 transition-transform duration-150"
              size={16}
            />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-3">{expanded && <Summary />}</CollapsibleContent>
      </Collapsible>
      {edit && data && (
        <SettingsDialog
          initial={data}
          panel={edit}
          close={() => setEdit(undefined)}
          save={(next) => {
            setData(next);
            onName(next.name);
            setEdit(undefined);
            toast.success('Pengaturan disimpan.');
          }}
        />
      )}
    </section>
  );
}

function Toggle({ name, checked, change }: { name: string; checked: boolean; change: (v: boolean) => void }) {
  const id = React.useId();
  return (
    <Label
      htmlFor={id}
      className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 items-center leading-normal cursor-pointer"
    >
      {name}
      <Switch id={id} checked={checked} onCheckedChange={change} />
    </Label>
  );
}

function SettingsDialog({
  panel,
  initial,
  close,
  save,
}: {
  panel: Panel;
  initial: Settings;
  close: () => void;
  save: (s: Settings) => void;
}) {
  const [profile, setProfile] = React.useState(initial.default_security_profile);
  const [policy, setPolicy] = React.useState(initial.default_web_guard_policy);
  const [locale, setLocale] = React.useState(initial.default_locale);
  const [unlock, setUnlock] = React.useState(initial.proctor_can_unlock && initial.max_proctor_unlocks > 0);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState('');
  const practice = profile === 'WEB_PRACTICE';
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const fields = new FormData(e.currentTarget);
    const settings =
      panel === 'school'
        ? {
            name: String(fields.get('name')).trim(),
            retentionDays: Number(fields.get('days')),
            defaultLocale: locale,
          }
        : panel === 'unlock'
          ? {
              proctorCanUnlock: unlock,
              maxProctorUnlocks: unlock ? Number(fields.get('limit')) : initial.max_proctor_unlocks,
            }
          : panel === 'exam'
            ? {
                defaultSecurityProfile: profile,
                defaultWebGuardPolicy: practice
                  ? getPresetWebGuardPolicy(profile)
                  : {
                      ...(profile === initial.default_security_profile
                        ? { pauseTimerOnLock: policy.pauseTimerOnLock }
                        : policy),
                      idleGraceSeconds: Number(fields.get('grace')),
                    },
              }
            : {
                defaultWebGuardPolicy: Object.fromEntries(
                  Object.keys(guards).map((key) => [key, policy[key as keyof typeof guards]]),
                ),
              };
    setPending(true);
    setError('');
    try {
      const res = await apiRequest<{ tenant: Settings }>('/tenant/settings', {
        method: 'PATCH',
        body: JSON.stringify(settings),
      });
      save(res.tenant);
    } catch (err) {
      setError(failure(err));
    } finally {
      setPending(false);
    }
  }
  const toggles = (start: number, end: number) =>
    Object.entries(guards)
      .slice(start, end)
      .map(([k, name]) => (
        <Toggle
          key={k}
          name={name}
          checked={policy[k as keyof typeof guards]}
          change={(v) => setPolicy({ ...policy, [k]: v })}
        />
      ));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogContent title={panels[panel].name} className="max-w-lg" hideClose={pending}>
        <form onSubmit={submit} className="space-y-5">
          <fieldset disabled={pending} className="space-y-4 min-w-0">
            {panel === 'school' ? (
              <>
                <Input
                  label="Nama sekolah"
                  name="name"
                  required
                  minLength={2}
                  maxLength={120}
                  defaultValue={initial.name}
                />
                <SelectField label="Bahasa bawaan" value={locale} onValueChange={setLocale}>
                  <SelectItem value="id">Bahasa Indonesia</SelectItem>
                  <SelectItem value="en">English</SelectItem>
                </SelectField>
                <Input
                  label="Kebijakan retensi (hari)"
                  name="days"
                  type="number"
                  min={30}
                  max={3650}
                  required
                  defaultValue={initial.retention_days}
                />
                <p className="text-sm text-muted-foreground">
                  30–3.650 hari. Perubahan ini mencatat kebijakan sekolah tanpa langsung menghapus data.
                </p>
                <Badge>Zona waktu {initial.timezone}</Badge>
              </>
            ) : panel === 'unlock' ? (
              <>
                <Toggle name="Izinkan pengawas membuka kunci" checked={unlock} change={setUnlock} />
                {unlock && (
                  <Input
                    label="Batas per sesi siswa"
                    name="limit"
                    type="number"
                    min={1}
                    max={20}
                    required
                    defaultValue={initial.max_proctor_unlocks || 1}
                  />
                )}
                <p className="text-sm text-muted-foreground">
                  Berlaku juga untuk ujian yang sedang berlangsung.{' '}
                  {unlock
                    ? 'Setelah batas tercapai, guru atau admin perlu meninjau sesi.'
                    : 'Pembukaan kunci ditangani guru atau admin.'}
                </p>
              </>
            ) : panel === 'exam' ? (
              <>
                <p className="text-sm text-muted-foreground">
                  Guru dapat menyesuaikan pengaturan ini saat membuat ujian. Ujian yang sudah dibuat tidak
                  berubah.
                </p>
                <SelectField
                  label="Profil bawaan"
                  value={profile}
                  onValueChange={(v) => {
                    const next = v as SecurityProfile;
                    setProfile(next);
                    setPolicy(
                      next === initial.default_security_profile
                        ? initial.default_web_guard_policy
                        : getPresetWebGuardPolicy(next),
                    );
                  }}
                >
                  {SECURITY_PROFILES.map((v) => (
                    <SelectItem key={v} value={v}>
                      {PROFILE_LABELS_ID[v]}
                    </SelectItem>
                  ))}
                </SelectField>
                {!practice && (
                  <>
                    <Input
                      key={profile}
                      label="Toleransi tidak aktif (detik)"
                      name="grace"
                      type="number"
                      min={15}
                      max={300}
                      required
                      defaultValue={policy.idleGraceSeconds}
                    />
                    <Toggle
                      name="Kembalikan waktu saat kunci dibuka"
                      checked={policy.pauseTimerOnLock}
                      change={(v) => setPolicy({ ...policy, pauseTimerOnLock: v })}
                    />
                  </>
                )}
                {profile !== initial.default_security_profile && (
                  <p className="text-sm text-muted-foreground">
                    Mengganti profil juga mengatur ulang kontrol browser ke bawaan profil.
                  </p>
                )}
              </>
            ) : practice ? (
              <p>
                Kontrol browser tidak digunakan dalam latihan. Untuk mengaktifkannya, ubah profil di
                pengaturan ujian baru.
              </p>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  Berlaku untuk ujian baru di browser. Layar penuh tidak mengunci perangkat.
                </p>
                <div className="rounded-control bg-muted p-4">{toggles(0, 4)}</div>
                <Collapsible className="rounded-control bg-muted px-4 py-2">
                  <CollapsibleTrigger asChild>
                    <Button
                      variant="plain"
                      className="group flex w-full items-center justify-between gap-3 text-left font-semibold"
                    >
                      Sinyal untuk ditinjau
                      <ChevronDown
                        className="shrink-0 group-data-[state=open]:rotate-180 transition-transform duration-150"
                        size={16}
                      />
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="pb-2">
                    <p className="text-sm text-muted-foreground mb-2">
                      Dukungan berbeda di tiap browser. Sinyal dapat keliru dan perlu diperiksa pengawas.
                    </p>
                    {toggles(4, 8)}
                  </CollapsibleContent>
                </Collapsible>
              </>
            )}
          </fieldset>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2 justify-end">
            <Button variant="outline" disabled={pending} onClick={close}>
              {panel === 'browser' && practice ? 'Tutup' : 'Batal'}
            </Button>
            {!(panel === 'browser' && practice) && (
              <Button type="submit" pending={pending}>
                Simpan perubahan
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
