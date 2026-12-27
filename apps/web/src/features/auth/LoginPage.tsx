import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import * as React from 'react';
import { ArrowLeft, ChevronDown } from 'lucide-react';
import type { AuthUser } from '@karizmi/shared';
import { ApiError, apiRequest, setCsrfToken } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { Field, FieldLabel } from '@/components/ui/field';
import { SelectField, SelectItem } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

interface TenantOption {
  slug: string;
  name: string;
}

export function LoginPage({
  onLoggedIn,
  onBack,
}: {
  onLoggedIn: (user: AuthUser, matchedExamId?: string | null) => void;
  onBack: () => void;
}) {
  const [tenants, setTenants] = React.useState<TenantOption[]>([]);
  const [tenantSlug, setTenantSlug] = React.useState('');

  // Student form
  const [studentId, setStudentId] = React.useState('');
  const [pin, setPin] = React.useState('');
  const [roomCode, setRoomCode] = React.useState('');

  // Staff form
  const [staffMode, setStaffMode] = React.useState(false);
  const [staffId, setStaffId] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [totpCode, setTotpCode] = React.useState('');
  const [mfaNeeded, setMfaNeeded] = React.useState(false);

  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState('');

  const [tenantState, setTenantState] = React.useState<'loading' | 'ready' | 'failed'>('loading');
  const [retry, reload] = React.useReducer((n) => n + 1, 0);

  React.useEffect(() => {
    const controller = new AbortController();
    setTenantState('loading');
    apiRequest<{ tenants: TenantOption[] }>('/auth/tenants', { signal: controller.signal })
      .then(({ tenants }) => {
        if (controller.signal.aborted) return;
        setTenants(tenants);
        setTenantSlug(tenants[0]?.slug ?? '');
        setTenantState('ready');
      })
      .catch(() => {
        if (!controller.signal.aborted) setTenantState('failed');
      });
    return () => controller.abort();
  }, [retry]);

  const handleStudentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setPending(true);
    try {
      const res = await apiRequest<{ user: AuthUser; csrfToken: string; matchedExamId: string | null }>(
        '/auth/student-login',
        {
          method: 'POST',
          body: JSON.stringify({
            tenantSlug,
            identifier: studentId,
            pin,
            roomCode: roomCode.trim() || undefined,
          }),
        },
      );
      setCsrfToken(res.csrfToken);
      onLoggedIn(res.user, res.matchedExamId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk.');
    } finally {
      setPending(false);
    }
  };

  const handleStaffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setPending(true);
    try {
      const res = await apiRequest<{ user: AuthUser; csrfToken: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          tenantSlug,
          identifier: staffId,
          password,
          totpCode: totpCode.trim() || undefined,
        }),
      });
      setCsrfToken(res.csrfToken);
      onLoggedIn(res.user, null);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'MFA_REQUIRED') {
        setMfaNeeded(true);
      }
      setError(err instanceof Error ? err.message : 'Gagal masuk.');
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="login-page">
      <main id="main-content" className="mx-auto max-w-[26rem] w-full min-w-0">
        <div className="login-top">
          <span className="wordmark">
            <img src="/mark.svg" width="32" height="32" alt="" />
            Karizmi
          </span>
          <Button variant="ghost" onClick={onBack} className="px-2 text-muted-foreground">
            <ArrowLeft size={17} /> Beranda
          </Button>
        </div>
        <h1 className="text-3xl sm:text-4xl font-semibold">Masuk ke Karizmi</h1>
        <p className="text-sm mt-2 mb-7 text-muted-foreground">Gunakan akun dari sekolah atau kampus Anda.</p>
        <div className="space-y-5">
          {tenantState === 'failed' || (tenantState === 'ready' && !tenants.length) ? (
            <div role="alert" className="space-y-3 text-sm">
              <p>
                {tenantState === 'failed'
                  ? 'Daftar institusi gagal dimuat. Periksa koneksi Anda.'
                  : 'Belum ada institusi tersedia.'}
              </p>
              <Button variant="outline" onClick={reload}>
                Coba lagi
              </Button>
            </div>
          ) : (
            <SelectField
              label="Institusi"
              value={tenantSlug}
              onValueChange={(value) => {
                setTenantSlug(value);
                setMfaNeeded(false);
                setTotpCode('');
                setError('');
              }}
            >
              {tenantState === 'loading' ? (
                <SelectItem value="">Memuat institusi…</SelectItem>
              ) : (
                tenants.map((t) => (
                  <SelectItem key={t.slug} value={t.slug}>
                    {t.name}
                  </SelectItem>
                ))
              )}
            </SelectField>
          )}

          <Tabs
            defaultValue="student"
            onValueChange={(value) => {
              setStaffMode(value === 'staff');
              setError('');
            }}
          >
            <TabsList className="flex w-full">
              <TabsTrigger value="student" className="flex-1">
                Peserta
              </TabsTrigger>
              <TabsTrigger value="staff" className="flex-1">
                Guru & Staf
              </TabsTrigger>
            </TabsList>

            <TabsContent value="student" className="pt-6">
              <form onSubmit={handleStudentSubmit} className="space-y-4">
                <Input
                  label="Nomor peserta"
                  placeholder="2026001"
                  value={studentId}
                  onChange={(e) => setStudentId(e.target.value)}
                  autoComplete="username"
                  required
                />
                <Input
                  label="PIN"
                  type="password"
                  placeholder="Masukkan PIN"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  autoComplete="current-password"
                  required
                />
                <Input
                  label="Kode ruang (opsional)"
                  placeholder="MTK2026"
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                />
                {error ? (
                  <p
                    role="alert"
                    className="rounded-[12px] bg-error-surface px-4 py-3 text-sm text-error-foreground"
                  >
                    {error}
                  </p>
                ) : null}
                <Button
                  type="submit"
                  disabled={!tenantSlug || tenantState !== 'ready'}
                  pending={pending}
                  className="w-full mt-2"
                >
                  Masuk ujian
                </Button>
              </form>
            </TabsContent>

            <TabsContent value="staff" className="pt-6">
              <form onSubmit={handleStaffSubmit} className="space-y-4">
                <Input
                  label="ID atau email"
                  placeholder="ID staf atau email institusi"
                  value={staffId}
                  onChange={(e) => setStaffId(e.target.value)}
                  autoComplete="username"
                  required
                />
                <Input
                  label="Kata sandi"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
                {mfaNeeded ? (
                  <Field>
                    <FieldLabel htmlFor="auth-code">Kode autentikator (6 digit)</FieldLabel>
                    <InputOTP
                      id="auth-code"
                      autoComplete="one-time-code"
                      maxLength={6}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={totpCode}
                      onChange={setTotpCode}
                      required
                    >
                      <InputOTPGroup>
                        {Array.from({ length: 6 }, (_, index) => (
                          <InputOTPSlot key={index} index={index} />
                        ))}
                      </InputOTPGroup>
                    </InputOTP>
                  </Field>
                ) : null}
                {error ? (
                  <p
                    role="alert"
                    className="rounded-[12px] bg-error-surface px-4 py-3 text-sm text-error-foreground"
                  >
                    {error}
                  </p>
                ) : null}
                <Button
                  type="submit"
                  disabled={!tenantSlug || tenantState !== 'ready'}
                  pending={pending}
                  className="w-full mt-2"
                >
                  Masuk
                </Button>
              </form>
            </TabsContent>
          </Tabs>
        </div>

        {import.meta.env.DEV && (
          <div className="mt-5">
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  className="px-2 text-muted-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground group"
                >
                  Akun uji simulasi
                  <ChevronDown
                    size={16}
                    className="transition-transform duration-150 group-data-[state=open]:rotate-180"
                  />
                </Button>
              </PopoverTrigger>
              <PopoverContent side="top" align="start" className="w-[min(23rem,calc(100vw-2rem))] p-4">
                <p className="text-xs font-medium text-muted-foreground mb-2.5">
                  Akun uji simulasi (mode pengembangan)
                </p>
                <dl className="grid grid-cols-[4.75rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs tabular-nums">
                  <dt className="text-muted-foreground">Peserta</dt>
                  <dd>
                    <strong>2026001</strong> · PIN <strong>123456</strong> · Ruang <strong>MTK2026</strong> /{' '}
                    <strong>KUIS2026</strong>
                  </dd>
                  <dt className="text-muted-foreground">Guru</dt>
                  <dd>
                    <strong>guru1</strong> · Sandi <strong>Karizmi2026!</strong>
                  </dd>
                  <dt className="text-muted-foreground">Pengawas</dt>
                  <dd>
                    <strong>proktor1</strong> · Sandi <strong>Karizmi2026!</strong>
                  </dd>
                  <dt className="text-muted-foreground">Admin</dt>
                  <dd>
                    <strong>admin</strong> · Sandi <strong>Karizmi2026!</strong>
                  </dd>
                </dl>
              </PopoverContent>
            </Popover>
          </div>
        )}
      </main>
      <aside className="login-scene" aria-label="Sebelum masuk">
        <div className="login-message">
          <h2>
            Tenang saat ujian. <span>Fokus pada soal.</span>
          </h2>
          <p>
            {staffMode
              ? 'Susun soal, pantau ruang, dan rilis nilai saat Anda siap. Data terpisah per institusi dengan catatan ruang yang jelas.'
              : 'Jawaban dicatat di perangkat lalu dikonfirmasi server, dengan tanda terima di akhir. Sesi ini tidak mengaktifkan kamera atau mikrofon.'}
          </p>
        </div>
      </aside>
    </div>
  );
}
