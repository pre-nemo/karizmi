import { z } from 'zod';
import {
  APPEAL_STATUSES,
  DIFFICULTY_LEVELS,
  ELIGIBILITY_MODES,
  EVIDENCE_SOURCES,
  EXEMPTION_TYPES,
  QUESTION_TYPES,
  ROLES,
  SECURITY_PROFILES,
  VIOLATION_TYPES,
} from './types.js';

export const LoginSchema = z.object({
  tenantSlug: z.string().min(2).max(64).trim().toLowerCase(),
  identifier: z.string().min(1).max(120).trim(),
  password: z.string().min(4).max(128),
  totpCode: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
});

export const StudentCodeLoginSchema = z.object({
  tenantSlug: z.string().min(2).max(64).trim().toLowerCase(),
  identifier: z.string().min(1).max(120).trim(),
  pin: z.string().min(4).max(64),
  roomCode: z.string().min(4).max(24).trim().toUpperCase().optional(),
});

export const CreateUserSchema = z.object({
  identifier: z.string().min(1).max(80).trim(),
  fullName: z.string().min(2).max(120).trim(),
  email: z.string().email().max(160).optional().nullable(),
  role: z.enum(ROLES),
  password: z.string().min(6).max(128),
  classId: z.string().uuid().optional().nullable(),
  isMinor: z.boolean().default(false),
});

export const CreateClassSchema = z.object({
  name: z.string().min(1).max(80).trim(),
  gradeLevel: z.string().min(1).max(40).trim(),
  academicYear: z.string().min(4).max(20).trim(),
});

export const QuestionOptionSchema = z.object({
  id: z.string().min(1).max(32),
  label: z.string().min(1).max(8),
  text: z.string().min(1).max(2000),
});

export const MatchingPairSchema = z.object({
  id: z.string().min(1).max(32),
  left: z.string().min(1).max(500).trim(),
  right: z.string().min(1).max(500).trim(),
});

export const OrderingItemSchema = z.object({
  id: z.string().min(1).max(32),
  text: z.string().min(1).max(500).trim(),
});

export const CreateQuestionCollectionSchema = z.object({
  name: z.string().min(2).max(100).trim(),
  subject: z.string().min(1).max(80).trim(),
  description: z.string().max(400).optional().default(''),
});

const SafeMediaUrl = z
  .string()
  .max(500)
  .regex(
    /^\/api\/media\/[a-f0-9-]{36}\.(png|jpg|webp)$/,
    'URL gambar harus berasal dari unggahan media Karizmi.',
  );

export const CreateQuestionSchema = z.object({
  subject: z.string().min(1).max(80).trim(),
  topic: z.string().max(80).trim().optional().default(''),
  collectionId: z.string().uuid().optional().nullable(),
  difficulty: z.enum(DIFFICULTY_LEVELS).optional().default('MEDIUM'),
  tags: z.array(z.string().min(1).max(40).trim()).max(12).optional().default([]),
  type: z.enum(QUESTION_TYPES),
  stem: z.string().min(3).max(8000),
  imageUrl: SafeMediaUrl.optional().nullable(),
  imageAlt: z.string().max(300).optional().nullable(),
  options: z.array(QuestionOptionSchema).max(10).default([]),
  correctOptionIds: z.array(z.string()).default([]),
  acceptedAnswers: z.array(z.string().min(1).max(300)).default([]),
  caseSensitive: z.boolean().optional().default(false),
  matchingPairs: z.array(MatchingPairSchema).max(12).optional().default([]),
  orderingItems: z.array(OrderingItemSchema).max(12).optional().default([]),
  points: z.number().min(0.5).max(1000).default(10),
  rubric: z.string().max(2000).optional().default(''),
  explanation: z.string().max(3000).optional().default(''),
});

export const UpdateQuestionSchema = CreateQuestionSchema.partial().refine(
  (d) => Object.keys(d).length > 0,
  'Minimal satu bidang soal harus diubah.',
);

