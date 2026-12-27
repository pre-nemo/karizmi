import { CreateQuestionSchema } from './schemas.js';
import type { z } from 'zod';
import type { DifficultyLevel, QuestionType } from './types.js';

export type ImportedQuestion = z.infer<typeof CreateQuestionSchema>;

export interface ImportRowError {
  row: number;
  message: string;
}

export interface QuestionImportPreview {
  valid: ImportedQuestion[];
  errors: ImportRowError[];
}

/**
 * RFC-4180 aware CSV line parser (handles quoted commas and doubled quotes).
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const clean = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      continue;
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

function normalizeQuestionType(raw: string): QuestionType {
  const clean = raw.trim().toUpperCase().replace(/[\s/-]+/g, '_');
  if (['PG', 'PILIHAN_GANDA', 'MC', 'MCQ', 'MULTIPLE_CHOICE'].includes(clean)) return 'MULTIPLE_CHOICE';
  if (['PGK', 'PG_KOMPLEKS', 'PILIHAN_GANDA_KOMPLEKS', 'MULTIPLE_SELECT', 'CHECKBOX'].includes(clean)) {
    return 'MULTIPLE_SELECT';
  }
  if (['BS', 'BENAR_SALAH', 'TRUE_FALSE', 'TF'].includes(clean)) return 'TRUE_FALSE';
  if (['ISIAN', 'ISIAN_SINGKAT', 'SHORT_ANSWER', 'SA'].includes(clean)) return 'SHORT_ANSWER';
  if (['MENJODOHKAN', 'JODOHKAN', 'MATCHING', 'PASANGAN'].includes(clean)) return 'MATCHING';
  if (['MENGURUTKAN', 'URUTKAN', 'ORDERING', 'URUTAN'].includes(clean)) return 'ORDERING';
  if (['ESAI', 'URAIAN', 'ESSAY'].includes(clean)) return 'ESSAY';
  return 'MULTIPLE_CHOICE';
}

function normalizeDifficulty(raw: string): DifficultyLevel {
  const clean = raw.trim().toUpperCase();
  if (['MUDAH', 'EASY', 'RENDAH'].includes(clean)) return 'EASY';
  if (['SULIT', 'SUKAR', 'HARD', 'TINGGI'].includes(clean)) return 'HARD';
  return 'MEDIUM';
}

function parseMatchingSpec(raw: string): Array<{ id: string; left: string; right: string }> {
  return raw
    .split(/[;\n|]/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk, idx) => {
      const [left, ...rest] = chunk.split(/=|->|=>|:/);
      return {
        id: `P${idx + 1}`,
        left: (left ?? '').trim(),
        right: rest.join('=').trim(),
      };
    })
    .filter((p) => p.left.length > 0 && p.right.length > 0);
}

function parseOrderingSpec(raw: string): Array<{ id: string; text: string }> {
  return raw
    .split(/[;\n|]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((text, idx) => ({ id: `O${idx + 1}`, text }));
}

/**
 * Parses normalized key-value spreadsheet rows (works for Excel .xlsx/.xls AND CSV
 * with both Indonesian and English column headers).
 */
