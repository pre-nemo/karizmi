export const ROLES = [
  'STUDENT',
  'TEACHER',
  'PROCTOR',
  'INSTITUTION_ADMIN',
  'PLATFORM_ADMIN',
] as const;

export type UserRole = (typeof ROLES)[number];

export const SECURITY_PROFILES = [
  'WEB_STRICT',
  'WEB_MODERATE',
  'WEB_PRACTICE',
] as const;

export type SecurityProfile = (typeof SECURITY_PROFILES)[number];

export const ATTEMPT_STATUSES = [
  'TERJADWAL',
  'PRA_CEK',
  'DITAHAN_PRASYARAT',
  'AKTIF',
  'TERKUNCI_PELANGGARAN',
  'JEDA_AMAN',
  'FINALISASI',
  'SELESAI',
  'REKONSILIASI_TERTUNDA',
  'DIBATALKAN_SAH',
] as const;

export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

export const VIOLATION_TYPES = [
  'FULLSCREEN_EXIT',
  'TAB_OR_APP_SWITCH',
  'DUPLICATE_TAB',
  'CLIPBOARD_BLOCKED',
  'CONTEXT_MENU_BLOCKED',
  'DEVTOOLS_OR_SHORTCUT',
  'SPLIT_SCREEN_DETECTED',
  'SCREENSHOT_SHORTCUT',
  'DOM_TAMPERING',
  'MULTI_MONITOR_DETECTED',
  'OFFLINE_VIOLATION_SYNCED',
] as const;

export type ViolationType = (typeof VIOLATION_TYPES)[number];

export const EXEMPTION_TYPES = [
  'IDLE_SCREEN_SLEEP',
  'VIRTUAL_KEYBOARD_RESIZE',
  'ORIENTATION_CHANGE',
  'ZOOM_CHANGE',
  'IOS_FULLSCREEN_UNSUPPORTED',
  'SCREEN_READER_ACCOMMODATION',
] as const;

export type ExemptionType = (typeof EXEMPTION_TYPES)[number];

export interface WebGuardPolicy {
  maxViolationsBeforeLock: number;
  idleGraceSeconds: number;
  pauseTimerOnLock: boolean;
  requireFullscreen: boolean;
  blockClipboard: boolean;
  blockContextMenu: boolean;
  detectSplitScreen: boolean;
  detectDevtools: boolean;
  detectMultiMonitor: boolean;
  detectDomTampering: boolean;
  enableWatermark: boolean;
}

export const QUESTION_TYPES = [
  'MULTIPLE_CHOICE',
  'MULTIPLE_SELECT',
  'TRUE_FALSE',
  'SHORT_ANSWER',
  'MATCHING',
  'ORDERING',
  'ESSAY',
] as const;

export type QuestionType = (typeof QUESTION_TYPES)[number];

export const DIFFICULTY_LEVELS = ['EASY', 'MEDIUM', 'HARD'] as const;
export type DifficultyLevel = (typeof DIFFICULTY_LEVELS)[number];

export const ELIGIBILITY_MODES = ['ALL_STUDENTS', 'CLASS', 'SELECTED'] as const;
export type EligibilityMode = (typeof ELIGIBILITY_MODES)[number];

export const EVIDENCE_SOURCES = [
  'SERVER_VERIFIED',
  'ADMIN_CONFIG',
  'CLIENT_SIGNAL',
  'HUMAN_OBSERVATION',
] as const;

export type EvidenceSource = (typeof EVIDENCE_SOURCES)[number];

export const SYNC_STATES = [
  'belum_diisi',
  'berubah_lokal',
  'menunggu_ack',
  'tersimpan',
  'tersimpan_lokal',
  'gagal_lokal',
] as const;

export type AnswerSyncState = (typeof SYNC_STATES)[number];

export const APPEAL_STATUSES = [
  'DIAJUKAN',
  'DITINJAU',
  'DISETUJUI',
  'DITOLAK',
] as const;

export type AppealStatus = (typeof APPEAL_STATUSES)[number];

export interface QuestionOption {
  id: string;
  label: string;
  text: string;
}

export interface MatchingPair {
  id: string;
  left: string;
  right: string;
}

export interface OrderingItem {
  id: string;
  text: string;
}

export interface QuestionConfig {
  matchingPairs?: MatchingPair[];
  orderingItems?: OrderingItem[];
  caseSensitive?: boolean;
}

export interface AnswerPayload {
  selectedOptionIds?: string[];
  textAnswer?: string;
  /** Map of left pair ID -> chosen right text (for MATCHING) */
  matchingPairs?: Record<string, string>;
  /** Ordered list of item IDs from first to last (for ORDERING) */
  orderedIds?: string[];
  flagged?: boolean;
}

export interface LiveQuestionPatchPayload {
  snapshotId: string;
  version: number;
  type: QuestionType;
  stem: string;
  imageUrl?: string | null;
  imageAlt?: string | null;
  options: QuestionOption[];
  matchingLefts?: Array<{ id: string; left: string }>;
  matchingRightChoices?: string[];
  orderingItems?: OrderingItem[];
  points: number;
  isBonus: boolean;
  resetStudentAnswers: boolean;
  changeNote: string;
}

export type WsServerMessage =
  | { type: 'CONNECTED'; examId: string; role: UserRole; serverTime: string }
  | { type: 'PONG'; serverTime: string }
  | {
      type: 'ROOM_EVENT';
      event: {
        id: number;
        examId: string;
        attemptId: string | null;
        userId: string | null;
        eventType: string;
        evidenceSource: string;
        message: string;
        metadata: Record<string, unknown>;
        createdAt: string;
      };
    }
  | {
      type: 'ATTEMPT_LOCKED';
      attemptId: string;
      userId: string;
      studentName: string;
      violationType: string;
      lockReason: string;
      lockedAt: string;
      violationCount: number;
    }
  | {
      type: 'ATTEMPT_UNLOCKED';
      attemptId: string;
      extraMinutesAdded: number;
      dismissedAsFalsePositive: boolean;
      message: string;
      serverTime: string;
    }
  | {
      type: 'QUESTION_UPDATED';
      examId: string;
      patch: LiveQuestionPatchPayload;
      updatedAt: string;
    }
  | {
      type: 'EXTRA_TIME_GRANTED';
      attemptId: string;
      extraMinutesAdded: number;
      newDeadlineAt: string;
      reason: string;
    }
  | {
      type: 'ROOM_ANNOUNCEMENT';
      id: string;
      examId: string;
      senderName: string;
      message: string;
      createdAt: string;
    }
  | {
      type: 'PARTICIPANT_PROGRESS';
      attemptId: string;
      userId: string;
      currentQuestionNumber: number;
      answeredCount: number;
      updatedAt: string;
    }
  | {
      type: 'ATTEMPT_STATE_CHANGED';
      attemptId: string;
      status: AttemptStatus;
      message: string;
    };

export type WsClientMessage =
  | { type: 'PING' }
  | { type: 'PROGRESS'; currentQuestionNumber: number; answeredCount: number };

export interface AuthUser {
  id: string;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  identifier: string;
  fullName: string;
  email: string | null;
  role: UserRole;
  mfaEnabled: boolean;
  locale: 'id' | 'en';
}