export const LiveReviseSnapshotSchema = z.object({
  expectedVersion: z.number().int().positive().optional(),
  stem: z.string().min(3).max(8000),
  imageUrl: SafeMediaUrl.optional().nullable(),
  imageAlt: z.string().max(300).optional().nullable(),
  options: z.array(QuestionOptionSchema).max(10).optional(),
  correctOptionIds: z.array(z.string()).optional(),
  acceptedAnswers: z.array(z.string().min(1).max(300)).optional(),
  matchingPairs: z.array(MatchingPairSchema).max(12).optional(),
  orderingItems: z.array(OrderingItemSchema).max(12).optional(),
  points: z.number().min(0.5).max(1000).optional(),
  isBonus: z.boolean().optional().default(false),
  resetStudentAnswers: z.boolean().optional().default(false),
  reason: z.string().min(3).max(400).trim(),
  changeNoteForStudents: z.string().max(240).trim().optional().default(''),
});

export const WebGuardPolicySchema = z.object({
  maxViolationsBeforeLock: z.number().int().min(0).max(10).default(1),
  idleGraceSeconds: z.number().int().min(15).max(300).default(45),
  pauseTimerOnLock: z.boolean().default(false),
  requireFullscreen: z.boolean().default(true),
  blockClipboard: z.boolean().default(true),
  blockContextMenu: z.boolean().default(true),
  detectSplitScreen: z.boolean().default(true),
  detectDevtools: z.boolean().default(true),
  detectMultiMonitor: z.boolean().default(false),
  detectDomTampering: z.boolean().default(true),
  enableWatermark: z.boolean().default(true),
});

export const CreateExamSchema = z.object({
  title: z.string().min(3).max(160).trim(),
  subject: z.string().min(1).max(80).trim(),
  classId: z.string().uuid().optional().nullable(),
  classIds: z.array(z.string().uuid()).max(30).optional().default([]),
  eligibilityMode: z.enum(ELIGIBILITY_MODES).optional().default('CLASS'),
  participantUserIds: z.array(z.string().uuid()).max(2000).optional().default([]),
  instructions: z.string().max(4000).default(''),
  durationMinutes: z.number().int().min(5).max(480),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  securityProfile: z.enum(SECURITY_PROFILES).default('WEB_STRICT'),
  requireProctorApproval: z.boolean().default(false),
  randomizeQuestions: z.boolean().default(true),
  randomizeOptions: z.boolean().default(true),
  allowBackNavigation: z.boolean().default(true),
  showReviewBeforeSubmit: z.boolean().default(true),
  showResultsAfterClose: z.boolean().default(false),
  gracePeriodSeconds: z.number().int().min(0).max(900).default(60),
  questionIds: z.array(z.string().uuid()).min(1),
  securityPolicy: WebGuardPolicySchema.partial().optional(),
});

export const UpdateExamParticipantsSchema = z.object({
  eligibilityMode: z.enum(ELIGIBILITY_MODES),
  classId: z.string().uuid().optional().nullable(),
  classIds: z.array(z.string().uuid()).max(30).optional().default([]),
  participantUserIds: z.array(z.string().uuid()).max(2000).optional().default([]),
});

export const RoomAnnouncementSchema = z.object({
  message: z.string().min(3).max(500).trim(),
});

export const UpsertAccommodationSchema = z.object({
  userId: z.string().uuid(),
  extraMinutes: z.number().int().min(0).max(240).default(0),
  allowScreenReaderMode: z.boolean().default(false),
  notes: z.string().max(500).default(''),
});

export const PreflightReportSchema = z.object({
  profile: z.enum(SECURITY_PROFILES).optional(),
  adapterVersion: z.string().min(1).max(32).default('karizmi-web-guard/2.0'),
  platform: z.enum(['WEB', 'WEB_MOBILE', 'WEB_IOS_SAFARI']).default('WEB'),
  browserInfo: z.string().max(240),
  indexedDbAvailable: z.boolean(),
  online: z.boolean(),
  viewportWidth: z.number().int().min(200).max(8000),
  viewportHeight: z.number().int().min(200).max(8000),
  fullscreenSupported: z.boolean().default(true),
  wakeLockSupported: z.boolean().default(false),
  isMultiMonitor: z.boolean().optional().default(false),
  devtoolsSuspected: z.boolean().optional().default(false),
});