export function parseQuestionSpreadsheetRows(
  records: Array<Record<string, unknown>>,
  defaultSubject = 'Umum',
): QuestionImportPreview {
  const valid: ImportedQuestion[] = [];
  const errors: ImportRowError[] = [];

  for (let i = 0; i < records.length; i++) {
    const rawRow = records[i];
    const norm: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawRow)) {
      const key = k.trim().toLowerCase().replace(/\s+/g, '_');
      norm[key] = v === null || v === undefined ? '' : String(v).trim();
    }

    const pick = (...keys: string[]) => {
      for (const k of keys) {
        if (norm[k]) return norm[k];
      }
      return '';
    };

    const stem = pick('stem', 'pertanyaan', 'soal', 'question');
    if (!stem && Object.values(norm).every((v) => !v)) continue;

    const type = normalizeQuestionType(pick('type', 'tipe', 'jenis') || 'MULTIPLE_CHOICE');
    const options = (['a', 'b', 'c', 'd', 'e'] as const)
      .map((letter) => ({
        id: letter.toUpperCase(),
        label: letter.toUpperCase(),
        text: pick(`option_${letter}`, `opsi_${letter}`, `pilihan_${letter}`, letter),
      }))
      .filter((o) => o.text.length > 0);

    const correctRaw = pick('correct', 'kunci', 'jawaban', 'kunci_jawaban');
    const correctList = correctRaw
      .split(/[;|,]/)
      .map((s) => s.trim())
      .filter(Boolean);

    const matchingPairs =
      type === 'MATCHING'
        ? parseMatchingSpec(pick('matching_pairs', 'pasangan', 'correct', 'kunci'))
        : [];
    const orderingItems =
      type === 'ORDERING'
        ? parseOrderingSpec(pick('ordering_items', 'urutan', 'correct', 'kunci'))
        : [];

    const tags = pick('tags', 'tag')
      .split(/[;,]/)
      .map((t) => t.trim())
      .filter(Boolean);

    const candidate = {
      subject: pick('subject', 'mapel', 'mata_pelajaran') || defaultSubject,
      topic: pick('topic', 'topik', 'bab', 'kd'),
      difficulty: normalizeDifficulty(pick('difficulty', 'kesulitan', 'level')),
      tags,
      type,
      stem,
      options:
        type === 'TRUE_FALSE' && options.length === 0
          ? [
              { id: 'T', label: 'A', text: 'Benar' },
              { id: 'F', label: 'B', text: 'Salah' },
            ]
          : options,
      correctOptionIds:
        type === 'MULTIPLE_CHOICE' || type === 'MULTIPLE_SELECT' || type === 'TRUE_FALSE'
          ? correctList.map((c) => {
              const up = c.toUpperCase();
              if (type === 'TRUE_FALSE' && (up === 'BENAR' || up === 'TRUE' || up === 'A')) return 'T';
              if (type === 'TRUE_FALSE' && (up === 'SALAH' || up === 'FALSE' || up === 'B')) return 'F';
              return up;
            })
          : [],
      acceptedAnswers: type === 'SHORT_ANSWER' ? correctList : [],
      matchingPairs,
      orderingItems,
      points: Number(pick('points', 'poin', 'bobot') || 10),
      rubric: pick('rubric', 'rubrik'),
      explanation: pick('explanation', 'pembahasan'),
    };

    const parsed = CreateQuestionSchema.safeParse(candidate);
    if (!parsed.success) {
      errors.push({
        row: i + 2,
        message: parsed.error.issues.map((iss) => `${iss.path.join('.')}: ${iss.message}`).join('; '),
      });
    } else if (type === 'MATCHING' && parsed.data.matchingPairs.length < 2) {
      errors.push({ row: i + 2, message: 'Soal menjodohkan minimal memiliki 2 pasangan (format: Kiri=Kanan; Kiri2=Kanan2).' });
    } else if (type === 'ORDERING' && parsed.data.orderingItems.length < 2) {
      errors.push({ row: i + 2, message: 'Soal mengurutkan minimal memiliki 2 langkah (pisahkan dengan ; atau |).' });
    } else {
      valid.push(parsed.data);
    }
  }

  return { valid, errors };
}

/**
 * Parses CSV question bank format (Indonesian or English headers).
 */
export function parseQuestionCsv(csvText: string, defaultSubject = 'Umum'): QuestionImportPreview {
  const rows = parseCsv(csvText);
  if (rows.length < 2) {
    return { valid: [], errors: [{ row: 1, message: 'CSV harus berisi header dan minimal 1 baris soal.' }] };
  }
  const headers = rows[0];
  const records = rows.slice(1).map((cells) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = cells[idx] ?? '';
    });
    return obj;
  });
  return parseQuestionSpreadsheetRows(records, defaultSubject);
}

/**
 * Parses standard Indonesian SMA teacher Word (.docx) numbered question format:
 *   1. Berapakah 2x + 4 = 10?
 *   A. 2
 *   B. 3
 *   C. 4
 *   D. 5
 *   Kunci: B
 *   Poin: 10
 */
