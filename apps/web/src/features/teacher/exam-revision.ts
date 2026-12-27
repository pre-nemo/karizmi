import type { QuestionType, QuestionOption, QuestionConfig } from '@karizmi/shared';
import { serializeMath } from '../../lib/auto-math.ts';

export interface Snapshot {
  id: string;
  order_index: number;
  version: number;
  type: QuestionType;
  stem: string;
  image_url: string | null;
  image_alt: string | null;
  options: QuestionOption[];
  correct_option_ids: string[];
  accepted_answers: string[];
  config: QuestionConfig | null;
  points: number;
  is_bonus: boolean;
}

export function revisionOf(s: Snapshot) {
  return {
    ...s,
    source: s,
    pointsText: String(s.points),
    reason: '',
    note: '',
    reset: false,
    automatic: true,
    acceptedText: s.accepted_answers.join('\n'),
  };
}
export type Revision = ReturnType<typeof revisionOf>;

// Revisi kunci atau bobot saja tidak boleh mengubah notasi soal lama.
function format(text: string, original: string | undefined, automatic: boolean) {
  return text === original ? original : serializeMath(text.trim(), automatic);
}
export function revisionStem(d: Revision) {
  return format(d.stem, d.source.stem, d.automatic);
}
export function asQuestion(d: Revision): Snapshot {
  const source = d.source;
  const config = d.config ?? {};
  return {
    id: d.id,
    order_index: d.order_index,
    type: d.type,
    version: d.version,
    is_bonus: d.is_bonus,
    points: Number(d.pointsText),
    stem: revisionStem(d),
    image_url: d.image_url,
    image_alt: d.image_alt,
    options: d.options.map((o) => ({
      ...o,
      text: format(o.text, source.options.find((v) => v.id === o.id)?.text, d.automatic),
    })),
    correct_option_ids: d.correct_option_ids,
    // Kunci isian dicocokkan sebagai teks persis, termasuk koma desimal.
    accepted_answers: d.acceptedText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
    config: {
      ...config,
      matchingPairs: config.matchingPairs?.map((p) => {
        const before = source.config?.matchingPairs?.find((v) => v.id === p.id);
        return {
          ...p,
          left: format(p.left, before?.left, d.automatic),
          right: format(p.right, before?.right, d.automatic),
        };
      }),
      orderingItems: config.orderingItems?.map((p) => ({
        ...p,
        text: format(p.text, source.config?.orderingItems?.find((v) => v.id === p.id)?.text, d.automatic),
      })),
    },
  };
}

export function checkRevision(d: Revision) {
  const q = asQuestion(d);
  if (q.stem.length < 3 || q.stem.length > 8000) return 'Gunakan 3 sampai 8.000 karakter untuk pertanyaan.';
  if (!Number.isFinite(q.points) || q.points < 0.5 || q.points > 1000)
    return 'Isi bobot antara 0,5 dan 1.000 poin.';
  if (q.options.some((o) => !o.text || o.text.length > 2000))
    return 'Lengkapi pilihan jawaban dengan maksimal 2.000 karakter.';
  if (q.options.length && !q.is_bonus && !q.correct_option_ids.length) return 'Tandai kunci jawaban.';
  if (q.type === 'SHORT_ANSWER' && !q.is_bonus && !q.accepted_answers.length)
    return 'Isi minimal satu kunci jawaban.';
  if (q.accepted_answers.some((a) => a.length > 300)) return 'Setiap kunci isian maksimal 300 karakter.';
  const items = q.config?.orderingItems ?? [];
  const pairs = q.config?.matchingPairs ?? [];
  if (
    pairs.some((p) => !p.left || !p.right || p.left.length > 500 || p.right.length > 500) ||
    items.some((o) => !o.text || o.text.length > 500)
  )
    return 'Lengkapi tiap bagian dengan maksimal 500 karakter.';
  if (d.reason.trim().length < 3) return 'Tuliskan alasan revisi minimal 3 karakter.';
  return '';
}

export function revisionBody(d: Revision, q: Snapshot) {
  return {
    expectedVersion: q.version,
    stem: q.stem,
    points: q.points,
    isBonus: q.is_bonus,
    options: q.options.length ? q.options : undefined,
    correctOptionIds: q.options.length ? q.correct_option_ids : undefined,
    acceptedAnswers: q.type === 'SHORT_ANSWER' ? q.accepted_answers : undefined,
    matchingPairs: q.type === 'MATCHING' ? q.config?.matchingPairs : undefined,
    orderingItems: q.type === 'ORDERING' ? q.config?.orderingItems : undefined,
    reason: d.reason.trim(),
    changeNoteForStudents: d.note.trim(),
    resetStudentAnswers: d.reset,
  };
}

export function moveItem<T>(items: T[], index: number, delta: number) {
  const next = items.slice();
  const to = index + delta;
  if (to >= 0 && to < next.length) [next[index], next[to]] = [next[to], next[index]];
  return next;
}
