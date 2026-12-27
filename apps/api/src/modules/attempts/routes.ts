import type { FastifyInstance } from 'fastify';
import type { TxClient } from '../../db/client.js';
import {
  ClientEventSchema,
  EXEMPTION_LABELS_ID,
  PreflightReportSchema,
  ReportViolationSchema,
  SaveAnswerRevisionSchema,
  StudentPinUnlockSchema,
  SubmitAttemptSchema,
  VIOLATION_LABELS_ID,
  deterministicShuffle,
  mergeWebGuardPolicy,
  type AnswerPayload,
  type MatchingPair,
  type OrderingItem,
  type QuestionOption,
  type SecurityProfile,
  type WebGuardPolicy,
} from '@karizmi/shared';
import { recordAuditLog } from '../../lib/audit.js';
import { generateReceiptCode, generateSecureToken, safeHexEqual, sha256Hex } from '../../lib/crypto.js';
import { hasNonEmptyAnswer, scoreQuestionAnswer } from '../../lib/scoring.js';
import { proctorHub } from '../../lib/sse.js';
import { wsHub } from '../../lib/ws-hub.js';
import { requireRoles } from '../../plugins/auth.js';

interface ReadinessVerdict {
  passed: boolean;
  evidenceSource: 'SERVER_VERIFIED' | 'CLIENT_SIGNAL';
  statusLabel: string;
  reason: string;
  iosFullscreenFallback: boolean;
}

function evaluatePureWebReadiness(
  profile: SecurityProfile,
  policy: WebGuardPolicy,
  report: ReturnType<typeof PreflightReportSchema.parse>,
): ReadinessVerdict {
  const iosFallback = !report.fullscreenSupported && report.platform === 'WEB_IOS_SAFARI';

  if (profile === 'WEB_PRACTICE') {
    return {
      passed: true,
      evidenceSource: 'CLIENT_SIGNAL',
      statusLabel: 'Mode latihan siap',
      reason: 'Mode latihan tidak mengunci sesi.',
      iosFullscreenFallback: iosFallback,
    };
  }

  if (policy.detectMultiMonitor && report.isMultiMonitor) {
    return {
      passed: false,
      evidenceSource: 'CLIENT_SIGNAL',
      statusLabel: 'Layar tambahan terdeteksi',
      reason: 'Cabut monitor eksternal terlebih dahulu untuk mengikuti ujian ketat ini.',
      iosFullscreenFallback: iosFallback,
    };
  }

  if (policy.detectDevtools && report.devtoolsSuspected) {
    return {
      passed: false,
      evidenceSource: 'CLIENT_SIGNAL',
      statusLabel: 'Panel DevTools masih terbuka',
      reason: 'Tutup panel Inspect / Developer Tools sebelum membuka soal.',
      iosFullscreenFallback: iosFallback,
    };
  }

  if (iosFallback) {
    return {
      passed: true,
      evidenceSource: 'CLIENT_SIGNAL',
      statusLabel: 'Safari iPhone (pengamanan ketat tanpa layar penuh OS)',
      reason: 'Browser siap. Deteksi pindah aplikasi, duplikat tab, salin-tempel, dan watermark aktif.',
      iosFullscreenFallback: true,
    };
  }

  return {
    passed: true,
    evidenceSource: 'CLIENT_SIGNAL',
    statusLabel: profile === 'WEB_STRICT' ? 'Pengamanan web ketat siap' : 'Pengamanan web moderat siap',
    reason: 'Browser siap masuk ke layar penuh saat soal dibuka.',
    iosFullscreenFallback: false,
  };
}

async function checkStudentEligible(
  tx: TxClient,
  exam: { id: string; eligibility_mode: string; class_id: string | null; class_ids: string[] },
  userId: string,
): Promise<boolean> {
  // Already-started or completed attempt stays accessible for recovery/receipt (NOT unstarted PRA_CEK/DITAHAN)
  const att = await tx.query<{ id: string }>(
    `SELECT id FROM exam_attempts
     WHERE exam_id = $1 AND user_id = $2
       AND status IN ('AKTIF', 'JEDA_AMAN', 'TERKUNCI_PELANGGARAN', 'SELESAI', 'REKONSILIASI_TERTUNDA')`,
    [exam.id, userId],
  );
  if (att.rows.length > 0) return true;

  if (exam.eligibility_mode === 'ALL_STUDENTS') return true;
  if (exam.eligibility_mode === 'SELECTED') {
    const ep = await tx.query<{ user_id: string }>(
      'SELECT user_id FROM exam_participants WHERE exam_id = $1 AND user_id = $2',
      [exam.id, userId],
    );
    return ep.rows.length > 0;
  }

  // CLASS mode (strict: empty class_ids denies access rather than opening to all students)
  const uRes = await tx.query<{ class_id: string | null }>('SELECT class_id FROM users WHERE id = $1', [
    userId,
  ]);
  const studentClass = uRes.rows[0]?.class_id ?? null;
  if (!studentClass) return false;
  return studentClass === exam.class_id || (exam.class_ids ?? []).includes(studentClass);
}