export function parseQuestionDocxText(rawText: string, defaultSubject = 'Impor Word'): QuestionImportPreview {
  const valid: ImportedQuestion[] = [];
  const errors: ImportRowError[] = [];

  const lines = rawText
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const blocks: string[][] = [];
  let current: string[] = [];

  for (const line of lines) {
    if (/^\d+[.)]\s+/.test(line)) {
      if (current.length > 0) blocks.push(current);
      current = [line.replace(/^\d+[.)]\s+/, '').trim()];
    } else if (current.length > 0) {
      current.push(line);
    }
  }
  if (current.length > 0) blocks.push(current);

  if (blocks.length === 0) {
    return {
      valid: [],
      errors: [
        {
          row: 1,
          message: 'Tidak ditemukan soal bernomor. Gunakan format "1. Pertanyaan", "A. Opsi", "Kunci: A".',
        },
      ],
    };
  }

  blocks.forEach((block, idx) => {
    const stemParts: string[] = [];
    const options: Array<{ id: string; label: string; text: string }> = [];
    let correctRaw = '';
    let points = 10;
    let explanation = '';
    let rubric = '';
    let topic = '';
    let explicitType: QuestionType | null = null;
    let seenMetaOrOption = false;

    for (const line of block) {
      const optMatch = line.match(/^([A-Ea-e])[.)]\s+(.+)$/);
      const keyMatch = line.match(/^(?:kunci|jawaban|answer|correct)\s*[:=-]\s*(.+)$/i);
      const ptsMatch = line.match(/^(?:poin|bobot|points|skor)\s*[:=-]\s*(\d+(?:\.\d+)?)$/i);
      const expMatch = line.match(/^(?:pembahasan|penjelasan|explanation)\s*[:=-]\s*(.+)$/i);
      const rubMatch = line.match(/^(?:rubrik|rubric)\s*[:=-]\s*(.+)$/i);
      const topMatch = line.match(/^(?:topik|bab|topic)\s*[:=-]\s*(.+)$/i);
      const typeMatch = line.match(/^(?:tipe|jenis|type)\s*[:=-]\s*(.+)$/i);

      if (optMatch) {
        seenMetaOrOption = true;
        const letter = optMatch[1].toUpperCase();
        options.push({ id: letter, label: letter, text: optMatch[2].trim() });
      } else if (keyMatch) {
        seenMetaOrOption = true;
        correctRaw = keyMatch[1].trim();
      } else if (ptsMatch) {
        seenMetaOrOption = true;
        points = Number(ptsMatch[1]) || 10;
      } else if (expMatch) {
        seenMetaOrOption = true;
        explanation = expMatch[1].trim();
      } else if (rubMatch) {
        seenMetaOrOption = true;
        rubric = rubMatch[1].trim();
      } else if (topMatch) {
        seenMetaOrOption = true;
        topic = topMatch[1].trim();
      } else if (typeMatch) {
        seenMetaOrOption = true;
        explicitType = normalizeQuestionType(typeMatch[1]);
      } else if (!seenMetaOrOption) {
        stemParts.push(line);
      } else if (options.length > 0 && !correctRaw) {
        options[options.length - 1].text += ` ${line}`;
      }
    }

    const stem = stemParts.join(' ').trim();
    const correctList = correctRaw
      .split(/[;,]/)
      .map((s) => s.trim())
      .filter(Boolean);

    let type: QuestionType = explicitType ?? 'MULTIPLE_CHOICE';
    if (!explicitType) {
      if (options.length === 0) {
        type = correctList.length > 0 && correctRaw.length <= 60 ? 'SHORT_ANSWER' : 'ESSAY';
      } else if (correctList.length > 1) {
        type = 'MULTIPLE_SELECT';
      } else {
        type = 'MULTIPLE_CHOICE';
      }
    }

    const candidate = {
      subject: defaultSubject,
      topic,
      difficulty: 'MEDIUM' as const,
      tags: [] as string[],
      type,
      stem,
      options,
      correctOptionIds:
        type === 'MULTIPLE_CHOICE' || type === 'MULTIPLE_SELECT' || type === 'TRUE_FALSE'
          ? correctList.map((c) => c.toUpperCase())
          : [],
      acceptedAnswers: type === 'SHORT_ANSWER' ? correctList : [],
      matchingPairs: [],
      orderingItems: [],
      points,
      rubric,
      explanation,
    };

    const parsed = CreateQuestionSchema.safeParse(candidate);
    if (!parsed.success) {
      errors.push({
        row: idx + 1,
        message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
    } else {
      valid.push(parsed.data);
    }
  });

  return { valid, errors };
}

