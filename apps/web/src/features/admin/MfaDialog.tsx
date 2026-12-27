import * as React from 'react';
import { Copy, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { Label } from '@/components/ui/label';
import { apiRequest } from '@/lib/api';
import { failure } from './directory-data';

export function MfaDialog({
  enabled,
  onEnabled,
  close,
}: {
  enabled: boolean;
  onEnabled: () => void;
  close: () => void;
}) {
  const [secret, setSecret] = React.useState('');
  const [code, setCode] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (!secret) {
        const res = await apiRequest<{ secret: string }>('/auth/mfa/setup', { method: 'POST' });
        setSecret(res.secret);
      } else {
        const res = await apiRequest<{ mfaEnabled: boolean }>('/auth/mfa/verify', {
          method: 'POST',
          body: JSON.stringify({ code }),
        });
        if (res.mfaEnabled) {
          onEnabled();
          close();
          toast.success('MFA aktif untuk akun Anda.');
        }
      }
    } catch (err) {
      setError(failure(err));
      setCode('');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <DialogContent title={enabled ? 'MFA aktif' : 'Verifikasi dua langkah'} hideClose={busy}>
        {enabled ? (
          <div className="flex gap-3">
            <ShieldCheck className="shrink-0 text-primary" />
            <p>Setiap kali masuk, gunakan kode dari aplikasi autentikator setelah mengisi kata sandi.</p>
          </div>
        ) : (
          <form className="space-y-5" onSubmit={submit}>
            {!secret ? (
              <div className="space-y-3 text-sm leading-relaxed">
                <p>
                  Siapkan aplikasi autentikator di perangkat pribadi Anda. Aplikasi ini akan membuat kode
                  untuk setiap kali Anda masuk.
                </p>
                <p className="text-muted-foreground">
                  Setelah aktivasi, sesi Anda di perangkat lain akan berakhir.
                </p>
              </div>
            ) : (
              <>
                <div className="space-y-3 text-sm">
                  <p>
                    Tambahkan akun Karizmi di aplikasi autentikator. Masukkan kunci ini dan pilih kode
                    berbasis waktu.
                  </p>
                  <div className="flex gap-2 rounded-control bg-muted p-3 items-center">
                    <code className="min-w-0 break-all select-all">{secret}</code>
                    <Button
                      variant="ghost"
                      className="p-0"
                      aria-label="Salin kunci"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(secret);
                          toast.success('Kunci disalin.');
                        } catch {
                          setError('Pilih teks kunci dan salin secara manual.');
                        }
                      }}
                    >
                      <Copy size={17} />
                    </Button>
                  </div>
                  <p className="text-muted-foreground">
                    Rahasiakan kunci ini. Kunci hanya ditampilkan saat aktivasi.
                  </p>
                </div>
                <div className="space-y-3">
                  <Label htmlFor="mfa-code">Kode 6 digit dari autentikator</Label>
                  <InputOTP
                    id="mfa-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    pattern="[0-9]*"
                    value={code}
                    onChange={setCode}
                    disabled={busy}
                  >
                    <InputOTPGroup>
                      {Array.from({ length: 6 }, (_, i) => (
                        <InputOTPSlot key={i} index={i} />
                      ))}
                    </InputOTPGroup>
                  </InputOTP>
                </div>
              </>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" disabled={busy} onClick={close}>
                Batal
              </Button>
              <Button type="submit" disabled={!!secret && code.length !== 6} pending={busy}>
                {secret ? 'Aktifkan MFA' : 'Siapkan autentikator'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
