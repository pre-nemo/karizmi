import type { AnswerPayload, MatchingPair, OrderingItem } from '@karizmi/shared';

export interface ScorableSnapshot {
  type: string;
  correctOptionIds: string[];
  acceptedAnswers: string[];
  configJson?: {
    matchingPairs?: MatchingPair[];
    orderingItems?: OrderingItem[];
    caseSensitive?: boolean;
  } | null;
  points: number;
  isBonus?: boolean;
}

/**
 * Authoritative server-side scoring for all 7 Karizmi question types.
 * Used identically on initial submission and automatic re-scoring after live question revision.
 */
export function scoreQuestionAnswer(
  snap: ScorableSnapshot,
  answer: AnswerPayload | null | undefined,
): { isCorrect: boolean | null; autoPoints: number | null } {
  if (snap.isBonus) {
    return { isCorrect: true, autoPoints: snap.points };
  }

  if (snap.type === 'ESSAY') {
    return { isCorrect: null, autoPoints: null };
  }

  if (!answer) {
    return { isCorrect: false, autoPoints: 0 };
  }

  if (snap.type === 'SHORT_ANSWER') {
    const raw = (answer.textAnswer ?? '').trim();
    if (!raw) return { isCorrect: false, autoPoints: 0 };
    const caseSensitive = snap.configJson?.caseSensitive === true;
    const norm = (s: string) => (caseSensitive ? s.trim() : s.trim().toLowerCase());
    const matched = snap.acceptedAnswers.some((a) => norm(a) === norm(raw));
    return { isCorrect: matched, autoPoints: matched ? snap.points : 0 };
  }

  if (snap.type === 'MATCHING') {
    const pairs = snap.configJson?.matchingPairs ?? [];
    if (pairs.length === 0) return { isCorrect: false, autoPoints: 0 };
    const chosen = answer.matchingPairs ?? {};
    let matchedCount = 0;
    for (const pair of pairs) {
      if ((chosen[pair.id] ?? '').trim() === pair.right.trim()) {
        matchedCount++;
      }
    }
    const exact = matchedCount === pairs.length;
    const partialPoints = Number(((matchedCount / pairs.length) * snap.points).toFixed(2));
    return { isCorrect: exact, autoPoints: partialPoints };
  }

  if (snap.type === 'ORDERING') {
    const items = snap.configJson?.orderingItems ?? [];
    if (items.length === 0) return { isCorrect: false, autoPoints: 0 };
    const expectedIds = items.map((it) => it.id);
    const chosenIds = answer.orderedIds ?? [];
    const exact =
      chosenIds.length === expectedIds.length &&
      expectedIds.every((id, i) => chosenIds[i] === id);
    return { isCorrect: exact, autoPoints: exact ? snap.points : 0 };
  }

  // MULTIPLE_CHOICE, MULTIPLE_SELECT, TRUE_FALSE
  const chosen = [...new Set((answer.selectedOptionIds ?? []).map((x) => x.trim()))].sort();
  const expected = [...new Set(snap.correctOptionIds.map((x) => x.trim()))].sort();
  const exact =
    chosen.length === expected.length && chosen.every((val, i) => val === expected[i]);
  return { isCorrect: exact, autoPoints: exact ? snap.points : 0 };
}

export function hasNonEmptyAnswer(answer: AnswerPayload | null | undefined): boolean {
  if (!answer) return false;
  if (answer.selectedOptionIds && answer.selectedOptionIds.length > 0) return true;
  if (answer.textAnswer && answer.textAnswer.trim().length > 0) return true;
  if (answer.matchingPairs && Object.values(answer.matchingPairs).some((v) => v.trim().length > 0)) {
    return true;
  }
  if (answer.orderedIds && answer.orderedIds.length > 0) return true;
  return false;
}