function stripXmlTags(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses QTI 2.1 / 3.0 XML question format.
 */
export function parseQuestionQtiXml(xmlText: string, defaultSubject = 'Impor QTI'): QuestionImportPreview {
  const valid: ImportedQuestion[] = [];
  const errors: ImportRowError[] = [];

  const itemRegex = /<assessmentItem\b[^>]*>([\s\S]*?)<\/assessmentItem>/gi;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = itemRegex.exec(xmlText)) !== null) {
    index++;
    const body = match[1];
    const promptMatch = body.match(/<prompt[^>]*>([\s\S]*?)<\/prompt>/i);
    const bodyTextMatch = body.match(/<itemBody[^>]*>([\s\S]*?)<(?:choiceInteraction|extendedTextInteraction)/i);
    const stem = stripXmlTags(promptMatch?.[1] || bodyTextMatch?.[1] || '');

    const choiceMatches = [...body.matchAll(/<simpleChoice\b[^>]*identifier="([^"]+)"[^>]*>([\s\S]*?)<\/simpleChoice>/gi)];
    const correctMatches = [...body.matchAll(/<correctResponse[^>]*>([\s\S]*?)<\/correctResponse>/gi)];
    const correctIds: string[] = [];
    for (const cm of correctMatches) {
      const vals = [...cm[1].matchAll(/<value[^>]*>([\s\S]*?)<\/value>/gi)];
      for (const v of vals) correctIds.push(stripXmlTags(v[1]));
    }

    const isEssay = /<extendedTextInteraction\b/i.test(body) && choiceMatches.length === 0;
    const letters = 'ABCDEFGHIJ';
    const options = choiceMatches.map((m, idx) => ({
      id: m[1],
      label: letters[idx] || String(idx + 1),
      text: stripXmlTags(m[2]),
    }));

    const candidate = {
      subject: defaultSubject,
      topic: 'QTI',
      difficulty: 'MEDIUM' as const,
      tags: [] as string[],
      type: isEssay ? 'ESSAY' : correctIds.length > 1 ? 'MULTIPLE_SELECT' : 'MULTIPLE_CHOICE',
      stem,
      options,
      correctOptionIds: isEssay ? [] : correctIds,
      acceptedAnswers: [],
      matchingPairs: [],
      orderingItems: [],
      points: 10,
      rubric: '',
      explanation: '',
    };

    const parsed = CreateQuestionSchema.safeParse(candidate);
    if (!parsed.success) {
      errors.push({
        row: index,
        message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
    } else {
      valid.push(parsed.data);
    }
  }

  if (index === 0) {
    errors.push({ row: 1, message: 'Tidak ditemukan tag <assessmentItem> QTI yang valid.' });
  }

  return { valid, errors };
}

/**
 * Parses Moodle XML question bank exports (<quiz><question type="...">).
 */
export function parseQuestionMoodleXml(xmlText: string, defaultSubject = 'Impor Moodle'): QuestionImportPreview {
  const valid: ImportedQuestion[] = [];
  const errors: ImportRowError[] = [];

  const qRegex = /<question\b[^>]*type="([^"]+)"[^>]*>([\s\S]*?)<\/question>/gi;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = qRegex.exec(xmlText)) !== null) {
    const moodleType = match[1].toLowerCase();
    if (moodleType === 'category') continue;
    idx++;
    const body = match[2];
    const stemMatch = body.match(/<questiontext[^>]*>[\s\S]*?<text>([\s\S]*?)<\/text>/i);
    const stem = stripXmlTags(stemMatch?.[1] || '');
    const gradeMatch = body.match(/<defaultgrade>([\d.]+)<\/defaultgrade>/i);
    const points = gradeMatch ? Number(gradeMatch[1]) || 10 : 10;

    if (moodleType === 'matching') {
      const subMatches = [...body.matchAll(/<subquestion[^>]*>([\s\S]*?)<\/subquestion>/gi)];
      const pairs = subMatches
        .map((sm, pi) => {
          const left = stripXmlTags(sm[1].match(/<text>([\s\S]*?)<\/text>/i)?.[1] || '');
          const right = stripXmlTags(
            sm[1].match(/<answer[^>]*>[\s\S]*?<text>([\s\S]*?)<\/text>/i)?.[1] || '',
          );
          return { id: `P${pi + 1}`, left, right };
        })
        .filter((p) => p.left && p.right);

      const parsed = CreateQuestionSchema.safeParse({
        subject: defaultSubject,
        topic: 'Moodle',
        type: 'MATCHING',
        stem,
        matchingPairs: pairs,
        points,
      });
      if (parsed.success && pairs.length >= 2) valid.push(parsed.data);
      else errors.push({ row: idx, message: 'Soal menjodohkan Moodle tidak lengkap.' });
      continue;
    }

    const ansMatches = [...body.matchAll(/<answer\b[^>]*fraction="([^"]+)"[^>]*>([\s\S]*?)<\/answer>/gi)];
    const letters = 'ABCDEFGHIJ';
    const options: Array<{ id: string; label: string; text: string }> = [];
    const correctIds: string[] = [];
    const acceptedAnswers: string[] = [];

    ansMatches.forEach((am, ai) => {
      const frac = Number(am[1]);
      const text = stripXmlTags(am[2].match(/<text>([\s\S]*?)<\/text>/i)?.[1] || '');
      if (moodleType === 'shortanswer') {
        if (frac > 0 && text) acceptedAnswers.push(text);
      } else if (moodleType === 'truefalse') {
        const id = text.toLowerCase() === 'true' || text.toLowerCase() === 'benar' ? 'T' : 'F';
        options.push({ id, label: id === 'T' ? 'A' : 'B', text: id === 'T' ? 'Benar' : 'Salah' });
        if (frac > 0) correctIds.push(id);
      } else {
        const letter = letters[ai] || String(ai + 1);
        options.push({ id: letter, label: letter, text });
        if (frac > 0) correctIds.push(letter);
      }
    });

    const type: QuestionType =
      moodleType === 'essay'
        ? 'ESSAY'
        : moodleType === 'shortanswer'
          ? 'SHORT_ANSWER'
          : moodleType === 'truefalse'
            ? 'TRUE_FALSE'
            : correctIds.length > 1
              ? 'MULTIPLE_SELECT'
              : 'MULTIPLE_CHOICE';

    const parsed = CreateQuestionSchema.safeParse({
      subject: defaultSubject,
      topic: 'Moodle',
      type,
      stem,
      options,
      correctOptionIds: correctIds,
      acceptedAnswers,
      points,
    });
    if (parsed.success) valid.push(parsed.data);
    else errors.push({ row: idx, message: parsed.error.issues.map((i) => i.message).join('; ') });
  }

  if (idx === 0) {
    errors.push({ row: 1, message: 'Tidak ditemukan tag <question> Moodle XML yang valid.' });
  }
  return { valid, errors };
}

