import { ClassOptions } from './ClassOptions';
import * as React from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { SelectField, SelectItem } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { apiRequest } from '@/lib/api';
import { failure, type Classroom } from './directory-data';

const formats = {
  CLASS: { label: 'Kelas', header: 'name,grade_level,academic_year' },
  STUDENT: { label: 'Siswa', header: 'identifier,full_name,pin,class,academic_year,is_minor,email' },
  TEACHER: { label: 'Guru', header: 'identifier,full_name,password,email' },
  PROCTOR: { label: 'Pengawas', header: 'identifier,full_name,password,email' },
};
type Kind = keyof typeof formats;
interface Preview {
  validCount: number;
  errors: Array<{ row: number; message: string }>;
  sample: Array<{
    name?: string;
    gradeLevel?: string;
    academicYear?: string;
    fullName?: string;
    identifier?: string;
    className?: string;
  }>;
}
export function ImportDirectory({
  initial,
  classes,
  selected,
  onClose,
  onDone,
}: {
  initial: Kind;
  classes: Classroom[];
  selected?: string;
  onClose: () => void;
  onDone: (count: number, kind: Kind) => void;
}) {
  const [kind, setKind] = React.useState(initial);
  const [target, setTarget] = React.useState(selected ?? '');
  const [paste, setPaste] = React.useState(false);
  const [csv, setCsv] = React.useState('');
  const [file, setFile] = React.useState<File>();
  const [preview, setPreview] = React.useState<Preview>();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const format = formats[kind];
  function invalidate() {
    setError('');
    setPreview(undefined);
  }
  async function run(commit: boolean) {
    if (busy || (paste ? !csv : !file)) return;
    if ((paste ? new Blob([csv]).size : (file?.size ?? 0)) > 500000) {
      setError('Berkas melebihi 500 KB. Bagi data menjadi beberapa berkas.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await apiRequest<(Preview & { preview: true }) | { preview: false; inserted: number }>(
        kind === 'CLASS' ? '/classes/import-csv' : '/users/import-csv',
        {
          method: 'POST',
          body: JSON.stringify({
            csvText: paste ? csv : await file?.text(),
            commit,
            role: kind === 'CLASS' ? undefined : kind,
            classId: kind === 'STUDENT' ? target || null : null,
          }),
        },
      );
      if (res.preview) {
        setPreview(res);
      } else if (res.preview === false && Number.isInteger(res.inserted)) onDone(res.inserted, kind);
      else setError('Hasil impor belum terkonfirmasi. Periksa direktori sebelum mencoba lagi.');
    } catch (err) {
      setError(failure(err));
      setPreview(undefined);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent title="Impor CSV" className="max-w-xl" hideClose={busy}>
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!preview?.errors.length) void run(Boolean(preview));
          }}
        >
          <SelectField
            label="Jenis data"
            value={kind}
            disabled={busy}
            onValueChange={(v) => {
              setKind(v as Kind);
              setFile(undefined);
              setCsv('');
              invalidate();
            }}
          >
            {Object.entries(formats).map(([k, f]) => (
              <SelectItem key={k} value={k}>
                {f.label}
              </SelectItem>
            ))}
          </SelectField>
          {kind === 'STUDENT' && (
            <SelectField
              label="Penempatan siswa"
              disabled={busy}
              value={target}
              onValueChange={(v) => {
                setTarget(v);
                invalidate();
              }}
            >
              <SelectItem value="">Ikuti kolom kelas di CSV</SelectItem>
              <ClassOptions classes={classes} />
            </SelectField>
          )}
          <div className="space-y-3 rounded-panel bg-muted p-4">
            <div className="flex items-center flex-wrap justify-between gap-2">
              <Badge variant="plain">
                <FileSpreadsheet />
                Maks. 200 baris
              </Badge>
              <Button variant="outline" size="sm" asChild>
                <a
                  download={'karizmi-' + kind.toLowerCase() + '.csv'}
                  href={'data:text/csv;charset=utf-8,' + encodeURIComponent(format.header + '\r\n')}
                >
                  <Download size={16} />
                  Unduh templat
                </a>
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">
              {kind === 'CLASS'
                ? 'Isi nama kelas, tingkat dan tahun ajaran.'
                : kind === 'STUDENT'
                  ? 'Isi ID, nama dan PIN unik minimal 6 karakter. Kolom kelas boleh kosong. Isi is_minor dengan false untuk siswa dewasa.'
                  : 'Isi ID, nama dan kata sandi unik minimal 6 karakter. Email opsional.'}
            </p>
            {paste && preview ? (
              <Button variant="outline" disabled={busy} onClick={invalidate}>
                Edit teks CSV
              </Button>
            ) : paste ? (
              <Textarea
                label="Isi CSV"
                required
                rows={4}
                disabled={busy}
                value={csv}
                placeholder={format.header}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  setCsv(e.target.value);
                  invalidate();
                }}
              />
            ) : (
              <Label className="relative flex min-h-12 items-center justify-center text-primary bg-card border border-border rounded-control py-2 px-4 cursor-pointer [overflow-wrap:anywhere]">
                {file?.name || 'Pilih berkas CSV'}
                <Input
                  key={kind}
                  type="file"
                  aria-label="Berkas CSV"
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:opacity-0"
                  accept=".csv,text/csv"
                  disabled={busy}
                  required
                  onChange={(e) => {
                    setFile(e.target.files?.[0]);
                    invalidate();
                  }}
                />
              </Label>
            )}
            <Button
              variant="ghost"
              className="w-full px-1 text-primary"
              disabled={busy}
              onClick={() => {
                setPaste(!paste);
                setFile(undefined);
                setCsv('');
                invalidate();
              }}
            >
              {paste ? 'Pilih berkas' : 'Tempel teks CSV'}
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {preview && (
            <section className="space-y-3" aria-label="Pratinjau impor">
              <h3 role="status" className="font-semibold">
                {preview.validCount} dari {preview.validCount + preview.errors.length} baris valid
              </h3>
              {preview.errors.length > 0 ? (
                <>
                  <p className="text-sm text-destructive">Perbaiki baris berikut lalu periksa ulang.</p>
                  <ul tabIndex={0} className="max-h-48 overflow-y-auto px-1 space-y-2 text-sm">
                    {preview.errors.map((e) => (
                      <li key={e.row}>
                        <strong>Baris {e.row}</strong> {e.message}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">
                    Menampilkan {preview.sample.length} baris pertama
                  </p>
                  <ul tabIndex={0} className="max-h-48 overflow-y-auto divide-y divide-border text-sm">
                    {preview.sample.map((r, i) => (
                      <li key={i} className="flex flex-wrap gap-2 items-center py-2 [overflow-wrap:anywhere]">
                        {r.fullName ?? r.name}
                        <Badge>{r.identifier ?? r.gradeLevel}</Badge>
                        {(r.academicYear || kind === 'STUDENT') && (
                          <Badge>{r.academicYear ?? r.className ?? 'Tanpa kelas'}</Badge>
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={onClose}>
              Batal
            </Button>
            <Button
              type="submit"
              pending={busy}
              disabled={(paste ? !csv.trim() : !file) || !!preview?.errors.length}
            >
              {preview ? 'Impor ' + preview.validCount + ' ' + format.label.toLowerCase() : 'Periksa berkas'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
