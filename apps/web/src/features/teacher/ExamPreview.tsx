import { ArrowUp, ArrowDown } from 'lucide-react';
import { deterministicShuffle, type AnswerPayload } from '@karizmi/shared';
import { Button } from '@/components/ui/button';
import { ChoiceGroup } from '@/components/ui/choice-group';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { MathText } from '@/components/ui/math-text';
import { SelectField, SelectItem } from '@/components/ui/select';
import { moveItem, type Snapshot } from './exam-revision';

export function ExamPreview({
  q,
  answer,
  change,
}: {
  q: Snapshot;
  answer: AnswerPayload;
  change: (a: AnswerPayload) => void;
}) {
  const pairs = q.config?.matchingPairs ?? [];
  const choices = deterministicShuffle([...new Set(pairs.map((p) => p.right))], q.id);
  const items = q.config?.orderingItems ?? [];
  const order =
    answer.orderedIds ??
    deterministicShuffle(
      items.map((i) => i.id),
      q.id,
    );
  const stem = <MathText text={q.stem} />;
  return (
    <div className="space-y-5">
      {q.image_url && (
        <img src={q.image_url} alt={q.image_alt ?? 'Gambar soal'} className="max-h-56 rounded-xl" />
      )}
      {q.options.length > 0 ? (
        <ChoiceGroup
          name={'preview-' + q.id}
          legend={stem}
          mode={q.type === 'MULTIPLE_SELECT' ? 'multiple' : 'single'}
          options={q.options}
          selectedIds={answer.selectedOptionIds ?? []}
          onChange={(selectedOptionIds) => change({ selectedOptionIds })}
        />
      ) : (
        <h3 className="text-xl leading-relaxed font-medium">{stem}</h3>
      )}
      {q.type === 'MATCHING' &&
        pairs.map((pair) => (
          <div key={pair.id} className="grid items-center gap-3 sm:grid-cols-2">
            <MathText text={pair.left} />
            <SelectField
              aria-label={'Pasangan untuk ' + pair.left}
              value={answer.matchingPairs?.[pair.id] ?? ''}
              onValueChange={(value) =>
                change({ matchingPairs: { ...answer.matchingPairs, [pair.id]: value } })
              }
            >
              <SelectItem value="">Pilih pasangan</SelectItem>
              {choices.map((c) => (
                <SelectItem key={c} value={c} textValue={c}>
                  <MathText text={c} />
                </SelectItem>
              ))}
            </SelectField>
          </div>
        ))}
      {q.type === 'ORDERING' &&
        order.map((id, i) => (
          <div key={id} className="session-order flex gap-2 items-center">
            <span className="text-muted-foreground">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <MathText text={items.find((o) => o.id === id)?.text ?? ''} />
            </div>
            {[-1, 1].map((delta) => (
              <Button
                key={delta}
                variant="outline"
                size="sm"
                className="px-0"
                aria-label={(delta < 0 ? 'Naikkan ' : 'Turunkan ') + (i + 1)}
                disabled={!order[i + delta]}
                onClick={() => change({ orderedIds: moveItem(order, i, delta) })}
              >
                {delta < 0 ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
              </Button>
            ))}
          </div>
        ))}
      {q.type === 'SHORT_ANSWER' && (
        <Input
          label="Jawaban singkat"
          value={answer.textAnswer ?? ''}
          onChange={(e) => change({ textAnswer: e.target.value })}
        />
      )}
      {q.type === 'ESSAY' && (
        <Textarea
          label="Jawaban"
          value={answer.textAnswer ?? ''}
          onChange={(e) => change({ textAnswer: e.target.value })}
        />
      )}
      <p className="text-sm text-muted-foreground">Jawaban pratinjau hanya ada di halaman ini.</p>
    </div>
  );
}