export function parseQuestionXmlAuto(xmlText: string, defaultSubject = 'Impor XML'): QuestionImportPreview {
  if (/<quiz\b/i.test(xmlText) || /<question\b[^>]*type=/i.test(xmlText)) {
    return parseQuestionMoodleXml(xmlText, defaultSubject);
  }
  return parseQuestionQtiXml(xmlText, defaultSubject);
}

/**
 * Parses Karizmi native JSON export arrays or { questions: [...] } envelopes.
 */
export function parseQuestionJson(jsonText: string, defaultSubject = 'Impor JSON'): QuestionImportPreview {
  const valid: ImportedQuestion[] = [];
  const errors: ImportRowError[] = [];

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(jsonText);
  } catch {
    return { valid: [], errors: [{ row: 1, message: 'Berkas JSON tidak valid.' }] };
  }

  const list = Array.isArray(parsedRaw)
    ? parsedRaw
    : typeof parsedRaw === 'object' && parsedRaw !== null && Array.isArray((parsedRaw as { questions?: unknown }).questions)
      ? (parsedRaw as { questions: unknown[] }).questions
      : null;

  if (!list || list.length === 0) {
    return { valid: [], errors: [{ row: 1, message: 'JSON harus berisi daftar soal pada array atau properti "questions".' }] };
  }

  list.forEach((item, idx) => {
    const obj = typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : {};
    const res = CreateQuestionSchema.safeParse({
      subject: defaultSubject,
      ...obj,
    });
    if (res.success) valid.push(res.data);
    else {
      errors.push({
        row: idx + 1,
        message: res.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
    }
  });

  return { valid, errors };
}
