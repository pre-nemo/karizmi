import type {
  QuestionType,
  DifficultyLevel,
  MatchingPair,
  OrderingItem,
  QuestionOption,
} from '@karizmi/shared';
import { serializeMath } from '@/lib/auto-math';
export interface CollectionRow {
  description?: string;
  id: string;
  name: string;
  subject: string;
  question_count: number;
}

export interface QuestionRow {
  id: string;
  subject: string;
  topic: string;
  type: QuestionType;
  stem: string;
  image_url: string | null;
  image_alt: string | null;
  options: QuestionOption[];
  correct_option_ids: string[];
  accepted_answers: string[];
  config: {
    matchingPairs?: MatchingPair[];
    orderingItems?: OrderingItem[];
    caseSensitive?: boolean;
  } | null;
  points: number;
  rubric: string;
  difficulty: DifficultyLevel;
  collection_id: string | null;
  collection_name: string | null;
  collection_ids: string[];
  collection_names?: string[];
  tags: string[];
  explanation?: string;
}

export const TYPE_LABELS: Record<QuestionType, string> = {
  MULTIPLE_CHOICE: 'Pilihan ganda',
  MULTIPLE_SELECT: 'PG kompleks',
  TRUE_FALSE: 'Benar / Salah',
  SHORT_ANSWER: 'Isian singkat',
  MATCHING: 'Menjodohkan',
  ORDERING: 'Mengurutkan',
  ESSAY: 'Uraian',
};

export const OPTION_LETTERS = 'ABCDEFGHIJ';
let draftSequence = 0;
export function draftKey() {
  return String(++draftSequence);
}
export function makeDraft(bank?: Pick<CollectionRow, 'id' | 'subject'>, q?: QuestionRow) {
  const options =
    q?.options?.length && q.type !== 'TRUE_FALSE'
      ? q.options.map(({ id, text }) => ({ id, text }))
      : Array.from('ABCD', (id) => ({ id, text: '' }));
  return {
    key: draftKey(),
    id: q?.id,
    dirty: !q,
    automatic: true,
    error: '',
    subject: q?.subject ?? bank?.subject ?? 'Matematika',
    topic: q?.topic ?? '',
    memberships: q?.collection_ids ?? [],
    collectionId: q ? (q.collection_id ?? '') : (bank?.id ?? ''),
    difficulty: q?.difficulty ?? ('MEDIUM' as DifficultyLevel),
    type: q?.type ?? ('MULTIPLE_CHOICE' as QuestionType),
    tags: q?.tags?.join(', ') ?? '',
    explanation: q?.explanation ?? '',
    stem: q?.stem ?? '',
    mediaUrl: q?.image_url ?? (null as string | null),
    mediaAlt: q?.image_alt ?? '',
    options,
    correctIds: q?.correct_option_ids?.length
      ? [...q.correct_option_ids]
      : [q?.type === 'TRUE_FALSE' ? 'T' : options[0].id],
    shortAnswers: q?.accepted_answers?.join('; ') ?? '',
    caseSensitive: !!q?.config?.caseSensitive,
    matchingPairs: q?.config?.matchingPairs?.length
      ? q.config.matchingPairs
      : Array.from({ length: 3 }, (_, i) => ({ id: 'P' + (i + 1), left: '', right: '' })),
    orderingItems: q?.config?.orderingItems?.length
      ? q.config.orderingItems
      : Array.from({ length: 3 }, (_, i) => ({ id: 'O' + (i + 1), text: '' })),
    points: String(q?.points ?? 10),
    rubric: q?.rubric ?? '',
  };
}
export type Draft = ReturnType<typeof makeDraft>;

