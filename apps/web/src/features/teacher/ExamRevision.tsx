import { ArrowDown, ArrowUp, Check, ChevronDown, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { MathField } from '@/components/ui/math-field';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { moveItem, type Revision } from './exam-revision';
import './question-editor.css';

type Props = {
  draft: Revision;
  update: (patch: Partial<Revision>) => void;
  dirty: boolean;
  busy: boolean;
  onSave: () => void;
  onDiscard: () => void;
};

export function ExamRevision({ draft: d, update, dirty, busy, onSave, onDiscard }: Props) {
  const pairs = d.config?.matchingPairs ?? [];
  const items = d.config?.orderingItems ?? [];
  const multiple = d.type === 'MULTIPLE_SELECT';
  const math = { automatic: d.automatic, disabled: busy };
  const keyToggle = (id: string) =>
    update({
      correct_option_ids: multiple
        ? d.correct_option_ids.includes(id)
          ? d.correct_option_ids.filter((k) => k !== id)
          : [...d.correct_option_ids, id]
        : [id],
    });
  return (
    <div className="space-y-8">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <h3 className="font-semibold">Pertanyaan</h3>
          <Label className="flex min-h-11 items-center gap-2 text-muted-foreground">
            Rumus otomatis
            <Switch
              checked={d.automatic}
              disabled={busy}
              onCheckedChange={(automatic) => update({ automatic })}
              aria-label="Rumus otomatis"
            />
          </Label>
        </div>
        {d.image_url && (
          <img className="max-h-52 mb-3 rounded-xl" src={d.image_url} alt={d.image_alt ?? 'Gambar soal'} />
        )}
        <MathField
          {...math}
          aria-label="Pertanyaan"
          placeholder="Tulis pertanyaan, misalnya berapa nilai akar dari 49?"
          value={d.stem}
          multiline
          onValueChange={(stem) => update({ stem })}
        />
      </div>
      {d.options.length > 0 && (
        <div className="space-y-4">
          <div>
            <h3 className="font-semibold">Pilihan jawaban</h3>
            <p className="text-sm text-muted-foreground">
              {multiple ? 'Tandai semua jawaban yang benar.' : 'Pilih huruf untuk menetapkan kunci.'}
            </p>
          </div>
          {d.options.map((opt, i) => {
            const chosen = d.correct_option_ids.includes(opt.id);
            return (
              <div key={opt.id} className="session-option flex items-start gap-3">
                <Button
                  disabled={busy}
                  className="mt-0.5 w-11 shrink-0 relative"
                  variant={chosen ? 'primary' : 'outline'}
                  size="sm"
                  aria-label={'Kunci ' + opt.label}
                  aria-pressed={chosen}
                  onClick={() => keyToggle(opt.id)}
                >
                  {opt.label}
                  {chosen && <Check size={12} className="absolute right-1 top-1" aria-hidden />}
                </Button>
                <div className="min-w-0 flex-1">
                  <MathField
                    {...math}
                    aria-label={'Pilihan ' + opt.label}
                    value={opt.text}
                    onValueChange={(text) =>
                      update({ options: d.options.map((o, j) => (j === i ? { ...o, text } : o)) })
                    }
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
      {d.type === 'SHORT_ANSWER' && (
        <div className="space-y-1">
          <Textarea
            label="Jawaban yang diterima"
            value={d.acceptedText}
            disabled={busy}
            rows={3}
            onChange={(e) => update({ acceptedText: e.target.value })}
          />
          <p className="text-sm text-muted-foreground">
            Satu jawaban per baris. Kunci dicocokkan sebagai teks
            {d.config?.caseSensitive ? ' dengan huruf besar dan kecil yang sama' : ''}.
          </p>
        </div>
      )}
      {pairs.length > 0 && (
        <div className="space-y-3">
          <h3 className="font-semibold">Pasangan yang benar</h3>
          {pairs.map((pair, i) => (
            <div className="grid gap-2 sm:grid-cols-2" key={pair.id}>
              {(['left', 'right'] as const).map((side) => (
                <MathField
                  key={side}
                  {...math}
                  label={(side === 'left' ? 'Pernyataan ' : 'Pasangan ') + (i + 1)}
                  value={pair[side]}
                  onValueChange={(text) =>
                    update({
                      config: {
                        ...d.config,
                        matchingPairs: pairs.map((p, j) => (j === i ? { ...p, [side]: text } : p)),
                      },
                    })
                  }
                />
              ))}
            </div>
          ))}
        </div>
      )}
      {items.length > 0 && (
        <div className="space-y-3">
          <h3 className="font-semibold">Urutan yang benar</h3>
          {items.map((item, i) => (
            <div className="session-order flex gap-1 items-center" key={item.id}>
              <div className="min-w-0 flex-1">
                <MathField
                  {...math}
                  aria-label={'Urutan ' + (i + 1)}
                  value={item.text}
                  onValueChange={(text) =>
                    update({
                      config: {
                        ...d.config,
                        orderingItems: items.map((o, j) => (j === i ? { ...o, text } : o)),
                      },
                    })
                  }
                />
              </div>
              {[-1, 1].map((delta) => (
                <Button
                  key={delta}
                  disabled={busy || !items[i + delta]}
                  variant="ghost"
                  className="p-0"
                  aria-label={(delta < 0 ? 'Naikkan ' : 'Turunkan ') + (i + 1)}
                  onClick={() =>
                    update({ config: { ...d.config, orderingItems: moveItem(items, i, delta) } })
                  }
                >
                  {delta < 0 ? <ArrowUp size={17} /> : <ArrowDown size={17} />}
                </Button>
              ))}
            </div>
          ))}
        </div>
      )}
      <Card className="p-5 sm:p-6 gap-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <Input
            label="Poin soal"
            type="number"
            min={0.5}
            max={1000}
            step="any"
            value={d.pointsText}
            disabled={busy}
            onChange={(e) => update({ pointsText: e.target.value })}
            className="max-w-32"
          />
          <Label className="flex gap-2 items-center min-h-12">
            <Switch
              aria-label="Jadikan soal bonus"
              disabled={busy}
              checked={d.is_bonus}
              onCheckedChange={(is_bonus) => update({ is_bonus })}
            />
            Jadikan soal bonus
          </Label>
        </div>
        {d.is_bonus && <p className="text-sm">Semua peserta mendapat poin penuh untuk soal ini.</p>}
        <Textarea
          label="Alasan revisi"
          required
          disabled={busy}
          maxLength={400}
          rows={2}
          value={d.reason}
          placeholder="Misalnya, memperbaiki angka di soal"
          onChange={(e) => update({ reason: e.target.value })}
        />
        <Collapsible defaultOpen={!!d.note || d.reset}>
          <CollapsibleTrigger asChild>
            <Button
              variant="plain"
              className="flex items-center gap-2 text-sm font-medium text-primary group"
            >
              Pesan dan jawaban siswa <ChevronDown className="group-data-[state=open]:rotate-180" size={16} />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-3 pt-2">
            <Input
              disabled={busy}
              label="Pesan untuk siswa (opsional)"
              maxLength={240}
              value={d.note}
              onChange={(e) => update({ note: e.target.value })}
            />
            <div className="flex gap-3 items-start justify-between">
              <div>
                <p className="font-medium text-sm">Kosongkan jawaban soal ini</p>
                <p className="text-sm text-muted-foreground">
                  Berlaku untuk siswa yang masih mengerjakan, dijeda, atau terkunci. Jawaban lama mereka akan
                  dihapus.
                </p>
              </div>
              <Switch
                aria-label="Kosongkan jawaban soal ini"
                disabled={busy}
                checked={d.reset}
                onCheckedChange={(reset) => update({ reset })}
              />
            </div>
          </CollapsibleContent>
        </Collapsible>
      </Card>
      <div className="exam-save gap-2 flex-wrap">
        <Button className="session-save-mobile" pending={busy} disabled={!dirty || busy} onClick={onSave}>
          Simpan revisi
        </Button>
        {dirty && (
          <Button variant="ghost" disabled={busy} onClick={onDiscard}>
            <Undo2 size={16} />
            Batalkan perubahan
          </Button>
        )}
      </div>
    </div>
  );
}