export const SaveAnswerRevisionSchema = z.object({
  leaseToken: z.string().min(16).max(128),
  questionSnapshotId: z.string().uuid(),
  revision: z.number().int().min(1),
  idempotencyKey: z.string().min(8).max(128),
  answer: z.object({
    selectedOptionIds: z.array(z.string().max(64)).max(10).optional(),
    textAnswer: z.string().max(20000).optional(),
    matchingPairs: z.record(z.string().max(32), z.string().max(500)).optional(),
    orderedIds: z.array(z.string().max(32)).max(12).optional(),
    flagged: z.boolean().optional(),
  }),
});

export const SubmitAttemptSchema = z.object({
  leaseToken: z.string().min(16).max(128),
  idempotencyKey: z.string().min(8).max(128),
  confirmUnanswered: z.boolean().default(true),
});

export const ReportViolationSchema = z.object({
  clientEventId: z.string().min(8).max(128).optional(),
  leaseToken: z.string().min(16).max(128),
  violationType: z.enum(VIOLATION_TYPES).optional(),
  isExemption: z.boolean().default(false),
  exemptionType: z.enum(EXEMPTION_TYPES).optional(),
  message: z.string().max(400).optional(),
  idleDurationMs: z.number().int().min(0).max(86_400_000).optional(),
  offlineOccurred: z.boolean().optional().default(false),
  clientTimestamp: z.string().datetime().optional(),
  details: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
});

export const ClientEventSchema = z.object({
  leaseToken: z.string().min(16).max(128),
  eventType: z.enum([
    'HEARTBEAT',
    'VISIBILITY_HIDDEN',
    'VISIBILITY_VISIBLE',
    'WINDOW_BLUR',
    'NETWORK_OFFLINE',
    'NETWORK_ONLINE',
    'STORAGE_WRITE_ERROR',
    'SECURITY_INTERRUPTED',
    'HELP_REQUESTED',
    'IDLE_SCREEN_SLEEP',
    'FULLSCREEN_RESTORED',
  ]),
  evidenceSource: z.enum(EVIDENCE_SOURCES).default('CLIENT_SIGNAL'),
  details: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
});

export const ProctorActionSchema = z.object({
  reason: z.string().min(3).max(500).trim(),
  extraMinutes: z.number().int().min(1).max(120).optional(),
});

export const UnlockAttemptSchema = z.object({
  reason: z.string().min(3).max(500).trim(),
  extraMinutes: z.number().int().min(0).max(120).optional().default(0),
  dismissAsFalsePositive: z.boolean().optional().default(false),
});

export const StudentPinUnlockSchema = z.object({
  pin: z.string().regex(/^\d{6}$/, 'PIN harus terdiri dari 6 angka.'),
});

export const BulkUnlockSchema = z.object({
  reason: z.string().min(3).max(500).trim(),
  extraMinutes: z.number().int().min(0).max(120).optional().default(0),
  dismissAsFalsePositive: z.boolean().optional().default(false),
});

export const TenantSecuritySettingsSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  defaultLocale: z.enum(['id', 'en']).optional(),
  retentionDays: z.number().int().min(30).max(3650).optional(),
  defaultSecurityProfile: z.enum(SECURITY_PROFILES).optional(),
  defaultWebGuardPolicy: WebGuardPolicySchema.partial().optional(),
  proctorCanUnlock: z.boolean().optional(),
  maxProctorUnlocks: z.number().int().min(0).max(20).optional(),
});

export const ManualGradeSchema = z.object({
  score: z.number().min(0).max(1000),
  feedback: z.string().max(2000).default(''),
  reason: z.string().max(500).optional().default(''),
});

export const CreateAppealSchema = z.object({
  attemptId: z.string().uuid(),
  category: z.enum(['GANGGUAN_TEKNIS', 'WAKTU_UJIAN', 'TINJAUAN_NILAI', 'KEJADIAN_RUANG', 'LAINNYA']),
  statement: z.string().min(10).max(3000).trim(),
});

export const ResolveAppealSchema = z.object({
  status: z.enum(APPEAL_STATUSES),
  decisionNote: z.string().min(5).max(2000).trim(),
  adjustedScore: z.number().min(0).max(10000).optional().nullable(),
});
