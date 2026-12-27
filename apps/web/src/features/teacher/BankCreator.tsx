import * as React from 'react';
import { ArrowLeft, Library, BookOpen, type LucideIcon } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { SelectField, SelectItem, SelectGroup } from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogAction,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog';
import { apiRequest } from '@/lib/api';
import type { CollectionRow } from './question-drafts';

export function SettingsSection({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children: React.ReactNode;
}) {
  const id = React.useId();
  return (
    <Card role="group" aria-labelledby={id}>
      <CardHeader>
        <CardTitle id={id} className="flex items-center gap-2.5">
          <Icon size={19} className="shrink-0 text-primary" aria-hidden />
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

export function BankCreator({
  subjects,
  initialSubject,
  onCreated,
  onBack,
}: {
  subjects: string[];
  initialSubject?: string;
  onCreated: (bank: CollectionRow) => void;
  onBack: () => void;
}) {
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const defaultChoice = initialSubject ? 's' + initialSubject : '';
  const [choice, setChoice] = React.useState(defaultChoice);
  const [custom, setCustom] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [discard, setDiscard] = React.useState(false);
  const adding = choice === 'new' || subjects.length === 0;
  const subject = adding ? custom.trim() : choice.slice(1);
  const dirty = !!(name || description || custom || choice !== defaultChoice);
  React.useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  React.useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (name.trim().length < 2 || !subject) {
      setError('Isi nama bank minimal dua karakter dan tentukan mata pelajaran.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const result = await apiRequest<{ collection: CollectionRow }>('/question-collections', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), subject, description: description.trim() }),
      });
      if (!result.collection?.id)
        throw new Error('Pembuatan bank belum dikonfirmasi. Periksa daftar bank sebelum mencoba kembali.');
      onCreated(result.collection);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Bank belum dapat dibuat.');
      setBusy(false);
    }
  }
  return (
    <form className="mx-auto max-w-[46rem] space-y-6 pb-8" onSubmit={submit}>
      <header className="space-y-1">
        <Button
          variant="ghost"
          className="-ml-2 px-2 text-muted-foreground"
          disabled={busy}
          onClick={() => (dirty ? setDiscard(true) : onBack())}
        >
          <ArrowLeft size={17} />
          {initialSubject ?? 'Bank soal'}
        </Button>
        <h1 className="text-3xl sm:text-4xl font-semibold">Buat bank soal</h1>
      </header>
      <fieldset className="space-y-5 min-w-0" disabled={busy}>
        <SettingsSection icon={Library} title="Identitas bank">
          <Input
            label="Nama bank"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            minLength={2}
            maxLength={100}
            placeholder="Contoh: Paket UAS Fisika XI"
          />
          <Textarea
            label="Deskripsi (opsional)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={400}
            className="min-h-24"
          />
        </SettingsSection>
        <SettingsSection icon={BookOpen} title="Mata pelajaran">
          {!!subjects.length && (
            <SelectField aria-label="Pilih mata pelajaran" value={choice} onValueChange={setChoice}>
              <SelectItem value="">Pilih mata pelajaran</SelectItem>
              <SelectItem value="new">Tambah mata pelajaran baru</SelectItem>
              <SelectGroup label="Tersedia">
                {subjects.map((name) => (
                  <SelectItem key={name} value={'s' + name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectField>
          )}
          {adding && (
            <Input
              label="Nama mata pelajaran"
              placeholder="Contoh: Fisika"
              value={custom}
              required
              maxLength={80}
              onChange={(e) => setCustom(e.target.value)}
            />
          )}
        </SettingsSection>
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end">
        <Button type="submit" pending={busy}>
          Simpan bank
        </Button>
      </div>
      <AlertDialog open={discard} onOpenChange={setDiscard}>
        <AlertDialogContent
          title="Batalkan pembuatan bank?"
          description="Nama, deskripsi, dan pilihan mata pelajaran belum disimpan."
        >
          <div className="flex flex-wrap gap-2 justify-end">
            <AlertDialogCancel>Lanjut mengisi</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={onBack}>
              Buang draf
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