export function toPayload(draft: Draft) {
  const {
    subject,
    topic,
    collectionId,
    difficulty,
    type,
    stem,
    mediaUrl,
    mediaAlt,
    options,
    correctIds,
    shortAnswers,
    caseSensitive,
    matchingPairs,
    orderingItems,
    points,
    rubric,
  } = draft;
  const math = (text: string) => serializeMath(text.trim(), draft.automatic);
  if (!subject.trim()) throw new Error('Isi mata pelajaran di Pengaturan.');
  if (mediaUrl && !mediaAlt.trim()) throw new Error('Isi deskripsi gambar.');
  if (!Number.isFinite(Number(points)) || Number(points) < 0.5 || Number(points) > 1000) {
    throw new Error('Isi bobot antara 0,5 dan 1.000 poin di Pengaturan.');
  }
  if (stem.trim().length < 3) {
    throw new Error('Teks pertanyaan minimal 3 karakter.');
  }

  const cleanOptions: QuestionOption[] =
    type === 'TRUE_FALSE'
      ? [
          { id: 'T', label: 'A', text: 'Benar' },
          { id: 'F', label: 'B', text: 'Salah' },
        ]
      : type === 'MULTIPLE_CHOICE' || type === 'MULTIPLE_SELECT'
        ? options
            .filter((o) => o.text.trim().length > 0)
            .map((o, idx) => ({
              id: o.id,
              label: OPTION_LETTERS[idx] || o.id,
              text: math(o.text),
            }))
        : [];

  if ((type === 'MULTIPLE_CHOICE' || type === 'MULTIPLE_SELECT') && cleanOptions.length < 2) {
    throw new Error('Minimal 2 pilihan jawaban harus diisi.');
  }

  const validOptionIds = new Set(cleanOptions.map((o) => o.id));
  if (type === 'MULTIPLE_CHOICE' && !correctIds.some((id) => validOptionIds.has(id)))
    throw new Error('Pilih kunci jawaban yang sudah diisi.');
  const cleanCorrect =
    type === 'TRUE_FALSE'
      ? [correctIds[0] === 'F' ? 'F' : 'T']
      : type === 'MULTIPLE_CHOICE'
        ? [correctIds.find((id) => validOptionIds.has(id)) || cleanOptions[0].id]
        : type === 'MULTIPLE_SELECT'
          ? correctIds.filter((id) => validOptionIds.has(id))
          : [];

  if (type === 'MULTIPLE_SELECT' && cleanCorrect.length === 0) {
    throw new Error('Pilih minimal satu jawaban benar untuk PG kompleks.');
  }

  const cleanAccepted =
    type === 'SHORT_ANSWER'
      ? shortAnswers
          .split(/[;\n]|,(?!\d)/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  if (type === 'SHORT_ANSWER' && cleanAccepted.length === 0) {
    throw new Error('Isi minimal satu kunci jawaban singkat.');
  }

  if (type === 'MATCHING') {
    const halfFilled = matchingPairs.some((p) => p.left.trim().length > 0 !== p.right.trim().length > 0);
    if (halfFilled) {
      throw new Error('Lengkapi kedua sisi (pernyataan dan pasangan) untuk setiap baris yang diisi.');
    }
  }
  const cleanPairs =
    type === 'MATCHING'
      ? matchingPairs
          .map((p, idx) => ({
            id: p.id || `P${idx + 1}`,
            left: math(p.left),
            right: math(p.right),
          }))
          .filter((p) => p.left && p.right)
      : undefined;
  if (type === 'MATCHING' && (!cleanPairs || cleanPairs.length < 2)) {
    throw new Error('Minimal 2 pasangan kiri-kanan harus diisi.');
  }

  const cleanOrder =
    type === 'ORDERING'
      ? orderingItems
          .map((it, idx) => ({ id: it.id || `O${idx + 1}`, text: math(it.text) }))
          .filter((it) => it.text)
      : undefined;
  if (type === 'ORDERING' && (!cleanOrder || cleanOrder.length < 2)) {
    throw new Error('Minimal 2 langkah urutan harus diisi.');
  }

  const tags = draft.tags
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  if (tags.length > 12 || tags.some((tag) => tag.length > 40))
    throw new Error('Gunakan maksimal 12 tag, masing-masing hingga 40 karakter.');
  const prompt = math(stem);
  if (prompt.length > 8000) throw new Error('Pertanyaan melebihi 8.000 karakter setelah rumus diformat.');
  if (cleanOptions.some((option) => option.text.length > 2000))
    throw new Error('Pilihan jawaban melebihi 2.000 karakter.');
  if (
    cleanOrder?.some((item) => item.text.length > 500) ||
    cleanPairs?.some((p) => p.left.length > 500 || p.right.length > 500)
  )
    throw new Error('Setiap bagian jawaban dibatasi 500 karakter.');
  return {
    tags,
    explanation: draft.explanation.trim(),
    subject: subject.trim(),
    topic: topic.trim(),
    type,
    stem: prompt,
    imageUrl: mediaUrl || null,
    imageAlt: mediaAlt.trim() || null,
    options: cleanOptions,
    correctOptionIds: cleanCorrect,
    acceptedAnswers: cleanAccepted,
    caseSensitive: type === 'SHORT_ANSWER' ? caseSensitive : false,
    matchingPairs: cleanPairs ?? [],
    orderingItems: cleanOrder ?? [],
    points: Number(points),
    rubric: rubric.trim(),
    difficulty,
    collectionId: draft.id ? undefined : collectionId || null,
  };
}
