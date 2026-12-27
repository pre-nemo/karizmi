import { flushSync } from 'react-dom';
import type { OfflineLockRecord } from '@/lib/indexeddb';
import { Badge } from '@/components/ui/badge';
import { hasReceipt } from './receipt';
import { Label } from '@/components/ui/label';
import * as React from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Flag,
  Grid2x2,
  HelpCircle,
  Lock,
  Maximize2,
  RefreshCw,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  AnswerPayload,
  AnswerSyncState,
  QuestionOption,
  QuestionType,
  SecurityProfile,
  ViolationType,
  WebGuardPolicy,
} from '@karizmi/shared';
import { ApiError, apiRequest, generateIdempotencyKey } from '@/lib/api';
import {
  createExamGuard,
  enterExamFullscreen,
  exitExamFullscreen,
  isFullscreenActive,
  type ExamGuardController,
} from '@/lib/exam-guard';
import {
  clearOfflineLock,
  loadLocalAnswers,
  loadOfflineLock,
  saveAttemptLease,
  saveLocalAnswer,
  saveOfflineLock,
  wipeAllLocalExamData,
} from '@/lib/indexeddb';
import { createExamWebSocket } from '@/lib/ws-client';
import { cn, formatCountdown, formatTimeShort } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ChoiceGroup } from '@/components/ui/choice-group';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { MathText } from '@/components/ui/math-text';
import { Progress } from '@/components/ui/progress';
import { SelectField, SelectItem } from '@/components/ui/select';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { StatusIndicator } from '@/components/ui/status-indicator';
import { Textarea } from '@/components/ui/textarea';

export interface ActiveQuestion {
  snapshotId: string;
  number: number;
  type: QuestionType;
  stem: string;
  imageUrl?: string | null;
  imageAlt?: string | null;
  options: QuestionOption[];
  matchingLefts?: Array<{ id: string; left: string }>;
  matchingRightChoices?: string[];
  orderingItems?: Array<{ id: string; text: string }>;
  points: number;
  version?: number;
  isBonus?: boolean;
}

export interface StartedAttemptData {
  attemptId: string;
  leaseToken: string;
  leaseVersion: number;
  deadlineAt: string;
  serverTime: string;
  studentIdentifier: string;
  violationCount: number;
  securityVerdict: { statusLabel: string; iosFullscreenFallback?: boolean };
  webGuardPolicy: WebGuardPolicy;
  accommodation?: { extraMinutes: number; allowScreenReaderMode: boolean };
  exam: {
    id: string;
    title: string;
    subject: string;
    instructions: string;
    roomCode: string;
    securityProfile: SecurityProfile;
    allowBackNavigation: boolean;
    showReviewBeforeSubmit: boolean;
  };
  questions: ActiveQuestion[];
  answers: Array<{
    questionSnapshotId: string;
    revision: number;
    answer: AnswerPayload;
    savedAt: string;
  }>;
}

export interface LockedAttemptPayload {
  leaseToken: string;
  attemptId: string;
  status: 'TERKUNCI_PELANGGARAN';
  lockReason: string;
  lockViolationType: string;
  lockedAt: string | null;
  violationCount: number;
  answeredCount: number;
  totalQuestions: number;
  canEnterUnlockPin?: boolean;
  offlinePendingSync?: boolean;
  exam: {
    id: string;
    title: string;
    subject: string;
    roomCode?: string;
    securityProfile: SecurityProfile;
  };
}