export async function registerAttemptRoutes(app: FastifyInstance): Promise<void> {
  // Preflight readiness check without exposing questions
  app.post('/api/exams/:examId/preflight', async (req, reply) => {
    const auth = requireRoles(req, reply, ['STUDENT']);
    if (!auth) return;
    const { examId } = req.params as { examId: string };

    const parsed = PreflightReportSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: { code: 'VALIDATION_ERROR', message: 'Data pemeriksaan perangkat belum lengkap.' },
      });
    }

    const result = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const examRes = await tx.query<{
        id: string;
        title: string;
        status: string;
        starts_at: string;
        ends_at: string;
        eligibility_mode: string;
        class_id: string | null;
        class_ids: string[];
        security_profile: SecurityProfile;
        security_policy_json: Partial<WebGuardPolicy> | null;
        require_proctor_approval: boolean;
      }>(
        `SELECT id, title, status, starts_at, ends_at, eligibility_mode, class_id, class_ids,
                security_profile, security_policy_json, require_proctor_approval
         FROM exams WHERE id = $1`,
        [examId],
      );
      if (examRes.rows.length === 0) return { notFound: true as const };
      const exam = examRes.rows[0];
      const eligible = await checkStudentEligible(tx, exam, auth.user.id);
      if (!eligible) return { notEligible: true as const };

      const policy = mergeWebGuardPolicy(exam.security_profile, exam.security_policy_json);
      const verdict = evaluatePureWebReadiness(exam.security_profile, policy, parsed.data);

      const attRes = await tx.query<{
        id: string;
        status: string;
        lock_reason: string | null;
        lock_violation_type: string | null;
        locked_at: string | null;
      }>(
        `SELECT id, status, lock_reason, lock_violation_type, locked_at
         FROM exam_attempts WHERE exam_id = $1 AND user_id = $2`,
        [examId, auth.user.id],
      );
      const existingAttempt = attRes.rows[0] ?? null;

      const now = Date.now();
      const inWindow = now >= new Date(exam.starts_at).getTime() && now <= new Date(exam.ends_at).getTime();

      return {
        examId: exam.id,
        examTitle: exam.title,
        profile: exam.security_profile,
        webGuardPolicy: policy,
        inWindow,
        requireProctorApproval: exam.require_proctor_approval,
        existingAttemptStatus: existingAttempt?.status ?? null,
        existingAttemptLocked: existingAttempt?.status === 'TERKUNCI_PELANGGARAN',
        existingLockReason: existingAttempt?.lock_reason ?? null,
        checks: {
          fullscreen: parsed.data.fullscreenSupported || verdict.iosFullscreenFallback,
          indexedDb: parsed.data.indexedDbAvailable,
          online: parsed.data.online,
          viewportOk: parsed.data.viewportWidth >= 320,
          securityReady: verdict.passed,
        },
        verdict,
        serverTime: new Date().toISOString(),
      };
    });

    if ('notFound' in result) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Ujian tidak ditemukan.' } });
    }
    if ('notEligible' in result) {
      return reply.code(403).send({
        error: { code: 'NOT_ELIGIBLE', message: 'Anda tidak terdaftar dalam daftar peserta sesi ujian ini.' },
      });
    }
    return result;
  });

  // Start or resume attempt — enforces eligibility, NEVER returns questions while locked
  app.post('/api/exams/:examId/start', async (req, reply) => {
    const auth = requireRoles(req, reply, ['STUDENT']);
    if (!auth) return;
    const { examId } = req.params as { examId: string };

    const parsed = PreflightReportSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: { code: 'VALIDATION_ERROR', message: 'Jalankan pemeriksaan kesiapan terlebih dahulu.' },
      });
    }

    const out = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const examRes = await tx.query<{
        id: string;
        title: string;
        subject: string;
        instructions: string;
        room_code: string;
        status: string;
        eligibility_mode: string;
        class_id: string | null;
        class_ids: string[];
        duration_minutes: number;
        starts_at: string;
        ends_at: string;
        security_profile: SecurityProfile;
        security_policy_json: Partial<WebGuardPolicy> | null;
        require_proctor_approval: boolean;
        randomize_questions: boolean;
        randomize_options: boolean;
        allow_back_navigation: boolean;
        show_review_before_submit: boolean;
        grace_period_seconds: number;
      }>('SELECT * FROM exams WHERE id = $1 FOR SHARE', [examId]);

      if (examRes.rows.length === 0 || examRes.rows[0].status !== 'PUBLISHED') {
        return {
          errorStatus: 404,
          code: 'EXAM_UNAVAILABLE',
          message: 'Ujian belum dibuka atau sudah ditutup.',
        };
      }
      const exam = examRes.rows[0];

      const eligible = await checkStudentEligible(tx, exam, auth.user.id);
      if (!eligible) {
        return {
          errorStatus: 403,
          code: 'NOT_ELIGIBLE',
          message: 'Anda tidak terdaftar sebagai peserta pada sesi ujian ini. Hubungi guru.',
        };
      }

      const nowMs = Date.now();
      if (nowMs < new Date(exam.starts_at).getTime()) {
        return { errorStatus: 403, code: 'NOT_STARTED', message: 'Jadwal ujian belum dimulai.' };
      }

      const policy = mergeWebGuardPolicy(exam.security_profile, exam.security_policy_json);
      const accRes = await tx.query<{ extra_minutes: number; allow_screen_reader_mode: boolean }>(
        'SELECT extra_minutes, allow_screen_reader_mode FROM exam_accommodations WHERE exam_id = $1 AND user_id = $2',
        [examId, auth.user.id],
      );
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [auth.user.id]);
      if (
        !(
          await tx.query(
            'SELECT id FROM sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at>NOW()',
            [auth.sessionId, auth.user.id],
          )
        ).rows.length
      )
        return { errorStatus: 409, code: 'LEASE_REVOKED', message: 'Sesi sudah berpindah.' };
      const extraMinutesAcc = accRes.rows[0]?.extra_minutes ?? 0;
      const allowScreenReaderMode = accRes.rows[0]?.allow_screen_reader_mode ?? false;

      const verdict = evaluatePureWebReadiness(exam.security_profile, policy, parsed.data);

      const attemptRes = await tx.query<{
        id: string;
        status: string;
        seed: string;
        active_session_id: string | null;
        active_lease_token_hash: string | null;
        lease_version: number;
        approved_by: string | null;
        started_at: string | null;
        paused_at: string | null;
        total_paused_seconds: number;
        extra_minutes: number;
        submitted_at: string | null;
        final_receipt_code: string | null;
        last_committed_revision: number;
        locked_at: string | null;
        lock_reason: string | null;
        lock_violation_type: string | null;
        violation_count: number;
        unlock_count: number;
      }>('SELECT * FROM exam_attempts WHERE exam_id = $1 AND user_id = $2 FOR UPDATE', [
        examId,
        auth.user.id,
      ]);

      let attempt = attemptRes.rows[0];
      if (!attempt) {
        const seed = generateSecureToken(12);
        const inserted = await tx.query<typeof attempt>(
          `INSERT INTO exam_attempts (tenant_id, exam_id, user_id, status, seed, extra_minutes)
           VALUES ($1, $2, $3, 'PRA_CEK', $4, $5)
           RETURNING *`,
          [auth.user.tenantId, examId, auth.user.id, seed, extraMinutesAcc],
        );
        attempt = inserted.rows[0];
      }

      if (
        attempt.status === 'SELESAI' ||
        attempt.status === 'REKONSILIASI_TERTUNDA' ||
        attempt.status === 'DIBATALKAN_SAH'
      ) {
        return {
          completed: true,
          locked: false,
          attemptId: attempt.id,
          status: attempt.status,
          receiptCode: attempt.final_receipt_code,
          submittedAt: attempt.submitted_at,
        };
      }

      const existingLeaseHeader = req.headers['x-attempt-lease'];
      if (attempt.active_lease_token_hash && !ownsLease(attempt, auth.sessionId, existingLeaseHeader))
        return {
          errorStatus: 409,
          code: 'LEASE_REVOKED',
          message: 'Gunakan perangkat semula atau minta pengawas memindahkan sesi.',
        };
      if (
        Date.now() >
          new Date(exam.ends_at).getTime() + Math.max(attempt.extra_minutes, extraMinutesAcc) * 60000 ||
        (attempt.started_at &&
          attempt.status === 'AKTIF' &&
          Date.now() > deadline(exam, { ...attempt, started_at: attempt.started_at }))
      )
        return { errorStatus: 409, code: 'EXAM_TIME_EXPIRED', message: 'Waktu ujian sudah berakhir.' };
      if (attempt.status === 'TERKUNCI_PELANGGARAN') {
        const leaseToken = attempt.active_lease_token_hash
          ? (existingLeaseHeader as string)
          : generateSecureToken(24);
        if (!attempt.active_lease_token_hash)
          await tx.query(
            'UPDATE exam_attempts SET active_session_id=$2,active_lease_token_hash=$3 WHERE id=$1',
            [attempt.id, auth.sessionId, sha256Hex(leaseToken)],
          );
        const countsRes = await tx.query<{ answered_count: number; total_questions: number }>(
          `SELECT
             (SELECT COUNT(*)::int FROM attempt_answers aa WHERE aa.attempt_id = $1) AS answered_count,
             (SELECT COUNT(*)::int FROM exam_question_snapshots s WHERE s.exam_id = $2) AS total_questions`,
          [attempt.id, examId],
        );
        return {
          completed: false,
          locked: true,
          leaseToken,
          attemptId: attempt.id,
          status: 'TERKUNCI_PELANGGARAN',
          lockReason: attempt.lock_reason || 'Aktivitas mengganggu integritas terdeteksi.',
          lockViolationType: attempt.lock_violation_type || 'TAB_OR_APP_SWITCH',
          lockedAt: attempt.locked_at,
          violationCount: attempt.violation_count,
          unlockCount: attempt.unlock_count,
          answeredCount: countsRes.rows[0]?.answered_count ?? 0,
          totalQuestions: countsRes.rows[0]?.total_questions ?? 0,
          canEnterUnlockPin: true,
          serverTime: new Date().toISOString(),
          exam: {
            id: exam.id,
            title: exam.title,
            subject: exam.subject,
            roomCode: exam.room_code,
            securityProfile: exam.security_profile,
          },
        };
      }

      if (!verdict.passed) {
        if (attempt.started_at)
          return {
            errorStatus: 403,
            code: 'SECURITY_PREREQUISITE_FAILED',
            message: verdict.reason,
            verdict,
            attemptId: attempt.id,
          };
        await tx.query(
          `UPDATE exam_attempts
           SET status = 'DITAHAN_PRASYARAT', last_security_report_json = $2::jsonb, updated_at = NOW()
           WHERE id = $1`,
          [attempt.id, JSON.stringify({ ...parsed.data, verdict })],
        );
        const ev = await tx.query<{ id: number; created_at: string }>(
          `INSERT INTO attempt_events (tenant_id, exam_id, attempt_id, user_id, event_type, evidence_source, message, metadata_json)
           VALUES ($1, $2, $3, $4, 'PREREQUISITE_HELD', $5, $6, $7::jsonb)
           RETURNING id, created_at`,
          [
            auth.user.tenantId,
            examId,
            attempt.id,
            auth.user.id,
            verdict.evidenceSource,
            verdict.reason,
            JSON.stringify({ profile: exam.security_profile }),
          ],
        );
        const msg = {
          id: Number(ev.rows[0].id),
          tenantId: auth.user.tenantId,
          examId,
          attemptId: attempt.id,
          userId: auth.user.id,
          eventType: 'PREREQUISITE_HELD',
          evidenceSource: verdict.evidenceSource,
          message: `${auth.user.fullName}: ${verdict.reason}`,
          metadata: { profile: exam.security_profile },
          createdAt: ev.rows[0].created_at,
        };
        proctorHub.publish(msg);
        wsHub.broadcastToStaff(auth.user.tenantId, examId, { type: 'ROOM_EVENT', event: msg });
        return {
          errorStatus: 403,
          code: 'SECURITY_PREREQUISITE_FAILED',
          message: verdict.reason,
          verdict,
          attemptId: attempt.id,
        };
      }

      if (exam.require_proctor_approval && !attempt.approved_by && !attempt.started_at) {
        await tx.query(
          `UPDATE exam_attempts SET status = 'PRA_CEK', last_heartbeat_at = NOW(), updated_at = NOW() WHERE id = $1`,
          [attempt.id],
        );
        return {
          errorStatus: 403,
          code: 'WAITING_PROCTOR_APPROVAL',
          message: 'Menunggu persetujuan guru atau pengawas sebelum soal dibuka.',
          attemptId: attempt.id,
        };
      }

      if (attempt.status === 'JEDA_AMAN') {
        return {
          errorStatus: 423,
          code: 'ATTEMPT_PAUSED',
          message: 'Sesi sedang dijeda oleh guru atau pengawas.',
          attemptId: attempt.id,
        };
      }

      let leaseToken: string;
      let nextLeaseVersion = attempt.lease_version;

      if (
        attempt.active_lease_token_hash &&
        typeof existingLeaseHeader === 'string' &&
        safeHexEqual(sha256Hex(existingLeaseHeader), attempt.active_lease_token_hash)
      ) {
        leaseToken = existingLeaseHeader;
      } else if (attempt.active_lease_token_hash && attempt.status === 'AKTIF') {
        return {
          errorStatus: 409,
          code: 'ACTIVE_ON_OTHER_DEVICE',
          message: 'Ujian sedang aktif di perangkat lain. Minta guru memindahkan perangkat Anda.',
          attemptId: attempt.id,
        };
      } else {
        leaseToken = generateSecureToken(24);
        nextLeaseVersion = attempt.lease_version + 1;
      }

      const startedAt = attempt.started_at ?? new Date().toISOString();
      const totalExtraMinutes = Math.max(attempt.extra_minutes, extraMinutesAcc);

      await tx.query(
        `UPDATE exam_attempts
         SET status = 'AKTIF',
             started_at = COALESCE(started_at, $2),
             active_session_id=$7, last_telemetry_at=COALESCE(last_telemetry_at,NOW()), active_lease_token_hash = $3,
             lease_version = $4,
             extra_minutes = $5,
             last_heartbeat_at = NOW(),
             last_security_report_json = $6::jsonb,
             updated_at = NOW()
         WHERE id = $1`,
        [
          attempt.id,
          startedAt,
          sha256Hex(leaseToken),
          nextLeaseVersion,
          totalExtraMinutes,
          JSON.stringify({ ...parsed.data, verdict }),
          auth.sessionId,
        ],
      );

      // Load immutable snapshots WITHOUT answer keys
      const snapRes = await tx.query<{
        id: string;
        order_index: number;
        type: string;
        stem: string;
        image_url: string | null;
        image_alt: string | null;
        options_json: QuestionOption[];
        config_json: { matchingPairs?: MatchingPair[]; orderingItems?: OrderingItem[] } | null;
        points: number;
        version: number;
        is_bonus: boolean;
      }>(
        `SELECT id, order_index, type, stem, image_url, image_alt,
                options_json, config_json, points::float AS points, version, is_bonus
         FROM exam_question_snapshots
         WHERE exam_id = $1
         ORDER BY order_index ASC`,
        [examId],
      );

      const ordered = exam.randomize_questions
        ? deterministicShuffle(snapRes.rows, `${attempt.seed}:q`)
        : snapRes.rows;

      const questions = ordered.map((q, idx) => {
        const opts = Array.isArray(q.options_json) ? q.options_json : [];
        const finalOpts =
          exam.randomize_options && (q.type === 'MULTIPLE_CHOICE' || q.type === 'MULTIPLE_SELECT')
            ? deterministicShuffle(opts, `${attempt.seed}:opt:${q.id}`).map((o, oi) => ({
                ...o,
                label: 'ABCDEFGHIJ'[oi] || o.label,
              }))
            : opts;

        const pairs = q.config_json?.matchingPairs ?? [];
        const ordItems = q.config_json?.orderingItems ?? [];

        return {
          snapshotId: q.id,
          number: idx + 1,
          version: q.version ?? 1,
          isBonus: q.is_bonus ?? false,
          type: q.type,
          stem: q.stem,
          imageUrl: q.image_url,
          imageAlt: q.image_alt,
          options: finalOpts,
          matchingLefts: q.type === 'MATCHING' ? pairs.map((p) => ({ id: p.id, left: p.left })) : undefined,
          matchingRightChoices:
            q.type === 'MATCHING'
              ? deterministicShuffle(
                  pairs.map((p) => p.right),
                  `${attempt.seed}:match:${q.id}`,
                )
              : undefined,
          orderingItems:
            q.type === 'ORDERING' ? deterministicShuffle(ordItems, `${attempt.seed}:ord:${q.id}`) : undefined,
          points: q.points,
        };
      });

      const ansRes = await tx.query<{
        question_snapshot_id: string;
        revision: number;
        answer_json: Record<string, unknown>;
        updated_at: string;
      }>(
        `SELECT question_snapshot_id, revision, answer_json, updated_at
         FROM attempt_answers WHERE attempt_id = $1`,
        [attempt.id],
      );

      const durationMs =
        (exam.duration_minutes + totalExtraMinutes) * 60_000 + attempt.total_paused_seconds * 1000;
      const attemptEndMs = new Date(startedAt).getTime() + durationMs;
      const windowEndMs = new Date(exam.ends_at).getTime() + totalExtraMinutes * 60_000;
      const deadlineAt = new Date(Math.min(attemptEndMs, windowEndMs)).toISOString();

      const ev = await tx.query<{ id: number; created_at: string }>(
        `INSERT INTO attempt_events (tenant_id, exam_id, attempt_id, user_id, event_type, evidence_source, message, metadata_json)
         VALUES ($1, $2, $3, $4, 'ATTEMPT_STARTED', 'SERVER_VERIFIED', $5, $6::jsonb)
         RETURNING id, created_at`,
        [
          auth.user.tenantId,
          examId,
          attempt.id,
          auth.user.id,
          `${auth.user.fullName} masuk sesi ujian.`,
          JSON.stringify({ leaseVersion: nextLeaseVersion, profile: exam.security_profile }),
        ],
      );
      const roomEv = {
        id: Number(ev.rows[0].id),
        tenantId: auth.user.tenantId,
        examId,
        attemptId: attempt.id,
        userId: auth.user.id,
        eventType: 'ATTEMPT_STARTED',
        evidenceSource: 'SERVER_VERIFIED',
        message: `${auth.user.fullName} masuk sesi ujian.`,
        metadata: { leaseVersion: nextLeaseVersion },
        createdAt: ev.rows[0].created_at,
      };
      proctorHub.publish(roomEv);
      wsHub.broadcastToStaff(auth.user.tenantId, examId, { type: 'ROOM_EVENT', event: roomEv });

      return {
        completed: false,
        locked: false,
        attemptId: attempt.id,
        leaseToken,
        leaseVersion: nextLeaseVersion,
        status: 'AKTIF',
        startedAt,
        deadlineAt,
        serverTime: new Date().toISOString(),
        lastCommittedRevision: attempt.last_committed_revision,
        violationCount: attempt.violation_count,
        unlockCount: attempt.unlock_count,
        studentIdentifier: auth.user.identifier,
        securityVerdict: verdict,
        webGuardPolicy: policy,
        accommodation: {
          extraMinutes: totalExtraMinutes,
          allowScreenReaderMode,
        },
        exam: {
          id: exam.id,
          title: exam.title,
          subject: exam.subject,
          instructions: exam.instructions,
          roomCode: exam.room_code,
          securityProfile: exam.security_profile,
          allowBackNavigation: exam.allow_back_navigation,
          showReviewBeforeSubmit: exam.show_review_before_submit,
          gracePeriodSeconds: exam.grace_period_seconds,
        },
        questions,
        answers: ansRes.rows.map((a) => ({
          questionSnapshotId: a.question_snapshot_id,
          revision: a.revision,
          answer: a.answer_json,
          savedAt: a.updated_at,
        })),
      };
    });

    if ('errorStatus' in out && out.errorStatus) {
      return reply.code(out.errorStatus).send({
        error: {
          code: out.code,
          message: out.message,
          verdict: 'verdict' in out ? out.verdict : undefined,
          attemptId: 'attemptId' in out ? out.attemptId : undefined,
        },
      });
    }

    return out;
  });

  // Idempotent answer revision save
  app.put('/api/attempts/:attemptId/answers', async (req, reply) => {
    const auth = requireRoles(req, reply, ['STUDENT']);
    if (!auth) return;
    const { attemptId } = req.params as { attemptId: string };

    const parsed = SaveAnswerRevisionSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Format jawaban tidak valid.' } });
    }
    const d = parsed.data;
    const payloadHash = sha256Hex(
      JSON.stringify({ q: d.questionSnapshotId, rev: d.revision, ans: d.answer }),
    );

    const out = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const exam = await lockExam(tx, attemptId);
      const attRes = await tx.query<{
        id: string;
        exam_id: string;
        user_id: string;
        status: string;
        active_session_id: string | null;
        active_lease_token_hash: string | null;
        started_at: string;
        extra_minutes: number;
        total_paused_seconds: number;
        last_committed_revision: number;
        lock_reason: string | null;
        lock_violation_type: string | null;
      }>(
        `SELECT id, exam_id, user_id, status, active_session_id, active_lease_token_hash,
                started_at,extra_minutes,total_paused_seconds,last_committed_revision, lock_reason, lock_violation_type
         FROM exam_attempts WHERE id = $1 FOR UPDATE`,
        [attemptId],
      );

      if (attRes.rows.length === 0 || attRes.rows[0].user_id !== auth.user.id) {
        return {
          status: 404,
          body: { error: { code: 'NOT_FOUND', message: 'Upaya ujian tidak ditemukan.' } },
        };
      }
      const att = attRes.rows[0];
      if (!ownsLease(att, auth.sessionId, d.leaseToken)) return revoked;
      if (exam.status !== 'PUBLISHED')
        return { status: 409, body: { error: { code: 'EXAM_CLOSED', message: 'Ujian sudah ditutup.' } } };
      if (!att.started_at || Date.now() > deadline(exam, att))
        return {
          status: 409,
          body: { error: { code: 'EXAM_TIME_EXPIRED', message: 'Waktu ujian sudah berakhir.' } },
        };
      const snap = await tx.query<{ type: string }>(
        'SELECT type FROM exam_question_snapshots WHERE id=$1 AND exam_id=$2',
        [d.questionSnapshotId, att.exam_id],
      );
      if (!snap.rows.length)
        return {
          status: 409,
          body: { error: { code: 'SNAPSHOT_MISMATCH', message: 'Soal tidak termasuk ujian ini.' } },
        };

      if (att.status === 'TERKUNCI_PELANGGARAN') {
        return {
          status: 423,
          body: {
            error: {
              code: 'ATTEMPT_LOCKED',
              message: 'Ujian dikunci karena pelanggaran. Minta guru atau pengawas membuka kunci.',
              lockReason: att.lock_reason,
              lockViolationType: att.lock_violation_type,
            },
          },
        };
      }

      if (att.status === 'JEDA_AMAN') {
        return {
          status: 423,
          body: { error: { code: 'ATTEMPT_PAUSED', message: 'Sesi sedang dijeda pengawas.' } },
        };
      }

      const idemRes = await tx.query<{ payload_hash: string; response_json: Record<string, unknown> }>(
        'SELECT payload_hash, response_json FROM attempt_idempotency_keys WHERE attempt_id = $1 AND idempotency_key = $2',
        [attemptId, d.idempotencyKey],
      );
      if (idemRes.rows.length > 0) {
        if (idemRes.rows[0].payload_hash !== payloadHash) {
          return {
            status: 409,
            body: {
              error: {
                code: 'IDEMPOTENCY_CONFLICT',
                message: 'Kunci operasi dipakai ulang dengan isi berbeda.',
              },
            },
          };
        }
        return { status: 200, body: { ...idemRes.rows[0].response_json, replayed: true } };
      }

      if (att.status !== 'AKTIF') {
        return {
          status: 409,
          body: { error: { code: 'ATTEMPT_NOT_ACTIVE', message: `Sesi berstatus ${att.status}.` } },
        };
      }
      const existingAns = await tx.query<{ revision: number; updated_at: string; chars: number }>(
        "SELECT revision, updated_at,coalesce(length(answer_json->>'textAnswer'),0) AS chars FROM attempt_answers WHERE attempt_id = $1 AND question_snapshot_id = $2",
        [attemptId, d.questionSnapshotId],
      );
      if (existingAns.rows.length > 0 && d.revision < existingAns.rows[0].revision) {
        return {
          status: 200,
          body: {
            accepted: false,
            staleIgnored: true,
            currentRevision: existingAns.rows[0].revision,
            savedAt: existingAns.rows[0].updated_at,
            serverTime: new Date().toISOString(),
          },
        };
      }

      await flagGap(tx, attemptId);
      const previous = existingAns.rows[0];
      const growth = (d.answer.textAnswer?.length ?? 0) - (previous?.chars ?? 0);
      const elapsed = Date.now() - new Date(previous?.updated_at ?? att.started_at).getTime();
      if (snap.rows[0].type === 'ESSAY' && growth >= 400 && elapsed <= 5000) {
        await tx.query(
          `INSERT INTO attempt_events (tenant_id,exam_id,attempt_id,user_id,event_type,evidence_source,message,metadata_json)
       VALUES ($1,$2,$3,$4,'ESSAY_PASTE_SPIKE','SERVER_VERIFIED','Panjang esai bertambah cepat. Periksa kemungkinan sinkronisasi tertunda.',$5::jsonb)`,
          [
            auth.user.tenantId,
            att.exam_id,
            attemptId,
            auth.user.id,
            JSON.stringify({ growth, elapsedMs: elapsed }),
          ],
        );
      }
      const nowIso = new Date().toISOString();
      await tx.query(
        `INSERT INTO attempt_answers (tenant_id, attempt_id, question_snapshot_id, revision, answer_json, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6)
         ON CONFLICT (attempt_id, question_snapshot_id) DO UPDATE
         SET revision = EXCLUDED.revision,
             answer_json = EXCLUDED.answer_json,
             updated_at = EXCLUDED.updated_at
         WHERE attempt_answers.revision <= EXCLUDED.revision`,
        [auth.user.tenantId, attemptId, d.questionSnapshotId, d.revision, JSON.stringify(d.answer), nowIso],
      );

      const newMaxRev = Math.max(att.last_committed_revision, d.revision);
      await tx.query(
        'UPDATE exam_attempts SET last_committed_revision = $2, last_heartbeat_at = $3, updated_at = $3 WHERE id = $1',
        [attemptId, newMaxRev, nowIso],
      );

      const ackBody = {
        accepted: true,
        staleIgnored: false,
        questionSnapshotId: d.questionSnapshotId,
        ackRevision: d.revision,
        savedAt: nowIso,
        serverTime: nowIso,
      };

      await tx.query(
        `INSERT INTO attempt_idempotency_keys (tenant_id, attempt_id, idempotency_key, operation_type, payload_hash, response_json)
         VALUES ($1, $2, $3, 'SAVE_ANSWER', $4, $5::jsonb)`,
        [auth.user.tenantId, attemptId, d.idempotencyKey, payloadHash, JSON.stringify(ackBody)],
      );

      return { status: 200, body: ackBody };
    });

    return reply.code(out.status).send(out.body);
  });

  // Atomic final submission (supports all 7 question types + isBonus!)
  app.post('/api/attempts/:attemptId/submit', async (req, reply) => {
    const auth = requireRoles(req, reply, ['STUDENT']);
    if (!auth) return;
    const { attemptId } = req.params as { attemptId: string };

    const parsed = SubmitAttemptSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Permintaan pengumpulan tidak valid.' } });
    }
    const d = parsed.data;

    const out = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const exam = await lockExam(tx, attemptId);
      const attRes = await tx.query<{
        id: string;
        exam_id: string;
        user_id: string;
        status: string;
        active_session_id: string | null;
        active_lease_token_hash: string | null;
        started_at: string;
        total_paused_seconds: number;
        extra_minutes: number;
        submitted_at: string | null;
        final_receipt_code: string | null;
        auto_score: number | null;
        total_score: number | null;
        max_score: number | null;
        lock_reason: string | null;
      }>('SELECT * FROM exam_attempts WHERE id = $1 FOR UPDATE', [attemptId]);

      if (attRes.rows.length === 0 || attRes.rows[0].user_id !== auth.user.id) {
        return {
          status: 404,
          body: { error: { code: 'NOT_FOUND', message: 'Upaya ujian tidak ditemukan.' } },
        };
      }
      const att = attRes.rows[0];
      if (!ownsLease(att, auth.sessionId, d.leaseToken)) return revoked;

      if ((att.status === 'SELESAI' || att.status === 'REKONSILIASI_TERTUNDA') && att.final_receipt_code) {
        return {
          status: 200,
          body: {
            status: att.status,
            receiptCode: att.final_receipt_code,
            submittedAt: att.submitted_at,

            replayed: true,
          },
        };
      }

      if (att.status === 'TERKUNCI_PELANGGARAN') {
        return {
          status: 423,
          body: {
            error: {
              code: 'ATTEMPT_LOCKED',
              message: 'Ujian sedang dikunci. Minta guru atau pengawas membuka kunci terlebih dahulu.',
              lockReason: att.lock_reason,
            },
          },
        };
      }

      if (att.status === 'JEDA_AMAN') {
        return {
          status: 423,
          body: { error: { code: 'ATTEMPT_PAUSED', message: 'Sesi sedang dijeda pengawas.' } },
        };
      }

      if (att.status !== 'AKTIF')
        return { status: 409, body: { error: { code: 'ATTEMPT_NOT_ACTIVE', message: 'Sesi tidak aktif.' } } };
      await flagGap(tx, attemptId);
      const isLate = exam.status !== 'PUBLISHED' || Date.now() > deadline(exam, att);
      return finalize(tx, auth.user.tenantId, att, auth.user.fullName, d.idempotencyKey, isLate, false);
    });

    return reply.code(out.status).send(out.body);
  });

  // Report Pure-Web Guard violation OR legitimate exemption (broadcasts live over WebSocket!)
  app.post('/api/attempts/:attemptId/violations', async (req, reply) => {
    const auth = requireRoles(req, reply, ['STUDENT']);
    if (!auth) return;
    const { attemptId } = req.params as { attemptId: string };

    const parsed = ReportViolationSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Laporan keamanan tidak valid.' } });
    }
    const d = parsed.data;

    const out = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const attRes = await tx.query<{
        id: string;
        exam_id: string;
        user_id: string;
        status: string;
        active_session_id: string | null;
        active_lease_token_hash: string | null;
        violation_count: number;
        locked_at: string | null;
        lock_reason: string | null;
        lock_violation_type: string | null;
      }>('SELECT * FROM exam_attempts WHERE id = $1 FOR UPDATE', [attemptId]);

      if (attRes.rows.length === 0 || attRes.rows[0].user_id !== auth.user.id) {
        return {
          status: 404,
          body: { error: { code: 'NOT_FOUND', message: 'Sesi ujian tidak ditemukan.' } },
        };
      }
      const att = attRes.rows[0];

      if (!ownsLease(att, auth.sessionId, d.leaseToken)) {
        return {
          status: 409,
          body: { error: { code: 'LEASE_REVOKED', message: 'Hak tulis perangkat tidak aktif.' } },
        };
      }

      if (att.status === 'TERKUNCI_PELANGGARAN') {
        const counts = await tx.query<{ answered_count: number; total_questions: number }>(
          `SELECT
             (SELECT COUNT(*)::int FROM attempt_answers aa WHERE aa.attempt_id = $1) AS answered_count,
             (SELECT COUNT(*)::int FROM exam_question_snapshots s WHERE s.exam_id = $2) AS total_questions`,
          [attemptId, att.exam_id],
        );
        return {
          status: 200,
          body: {
            locked: true,
            alreadyLocked: true,
            warning: false,
            violationCount: att.violation_count,
            lockReason: att.lock_reason,
            lockViolationType: att.lock_violation_type,
            lockedAt: att.locked_at,
            answeredCount: counts.rows[0]?.answered_count ?? 0,
            totalQuestions: counts.rows[0]?.total_questions ?? 0,
          },
        };
      }

      if (att.status !== 'AKTIF') {
        return {
          status: 409,
          body: { error: { code: 'ATTEMPT_NOT_ACTIVE', message: `Sesi berstatus ${att.status}.` } },
        };
      }

      const examRes = await tx.query<{
        security_profile: SecurityProfile;
        security_policy_json: Partial<WebGuardPolicy> | null;
      }>('SELECT security_profile, security_policy_json FROM exams WHERE id = $1', [att.exam_id]);
      const exam = examRes.rows[0];
      const policy = mergeWebGuardPolicy(exam.security_profile, exam.security_policy_json);

      if (d.isExemption) {
        const exType = d.exemptionType ?? 'IDLE_SCREEN_SLEEP';
        const exLabel = d.message || EXEMPTION_LABELS_ID[exType] || exType;
        await tx.query(
          `INSERT INTO attempt_violations (
             tenant_id, exam_id, attempt_id, user_id, violation_type,
             is_exemption, exemption_reason, triggered_lock, metadata_json
           ) VALUES ($1, $2, $3, $4, $5, TRUE, $6, FALSE, $7::jsonb)`,
          [
            auth.user.tenantId,
            att.exam_id,
            attemptId,
            auth.user.id,
            exType,
            exLabel,
            JSON.stringify({ idleDurationMs: d.idleDurationMs ?? null, ...(d.details ?? {}) }),
          ],
        );
        await tx.query('UPDATE exam_attempts SET last_heartbeat_at = NOW() WHERE id = $1', [attemptId]);

        const ev = await tx.query<{ id: number; created_at: string }>(
          `INSERT INTO attempt_events (tenant_id, exam_id, attempt_id, user_id, event_type, evidence_source, message, metadata_json)
           VALUES ($1, $2, $3, $4, $5, 'CLIENT_SIGNAL', $6, $7::jsonb)
           RETURNING id, created_at`,
          [
            auth.user.tenantId,
            att.exam_id,
            attemptId,
            auth.user.id,
            exType,
            `${auth.user.fullName}: ${exLabel}`,
            JSON.stringify({ isExemption: true, idleDurationMs: d.idleDurationMs ?? null }),
          ],
        );
        const roomEv = {
          id: Number(ev.rows[0].id),
          tenantId: auth.user.tenantId,
          examId: att.exam_id,
          attemptId,
          userId: auth.user.id,
          eventType: exType,
          evidenceSource: 'CLIENT_SIGNAL',
          message: `${auth.user.fullName}: ${exLabel}`,
          metadata: { isExemption: true },
          createdAt: ev.rows[0].created_at,
        };
        proctorHub.publish(roomEv);
        wsHub.broadcastToStaff(auth.user.tenantId, att.exam_id, { type: 'ROOM_EVENT', event: roomEv });

        return {
          status: 200,
          body: {
            locked: false,
            warning: false,
            exempted: true,
            exemptionType: exType,
            violationCount: att.violation_count,
          },
        };
      }

      if (
        d.clientEventId &&
        (
          await tx.query('SELECT id FROM attempt_violations WHERE attempt_id=$1 AND client_event_id=$2', [
            attemptId,
            d.clientEventId,
          ])
        ).rows.length
      )
        return { status: 200, body: { locked: false, replayed: true, violationCount: att.violation_count } };
      const vType = d.violationType ?? 'TAB_OR_APP_SWITCH';
      const vLabel = d.message || VIOLATION_LABELS_ID[vType] || vType;
      const nextCount = att.violation_count + 1;
      const shouldLock = policy.maxViolationsBeforeLock > 0 && nextCount >= policy.maxViolationsBeforeLock;

      await tx.query(
        `INSERT INTO attempt_violations (
           tenant_id, exam_id, attempt_id, user_id, violation_type,
           is_exemption, exemption_reason, triggered_lock, metadata_json,client_event_id
         ) VALUES ($1, $2, $3, $4, $5, FALSE, '', $6, $7::jsonb,$8)`,
        [
          auth.user.tenantId,
          att.exam_id,
          attemptId,
          auth.user.id,
          vType,
          shouldLock,
          JSON.stringify({
            idleDurationMs: d.idleDurationMs ?? null,
            offlineOccurred: d.offlineOccurred,
            clientTimestamp: d.clientTimestamp ?? null,
            ...(d.details ?? {}),
          }),
          d.clientEventId ?? null,
        ],
      );

      if (shouldLock) {
        const nowIso = new Date().toISOString();
        await tx.query(
          `UPDATE exam_attempts
           SET status = 'TERKUNCI_PELANGGARAN',
               locked_at = $2,
               lock_reason = $3,
               lock_violation_type = $4,
               violation_count = $5,
               last_heartbeat_at = $2,
               updated_at = $2
           WHERE id = $1`,
          [attemptId, nowIso, vLabel, vType, nextCount],
        );

        const counts = await tx.query<{ answered_count: number; total_questions: number }>(
          `SELECT
             (SELECT COUNT(*)::int FROM attempt_answers aa WHERE aa.attempt_id = $1) AS answered_count,
             (SELECT COUNT(*)::int FROM exam_question_snapshots s WHERE s.exam_id = $2) AS total_questions`,
          [attemptId, att.exam_id],
        );

        const ev = await tx.query<{ id: number; created_at: string }>(
          `INSERT INTO attempt_events (tenant_id, exam_id, attempt_id, user_id, event_type, evidence_source, message, metadata_json)
           VALUES ($1, $2, $3, $4, 'ATTEMPT_LOCKED', 'CLIENT_SIGNAL', $5, $6::jsonb)
           RETURNING id, created_at`,
          [
            auth.user.tenantId,
            att.exam_id,
            attemptId,
            auth.user.id,
            `${auth.user.fullName} terkunci: ${vLabel}`,
            JSON.stringify({
              violationType: vType,
              violationCount: nextCount,
              offlineOccurred: d.offlineOccurred,
            }),
          ],
        );

        const roomEv = {
          id: Number(ev.rows[0].id),
          tenantId: auth.user.tenantId,
          examId: att.exam_id,
          attemptId,
          userId: auth.user.id,
          eventType: 'ATTEMPT_LOCKED',
          evidenceSource: 'CLIENT_SIGNAL',
          message: `${auth.user.fullName} terkunci: ${vLabel}`,
          metadata: { violationType: vType, violationCount: nextCount },
          createdAt: ev.rows[0].created_at,
        };
        proctorHub.publish(roomEv);
        wsHub.broadcastToStaff(auth.user.tenantId, att.exam_id, {
          type: 'ATTEMPT_LOCKED',
          attemptId,
          userId: auth.user.id,
          studentName: auth.user.fullName,
          violationType: vType,
          lockReason: vLabel,
          lockedAt: nowIso,
          violationCount: nextCount,
        });
        wsHub.broadcastToStaff(auth.user.tenantId, att.exam_id, { type: 'ROOM_EVENT', event: roomEv });

        await recordAuditLog(tx, {
          tenantId: auth.user.tenantId,
          actorUserId: auth.user.id,
          actorRole: auth.user.role,
          action: 'ATTEMPT_LOCKED_BY_GUARD',
          targetType: 'ATTEMPT',
          targetId: attemptId,
          reason: vLabel,
          after: { violationType: vType, violationCount: nextCount, offlineOccurred: d.offlineOccurred },
        });

        return {
          status: 200,
          body: {
            locked: true,
            warning: false,
            violationCount: nextCount,
            lockReason: vLabel,
            lockViolationType: vType,
            lockedAt: nowIso,
            answeredCount: counts.rows[0]?.answered_count ?? 0,
            totalQuestions: counts.rows[0]?.total_questions ?? 0,
          },
        };
      }

      await tx.query(
        'UPDATE exam_attempts SET violation_count = $2, last_heartbeat_at = NOW(), updated_at = NOW() WHERE id = $1',
        [attemptId, nextCount],
      );

      const ev = await tx.query<{ id: number; created_at: string }>(
        `INSERT INTO attempt_events (tenant_id, exam_id, attempt_id, user_id, event_type, evidence_source, message, metadata_json)
         VALUES ($1, $2, $3, $4, 'VIOLATION_WARNING', 'CLIENT_SIGNAL', $5, $6::jsonb)
         RETURNING id, created_at`,
        [
          auth.user.tenantId,
          att.exam_id,
          attemptId,
          auth.user.id,
          `${auth.user.fullName} (peringatan #${nextCount}): ${vLabel}`,
          JSON.stringify({ violationType: vType, violationCount: nextCount }),
        ],
      );

      const roomEv = {
        id: Number(ev.rows[0].id),
        tenantId: auth.user.tenantId,
        examId: att.exam_id,
        attemptId,
        userId: auth.user.id,
        eventType: 'VIOLATION_WARNING',
        evidenceSource: 'CLIENT_SIGNAL',
        message: `${auth.user.fullName} (peringatan #${nextCount}): ${vLabel}`,
        metadata: { violationType: vType, violationCount: nextCount },
        createdAt: ev.rows[0].created_at,
      };
      proctorHub.publish(roomEv);
      wsHub.broadcastToStaff(auth.user.tenantId, att.exam_id, { type: 'ROOM_EVENT', event: roomEv });

      return {
        status: 200,
        body: {
          locked: false,
          warning: policy.maxViolationsBeforeLock > 0,
          violationCount: nextCount,
          remainingWarnings: Math.max(0, policy.maxViolationsBeforeLock - nextCount),
          reason: vLabel,
          violationType: vType,
        },
      };
    });

    return reply.code(out.status).send(out.body);
  });

  // Fallback lock-status check
  app.get('/api/attempts/:attemptId/lock-status', async (req, reply) => {
    const auth = requireRoles(req, reply, ['STUDENT']);
    if (!auth) return;
    const { attemptId } = req.params as { attemptId: string };

    const info = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const res = await tx.query<{
        id: string;
        exam_id: string;
        user_id: string;
        status: string;
        active_session_id: string | null;
        active_lease_token_hash: string | null;
        locked_at: string | null;
        lock_reason: string | null;
        lock_violation_type: string | null;
        violation_count: number;
        unlock_count: number;
      }>(
        `SELECT id, exam_id, user_id,active_session_id,active_lease_token_hash, status, locked_at, lock_reason,
                lock_violation_type, violation_count, unlock_count
         FROM exam_attempts WHERE id = $1`,
        [attemptId],
      );
      if (res.rows.length === 0 || res.rows[0].user_id !== auth.user.id) return null;
      const att = res.rows[0];
      if (!ownsLease(att, auth.sessionId, req.headers['x-attempt-lease'])) return 'revoked' as const;
      const counts = await tx.query<{ answered_count: number; total_questions: number }>(
        `SELECT
           (SELECT COUNT(*)::int FROM attempt_answers aa WHERE aa.attempt_id = $1) AS answered_count,
           (SELECT COUNT(*)::int FROM exam_question_snapshots s WHERE s.exam_id = $2) AS total_questions`,
        [attemptId, att.exam_id],
      );
      return {
        attemptId: att.id,
        status: att.status,
        locked: att.status === 'TERKUNCI_PELANGGARAN',
        lockReason: att.lock_reason,
        lockViolationType: att.lock_violation_type,
        lockedAt: att.locked_at,
        violationCount: att.violation_count,
        unlockCount: att.unlock_count,
        answeredCount: counts.rows[0]?.answered_count ?? 0,
        totalQuestions: counts.rows[0]?.total_questions ?? 0,
        serverTime: new Date().toISOString(),
      };
    });

    if (info === 'revoked') return reply.code(409).send(revoked.body);
    if (!info) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Sesi tidak ditemukan.' } });
    }
    return info;
  });

  // Unlock with 6-digit single-use PIN
  app.post(
    '/api/attempts/:attemptId/unlock-with-pin',
    { config: { rateLimit: { max: 300, timeWindow: '5 minutes' } } },
    async (req, reply) => {
      const auth = requireRoles(req, reply, ['STUDENT']);
      if (!auth) return;
      const { attemptId } = req.params as { attemptId: string };

      const parsed = StudentPinUnlockSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply
          .code(422)
          .send({ error: { code: 'VALIDATION_ERROR', message: 'PIN harus 6 digit angka.' } });
      }

      const out = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
        const attRes = await tx.query<{
          id: string;
          exam_id: string;
          user_id: string;
          status: string;
          active_session_id: string | null;
          active_lease_token_hash: string | null;
          locked_at: string | null;
          unlock_pin_failed_attempts: number;
          unlock_pin_hash: string | null;
          unlock_pin_expires_at: string | null;
        }>('SELECT * FROM exam_attempts WHERE id = $1 FOR UPDATE', [attemptId]);

        if (attRes.rows.length === 0 || attRes.rows[0].user_id !== auth.user.id) {
          return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'Sesi tidak ditemukan.' } } };
        }
        const att = attRes.rows[0];
        if (!ownsLease(att, auth.sessionId, req.headers['x-attempt-lease'])) return revoked;
        if (att.status !== 'TERKUNCI_PELANGGARAN') {
          return {
            status: 409,
            body: { error: { code: 'NOT_LOCKED', message: 'Status sesi sudah berubah.' } },
          };
        }
        if (
          !att.unlock_pin_hash ||
          !att.unlock_pin_expires_at ||
          new Date(att.unlock_pin_expires_at).getTime() < Date.now()
        ) {
          return {
            status: 403,
            body: {
              error: {
                code: 'PIN_EXPIRED',
                message: 'PIN belum dibuat atau kedaluwarsa. Minta PIN baru ke guru.',
              },
            },
          };
        }

        if (!safeHexEqual(sha256Hex(parsed.data.pin), att.unlock_pin_hash)) {
          const fails = att.unlock_pin_failed_attempts + 1;
          await tx.query('UPDATE exam_attempts SET unlock_pin_failed_attempts=$2 WHERE id=$1', [
            attemptId,
            fails,
          ]);
          if (fails >= 5) {
            await tx.query(
              'UPDATE exam_attempts SET unlock_pin_hash = NULL, unlock_pin_expires_at = NULL WHERE id = $1',
              [attemptId],
            );
            return {
              status: 403,
              body: {
                error: {
                  code: 'PIN_REVOKED',
                  message: 'Terlalu banyak percobaan PIN salah. Minta PIN baru kepada guru.',
                },
              },
            };
          }
          return {
            status: 403,
            body: { error: { code: 'INVALID_PIN', message: 'PIN buka kunci tidak sesuai.' } },
          };
        }

        const examRes = await tx.query<{
          security_profile: SecurityProfile;
          security_policy_json: Partial<WebGuardPolicy> | null;
        }>('SELECT security_profile, security_policy_json FROM exams WHERE id = $1', [att.exam_id]);
        const policy = mergeWebGuardPolicy(
          examRes.rows[0].security_profile,
          examRes.rows[0].security_policy_json,
        );
        const lockedSec =
          policy.pauseTimerOnLock && att.locked_at
            ? Math.max(0, Math.round((Date.now() - new Date(att.locked_at).getTime()) / 1000))
            : 0;

        await tx.query(
          `UPDATE exam_attempts
         SET status = 'AKTIF',
             locked_at = NULL,
             lock_reason = NULL,
             lock_violation_type = NULL,
             unlock_count = unlock_count + 1,
             unlock_pin_failed_attempts=0, unlock_pin_hash = NULL,
             unlock_pin_expires_at = NULL,
             total_paused_seconds = total_paused_seconds + $2,
             last_heartbeat_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
          [attemptId, lockedSec],
        );

        const ev = await tx.query<{ id: number; created_at: string }>(
          `INSERT INTO attempt_events (tenant_id, exam_id, attempt_id, user_id, event_type, evidence_source, message)
         VALUES ($1, $2, $3, $4, 'ATTEMPT_UNLOCKED', 'SERVER_VERIFIED', $5)
         RETURNING id, created_at`,
          [
            auth.user.tenantId,
            att.exam_id,
            attemptId,
            auth.user.id,
            `${auth.user.fullName} membuka kunci sesi menggunakan PIN.`,
          ],
        );

        const roomEv = {
          id: Number(ev.rows[0].id),
          tenantId: auth.user.tenantId,
          examId: att.exam_id,
          attemptId,
          userId: auth.user.id,
          eventType: 'ATTEMPT_UNLOCKED',
          evidenceSource: 'SERVER_VERIFIED',
          message: `${auth.user.fullName} membuka kunci menggunakan PIN.`,
          metadata: { viaPin: true },
          createdAt: ev.rows[0].created_at,
        };
        proctorHub.publish(roomEv);
        wsHub.broadcastToStaff(auth.user.tenantId, att.exam_id, { type: 'ROOM_EVENT', event: roomEv });

        await recordAuditLog(tx, {
          tenantId: auth.user.tenantId,
          actorUserId: auth.user.id,
          actorRole: auth.user.role,
          action: 'ATTEMPT_UNLOCKED_WITH_PIN',
          targetType: 'ATTEMPT',
          targetId: attemptId,
          reason: 'PIN buka kunci 6 digit terverifikasi',
        });

        return { status: 200, body: { unlocked: true, status: 'AKTIF' } };
      });

      return reply.code(out.status).send(out.body);
    },
  );

  // Neutral client signals
  app.post('/api/attempts/:attemptId/events', async (req, reply) => {
    const auth = requireRoles(req, reply, ['STUDENT']);
    if (!auth) return;
    const { attemptId } = req.params as { attemptId: string };

    const parsed = ClientEventSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Format sinyal tidak valid.' } });
    }
    const d = parsed.data;

    const LABELS: Record<string, string> = {
      VISIBILITY_HIDDEN: 'Halaman sempat tersembunyi',
      VISIBILITY_VISIBLE: 'Halaman kembali aktif',
      WINDOW_BLUR: 'Fokus jendela berpindah',
      NETWORK_OFFLINE: 'Koneksi perangkat terputus',
      NETWORK_ONLINE: 'Koneksi perangkat tersambung kembali',
      STORAGE_WRITE_ERROR: 'Penyimpanan lokal perangkat penuh',
      SECURITY_INTERRUPTED: 'Mode keamanan sesi terputus sementara',
      HELP_REQUESTED: 'Peserta memanggil bantuan guru/pengawas',
      IDLE_SCREEN_SLEEP: 'Layar mati karena diam (pengecualian)',
      FULLSCREEN_RESTORED: 'Peserta kembali masuk layar penuh',
    };

    const recorded = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const attRes = await tx.query<{
        id: string;
        exam_id: string;
        user_id: string;
        status: string;
        active_session_id: string | null;
        active_lease_token_hash: string | null;
      }>(
        'SELECT id, exam_id, user_id, status, active_session_id, active_lease_token_hash FROM exam_attempts WHERE id = $1 FOR UPDATE',
        [attemptId],
      );
      if (attRes.rows.length === 0 || attRes.rows[0].user_id !== auth.user.id) return null;
      const att = attRes.rows[0];
      if (!ownsLease(att, auth.sessionId, d.leaseToken)) return 'revoked' as const;
      if (!['AKTIF', 'TERKUNCI_PELANGGARAN', 'JEDA_AMAN'].includes(att.status)) return { status: att.status };

      await flagGap(tx, attemptId);
      await tx.query(
        'UPDATE exam_attempts SET last_heartbeat_at=NOW(), last_telemetry_at=NOW() WHERE id=$1',
        [attemptId],
      );
      if (d.eventType === 'HEARTBEAT') return { status: att.status };
      const ev = await tx.query<{ id: number; created_at: string }>(
        `INSERT INTO attempt_events (tenant_id, exam_id, attempt_id, user_id, event_type, evidence_source, message, metadata_json)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
         RETURNING id, created_at`,
        [
          auth.user.tenantId,
          att.exam_id,
          attemptId,
          auth.user.id,
          d.eventType,
          'CLIENT_SIGNAL',
          `${auth.user.fullName}: ${LABELS[d.eventType] || d.eventType}`,
          JSON.stringify(d.details ?? {}),
        ],
      );

      const roomEv = {
        id: Number(ev.rows[0].id),
        tenantId: auth.user.tenantId,
        examId: att.exam_id,
        attemptId,
        userId: auth.user.id,
        eventType: d.eventType,
        evidenceSource: 'CLIENT_SIGNAL',
        message: `${auth.user.fullName}: ${LABELS[d.eventType] || d.eventType}`,
        metadata: d.details ?? {},
        createdAt: ev.rows[0].created_at,
      };
      proctorHub.publish(roomEv);
      wsHub.broadcastToStaff(auth.user.tenantId, att.exam_id, { type: 'ROOM_EVENT', event: roomEv });

      return { id: Number(ev.rows[0].id) };
    });

    if (recorded === 'revoked') return reply.code(409).send(revoked.body);
    if (!recorded) {
      return reply.code(409).send({ error: { code: 'INVALID_SESSION', message: 'Sesi upaya tidak aktif.' } });
    }
    return recorded;
  });

  // Student receipt lookup
  app.get('/api/attempts/:attemptId/receipt', async (req, reply) => {
    const auth = requireRoles(req, reply, ['STUDENT', 'TEACHER', 'PROCTOR', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { attemptId } = req.params as { attemptId: string };

    const rec = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const res = await tx.query<{
        id: string;
        user_id: string;
        exam_id: string;
        status: string;
        final_receipt_code: string | null;
        submitted_at: string | null;
        last_committed_revision: number;
        total_score: number | null;
        max_score: number | null;
        active_session_id: string | null;
        active_lease_token_hash: string | null;
        exam_title: string;
        show_results_after_close: boolean;
        exam_status: string;
      }>(
        `SELECT a.id,a.active_session_id,a.active_lease_token_hash, a.user_id, a.exam_id, a.status, a.final_receipt_code,
                a.submitted_at, a.last_committed_revision, a.total_score::float AS total_score,
                a.max_score::float AS max_score, e.title AS exam_title,
                e.show_results_after_close, e.status AS exam_status
         FROM exam_attempts a
         JOIN exams e ON e.id = a.exam_id
         WHERE a.id = $1`,
        [attemptId],
      );
      if (res.rows.length === 0) return null;
      const row = res.rows[0];
      if (auth.user.role === 'STUDENT' && row.user_id !== auth.user.id) return null;

      if (auth.user.role === 'STUDENT' && !ownsLease(row, auth.sessionId, req.headers['x-attempt-lease']))
        return 'revoked' as const;
      const canShowScore =
        auth.user.role !== 'STUDENT' ||
        row.exam_status === 'RESULTS_RELEASED' ||
        (row.show_results_after_close && row.exam_status === 'CLOSED' && row.status === 'SELESAI');

      return {
        attemptId: row.id,
        examId: row.exam_id,
        examTitle: row.exam_title,
        status: row.status,
        receiptCode: row.final_receipt_code,
        submittedAt: row.submitted_at,
        lastCommittedRevision: row.last_committed_revision,
        totalScore: canShowScore ? row.total_score : null,
        maxScore: canShowScore ? row.max_score : null,
      };
    });

    if (rec === 'revoked') return reply.code(409).send(revoked.body);
    if (!rec) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Tanda terima tidak ditemukan.' } });
    }
    return { receipt: rec };
  });
}

type ExamWindow = { status: string; duration_minutes: number; ends_at: string; grace_period_seconds: number };
type Timing = { started_at: string; extra_minutes: number; total_paused_seconds: number };
function deadline(exam: ExamWindow, att: Timing) {
  const end =
    new Date(att.started_at).getTime() + exam.duration_minutes * 60000 + att.total_paused_seconds * 1000;
  return (
    Math.min(end, new Date(exam.ends_at).getTime()) +
    att.extra_minutes * 60000 +
    exam.grace_period_seconds * 1000
  );
}
// Kunci ujian sebelum upaya, sama seperti saat penutupan.
async function lockExam(tx: TxClient, id: string) {
  return (
    await tx.query<ExamWindow>(
      `SELECT status,duration_minutes,ends_at,grace_period_seconds FROM exams
 WHERE id=(SELECT exam_id FROM exam_attempts WHERE id=$1) FOR SHARE`,
      [id],
    )
  ).rows[0];
}
async function finalize(
  tx: TxClient,
  tenantId: string,
  att: { id: string; exam_id: string; user_id: string },
  name: string,
  key: string,
  isLate: boolean,
  automatic: boolean,
) {
  const attemptId = att.id;
  const payloadHash = sha256Hex('SUBMIT:' + attemptId);
  const snapshots = await tx.query<{
    id: string;
    type: string;
    correct_option_ids: string[];
    accepted_answers: string[];
    config_json: { matchingPairs?: MatchingPair[]; orderingItems?: OrderingItem[] } | null;
    points: number;
    is_bonus: boolean;
  }>(
    `SELECT id, type, correct_option_ids, accepted_answers, config_json,
                points::float AS points, is_bonus
         FROM exam_question_snapshots WHERE exam_id = $1`,
    [att.exam_id],
  );

  const answers = await tx.query<{
    id: string;
    question_snapshot_id: string;
    answer_json: AnswerPayload;
  }>('SELECT id, question_snapshot_id, answer_json FROM attempt_answers WHERE attempt_id = $1', [attemptId]);
  const answerMap = new Map(answers.rows.map((a) => [a.question_snapshot_id, a]));

  let autoScore = 0;
  let maxScore = 0;
  let answeredCount = 0;
  let hasEssay = false;

  for (const snap of snapshots.rows) {
    maxScore += snap.points;
    if (snap.type === 'ESSAY' && !snap.is_bonus) hasEssay = true;
    const ans = answerMap.get(snap.id);
    if (ans && hasNonEmptyAnswer(ans.answer_json)) answeredCount++;

    const scored = scoreQuestionAnswer(
      {
        type: snap.type,
        correctOptionIds: Array.isArray(snap.correct_option_ids) ? snap.correct_option_ids : [],
        acceptedAnswers: Array.isArray(snap.accepted_answers) ? snap.accepted_answers : [],
        configJson: snap.config_json,
        points: snap.points,
        isBonus: snap.is_bonus,
      },
      ans?.answer_json,
    );

    if (scored.autoPoints !== null) {
      autoScore += scored.autoPoints;
    }
    if (ans) {
      await tx.query('UPDATE attempt_answers SET is_correct = $2, auto_points = $3 WHERE id = $1', [
        ans.id,
        scored.isCorrect,
        scored.autoPoints,
      ]);
    } else if (snap.is_bonus) {
      await tx.query(
        `INSERT INTO attempt_answers (tenant_id, attempt_id, question_snapshot_id, revision, answer_json, is_correct, auto_points)
             VALUES ($1, $2, $3, 1, '{}'::jsonb, TRUE, $4)`,
        [tenantId, attemptId, snap.id, snap.points],
      );
    }
  }

  const nowIso = new Date().toISOString();
  const receiptCode = generateReceiptCode();
  const finalStatus = isLate ? 'REKONSILIASI_TERTUNDA' : 'SELESAI';

  await tx.query(
    `UPDATE exam_attempts
         SET status = $2,
             submitted_at = $3,
             final_receipt_code = $4,
             final_idempotency_key = $5,
             unlock_pin_hash = NULL,
             auto_score = $6,
             total_score = $7,
             max_score = $8,
             updated_at = $3
         WHERE id = $1`,
    [attemptId, finalStatus, nowIso, receiptCode, key, autoScore, hasEssay ? null : autoScore, maxScore],
  );

  const responseBody = {
    status: finalStatus,
    receiptCode,
    submittedAt: nowIso,
    answeredCount,
    totalQuestions: snapshots.rows.length,
    hasManualGradingPending: hasEssay,
    lateEscalated: isLate,
    replayed: false,
  };

  await tx.query(
    `INSERT INTO attempt_idempotency_keys (tenant_id, attempt_id, idempotency_key, operation_type, payload_hash, response_json)
         VALUES ($1, $2, $3, 'SUBMIT_FINAL', $4, $5::jsonb)
         ON CONFLICT (attempt_id, idempotency_key) DO NOTHING`,
    [tenantId, attemptId, key, payloadHash, JSON.stringify(responseBody)],
  );

  const ev = await tx.query<{ id: number; created_at: string }>(
    `INSERT INTO attempt_events (tenant_id, exam_id, attempt_id, user_id, event_type, evidence_source, message, metadata_json)
         VALUES ($1, $2, $3, $4, $5, 'SERVER_VERIFIED', $6, $7::jsonb)
         RETURNING id, created_at`,
    [
      tenantId,
      att.exam_id,
      attemptId,
      att.user_id,
      isLate ? 'SUBMIT_LATE_RECONCILIATION' : 'ATTEMPT_SUBMITTED',
      `${name} mengumpulkan jawaban (${answeredCount}/${snapshots.rows.length}, tanda terima ${receiptCode}).`,
      JSON.stringify({ receiptCode, answeredCount, totalQuestions: snapshots.rows.length }),
    ],
  );

  const roomEv = {
    id: Number(ev.rows[0].id),
    tenantId: tenantId,
    examId: att.exam_id,
    attemptId,
    userId: att.user_id,
    eventType: isLate ? 'SUBMIT_LATE_RECONCILIATION' : 'ATTEMPT_SUBMITTED',
    evidenceSource: 'SERVER_VERIFIED',
    message: `${name} selesai mengumpulkan (${receiptCode}).`,
    metadata: { receiptCode, answeredCount, totalQuestions: snapshots.rows.length },
    createdAt: ev.rows[0].created_at,
  };
  if (!automatic) {
    proctorHub.publish(roomEv);
    wsHub.broadcastToStaff(tenantId, att.exam_id, { type: 'ROOM_EVENT', event: roomEv });
  }

  await recordAuditLog(tx, {
    tenantId: tenantId,
    actorUserId: automatic ? null : att.user_id,
    actorRole: automatic ? 'SYSTEM' : 'STUDENT',
    action: automatic ? 'ATTEMPT_AUTO_FINALIZED' : 'ATTEMPT_SUBMITTED',
    targetType: 'ATTEMPT',
    targetId: attemptId,
    after: { receiptCode, finalStatus, answeredCount },
  });

  return { status: 200, body: responseBody };
}
export async function finalizeExpired(tx: TxClient, tenantId: string, closingExamId?: string) {
  // Tandai sinyal terputus meski belum ada jawaban berikutnya.
  await flagGap(tx, null);
  // Pilih hanya upaya yang melewati batas. Penguncian ulang menyinkronkan submit, jeda, dan penambahan waktu.
  const exams = await tx.query<ExamWindow & { id: string; pause_on_lock: boolean }>(
    `SELECT id,status,duration_minutes,ends_at,grace_period_seconds,
   COALESCE((security_policy_json->>'pauseTimerOnLock')::boolean,false) AS pause_on_lock FROM exams e
   WHERE ($1::uuid IS NULL OR id=$1) AND EXISTS (SELECT 1 FROM exam_attempts a WHERE a.exam_id=e.id
   AND a.started_at IS NOT NULL AND a.status IN ('AKTIF','JEDA_AMAN','TERKUNCI_PELANGGARAN')) ORDER BY id FOR SHARE`,
    [closingExamId ?? null],
  );
  for (const exam of exams.rows) {
    const pending = await tx.query<Timing & { id: string; exam_id: string; user_id: string; status: string }>(
      `SELECT id,exam_id,user_id,status,started_at,extra_minutes,total_paused_seconds
   FROM exam_attempts WHERE exam_id=$1 AND started_at IS NOT NULL AND status IN ('AKTIF','JEDA_AMAN','TERKUNCI_PELANGGARAN')
    AND ($2::boolean OR NOW() > $3::timestamptz + make_interval(mins=>extra_minutes,secs=>$4::int)
      OR ((status='AKTIF' OR (status='TERKUNCI_PELANGGARAN' AND NOT $5::boolean))
      AND NOW()>started_at+make_interval(mins=>extra_minutes+$6,secs=>total_paused_seconds+$4::int)))
   ORDER BY id FOR UPDATE`,
      [
        exam.id,
        exam.status !== 'PUBLISHED',
        exam.ends_at,
        exam.grace_period_seconds,
        exam.pause_on_lock,
        exam.duration_minutes,
      ],
    );
    for (const att of pending.rows) {
      await finalize(tx, tenantId, att, 'Sistem', 'auto-' + att.id, true, true);
    }
  }
}
const revoked = {
  status: 409,
  body: { error: { code: 'LEASE_REVOKED', message: 'Sesi tidak aktif di perangkat ini. Hubungi pengawas.' } },
};
function ownsLease(
  att: { active_session_id: string | null; active_lease_token_hash: string | null },
  sessionId: string,
  token: unknown,
) {
  return (
    att.active_session_id === sessionId &&
    typeof token === 'string' &&
    !!att.active_lease_token_hash &&
    safeHexEqual(sha256Hex(token), att.active_lease_token_hash)
  );
}

async function flagGap(tx: TxClient, id: string | null) {
  await tx.query(
    `INSERT INTO attempt_events(tenant_id,exam_id,attempt_id,user_id,event_type,evidence_source,message,metadata_json)
 SELECT tenant_id,exam_id,id,user_id,'TELEMETRY_GAP','SERVER_VERIFIED','Sinyal perangkat tertunda. Periksa koneksi peserta.',
 jsonb_build_object('seconds',floor(extract(epoch from NOW()-last_telemetry_at)))
 FROM exam_attempts a WHERE ($1::uuid IS NULL OR id=$1) AND status='AKTIF' AND last_telemetry_at < NOW()-interval '60 seconds'
 AND NOT EXISTS (SELECT 1 FROM attempt_events WHERE attempt_id=a.id AND event_type='TELEMETRY_GAP' AND created_at>=a.last_telemetry_at)`,
    [id],
  );
}