export function ExamSession({
  initialData,
  initialLocked,
  onRequestReload,
  onFinished,
  onExitToPortal,
}: {
  initialData: StartedAttemptData | null;
  initialLocked: LockedAttemptPayload | null;
  onRequestReload: (examId: string, profile: SecurityProfile) => Promise<void>;
  onFinished: (receipt: {
    receiptCode: string;
    submittedAt: string;
    status: string;
    examTitle: string;
  }) => void;
  onExitToPortal: () => void;
}) {
  // =========================================================================
  // ALL REACT HOOKS LIVE STRICTLY ABOVE ANY EARLY RETURN!
  // =========================================================================
  const [lockedState, setLockedState] = React.useState<LockedAttemptPayload | null>(initialLocked);
  const [questions, setQuestions] = React.useState<ActiveQuestion[]>(() =>
    initialLocked ? [] : (initialData?.questions ?? []),
  );
  const [updatedQuestionIds, setUpdatedQuestionIds] = React.useState<Record<string, number>>({});
  const [announcementBanner, setAnnouncementBanner] = React.useState<string | null>(null);
  const [unlockReady, setUnlockReady] = React.useState(false);
  const [unlockPin, setUnlockPin] = React.useState('');
  const [pinBusy, setPinBusy] = React.useState(false);
  const [pinError, setPinError] = React.useState('');
  const [checkingUnlock, setCheckingUnlock] = React.useState(false);
  const [helpSent, setHelpSent] = React.useState(false);

  const [warningModal, setWarningModal] = React.useState<{ reason: string; remaining: number } | null>(null);
  const [idleBanner, setIdleBanner] = React.useState<string | null>(null);
  const [blackoutActive, setBlackoutActive] = React.useState(false);
  const [hasFocus, setHasFocus] = React.useState(() => document.hasFocus() && !document.hidden);
  const [fullscreen, setFullscreen] = React.useState(isFullscreenActive);
  const [restoredId, setRestoredId] = React.useState('');
  React.useLayoutEffect(() => {
    const readVisibility = () => {
      setHasFocus(document.hasFocus() && !document.hidden);
      setFullscreen(isFullscreenActive());
    };
    const refresh = () => flushSync(readVisibility);
    const hide = () => flushSync(() => setHasFocus(false));
    window.addEventListener('blur', hide);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    document.addEventListener('fullscreenchange', refresh);
    document.addEventListener('webkitfullscreenchange', refresh);
    readVisibility();
    return () => {
      window.removeEventListener('blur', hide);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      document.removeEventListener('fullscreenchange', refresh);
      document.removeEventListener('webkitfullscreenchange', refresh);
    };
  }, []);

  const [currentIdx, setCurrentIdx] = React.useState(0);
  const [reviewMode, setReviewMode] = React.useState(false);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [helpOpen, setHelpOpen] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [submitError, setSubmitError] = React.useState('');
  const [leaseBlocked, setLeaseBlocked] = React.useState('');

  const attemptId = initialData?.attemptId ?? lockedState?.attemptId ?? '';
  const leaseToken = initialData?.leaseToken ?? initialLocked?.leaseToken ?? '';
  const examId = initialData?.exam.id ?? lockedState?.exam.id ?? '';
  const examTitle = initialData?.exam.title ?? lockedState?.exam.title ?? 'Ujian';
  const examProfile = initialData?.exam.securityProfile ?? lockedState?.exam.securityProfile ?? 'WEB_STRICT';

  // Server-anchored clock skew compensation + dynamic deadline updates via WebSocket
  const clockOffsetRef = React.useRef(
    initialData ? new Date(initialData.serverTime).getTime() - Date.now() : 0,
  );
  const [deadlineMs, setDeadlineMs] = React.useState<number>(() =>
    initialData ? new Date(initialData.deadlineAt).getTime() : Date.now() + 3600_000,
  );
  const [remainingSec, setRemainingSec] = React.useState(() =>
    Math.max(0, Math.floor((deadlineMs - (Date.now() + clockOffsetRef.current)) / 1000)),
  );
  const [timeAnnouncement, setTimeAnnouncement] = React.useState('');
  const autoSubmittedRef = React.useRef(false);
  const submittingRef = React.useRef(false);

  const [online, setOnline] = React.useState(() => navigator.onLine);
  const [syncState, setSyncState] = React.useState<AnswerSyncState>('belum_diisi');
  const [lastSavedAt, setLastSavedAt] = React.useState<string | null>(null);

  const [answers, setAnswers] = React.useState<Record<string, AnswerPayload>>(() => {
    const map: Record<string, AnswerPayload> = {};
    for (const a of initialData?.answers ?? []) {
      map[a.questionSnapshotId] = a.answer;
    }
    return map;
  });

  const revisionRef = React.useRef<Record<string, number>>({});
  const pendingQueueRef = React.useRef<
    Map<string, { revision: number; idempotencyKey: string; answer: AnswerPayload }>
  >(new Map());
  const guardRef = React.useRef<ExamGuardController | null>(null);
  const wsRef = React.useRef<ReturnType<typeof createExamWebSocket> | null>(null);
  const legendRef = React.useRef<HTMLLegendElement | null>(null);
  const questionTitleRef = React.useRef<HTMLHeadingElement | null>(null);
  const debounceRef = React.useRef<number | null>(null);
  const submitIdempotencyRef = React.useRef(generateIdempotencyKey());
  const questionsRef = React.useRef<ActiveQuestion[]>(questions);
  questionsRef.current = questions;

  // Sync incoming prop resets when unlocked and reloaded from StudentPortal
  React.useEffect(() => {
    if (initialData && !initialLocked) {
      setLockedState(null);
      setUnlockReady(false);
      setQuestions(initialData.questions);
      clockOffsetRef.current = new Date(initialData.serverTime).getTime() - Date.now();
      const nextDeadline = new Date(initialData.deadlineAt).getTime();
      setDeadlineMs(nextDeadline);
      setRemainingSec(Math.max(0, Math.floor((nextDeadline - (Date.now() + clockOffsetRef.current)) / 1000)));
      const map: Record<string, AnswerPayload> = {};
      const revs: Record<string, number> = {};
      for (const a of initialData.answers) {
        map[a.questionSnapshotId] = a.answer;
        revs[a.questionSnapshotId] = a.revision;
      }
      const lastSave = initialData.answers
        .map((a) => a.savedAt)
        .filter(Boolean)
        .sort()
        .at(-1);
      setLastSavedAt(lastSave ?? null);
      setSyncState(lastSave ? 'tersimpan' : 'belum_diisi');
      setAnswers(map);
      revisionRef.current = revs;
    } else if (initialLocked) {
      setLockedState(initialLocked);
      setQuestions([]);
    }
  }, [initialData, initialLocked]);

  const isAnswered = React.useCallback(
    (snapshotId: string): boolean => {
      const a = answers[snapshotId];
      if (!a) return false;
      if (a.selectedOptionIds && a.selectedOptionIds.length > 0) return true;
      if (a.textAnswer && a.textAnswer.trim().length > 0) return true;
      if (a.matchingPairs && Object.values(a.matchingPairs).some((v) => v.trim().length > 0)) {
        return true;
      }
      if (a.orderedIds && a.orderedIds.length > 0) return true;
      return false;
    },
    [answers],
  );

  const answeredCount = questions.filter((q) => isAnswered(q.snapshotId)).length;
  const unansweredCount = questions.length - answeredCount;
  const flaggedCount = questions.filter((q) => answers[q.snapshotId]?.flagged).length;

  // Keep dynamic values in refs so enterLockedMode/WebSocket/ExamGuard NEVER tear down on each answer!
  const answeredCountRef = React.useRef(answeredCount);
  answeredCountRef.current = answeredCount;
  const lockedStateRef = React.useRef(lockedState);
  lockedStateRef.current = lockedState;
  const [pausedMessage, setPausedMessage] = React.useState('');

  // Transition immediately to server-authoritative locked UI & purge all questions from memory/DOM
  const enterLockedMode = React.useCallback(
    (payload: {
      lockReason: string;
      lockViolationType: string;
      lockedAt?: string | null;
      violationCount?: number;
      answeredCount?: number;
      totalQuestions?: number;
      offlinePendingSync?: boolean;
    }) => {
      guardRef.current?.stop();
      void exitExamFullscreen();
      toast.dismiss();
      const prevQuestionsCount = questionsRef.current.length;
      const prevLocked = lockedStateRef.current;
      setQuestions([]);
      setWarningModal(null);
      setConfirmOpen(false);
      setDrawerOpen(false);
      setLockedState({
        attemptId,
        leaseToken,
        status: 'TERKUNCI_PELANGGARAN',
        lockReason: payload.lockReason,
        lockViolationType: payload.lockViolationType,
        lockedAt: payload.lockedAt ?? new Date().toISOString(),
        violationCount: payload.violationCount ?? 1,
        answeredCount: payload.answeredCount ?? answeredCountRef.current,
        totalQuestions: payload.totalQuestions ?? (prevQuestionsCount || prevLocked?.totalQuestions || 0),
        canEnterUnlockPin: true,
        offlinePendingSync: payload.offlinePendingSync,
        exam: {
          id: examId,
          title: examTitle,
          subject: initialData?.exam.subject ?? prevLocked?.exam.subject ?? '',
          roomCode: initialData?.exam.roomCode ?? prevLocked?.exam.roomCode,
          securityProfile: examProfile,
        },
      });
    },
    [attemptId, examId, examProfile, examTitle, initialData],
  );

  const reportClientEvent = React.useCallback(
    async (eventType: string, details?: Record<string, string | number | boolean | null>) => {
      if (!navigator.onLine || !attemptId) return;
      try {
        const event = await apiRequest<{ status?: string }>(`/attempts/${attemptId}/events`, {
          method: 'POST',
          body: JSON.stringify({
            leaseToken: leaseToken,
            eventType,
            evidenceSource: 'CLIENT_SIGNAL',
            details,
          }),
        });
        if (event?.status === 'SELESAI' || event?.status === 'REKONSILIASI_TERTUNDA') {
          setLeaseBlocked('Ujian telah berakhir. Lihat tanda terima di daftar ujian.');
        } else if (event?.status === 'JEDA_AMAN') setPausedMessage('Pengawas menjeda sesi.');
        else if (event?.status === 'AKTIF') setPausedMessage('');
      } catch (err) {
        if (err instanceof ApiError && (err.code === 'LEASE_REVOKED' || err.status === 401))
          setLeaseBlocked('Akses perangkat berakhir. Hubungi pengawas.');
      }
    },
    [attemptId, leaseToken],
  );

  const flushQueue = React.useCallback(async (): Promise<boolean> => {
    if (!initialData || lockedStateRef.current) return false;
    if (pendingQueueRef.current.size === 0) return true;
    if (!navigator.onLine) {
      setSyncState('tersimpan_lokal');
      return false;
    }
    setSyncState('menunggu_ack');
    const entries = [...pendingQueueRef.current.entries()];

    for (const [snapshotId, item] of entries) {
      try {
        const ack = await apiRequest<{
          accepted: boolean;
          staleIgnored?: boolean;
          ackRevision?: number;
          questionSnapshotId?: string;
          savedAt: string;
        }>(`/attempts/${initialData.attemptId}/answers`, {
          method: 'PUT',
          body: JSON.stringify({
            leaseToken: initialData.leaseToken,
            questionSnapshotId: snapshotId,
            revision: item.revision,
            idempotencyKey: item.idempotencyKey,
            answer: item.answer,
          }),
        });

        // Hanya konfirmasi revisi yang masih aktif dapat mengubah status simpan.
        const currentPending = pendingQueueRef.current.get(snapshotId);
        if (currentPending !== item) continue;
        if (
          !ack.accepted ||
          ack.staleIgnored ||
          ack.ackRevision !== item.revision ||
          ack.questionSnapshotId !== snapshotId ||
          !ack.savedAt
        ) {
          setSyncState('tersimpan_lokal');
          return false;
        }
        pendingQueueRef.current.delete(snapshotId);
        await saveLocalAnswer({
          key: `${initialData.attemptId}:${snapshotId}`,
          attemptId: initialData.attemptId,
          questionSnapshotId: snapshotId,
          revision: item.revision,
          idempotencyKey: item.idempotencyKey,
          answer: item.answer,
          synced: true,
          updatedAt: ack.savedAt,
        });
        setLastSavedAt((prev) => (!prev || ack.savedAt > prev ? ack.savedAt : prev));
      } catch (err) {
        if (err instanceof ApiError && err.code === 'ATTEMPT_LOCKED') {
          enterLockedMode({
            lockReason: err.message,
            lockViolationType: 'TAB_OR_APP_SWITCH',
          });
          return false;
        }
        if (err instanceof ApiError && err.code === 'ATTEMPT_PAUSED') {
          setPausedMessage(err.message);
          return false;
        }
        if (
          err instanceof ApiError &&
          ['LEASE_REVOKED', 'EXAM_CLOSED', 'EXAM_TIME_EXPIRED'].includes(err.code)
        ) {
          setLeaseBlocked(err.message);
          return false;
        }
        if (pendingQueueRef.current.get(snapshotId) !== item) continue;
        setSyncState('tersimpan_lokal');
        return false;
      }
    }

    if (pendingQueueRef.current.size === 0) {
      setSyncState('tersimpan');
      return true;
    }
    return false;
  }, [enterLockedMode, initialData]);

  const goToQuestion = React.useCallback(
    (idx: number) => {
      guardRef.current?.markInternalUiAction(500);
      setReviewMode(false);
      setCurrentIdx(idx);
      setDrawerOpen(false);
      void flushQueue();
      window.requestAnimationFrame(() => {
        if (legendRef.current) legendRef.current.focus();
        else questionTitleRef.current?.focus();
      });
    },
    [flushQueue],
  );

  // =========================================================================
  // REAL-TIME WEBSOCKET: LIVE QUESTION REVISION, INSTANT UNLOCK, EXTRA TIME
  // =========================================================================
  React.useEffect(() => {
    if (!examId || !attemptId) return;
    const controller = createExamWebSocket(examId, {
      leaseToken,
      onRevoked: () => setLeaseBlocked('Akses perangkat berakhir. Hubungi pengawas.'),
      attemptId,
      onMessage: (msg) => {
        if (msg.type === 'QUESTION_UPDATED') {
          const patch = msg.patch;
          setQuestions((prev) =>
            prev.map((q) => {
              if (q.snapshotId !== patch.snapshotId) return q;
              // Preserve existing shuffled option order by option id while updating edited text
              let mergedOptions = q.options;
              if (patch.options && patch.options.length > 0) {
                const byId = new Map(patch.options.map((o) => [o.id, o]));
                const kept = q.options
                  .filter((o) => byId.has(o.id))
                  .map((o) => ({ ...byId.get(o.id)!, label: o.label }));
                const seen = new Set(kept.map((o) => o.id));
                const added = patch.options.filter((o) => !seen.has(o.id));
                mergedOptions = [...kept, ...added];
              }
              return {
                ...q,
                stem: patch.stem,
                imageUrl: patch.imageUrl ?? null,
                imageAlt: patch.imageAlt ?? null,
                options: mergedOptions,
                matchingLefts: patch.matchingLefts ?? q.matchingLefts,
                matchingRightChoices: patch.matchingRightChoices ?? q.matchingRightChoices,
                orderingItems: patch.orderingItems ?? q.orderingItems,
                points: patch.points,
                version: patch.version,
                isBonus: patch.isBonus,
              };
            }),
          );
          setUpdatedQuestionIds((prev) => ({ ...prev, [patch.snapshotId]: patch.version }));

          if (patch.resetStudentAnswers) {
            pendingQueueRef.current.delete(patch.snapshotId);
            setAnswers((prev) => {
              const next = { ...prev };
              delete next[patch.snapshotId];
              return next;
            });
            void saveLocalAnswer({
              key: `${attemptId}:${patch.snapshotId}`,
              attemptId,
              questionSnapshotId: patch.snapshotId,
              revision: (revisionRef.current[patch.snapshotId] ?? 0) + 1,
              idempotencyKey: generateIdempotencyKey(),
              answer: {},
              synced: true,
              updatedAt: new Date().toISOString(),
            });
          } else if (patch.matchingRightChoices && patch.matchingRightChoices.length > 0) {
            const allowedRight = new Set(patch.matchingRightChoices);
            setAnswers((prev) => {
              const cur = prev[patch.snapshotId];
              if (!cur?.matchingPairs) return prev;
              const cleaned: Record<string, string> = {};
              for (const [k, v] of Object.entries(cur.matchingPairs)) {
                if (allowedRight.has(v)) cleaned[k] = v;
              }
              return { ...prev, [patch.snapshotId]: { ...cur, matchingPairs: cleaned } };
            });
          }

          const targetIdx = questionsRef.current.findIndex((q) => q.snapshotId === patch.snapshotId);
          const displayNum = targetIdx >= 0 ? questionsRef.current[targetIdx].number : 1;

          toast.info(`Soal nomor ${displayNum} diperbarui guru`, {
            id: `q-rev-${patch.snapshotId}-${patch.version}`,
            description:
              patch.changeNote ||
              (patch.isBonus
                ? 'Soal ini ditetapkan sebagai soal bonus oleh guru.'
                : 'Periksa kembali isi soal yang telah diperbaiki.'),
            duration: 8000,
            action:
              targetIdx >= 0
                ? {
                    label: `Lihat Soal ${displayNum}`,
                    onClick: () => goToQuestion(targetIdx),
                  }
                : undefined,
          });
          return;
        }

        if (msg.type === 'ATTEMPT_UNLOCKED') {
          setUnlockReady(true);
          toast.success('Kunci ujian telah dibuka oleh guru.', {
            id: `unlocked-${attemptId}`,
            duration: 5000,
          });
          return;
        }

        if (msg.type === 'EXTRA_TIME_GRANTED') {
          autoSubmittedRef.current = false;
          setDeadlineMs(new Date(msg.newDeadlineAt).getTime());
          toast.info(`+${msg.extraMinutesAdded} menit ditambahkan oleh guru`, {
            duration: 6000,
          });
          return;
        }

        if (msg.type === 'ATTEMPT_STATE_CHANGED') {
          if (msg.status === 'JEDA_AMAN') {
            setPausedMessage(msg.message || 'Sesi sedang dijeda oleh guru.');
          } else if (msg.status === 'AKTIF') {
            setPausedMessage('');
            toast.success('Sesi ujian dilanjutkan.');
          }
          return;
        }

        if (msg.type === 'ROOM_ANNOUNCEMENT') {
          setAnnouncementBanner(msg.message);
          toast.info('Pengumuman guru', {
            description: msg.message,
            duration: 7000,
          });
        }
      },
    });
    wsRef.current = controller;
    return () => {
      controller.close();
      wsRef.current = null;
    };
  }, [attemptId, examId, goToQuestion, leaseToken]);

  // Send live current question progress to Teacher/Proctor over WebSocket
  React.useEffect(() => {
    if (lockedState || !questions[currentIdx]) return;
    wsRef.current?.send({
      type: 'PROGRESS',
      currentQuestionNumber: questions[currentIdx].number,
      answeredCount,
    });
  }, [answeredCount, currentIdx, lockedState, questions]);

  // Satu antrean per upaya. ACK lama hanya boleh menghapus kepala yang sesuai.
  const pendingSignals = React.useRef<OfflineLockRecord[]>([]);
  const violationCount = React.useRef(initialData?.violationCount ?? 0);
  const persisting = React.useRef(Promise.resolve());
  const sending = React.useRef<Promise<boolean> | null>(null);
  const persistPending = React.useCallback(() => {
    const pending = [...pendingSignals.current];
    persisting.current = persisting.current.then(() =>
      pending.length ? saveOfflineLock({ ...pending[0], pending }) : clearOfflineLock(attemptId),
    );
    return persisting.current;
  }, [attemptId]);

  const syncPendingOfflineLock = React.useCallback((): Promise<boolean> => {
    if (sending.current) return sending.current;
    const send = async () => {
      while (pendingSignals.current.length) {
        if (!navigator.onLine || !leaseToken) return false;
        const item = pendingSignals.current[0];
        await persisting.current;
        try {
          const res = await apiRequest<{
            locked: boolean;
            violationCount: number;
            lockReason?: string;
            lockViolationType?: string;
            lockedAt?: string;
            answeredCount?: number;
            totalQuestions?: number;
          }>(`/attempts/${attemptId}/violations`, {
            method: 'POST',
            body: JSON.stringify({
              leaseToken,
              clientEventId: item.clientEventId,
              violationType: item.violationType,
              message: item.reason,
              idleDurationMs: item.idleDurationMs,
              clientTimestamp: item.occurredAt,
              offlineOccurred: item.details?.offline === true,
              details: item.details,
            }),
          });
          if (pendingSignals.current[0] !== item) return false;
          violationCount.current = res.violationCount;
          pendingSignals.current.shift();
          await persistPending();
          if (res.locked) {
            enterLockedMode({
              lockReason: res.lockReason || item.reason,
              lockViolationType: res.lockViolationType || item.violationType,
              lockedAt: res.lockedAt,
              violationCount: res.violationCount,
              answeredCount: res.answeredCount,
              totalQuestions: res.totalQuestions,
              offlinePendingSync: false,
            });
            return false;
          }
        } catch (err) {
          if (err instanceof ApiError && err.code === 'LEASE_REVOKED') setLeaseBlocked(err.message);
          return false;
        }
      }
      return true;
    };
    sending.current = send().finally(() => {
      sending.current = null;
    });
    return sending.current;
  }, [attemptId, enterLockedMode, leaseToken]);

  const applyLocalThreshold = React.useCallback(() => {
    const limit = initialData?.webGuardPolicy.maxViolationsBeforeLock ?? 0;
    const pending = pendingSignals.current;
    const latest = pending.at(-1);
    if (!latest || !limit) return;
    const count = violationCount.current + pending.length;
    if (count >= limit)
      enterLockedMode({
        lockReason: latest.reason,
        lockViolationType: latest.violationType,
        violationCount: count,
        lockedAt: latest.occurredAt,
        offlinePendingSync: true,
      });
    else setWarningModal({ reason: latest.reason, remaining: limit - count });
  }, [enterLockedMode, initialData]);

  React.useEffect(() => {
    if (!attemptId) return;
    let cancelled = false;
    void loadOfflineLock(attemptId).then((saved) => {
      if (cancelled) return;
      violationCount.current = initialData?.violationCount ?? initialLocked?.violationCount ?? 0;
      pendingSignals.current = (saved?.pending ?? (saved ? [saved] : [])).map((item) => ({
        ...item,
        clientEventId: item.clientEventId ?? generateIdempotencyKey(),
      }));
      if (!initialLocked) applyLocalThreshold();
      setRestoredId(attemptId);
      void syncPendingOfflineLock();
    });
    return () => {
      cancelled = true;
    };
  }, [attemptId, initialData, initialLocked, applyLocalThreshold, syncPendingOfflineLock]);

  React.useEffect(() => {
    if (!initialData || lockedState || leaseBlocked) return;
    const timer = window.setInterval(() => {
      void syncPendingOfflineLock();
      void reportClientEvent('HEARTBEAT');
    }, 20000);
    return () => window.clearInterval(timer);
  }, [initialData, lockedState, leaseBlocked, reportClientEvent, syncPendingOfflineLock]);

  React.useEffect(() => {
    if (!initialData) return;
    void saveAttemptLease(initialData.exam.id, initialData.leaseToken);
    loadLocalAnswers(initialData.attemptId).then((locals) => {
      for (const rec of locals) {
        const serverRev = revisionRef.current[rec.questionSnapshotId] ?? 0;
        if (rec.revision > serverRev && !rec.synced) {
          revisionRef.current[rec.questionSnapshotId] = rec.revision;
          setAnswers((prev) => ({ ...prev, [rec.questionSnapshotId]: rec.answer }));
          pendingQueueRef.current.set(rec.questionSnapshotId, {
            revision: rec.revision,
            idempotencyKey: rec.idempotencyKey,
            answer: rec.answer,
          });
          setSyncState('tersimpan_lokal');
        }
      }
      if (pendingQueueRef.current.size > 0 && navigator.onLine) {
        void flushQueue();
      }
    });
  }, [initialData]);

  // Report Pure-Web Guard violation or exemption to server
  const handleGuardViolation = React.useCallback(
    async (
      violationType: ViolationType,
      reason: string,
      meta?: { idleDurationMs?: number; details?: Record<string, string | number | boolean | null> },
    ) => {
      if (!initialData || lockedState || leaseBlocked || pausedMessage || lockedStateRef.current) return;

      pendingSignals.current.push({
        attemptId: initialData.attemptId,
        clientEventId: generateIdempotencyKey(),
        violationType,
        reason,
        occurredAt: new Date().toISOString(),
        idleDurationMs: meta?.idleDurationMs,
        details: { ...meta?.details, offline: !navigator.onLine },
      });
      void persistPending();
      applyLocalThreshold();
      await syncPendingOfflineLock();
    },
    [
      initialData,
      lockedState,
      leaseBlocked,
      pausedMessage,
      applyLocalThreshold,
      persistPending,
      syncPendingOfflineLock,
    ],
  );

  // Activate Pure-Web Exam Guard while attempt is active
  React.useEffect(() => {
    if (!initialData || lockedState || leaseBlocked || pausedMessage || restoredId !== attemptId) return;
    const policy = initialData.webGuardPolicy;

    const guard = createExamGuard({
      attemptId: initialData.attemptId,
      policy,
      allowScreenReaderMode: initialData.accommodation?.allowScreenReaderMode ?? false,
      callbacks: {
        onViolation: (vType, reason, meta) => {
          void handleGuardViolation(vType, reason, meta);
        },
        onExemption: (exType, reason, idleDurationMs) => {
          if (exType === 'IDLE_SCREEN_SLEEP') {
            setIdleBanner('Halaman sempat tidak aktif saat diam. Tidak dicatat sebagai pelanggaran.');
          }
          if (navigator.onLine) {
            void apiRequest(`/attempts/${initialData.attemptId}/violations`, {
              method: 'POST',
              body: JSON.stringify({
                leaseToken: initialData.leaseToken,
                isExemption: true,
                exemptionType: exType,
                message: reason,
                idleDurationMs,
              }),
            }).catch(() => {});
          }
        },
        onScreenshotBlackout: () => {
          setBlackoutActive(true);
          window.setTimeout(() => setBlackoutActive(false), 1500);
        },
        onVisibilityReturn: (hiddenDurationMs) =>
          void reportClientEvent('VISIBILITY_VISIBLE', { hiddenDurationMs }),
        onFullscreenStateChange: setFullscreen,
      },
    });

    guardRef.current = guard;
    guard.start();
    return () => {
      guard.stop();
      guardRef.current = null;
    };
  }, [
    handleGuardViolation,
    initialData,
    lockedState,
    attemptId,
    restoredId,
    reportClientEvent,
    leaseBlocked,
    pausedMessage,
  ]);

  const handleFinalSubmit = React.useCallback(async () => {
    if (!initialData || lockedStateRef.current || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitError('');
    setSubmitting(true);
    try {
      if (!(await syncPendingOfflineLock())) {
        setSubmitError('Sinyal sesi belum terkonfirmasi. Periksa koneksi lalu coba lagi.');
        autoSubmittedRef.current = false;
        return;
      }
      const flushed = await flushQueue();
      if (!flushed || pendingQueueRef.current.size > 0) {
        autoSubmittedRef.current = false;
        setSubmitError(
          'Masih ada jawaban yang belum terkonfirmasi server. Periksa koneksi lalu coba kumpulkan lagi.',
        );
        return;
      }
      const res = await apiRequest<{
        status: string;
        receiptCode: string;
        submittedAt: string;
      }>(`/attempts/${initialData.attemptId}/submit`, {
        method: 'POST',
        body: JSON.stringify({
          leaseToken: initialData.leaseToken,
          idempotencyKey: submitIdempotencyRef.current,
          confirmUnanswered: true,
        }),
      });
      if (!hasReceipt(res)) {
        setSubmitError('Tanda terima belum lengkap. Periksa koneksi lalu coba kumpulkan lagi.');
        return;
      }
      guardRef.current?.stop();
      await exitExamFullscreen();
      await wipeAllLocalExamData();
      setConfirmOpen(false);
      onFinished({
        receiptCode: res.receiptCode,
        submittedAt: res.submittedAt,
        status: res.status,
        examTitle: initialData.exam.title,
      });
    } catch (err) {
      autoSubmittedRef.current = false;
      if (err instanceof ApiError && err.code === 'ATTEMPT_LOCKED') {
        enterLockedMode({ lockReason: err.message, lockViolationType: 'TAB_OR_APP_SWITCH' });
        return;
      }
      setSubmitError(
        err instanceof ApiError
          ? err.message
          : 'Status pengumpulan belum pasti. Periksa koneksi lalu coba lagi.',
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [enterLockedMode, flushQueue, initialData, onFinished, syncPendingOfflineLock]);

  React.useEffect(() => {
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, []);

  // Countdown tick + milestone announcements + auto-submit cleanly when time hits 0
  React.useEffect(() => {
    if (!initialData || lockedState || leaseBlocked || pausedMessage) return;
    const timer = window.setInterval(() => {
      const next = Math.max(0, Math.floor((deadlineMs - (Date.now() + clockOffsetRef.current)) / 1000));
      setRemainingSec(next);
      if (next === 900) setTimeAnnouncement('Sisa waktu ujian 15 menit.');
      else if (next === 300) setTimeAnnouncement('Sisa waktu ujian 5 menit.');
      else if (next === 60) setTimeAnnouncement('Sisa waktu ujian 1 menit.');
      else if (next === 0) {
        setTimeAnnouncement('Waktu ujian telah habis. Mengumpulkan jawaban.');
        if (!autoSubmittedRef.current) {
          autoSubmittedRef.current = true;
          void handleFinalSubmit();
        }
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [deadlineMs, handleFinalSubmit, initialData, lockedState, leaseBlocked, pausedMessage]);

  // Network listeners (pure offline NEVER locks student!)
  React.useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      void reportClientEvent('NETWORK_ONLINE');
      void syncPendingOfflineLock();
      const jitter = 300 + Math.floor(Math.random() * 1200);
      window.setTimeout(() => void flushQueue(), jitter);
    };
    const onOffline = () => {
      setOnline(false);
      if (pendingQueueRef.current.size > 0) setSyncState('tersimpan_lokal');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [flushQueue, reportClientEvent, syncPendingOfflineLock]);

  // Fallback status check while locked (WebSocket pushes instant ATTEMPT_UNLOCKED; poll is gentle backup)
  const checkUnlockStatus = React.useCallback(async () => {
    if (!lockedState || !attemptId || !navigator.onLine) return;
    setCheckingUnlock(true);
    try {
      if (!(await syncPendingOfflineLock())) return;
      const status = await apiRequest<{
        status: string;
        locked: boolean;
        answeredCount: number;
        totalQuestions: number;
      }>(`/attempts/${attemptId}/lock-status`, { headers: { 'x-attempt-lease': leaseToken } });
      if (['SELESAI', 'REKONSILIASI_TERTUNDA'].includes(status.status)) {
        setLeaseBlocked('Ujian telah berakhir. Lihat tanda terima di daftar ujian.');
        return;
      }
      if (!status.locked && status.status === 'AKTIF') {
        setUnlockReady(true);
      } else {
        setLockedState((prev) =>
          prev
            ? { ...prev, answeredCount: status.answeredCount, totalQuestions: status.totalQuestions }
            : prev,
        );
      }
    } catch {
      // Retry quietly on next cycle
    } finally {
      setCheckingUnlock(false);
    }
  }, [attemptId, lockedState, syncPendingOfflineLock]);

  React.useEffect(() => {
    if (!lockedState || unlockReady) return;
    const poll = window.setInterval(() => void checkUnlockStatus(), 10_000);
    return () => window.clearInterval(poll);
  }, [checkUnlockStatus, lockedState, unlockReady]);

  const handlePinUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attemptId || unlockPin.length !== 6) return;
    setPinError('');
    setPinBusy(true);
    try {
      if (!(await syncPendingOfflineLock())) {
        setPinError('Tunggu sampai sesi tersinkron.');
        return;
      }
      await apiRequest(`/attempts/${attemptId}/unlock-with-pin`, {
        headers: { 'x-attempt-lease': leaseToken },
        method: 'POST',
        body: JSON.stringify({ pin: unlockPin.trim() }),
      });
      await clearOfflineLock(attemptId);
      setUnlockPin('');
      if (examProfile !== 'WEB_PRACTICE') {
        void enterExamFullscreen();
      }
      await onRequestReload(examId, examProfile);
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'PIN tidak sesuai.');
    } finally {
      setPinBusy(false);
    }
  };

  const handleResumeAfterUnlock = async () => {
    if (!(await syncPendingOfflineLock())) return;
    if (examProfile !== 'WEB_PRACTICE') {
      void enterExamFullscreen();
    }
    await onRequestReload(examId, examProfile);
  };

  // =========================================================================
  // LOCKED VIEW — ZERO QUESTIONS IN DOM, CALM APPLE-LEVEL RECOVERY SCREEN
  // =========================================================================
  if (lockedState && !leaseBlocked) {
    return (
      <div className="min-h-dvh bg-background flex items-center justify-center px-5 py-12">
        <section
          id="exam-main"
          aria-labelledby="locked-heading"
          className="w-full max-w-[480px] px-5 py-8 space-y-7"
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-[16px] bg-error-surface text-error-foreground">
            <Lock className="h-6 w-6" />
          </div>

          <div className="space-y-2">
            <h1 id="locked-heading" className="text-[26px] font-semibold text-foreground">
              {unlockReady ? 'Kunci telah dibuka' : 'Ujian dikunci'}
            </h1>
            <p className="text-sm text-muted-foreground leading-relaxed">
              {unlockReady
                ? 'Guru atau pengawas telah membuka kunci sesi Anda. Klik tombol di bawah untuk melanjutkan ujian.'
                : lockedState.offlinePendingSync
                  ? 'Menunggu koneksi untuk mengonfirmasi status sesi dengan pengawas.'
                  : lockedState.lockReason}
            </p>
          </div>

          <div className="rounded-[16px] border border-border bg-background p-5 space-y-2.5 text-sm tabular-nums">
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Ujian</span>
              <span className="font-medium text-foreground text-right">{lockedState.exam.title}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Jawaban aman</span>
              <span className="font-medium text-primary">
                {lockedState.answeredCount} dari {lockedState.totalQuestions} soal tersimpan
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">ID sesi</span>
              <span className="tabular-nums text-xs text-foreground">
                {lockedState.attemptId.slice(0, 8).toUpperCase()}
              </span>
            </div>
          </div>

          {unlockReady ? (
            <Button variant="primary" className="w-full" onClick={() => void handleResumeAfterUnlock()}>
              <Maximize2 className="h-4 w-4" />
              Lanjutkan ujian
            </Button>
          ) : (
            <div className="space-y-5">
              <form onSubmit={handlePinUnlock} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="unlock-pin" className="block text-sm font-medium text-foreground">
                    PIN buka kunci dari pengawas (6 digit)
                  </Label>
                  <InputOTP
                    id="unlock-pin"
                    maxLength={6}
                    value={unlockPin}
                    onChange={(val) => setUnlockPin(val.replace(/\D/g, '').slice(0, 6))}
                    aria-label="PIN buka kunci 6 digit"
                  >
                    <InputOTPGroup>
                      <InputOTPSlot index={0} />
                      <InputOTPSlot index={1} />
                      <InputOTPSlot index={2} />
                      <InputOTPSlot index={3} />
                      <InputOTPSlot index={4} />
                      <InputOTPSlot index={5} />
                    </InputOTPGroup>
                  </InputOTP>
                </div>

                {pinError ? (
                  <p role="alert" className="text-sm text-error-foreground">
                    {pinError}
                  </p>
                ) : null}

                <div className="flex flex-wrap gap-2.5">
                  <Button
                    type="submit"
                    variant="primary"
                    pending={pinBusy}
                    disabled={unlockPin.length !== 6}
                    className="flex-1"
                  >
                    Buka dengan PIN
                  </Button>
                  <Button variant="outline" pending={checkingUnlock} onClick={() => void checkUnlockStatus()}>
                    <RefreshCw className="h-4 w-4" />
                    Periksa
                  </Button>
                </div>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={helpSent}
                  onClick={() => {
                    void reportClientEvent('HELP_REQUESTED', { whileLocked: true });
                    setHelpSent(true);
                  }}
                >
                  {helpSent ? 'Pengawas dipanggil' : 'Panggil pengawas'}
                </Button>
                <Button variant="ghost" size="sm" onClick={onExitToPortal}>
                  Keluar aman
                </Button>
              </div>
            </div>
          )}
        </section>
      </div>
    );
  }

  // =========================================================================
  const needsFullscreen =
    initialData?.webGuardPolicy.requireFullscreen &&
    !initialData.securityVerdict.iosFullscreenFallback &&
    !fullscreen;
  if (
    leaseBlocked ||
    (initialData && (!hasFocus || needsFullscreen || restoredId !== attemptId || pausedMessage))
  ) {
    const blocked = leaseBlocked || pausedMessage;
    return (
      <main
        id="exam-main"
        className="min-h-dvh bg-background text-foreground flex items-center justify-center p-6"
      >
        <section
          aria-labelledby="guard-heading"
          className="mx-auto flex max-w-md flex-col items-center gap-5 text-center"
        >
          <h1 id="guard-heading" className="text-2xl font-semibold tracking-tight">
            {leaseBlocked
              ? 'Sesi berakhir'
              : blocked
                ? 'Sesi dijeda'
                : restoredId !== attemptId
                  ? 'Memeriksa sesi'
                  : needsFullscreen
                    ? 'Aktifkan layar penuh'
                    : 'Kembali ke jendela ujian'}
          </h1>
          <p role="status">{blocked || 'Soal disembunyikan sementara. Waktu ujian tetap berjalan.'}</p>
          {!blocked && needsFullscreen && (
            <Button
              variant="primary"
              className="min-h-12"
              onClick={() => void enterExamFullscreen().then(() => setFullscreen(isFullscreenActive()))}
            >
              <Maximize2 aria-hidden="true" />
              Masuk layar penuh
            </Button>
          )}
          <div className="flex flex-wrap justify-center gap-3">
            <Button
              variant="secondary"
              className="min-h-12"
              onClick={() =>
                void reportClientEvent('HELP_REQUESTED').then(() =>
                  toast.info('Hubungi pengawas di ruang ujian.'),
                )
              }
            >
              Minta bantuan
            </Button>
            <Button
              variant="ghost"
              className="min-h-12"
              onClick={() => {
                void exitExamFullscreen();
                onExitToPortal();
              }}
            >
              Keluar aman
            </Button>
          </div>
        </section>
      </main>
    );
  }
  // ACTIVE EXAM VIEW — CALM, OPAQUE, FULLSCREEN, 7 QUESTION TYPES
  // =========================================================================
  const updateAnswer = async (snapshotId: string, nextAnswer: AnswerPayload, immediateFlush = false) => {
    if (!initialData) return;
    const nextRev = (revisionRef.current[snapshotId] ?? 0) + 1;
    revisionRef.current[snapshotId] = nextRev;
    const idempotencyKey = generateIdempotencyKey();

    setAnswers((prev) => ({ ...prev, [snapshotId]: nextAnswer }));
    setSyncState('berubah_lokal');

    pendingQueueRef.current.set(snapshotId, {
      revision: nextRev,
      idempotencyKey,
      answer: nextAnswer,
    });

    const localWrite = await saveLocalAnswer({
      key: `${initialData.attemptId}:${snapshotId}`,
      attemptId: initialData.attemptId,
      questionSnapshotId: snapshotId,
      revision: nextRev,
      idempotencyKey,
      answer: nextAnswer,
      synced: false,
      updatedAt: new Date().toISOString(),
    });

    if (pendingQueueRef.current.get(snapshotId)?.revision !== nextRev) return;
    if (!localWrite.ok) {
      setSyncState('gagal_lokal');
      void reportClientEvent('STORAGE_WRITE_ERROR', { quotaError: localWrite.quotaError });
    } else if (!navigator.onLine) {
      setSyncState('tersimpan_lokal');
    }

    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    if (immediateFlush) {
      void flushQueue();
    } else {
      debounceRef.current = window.setTimeout(() => void flushQueue(), 450);
    }
  };

  const currentQuestion = questions[currentIdx];
  const currentAns = currentQuestion ? (answers[currentQuestion.snapshotId] ?? {}) : {};
  const currentRev = currentQuestion ? updatedQuestionIds[currentQuestion.snapshotId] : undefined;

  const syncStatusView = (): { tone: 'ok' | 'warning' | 'error' | 'info'; label: string } => {
    if (syncState === 'gagal_lokal') return { tone: 'error', label: 'Gagal simpan lokal' };
    if (!online) return { tone: 'warning', label: 'Offline. Jangan tutup halaman' };
    if (syncState === 'tersimpan_lokal') return { tone: 'warning', label: 'Belum dikonfirmasi server' };
    if (!lastSavedAt && syncState === 'belum_diisi') return { tone: 'info', label: 'Belum ada jawaban' };
    if (syncState === 'menunggu_ack' || syncState === 'berubah_lokal') {
      return { tone: 'info', label: 'Menyimpan...' };
    }
    return {
      tone: 'ok',
      label: lastSavedAt ? `Tersimpan pukul ${formatTimeShort(lastSavedAt)}` : 'Belum ada jawaban',
    };
  };

  const statusMeta = syncStatusView();
  const watermarkText = initialData
    ? `${initialData.studentIdentifier} · ${initialData.exam.roomCode} · ${initialData.attemptId.slice(0, 6).toUpperCase()}`
    : '';

  // Compute active ordering sequence for ORDERING question
  const currentOrderingIds =
    currentQuestion?.type === 'ORDERING'
      ? currentAns.orderedIds && currentAns.orderedIds.length === (currentQuestion.orderingItems?.length ?? 0)
        ? currentAns.orderedIds
        : (currentQuestion.orderingItems ?? []).map((it) => it.id)
      : [];

  const moveOrderingStep = (fromIdx: number, toIdx: number) => {
    if (!currentQuestion || !currentQuestion.orderingItems) return;
    if (toIdx < 0 || toIdx >= currentOrderingIds.length) return;
    const nextIds = [...currentOrderingIds];
    const [moved] = nextIds.splice(fromIdx, 1);
    nextIds.splice(toIdx, 0, moved);
    void updateAnswer(currentQuestion.snapshotId, { ...currentAns, orderedIds: nextIds }, true);
  };

  const questionGrid = (
    <div className="space-y-5">
      <Progress value={answeredCount} max={questions.length} label="Dijawab" />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-2">
        {questions.map((q, idx) => {
          const done = isAnswered(q.snapshotId);
          const flagged = Boolean(answers[q.snapshotId]?.flagged);
          const revised = Boolean(updatedQuestionIds[q.snapshotId]);
          const active = !reviewMode && idx === currentIdx;
          const backBlocked = !initialData?.exam.allowBackNavigation && idx < currentIdx;
          return (
            <Button
              variant="plain"
              key={q.snapshotId}
              type="button"
              disabled={backBlocked}
              onClick={() => goToQuestion(idx)}
              aria-label={`Soal ${q.number}${done ? ', dijawab' : ', kosong'}${flagged ? ', ragu' : ''}${revised ? ', diperbarui guru' : ''}`}
              aria-current={active ? 'step' : undefined}
              className={cn(
                'krz-pressable min-h-11 rounded-[12px] border text-sm font-medium tabular-nums cursor-pointer flex items-center justify-center relative disabled:opacity-40 disabled:cursor-not-allowed',
                active
                  ? 'border-primary bg-primary text-primary-foreground font-bold'
                  : done
                    ? 'border-primary bg-secondary text-primary underline underline-offset-4'
                    : 'border-border bg-card text-foreground krz-hover-surface',
              )}
            >
              {q.number}
              {flagged ? (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-[2px] bg-warning-foreground"
                />
              ) : null}
              {revised ? (
                <span
                  aria-hidden="true"
                  className="absolute bottom-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-info-foreground"
                />
              ) : null}
            </Button>
          );
        })}
      </div>
      <Button
        variant={reviewMode ? 'secondary' : 'outline'}
        className="w-full px-1"
        onClick={() => {
          guardRef.current?.markInternalUiAction(500);
          setReviewMode(true);
          setDrawerOpen(false);
        }}
      >
        Tinjau & kumpulkan
      </Button>
    </div>
  );

  return (
    <div className="min-h-dvh bg-background flex flex-col relative krz-exam-protected">
      <Button variant="plain" asChild>
        <a href="#exam-main" className="skip-link">
          Langsung ke soal
        </a>
      </Button>

      {/* Screenshot shortcut instant blackout curtain (1.5s) */}
      {blackoutActive ? (
        <div aria-hidden="true" data-karizmi-safe="true" className="fixed inset-0 z-[90] bg-foreground" />
      ) : null}

      {/* Ultra-subtle Dynamic Forensic Watermark */}
      {initialData?.webGuardPolicy.enableWatermark ? (
        <div
          aria-hidden="true"
          data-karizmi-safe="true"
          className="pointer-events-none fixed inset-0 z-10 overflow-hidden select-none opacity-[0.045]"
        >
          <div className="grid grid-cols-3 gap-24 -rotate-12 scale-125 py-16 text-xs font-semibold  text-foreground">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="whitespace-nowrap text-center tabular-nums">
                {watermarkText}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div role="status" aria-live="polite" className="sr-only">
        {timeAnnouncement}
      </div>

      {/* Calm Exam HUD */}
      <header className="sticky top-0 z-30 border-b border-border bg-card">
        <div className="max-w-[1080px] mx-auto px-4 sm:px-8 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-4">
          <div className="min-w-0 flex flex-wrap items-center justify-between sm:block gap-2">
            <h1 className="font-semibold text-base text-foreground break-words tracking-tight">
              {examTitle}
            </h1>
            <div role="status" aria-live="polite" className="mt-1">
              <StatusIndicator tone={statusMeta.tone} label={statusMeta.label} className="text-xs" />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0">
            <div
              aria-label="Sisa waktu"
              className={cn(
                'tabular-nums text-sm sm:text-base font-semibold px-3.5 py-2 rounded-[14px] border',
                remainingSec <= 300
                  ? 'bg-warning border-warning-foreground/30 text-warning-foreground'
                  : 'bg-background border-border text-foreground',
              )}
            >
              {formatCountdown(remainingSec)}
            </div>

            {online && (syncState === 'tersimpan_lokal' || syncState === 'gagal_lokal') && (
              <Button variant="secondary" size="sm" onClick={() => void flushQueue()}>
                Coba simpan lagi
              </Button>
            )}
            <Sheet
              open={drawerOpen}
              onOpenChange={(o) => {
                guardRef.current?.markInternalUiAction(600);
                setDrawerOpen(o);
              }}
            >
              <SheetTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Daftar soal, ${answeredCount} dari ${questions.length} dijawab`}
                  className="lg:hidden"
                >
                  <Grid2x2 className="h-4 w-4" />
                  <span className="tabular-nums">
                    {answeredCount}/{questions.length}
                  </span>
                </Button>
              </SheetTrigger>
              <SheetContent title="Daftar soal" side="right">
                {questionGrid}
              </SheetContent>
            </Sheet>

            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                guardRef.current?.markInternalUiAction(800);
                setHelpOpen(true);
              }}
              aria-label="Bantuan ujian"
            >
              <HelpCircle className="h-4 w-4" />
              <span className="hidden sm:inline">Bantuan</span>
            </Button>
          </div>
        </div>
      </header>

      {!confirmOpen && submitError && (
        <div
          role="alert"
          className="mx-auto max-w-[1080px] flex flex-wrap items-center justify-between gap-3 bg-warning px-4 py-3 text-sm text-warning-foreground"
        >
          <span>{submitError}</span>
          <Button variant="outline" onClick={() => setConfirmOpen(true)}>
            Tinjau pengumpulan
          </Button>
        </div>
      )}

      {/* Live Teacher Announcement Banner (dismissible, calm) */}
      {announcementBanner ? (
        <div role="status" className="bg-info border-b border-info-foreground/15 px-4 py-3 z-20">
          <div className="max-w-[1080px] mx-auto flex items-center justify-between gap-3 text-sm text-info-foreground">
            <span>
              <strong>Pengumuman guru:</strong> {announcementBanner}
            </span>
            <Button
              variant="plain"
              type="button"
              aria-label="Tutup pengumuman"
              onClick={() => setAnnouncementBanner(null)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] hover:bg-info-foreground/10 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>
      ) : null}

      {/* Calm Idle Screen-Sleep Exemption Recovery Banner */}
      {idleBanner ? (
        <div role="status" className="bg-info border-b border-info-foreground/15 px-4 py-3 z-20">
          <div className="max-w-[1080px] mx-auto flex flex-wrap items-center justify-between gap-3 text-sm text-info-foreground">
            <span>{idleBanner}</span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setIdleBanner(null);
                void guardRef.current?.reenterFullscreen();
                void reportClientEvent('FULLSCREEN_RESTORED');
              }}
            >
              <Maximize2 className="h-4 w-4" />
              Lanjutkan layar penuh
            </Button>
          </div>
        </div>
      ) : null}

      <div className="flex-1 w-full max-w-[1080px] mx-auto px-4 sm:px-8 py-8 sm:py-12 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_min(32%,19rem)] gap-10 items-start relative z-20">
        <div id="exam-main" className="min-w-0">
          {reviewMode ? (
            <section className="py-3 space-y-8 max-w-[680px] mx-auto">
              <div className="space-y-2">
                <h2 className="text-2xl font-semibold">Tinjau jawaban</h2>
                <p className="flex flex-wrap gap-2 text-sm text-muted-foreground tabular-nums">
                  <Badge variant="secondary">
                    {answeredCount} dari {questions.length} dijawab
                  </Badge>
                  <Badge>{unansweredCount} kosong</Badge>
                  <Badge>{flaggedCount} ditandai ragu</Badge>
                </p>
              </div>

              <div className="divide-y divide-border border-t border-b border-border">
                {questions.map((q, idx) => {
                  const done = isAnswered(q.snapshotId);
                  const flagged = Boolean(answers[q.snapshotId]?.flagged);
                  const backBlocked = !initialData?.exam.allowBackNavigation && idx < currentIdx;
                  return (
                    <Button
                      variant="plain"
                      key={q.snapshotId}
                      type="button"
                      disabled={backBlocked}
                      onClick={() => goToQuestion(idx)}
                      className="krz-hover-row w-full min-h-12 py-3.5 px-3 flex flex-wrap items-center justify-between gap-4 text-left cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <span className="text-sm font-medium text-foreground tabular-nums">
                        Soal {q.number}
                      </span>
                      <StatusIndicator
                        tone={flagged ? 'warning' : done ? 'ok' : 'neutral'}
                        label={flagged ? 'Ragu' : done ? 'Dijawab' : 'Belum diisi'}
                      />
                    </Button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <Button variant="outline" onClick={() => setReviewMode(false)}>
                  Kembali ke soal
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    guardRef.current?.markInternalUiAction(800);
                    setConfirmOpen(true);
                  }}
                  disabled={Boolean(leaseBlocked)}
                >
                  Kumpulkan jawaban
                </Button>
              </div>
            </section>
          ) : currentQuestion ? (
            <article className="py-3 space-y-7 max-w-[680px] mx-auto">
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
                <span className="font-medium text-foreground tabular-nums">
                  Soal {currentQuestion.number} dari {questions.length}
                </span>
                <div className="flex items-center gap-3 tabular-nums">
                  {currentRev || (currentQuestion.version && currentQuestion.version > 1) ? (
                    <StatusIndicator
                      tone="info"
                      label={`Diperbarui guru (v${currentRev || currentQuestion.version})`}
                      className="text-xs"
                    />
                  ) : null}
                  {currentQuestion.isBonus ? (
                    <StatusIndicator tone="ok" label="Soal bonus" className="text-xs" />
                  ) : null}
                  <span>{currentQuestion.points} poin</span>
                </div>
              </div>

              {currentQuestion.imageUrl ? (
                <img
                  src={currentQuestion.imageUrl}
                  alt={currentQuestion.imageAlt || `Gambar soal ${currentQuestion.number}`}
                  className="max-w-full rounded-[16px] border border-border"
                />
              ) : null}

              {currentQuestion.type === 'MULTIPLE_CHOICE' ||
              currentQuestion.type === 'MULTIPLE_SELECT' ||
              currentQuestion.type === 'TRUE_FALSE' ? (
                <ChoiceGroup
                  legend={<MathText text={currentQuestion.stem} />}
                  legendRef={legendRef}
                  name={`q-${currentQuestion.snapshotId}`}
                  mode={currentQuestion.type === 'MULTIPLE_SELECT' ? 'multiple' : 'single'}
                  options={currentQuestion.options}
                  selectedIds={currentAns.selectedOptionIds ?? []}
                  disabled={Boolean(leaseBlocked)}
                  onChange={(ids) =>
                    void updateAnswer(
                      currentQuestion.snapshotId,
                      { ...currentAns, selectedOptionIds: ids },
                      true,
                    )
                  }
                />
              ) : currentQuestion.type === 'MATCHING' ? (
                <div className="space-y-5">
                  <h2
                    ref={questionTitleRef}
                    tabIndex={-1}
                    className="text-[19px] sm:text-[21px] leading-[1.52] font-medium text-foreground focus:outline-none"
                  >
                    <MathText text={currentQuestion.stem} />
                  </h2>
                  <div className="space-y-3">
                    {(currentQuestion.matchingLefts ?? []).map((item) => {
                      const selectedVal = currentAns.matchingPairs?.[item.id] ?? '';
                      return (
                        <div
                          key={item.id}
                          className="rounded-[16px] border border-border bg-background/60 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 items-center"
                        >
                          <div className="text-sm font-medium text-foreground">
                            <MathText text={item.left} />
                          </div>
                          <SelectField
                            aria-label={`Pasangan untuk ${item.left}`}
                            value={selectedVal}
                            disabled={Boolean(leaseBlocked)}
                            onValueChange={(value) => {
                              const nextMap = {
                                ...(currentAns.matchingPairs ?? {}),
                                [item.id]: value,
                              };
                              void updateAnswer(
                                currentQuestion.snapshotId,
                                { ...currentAns, matchingPairs: nextMap },
                                true,
                              );
                            }}
                          >
                            <SelectItem value="">Pilih pasangan...</SelectItem>
                            {(currentQuestion.matchingRightChoices ?? []).map((choice) => (
                              <SelectItem key={choice} value={choice} textValue={choice}>
                                <MathText text={choice} />
                              </SelectItem>
                            ))}
                          </SelectField>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : currentQuestion.type === 'ORDERING' ? (
                <div className="space-y-5">
                  <h2
                    ref={questionTitleRef}
                    tabIndex={-1}
                    className="text-[19px] sm:text-[21px] leading-[1.52] font-medium text-foreground focus:outline-none"
                  >
                    <MathText text={currentQuestion.stem} />
                  </h2>
                  <div className="space-y-2.5">
                    {currentOrderingIds.map((id, idx) => {
                      const item = (currentQuestion.orderingItems ?? []).find((x) => x.id === id);
                      if (!item) return null;
                      return (
                        <div
                          key={id}
                          className="rounded-[16px] border border-border bg-background/60 px-4 py-3 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-secondary text-xs font-semibold text-primary tabular-nums">
                              {idx + 1}
                            </span>
                            <span className="text-sm text-foreground">
                              <MathText text={item.text} />
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <Button
                              variant="plain"
                              type="button"
                              aria-label={`Pindahkan ${item.text} ke atas`}
                              disabled={idx === 0 || Boolean(leaseBlocked)}
                              onClick={() => moveOrderingStep(idx, idx - 1)}
                              className="krz-pressable krz-hover-surface flex h-11 w-11 items-center justify-center rounded-[12px] border border-border bg-card text-foreground disabled:opacity-35 cursor-pointer"
                            >
                              <ArrowUp className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="plain"
                              type="button"
                              aria-label={`Pindahkan ${item.text} ke bawah`}
                              disabled={idx === currentOrderingIds.length - 1 || Boolean(leaseBlocked)}
                              onClick={() => moveOrderingStep(idx, idx + 1)}
                              className="krz-pressable krz-hover-surface flex h-11 w-11 items-center justify-center rounded-[12px] border border-border bg-card text-foreground disabled:opacity-35 cursor-pointer"
                            >
                              <ArrowDown className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {!currentAns.orderedIds || currentAns.orderedIds.length === 0 ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={Boolean(leaseBlocked)}
                      onClick={() =>
                        void updateAnswer(
                          currentQuestion.snapshotId,
                          { ...currentAns, orderedIds: currentOrderingIds },
                          true,
                        )
                      }
                    >
                      <Check className="h-4 w-4" />
                      Simpan urutan saat ini
                    </Button>
                  ) : null}
                </div>
              ) : (
                <div className="space-y-5">
                  <h2
                    ref={questionTitleRef}
                    tabIndex={-1}
                    className="text-[19px] sm:text-[21px] leading-[1.52] font-medium text-foreground focus:outline-none"
                  >
                    <MathText text={currentQuestion.stem} />
                  </h2>
                  {currentQuestion.type === 'SHORT_ANSWER' ? (
                    <Input
                      label="Jawaban singkat"
                      placeholder="Ketik jawaban"
                      value={currentAns.textAnswer ?? ''}
                      disabled={Boolean(leaseBlocked)}
                      onChange={(e) =>
                        void updateAnswer(currentQuestion.snapshotId, {
                          ...currentAns,
                          textAnswer: e.target.value,
                        })
                      }
                    />
                  ) : (
                    <Textarea
                      label="Jawaban uraian"
                      placeholder="Tuliskan jawaban Anda"
                      rows={6}
                      value={currentAns.textAnswer ?? ''}
                      disabled={Boolean(leaseBlocked)}
                      onChange={(e) =>
                        void updateAnswer(currentQuestion.snapshotId, {
                          ...currentAns,
                          textAnswer: e.target.value,
                        })
                      }
                    />
                  )}
                </div>
              )}

              <div className="pt-5 flex flex-wrap items-center justify-between gap-3">
                <Button
                  variant={currentAns.flagged ? 'secondary' : 'ghost'}
                  size="sm"
                  onClick={() =>
                    void updateAnswer(
                      currentQuestion.snapshotId,
                      { ...currentAns, flagged: !currentAns.flagged },
                      true,
                    )
                  }
                >
                  <Flag className="h-4 w-4" />
                  {currentAns.flagged ? 'Ditandai ragu' : 'Tandai ragu'}
                </Button>

                <div className="flex flex-wrap items-center gap-2.5">
                  {initialData?.exam.allowBackNavigation && currentIdx > 0 ? (
                    <Button variant="outline" onClick={() => goToQuestion(currentIdx - 1)}>
                      Sebelumnya
                    </Button>
                  ) : null}

                  {currentIdx < questions.length - 1 ? (
                    <Button variant="primary" onClick={() => goToQuestion(currentIdx + 1)}>
                      Berikutnya
                    </Button>
                  ) : (
                    <Button variant="primary" onClick={() => setReviewMode(true)}>
                      Tinjau & kumpulkan
                    </Button>
                  )}
                </div>
              </div>
            </article>
          ) : null}
        </div>

        {/* Desktop calm question rail */}
        <aside className="hidden lg:block sticky top-24 max-h-[calc(100dvh-7rem)] overflow-y-auto p-3">
          {questionGrid}
        </aside>
      </div>

      {/* Moderate Mode First-Warning Dialog */}
      <Dialog open={Boolean(warningModal)} onOpenChange={(o) => !o && setWarningModal(null)}>
        <DialogContent title="Peringatan pengamanan">
          {warningModal ? (
            <div className="space-y-5">
              <div className="flex items-start gap-3 rounded-[16px] bg-warning p-4 text-sm text-warning-foreground">
                <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-medium">{warningModal.reason}</p>
                  <p>Pelanggaran berikutnya akan mengunci ujian hingga guru atau pengawas membukanya.</p>
                </div>
              </div>
              <Button
                variant="primary"
                className="w-full"
                onClick={() => {
                  setWarningModal(null);
                  void guardRef.current?.reenterFullscreen();
                }}
              >
                Mengerti, lanjutkan ujian
              </Button>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* 2-step destructive confirmation dialog */}
      <Dialog
        open={confirmOpen}
        onOpenChange={(o) => {
          if (submitting && !o) return;
          guardRef.current?.markInternalUiAction(600);
          setConfirmOpen(o);
        }}
      >
        <DialogContent
          title="Kumpulkan jawaban sekarang?"
          description={
            unansweredCount > 0
              ? `Masih ada ${unansweredCount} soal kosong. Setelah dikumpulkan, jawaban tidak dapat diubah.`
              : `Seluruh ${questions.length} soal sudah diisi. Setelah dikumpulkan, jawaban tidak dapat diubah.`
          }
        >
          {submitError ? (
            <p
              role="alert"
              className="mb-4 rounded-[12px] bg-error-surface px-4 py-3 text-sm text-error-foreground"
            >
              {submitError}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={submitting}>
              Batal
            </Button>
            <Button variant="primary" pending={submitting} onClick={() => void handleFinalSubmit()}>
              <Check className="h-4 w-4" />
              Ya, kumpulkan
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Calm Help & Safe Exit Dialog */}
      <Dialog
        open={helpOpen}
        onOpenChange={(o) => {
          guardRef.current?.markInternalUiAction(600);
          setHelpOpen(o);
        }}
      >
        <DialogContent title="Bantuan sesi">
          <div className="space-y-5 text-sm">
            <div className="rounded-[16px] border border-border bg-background p-5 space-y-2.5 tabular-nums">
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">ID sesi</span>
                <span className="tabular-nums text-xs font-medium">
                  {attemptId.slice(0, 8).toUpperCase()}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Pengamanan</span>
                <span className="font-medium text-right">
                  {initialData?.securityVerdict.statusLabel || 'Pengamanan web aktif'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Koneksi</span>
                <span className="font-medium">{online ? 'Tersambung' : 'Terputus'}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <Button
                variant="outline"
                onClick={() => {
                  void reportClientEvent('HELP_REQUESTED');
                  setHelpOpen(false);
                }}
              >
                Panggil pengawas
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  guardRef.current?.stop();
                  void exitExamFullscreen();
                  onExitToPortal();
                }}
              >
                Keluar aman
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
