import { finalizeExpired } from '../attempts/routes.js';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  CreateExamSchema,
  LiveReviseSnapshotSchema,
  SECURITY_PROFILES,
  UpdateExamParticipantsSchema,
  UpsertAccommodationSchema,
  WebGuardPolicySchema,
  deterministicShuffle,
  mergeWebGuardPolicy,
  type SecurityProfile,
  type WebGuardPolicy,
  type AnswerPayload,
  type MatchingPair,
  type OrderingItem,
  type QuestionOption,
  type QuestionType,
} from '@karizmi/shared';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit.js';
import { generateRoomCode } from '../../lib/crypto.js';
import { scoreQuestionAnswer } from '../../lib/scoring.js';
import { proctorHub } from '../../lib/sse.js';
import { wsHub } from '../../lib/ws-hub.js';
import { requireAuth, requireRoles } from '../../plugins/auth.js';

export async function registerExamRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/exams', async (req, reply) => {
    const auth = requireAuth(req, reply);
    if (!auth) return;

    const exams = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      if (auth.user.role === 'STUDENT') {
        const res = await tx.query(
          `SELECT e.id, e.title, e.subject, e.instructions, e.room_code, e.status,
                  e.duration_minutes, e.starts_at, e.ends_at, e.security_profile,
                  e.security_policy_json AS security_policy, e.eligibility_mode,
                  e.require_proctor_approval, e.allow_back_navigation,
                  e.show_review_before_submit, e.show_results_after_close,
                  c.name AS class_name,
                  (SELECT COUNT(*)::int FROM exam_question_snapshots s WHERE s.exam_id = e.id) AS question_count,
                  a.id AS attempt_id, a.status AS attempt_status,
                  a.locked_at, a.lock_reason, a.lock_violation_type, a.violation_count,
                  a.final_receipt_code,
                  CASE
                    WHEN e.status = 'RESULTS_RELEASED'
                      OR (e.show_results_after_close AND e.status = 'CLOSED' AND a.status = 'SELESAI')
                    THEN a.total_score::float
                    ELSE NULL
                  END AS total_score,
                  CASE
                    WHEN e.status = 'RESULTS_RELEASED'
                      OR (e.show_results_after_close AND e.status = 'CLOSED' AND a.status = 'SELESAI')
                    THEN a.max_score::float
                    ELSE NULL
                  END AS max_score,
                  a.submitted_at,
                  COALESCE(acc.extra_minutes, 0) AS accommodation_extra_minutes
           FROM exams e
           LEFT JOIN classes c ON c.id = e.class_id
           LEFT JOIN users u ON u.id = $1
           LEFT JOIN exam_attempts a ON a.exam_id = e.id AND a.user_id = $1
           LEFT JOIN exam_accommodations acc ON acc.exam_id = e.id AND acc.user_id = $1
           WHERE e.status IN ('PUBLISHED', 'CLOSED', 'RESULTS_RELEASED')
             AND (
               a.status IN ('AKTIF', 'JEDA_AMAN', 'TERKUNCI_PELANGGARAN', 'SELESAI', 'REKONSILIASI_TERTUNDA')
               OR e.eligibility_mode = 'ALL_STUDENTS'
               OR (e.eligibility_mode = 'CLASS' AND u.class_id IS NOT NULL AND (e.class_id = u.class_id OR u.class_id = ANY(e.class_ids)))
               OR (e.eligibility_mode = 'SELECTED' AND EXISTS (
                 SELECT 1 FROM exam_participants ep WHERE ep.exam_id = e.id AND ep.user_id = $1
               ))
             )
           ORDER BY e.starts_at DESC`,
          [auth.user.id],
        );
        return res.rows;
      }

      const res = await tx.query(
        `SELECT e.id, e.title, e.subject, e.instructions, e.room_code, e.status,
                e.duration_minutes, e.starts_at, e.ends_at, e.security_profile,
                e.security_policy_json AS security_policy,
                e.eligibility_mode, e.class_id, e.class_ids,
                e.require_proctor_approval, e.randomize_questions, e.randomize_options,
                e.allow_back_navigation, e.show_review_before_submit, e.show_results_after_close,
                e.grace_period_seconds, c.name AS class_name,
                (SELECT COUNT(*)::int FROM exam_question_snapshots s WHERE s.exam_id = e.id) AS question_count,
                (SELECT COUNT(*)::int FROM exam_participants ep WHERE ep.exam_id = e.id) AS selected_participant_count,
                (SELECT COUNT(*)::int FROM exam_attempts a WHERE a.exam_id = e.id) AS attempt_count,
                (SELECT COUNT(*)::int FROM exam_attempts a WHERE a.exam_id = e.id AND a.status = 'SELESAI') AS submitted_count,
                (SELECT COUNT(*)::int FROM exam_attempts a WHERE a.exam_id = e.id AND a.status = 'TERKUNCI_PELANGGARAN') AS locked_count,
                e.created_at, e.published_at,
                ($1::boolean OR COALESCE(e.created_by = $2, FALSE)) AS can_delete
         FROM exams e
         LEFT JOIN classes c ON c.id = e.class_id
         WHERE $1::boolean OR e.created_by=$2 OR ($3::boolean AND EXISTS(SELECT 1 FROM exam_staff es WHERE es.exam_id=e.id AND es.user_id=$2))
         ORDER BY e.created_at DESC`,
        [auth.user.role === 'INSTITUTION_ADMIN', auth.user.id, auth.user.role === 'PROCTOR'],
      );
      return res.rows;
    });

    return { exams, serverTime: new Date().toISOString() };
  });

  app.post('/api/exams', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;

    const parsed = CreateExamSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Periksa judul, jadwal, durasi, dan daftar soal ujian.',
          details: parsed.error.flatten().fieldErrors,
        },
      });
    }

    const d = parsed.data;
    if (new Date(d.endsAt) <= new Date(d.startsAt)) {
      return reply.code(422).send({
        error: { code: 'INVALID_WINDOW', message: 'Waktu selesai harus lebih lambat dari waktu mulai.' },
      });
    }

    const mergedClassIds = [...new Set([...(d.classIds ?? []), ...(d.classId ? [d.classId] : [])])];
    const eligibilityMode =
      d.eligibilityMode === 'SELECTED' ? 'SELECTED' : mergedClassIds.length === 0 ? 'ALL_STUDENTS' : 'CLASS';

    const created = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const defaults = (
        await tx.query<{
          default_security_profile: SecurityProfile;
          default_web_guard_policy_json: Partial<WebGuardPolicy> | null;
        }>('SELECT default_security_profile,default_web_guard_policy_json FROM tenants WHERE id=$1', [
          auth.user.tenantId,
        ])
      ).rows[0];
      const profile = Object.hasOwn(req.body as object, 'securityProfile')
        ? d.securityProfile
        : defaults.default_security_profile;
      const resolvedPolicy = mergeWebGuardPolicy(profile, {
        ...(profile === defaults.default_security_profile ? defaults.default_web_guard_policy_json : {}),
        ...d.securityPolicy,
      });
      const validQ = await tx.query<{ id: string }>(
        `SELECT id FROM questions WHERE id = ANY($1::uuid[]) AND archived = FALSE`,
        [d.questionIds],
      );
      const validSet = new Set(validQ.rows.map((r) => r.id));
      const orderedIds = d.questionIds.filter((qid) => validSet.has(qid));
      if (orderedIds.length === 0) {
        return { error: 'NO_VALID_QUESTIONS' as const };
      }

      let exam: Record<string, unknown> | null = null;
      for (let attempt = 0; attempt < 5; attempt++) {
        const roomCode = generateRoomCode();
        try {
          const examRes = await tx.query<Record<string, unknown>>(
            `INSERT INTO exams (
               tenant_id, class_id, class_ids, eligibility_mode, created_by, title, subject, instructions, room_code,
               status, duration_minutes, starts_at, ends_at, security_profile,
               security_policy_json, require_proctor_approval, randomize_questions,
               randomize_options, allow_back_navigation, show_review_before_submit,
               show_results_after_close, grace_period_seconds
             ) VALUES (
               $1, $2, $3::uuid[], $4, $5, $6, $7, $8, $9,
               'DRAFT', $10, $11, $12, $13,
               $14::jsonb, $15, $16,
               $17, $18, $19, $20, $21
             ) RETURNING *`,
            [
              auth.user.tenantId,
              mergedClassIds[0] ?? null,
              mergedClassIds,
              eligibilityMode,
              auth.user.id,
              d.title,
              d.subject,
              d.instructions,
              roomCode,
              d.durationMinutes,
              d.startsAt,
              d.endsAt,
              profile,
              JSON.stringify(resolvedPolicy),
              d.requireProctorApproval,
              d.randomizeQuestions,
              d.randomizeOptions,
              d.allowBackNavigation,
              d.showReviewBeforeSubmit,
              d.showResultsAfterClose,
              d.gracePeriodSeconds,
            ],
          );
          exam = examRes.rows[0];
          break;
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (attempt < 4 && (msg.includes('room_code') || msg.includes('unique'))) continue;
          throw err;
        }
      }

      if (!exam) throw new Error('Gagal membuat kode ruang unik.');

      if (eligibilityMode === 'SELECTED' && d.participantUserIds.length > 0) {
        for (const uid of [...new Set(d.participantUserIds)]) {
          await tx.query(
            `INSERT INTO exam_participants (tenant_id, exam_id, user_id, added_by)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (exam_id, user_id) DO NOTHING`,
            [auth.user.tenantId, exam.id, uid, auth.user.id],
          );
        }
      }

      for (let i = 0; i < orderedIds.length; i++) {
        await tx.query(
          `INSERT INTO exam_question_snapshots (
             tenant_id, exam_id, source_question_id, order_index, type, difficulty, stem,
             image_url, image_alt, options_json, correct_option_ids, accepted_answers,
             config_json, points, rubric, explanation
           )
           SELECT tenant_id, $1, id, $2, type, difficulty, stem, image_url, image_alt,
                  options_json, correct_option_ids, accepted_answers, config_json,
                  points, rubric, explanation
           FROM questions
           WHERE id = $3 AND tenant_id = $4 AND archived = FALSE`,
          [exam.id, i + 1, orderedIds[i], auth.user.tenantId],
        );
      }

      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'EXAM_CREATED',
        targetType: 'EXAM',
        targetId: String(exam.id),
        after: {
          title: d.title,
          securityProfile: profile,
          eligibilityMode,
          questionCount: orderedIds.length,
        },
      });

      return { exam };
    });

    if ('error' in created) {
      return reply.code(422).send({
        error: {
          code: 'NO_VALID_QUESTIONS',
          message: 'Minimal satu soal aktif dari bank soal wajib dipilih.',
        },
      });
    }

    return reply.code(201).send({ exam: created.exam });
  });

  app.delete('/api/exams/:id', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };
    if (!z.string().uuid().safeParse(id).success) {
      return reply.code(400).send({ error: { code: 'INVALID_ID', message: 'ID ujian tidak valid.' } });
    }
    const user = auth.user;
    const result = await app.db.withTenantTx(user.tenantId, async (tx) => {
      // Kunci sesi sebelum menghitung upaya. /start mengambil kunci baca pada baris yang sama.
      const {
        rows: [exam],
      } = await tx.query<{ created_by: string | null; status: string; room_code: string }>(
        'SELECT created_by, status, room_code FROM exams WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [id, user.tenantId],
      );
      if (!exam) return 'missing';
      if (user.role !== 'INSTITUTION_ADMIN' && exam.created_by !== user.id) return 'forbidden';
      const attempts = await tx.query('SELECT id FROM exam_attempts WHERE exam_id = $1 LIMIT 1', [id]);
      if (attempts.rows.length) return 'in-use';
      await tx.query('DELETE FROM exams WHERE id = $1 AND tenant_id = $2', [id, user.tenantId]);
      await recordAuditLog(tx, {
        tenantId: user.tenantId,
        actorUserId: user.id,
        actorRole: user.role,
        action: 'EXAM_DELETED',
        targetType: 'EXAM',
        targetId: id,
        before: { status: exam.status, roomCode: exam.room_code },
      });
      return 'deleted';
    });
    if (result === 'missing')
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Ujian tidak ditemukan.' } });
    if (result === 'forbidden')
      return reply.code(403).send({
        error: {
          code: 'FORBIDDEN',
          message: 'Hanya pembuat sesi atau admin sekolah yang dapat menghapus sesi ini.',
        },
      });
    if (result === 'in-use')
      return reply.code(409).send({
        error: {
          code: 'EXAM_HAS_ATTEMPTS',
          message: 'Sesi sudah memiliki upaya siswa. Jawaban dan hasil tetap disimpan.',
        },
      });
    return { ok: true };
  });

  app.post('/api/exams/:id/duplicate', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };

    const copy = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const origRes = await tx.query<Record<string, unknown>>('SELECT * FROM exams WHERE id = $1', [id]);
      if (origRes.rows.length === 0) return null;
      const o = origRes.rows[0];
      const roomCode = generateRoomCode();
      const newRes = await tx.query<Record<string, unknown>>(
        `INSERT INTO exams (
           tenant_id, class_id, class_ids, eligibility_mode, created_by, title, subject, instructions, room_code,
           status, duration_minutes, starts_at, ends_at, security_profile, security_policy_json,
           require_proctor_approval, randomize_questions, randomize_options, allow_back_navigation,
           show_review_before_submit, show_results_after_close, grace_period_seconds
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9,
           'DRAFT', $10, $11, $12, $13, $14::jsonb,
           $15, $16, $17, $18, $19, $20, $21
         ) RETURNING *`,
        [
          auth.user.tenantId,
          o.class_id,
          o.class_ids,
          o.eligibility_mode,
          auth.user.id,
          `${String(o.title)} (Salinan)`,
          o.subject,
          o.instructions,
          roomCode,
          o.duration_minutes,
          o.starts_at,
          o.ends_at,
          o.security_profile,
          JSON.stringify(o.security_policy_json ?? {}),
          o.require_proctor_approval,
          o.randomize_questions,
          o.randomize_options,
          o.allow_back_navigation,
          o.show_review_before_submit,
          o.show_results_after_close,
          o.grace_period_seconds,
        ],
      );
      const created = newRes.rows[0];

      await tx.query(
        `INSERT INTO exam_question_snapshots (
           tenant_id, exam_id, source_question_id, order_index, type, difficulty, stem,
           image_url, image_alt, options_json, correct_option_ids, accepted_answers,
           config_json, points, rubric, explanation
         )
         SELECT tenant_id, $2, source_question_id, order_index, type, difficulty, stem,
                image_url, image_alt, options_json, correct_option_ids, accepted_answers,
                config_json, points, rubric, explanation
         FROM exam_question_snapshots WHERE exam_id = $1`,
        [id, created.id],
      );

      await tx.query(
        `INSERT INTO exam_participants (tenant_id, exam_id, user_id, added_by)
         SELECT tenant_id, $2, user_id, $3 FROM exam_participants WHERE exam_id = $1`,
        [id, created.id, auth.user.id],
      );

      return created;
    });

    if (!copy) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Ujian tidak ditemukan.' } });
    }
    return reply.code(201).send({ exam: copy });
  });

  // --- Participant Eligibility Management (Who Can Join This Exam Session) ---
  app.get('/api/exams/:id/participants', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'PROCTOR', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };

    const data = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const ex = await tx.query<{
        id: string;
        title: string;
        room_code: string;
        eligibility_mode: string;
        class_id: string | null;
        class_ids: string[];
      }>('SELECT id, title, room_code, eligibility_mode, class_id, class_ids FROM exams WHERE id = $1', [id]);
      if (ex.rows.length === 0) return null;

      const selected = await tx.query<{ user_id: string }>(
        'SELECT user_id FROM exam_participants WHERE exam_id = $1',
        [id],
      );
      const students = await tx.query<{
        id: string;
        identifier: string;
        full_name: string;
        class_id: string | null;
        class_name: string | null;
      }>(
        `SELECT u.id, u.identifier, u.full_name, u.class_id, c.name AS class_name
         FROM users u
         LEFT JOIN classes c ON c.id = u.class_id
         WHERE u.role = 'STUDENT' AND u.active = TRUE
         ORDER BY c.name ASC NULLS LAST, u.full_name ASC`,
      );

      return {
        exam: ex.rows[0],
        selectedUserIds: selected.rows.map((r) => r.user_id),
        students: students.rows,
      };
    });

    if (!data) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Ujian tidak ditemukan.' } });
    }
    return data;
  });

  app.put('/api/exams/:id/participants', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };

    const parsed = UpdateExamParticipantsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Daftar peserta tidak valid.' } });
    }
    const d = parsed.data;
    const mergedClasses = [...new Set([...(d.classIds ?? []), ...(d.classId ? [d.classId] : [])])];
    const uniqueStudents = [...new Set(d.participantUserIds ?? [])];

    if (d.eligibilityMode === 'CLASS' && mergedClasses.length === 0) {
      return reply.code(422).send({
        error: {
          code: 'CLASSES_REQUIRED',
          message: 'Pilih minimal satu kelas untuk mode peserta per kelas.',
        },
      });
    }
    if (d.eligibilityMode === 'SELECTED' && uniqueStudents.length === 0) {
      return reply.code(422).send({
        error: {
          code: 'STUDENTS_REQUIRED',
          message: 'Pilih minimal satu siswa untuk mode peserta terpilih.',
        },
      });
    }

    const updated = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const exists = await tx.query('SELECT id FROM exams WHERE id = $1 FOR UPDATE', [id]);
      if (exists.rows.length === 0) return { notFound: true as const };

      if (d.eligibilityMode === 'CLASS') {
        const clsRes = await tx.query<{ id: string }>('SELECT id FROM classes WHERE id = ANY($1::uuid[])', [
          mergedClasses,
        ]);
        if (clsRes.rows.length !== mergedClasses.length) {
          return { invalid: 'Sebagian kelas tidak ditemukan pada institusi ini.' };
        }
      }

      if (d.eligibilityMode === 'SELECTED') {
        const stuRes = await tx.query<{ id: string }>(
          `SELECT id FROM users WHERE id = ANY($1::uuid[]) AND role = 'STUDENT' AND active = TRUE`,
          [uniqueStudents],
        );
        if (stuRes.rows.length !== uniqueStudents.length) {
          return { invalid: 'Semua peserta terpilih harus berupa akun siswa aktif di institusi ini.' };
        }
      }

      await tx.query(
        `UPDATE exams
         SET eligibility_mode = $2,
             class_id = $3,
             class_ids = $4::uuid[]
         WHERE id = $1`,
        [id, d.eligibilityMode, mergedClasses[0] ?? null, mergedClasses],
      );

      await tx.query('DELETE FROM exam_participants WHERE exam_id = $1', [id]);
      if (d.eligibilityMode === 'SELECTED' && uniqueStudents.length > 0) {
        for (const uid of uniqueStudents) {
          await tx.query(
            `INSERT INTO exam_participants (tenant_id, exam_id, user_id, added_by)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (exam_id, user_id) DO NOTHING`,
            [auth.user.tenantId, id, uid, auth.user.id],
          );
        }
      }

      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'EXAM_PARTICIPANTS_UPDATED',
        targetType: 'EXAM',
        targetId: id,
        after: {
          eligibilityMode: d.eligibilityMode,
          classCount: mergedClasses.length,
          selectedCount: uniqueStudents.length,
        },
      });
      return { ok: true as const, eligibilityMode: d.eligibilityMode, selectedCount: uniqueStudents.length };
    });

    if ('notFound' in updated) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Ujian tidak ditemukan.' } });
    }
    if ('invalid' in updated) {
      return reply.code(422).send({ error: { code: 'VALIDATION_ERROR', message: updated.invalid } });
    }
    return updated;
  });

  // --- LIVE QUESTION REVISION (Hot-Patching During Active Exam + WebSocket Broadcast + Auto Re-Score) ---
  app.get('/api/exams/:id/snapshots', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };

    const data = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const examRes = await tx.query('SELECT id, title, status, room_code FROM exams WHERE id = $1', [id]);
      if (examRes.rows.length === 0) return null;
      const snaps = await tx.query(
        `SELECT s.id, s.order_index, s.type, s.difficulty, s.stem, s.image_url, s.image_alt,
                s.options_json AS options, s.correct_option_ids, s.accepted_answers,
                s.config_json AS config, s.points::float AS points, s.rubric, s.explanation,
                s.version, s.is_bonus,
                (SELECT COUNT(*)::int FROM exam_question_revisions r WHERE r.question_snapshot_id = s.id) AS revision_count
         FROM exam_question_snapshots s
         WHERE s.exam_id = $1
         ORDER BY s.order_index ASC`,
        [id],
      );
      return { exam: examRes.rows[0], snapshots: snaps.rows };
    });

    if (!data) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Ujian tidak ditemukan.' } });
    }
    return data;
  });

  app.patch('/api/exams/:id/snapshots/:snapshotId', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id: examId, snapshotId } = req.params as { id: string; snapshotId: string };

    const parsed = LiveReviseSnapshotSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Periksa isi revisi soal dan tuliskan alasan perubahan (minimal 3 karakter).',
        },
      });
    }
    const d = parsed.data;

    const result = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      // Lock exam row FOR UPDATE to serialize against concurrent POST /submit (which takes FOR SHARE)
      const examRow = await tx.query<{ id: string; status: string }>(
        'SELECT id, status FROM exams WHERE id = $1 FOR UPDATE',
        [examId],
      );
      if (examRow.rows.length === 0) return { errorCode: 404 as const, message: 'Ujian tidak ditemukan.' };
      if (examRow.rows[0].status === 'RESULTS_RELEASED') {
        return {
          errorCode: 409 as const,
          message: 'Nilai resmi sudah dirilis. Soal tidak dapat diubah setelah nilai dirilis.',
        };
      }

      const prevRes = await tx.query<{
        id: string;
        order_index: number;
        type: QuestionType;
        stem: string;
        image_url: string | null;
        image_alt: string | null;
        options_json: QuestionOption[];
        correct_option_ids: string[];
        accepted_answers: string[];
        config_json: { matchingPairs?: MatchingPair[]; orderingItems?: OrderingItem[] };
        points: number;
        version: number;
        is_bonus: boolean;
      }>(
        `SELECT id, order_index, type, stem, image_url, image_alt, options_json,
                correct_option_ids, accepted_answers, config_json, points::float AS points,
                version, is_bonus
         FROM exam_question_snapshots
         WHERE id = $1 AND exam_id = $2
         FOR UPDATE`,
        [snapshotId, examId],
      );
      if (prevRes.rows.length === 0) {
        return { errorCode: 404 as const, message: 'Butir soal ujian tidak ditemukan.' };
      }
      const prev = prevRes.rows[0];

      if (d.expectedVersion !== undefined && prev.version !== d.expectedVersion) {
        return {
          errorCode: 409 as const,
          message:
            'Soal telah direvisi di tempat lain. Salin perubahan Anda lalu buka ulang sesi untuk melihat versi terbaru.',
        };
      }
      const nextVersion = prev.version + 1;
      const nextOptions = d.options ?? prev.options_json;
      const nextCorrectIds = d.correctOptionIds ?? prev.correct_option_ids;
      const nextAccepted = d.acceptedAnswers ?? prev.accepted_answers;

      if (
        !d.isBonus &&
        (prev.type === 'MULTIPLE_CHOICE' || prev.type === 'MULTIPLE_SELECT' || prev.type === 'TRUE_FALSE')
      ) {
        if (nextOptions.length < 2) {
          return { errorCode: 422 as const, message: 'Minimal 2 pilihan jawaban harus tersedia.' };
        }
        const optIds = new Set(nextOptions.map((o) => o.id));
        if (nextCorrectIds.length === 0 || !nextCorrectIds.every((cid) => optIds.has(cid))) {
          return { errorCode: 422 as const, message: 'Kunci jawaban harus merujuk pada opsi yang tersedia.' };
        }
      }

      const nextConfig = {
        ...(prev.config_json ?? {}),
        ...(d.matchingPairs !== undefined ? { matchingPairs: d.matchingPairs } : {}),
        ...(d.orderingItems !== undefined ? { orderingItems: d.orderingItems } : {}),
      };
      const nextPoints = d.points ?? prev.points;
      const nextImageUrl = d.imageUrl !== undefined ? d.imageUrl : prev.image_url;
      const nextImageAlt = d.imageAlt !== undefined ? d.imageAlt : prev.image_alt;

      await tx.query(
        `UPDATE exam_question_snapshots
         SET stem = $2,
             image_url = $3,
             image_alt = $4,
             options_json = $5::jsonb,
             correct_option_ids = $6::jsonb,
             accepted_answers = $7::jsonb,
             config_json = $8::jsonb,
             points = $9,
             is_bonus = $10,
             version = $11
         WHERE id = $1`,
        [
          snapshotId,
          d.stem,
          nextImageUrl,
          nextImageAlt,
          JSON.stringify(nextOptions),
          JSON.stringify(nextCorrectIds),
          JSON.stringify(nextAccepted),
          JSON.stringify(nextConfig),
          nextPoints,
          d.isBonus,
          nextVersion,
        ],
      );

      const studentNote =
        d.changeNoteForStudents ||
        (d.isBonus
          ? 'Soal ini ditetapkan sebagai soal bonus oleh guru.'
          : 'Soal diperbarui oleh guru — periksa kembali jawaban Anda.');

      await tx.query(
        `INSERT INTO exam_question_revisions (
           tenant_id, exam_id, question_snapshot_id, version, edited_by, reason, student_note, before_json, after_json
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb)`,
        [
          auth.user.tenantId,
          examId,
          snapshotId,
          nextVersion,
          auth.user.id,
          d.reason,
          studentNote,
          JSON.stringify({
            stem: prev.stem,
            imageUrl: prev.image_url,
            options: prev.options_json,
            correctOptionIds: prev.correct_option_ids,
            acceptedAnswers: prev.accepted_answers,
            config: prev.config_json,
            points: prev.points,
            isBonus: prev.is_bonus,
          }),
          JSON.stringify({
            stem: d.stem,
            imageUrl: nextImageUrl,
            options: nextOptions,
            correctOptionIds: nextCorrectIds,
            acceptedAnswers: nextAccepted,
            config: nextConfig,
            points: nextPoints,
            isBonus: d.isBonus,
          }),
        ],
      );

      // Optional: clear answers + idempotency keys for in-flight attempts if options fundamentally changed
      if (d.resetStudentAnswers) {
        await tx.query(
          `DELETE FROM attempt_answers aa
           USING exam_attempts a
           WHERE aa.attempt_id = a.id
             AND aa.question_snapshot_id = $1
             AND a.exam_id = $2
             AND a.status IN ('AKTIF', 'TERKUNCI_PELANGGARAN', 'JEDA_AMAN')`,
          [snapshotId, examId],
        );
        await tx.query(
          `DELETE FROM attempt_idempotency_keys k
           USING exam_attempts a
           WHERE k.attempt_id = a.id
             AND a.exam_id = $1
             AND a.status IN ('AKTIF', 'TERKUNCI_PELANGGARAN', 'JEDA_AMAN')`,
          [examId],
        );
      }

      // Fetch ONLY active attempt IDs so locked/paused/unapproved students NEVER receive live question content
      const activeAttemptsRes = await tx.query<{ id: string }>(
        `SELECT id FROM exam_attempts WHERE exam_id = $1 AND status = 'AKTIF'`,
        [examId],
      );
      const activeAttemptIds = new Set(activeAttemptsRes.rows.map((r) => r.id));

      // Automatic re-scoring of already-submitted attempts (excluding attempts with finalized approved appeals)
      const submittedAttempts = await tx.query<{ id: string }>(
        `SELECT a.id FROM exam_attempts a
         WHERE a.exam_id = $1
           AND a.status IN ('SELESAI', 'REKONSILIASI_TERTUNDA')
           AND NOT EXISTS (
             SELECT 1 FROM appeals ap WHERE ap.attempt_id = a.id AND ap.status = 'DISETUJUI'
           )`,
        [examId],
      );
      let regradedCount = 0;
      if (submittedAttempts.rows.length > 0) {
        const allSnaps = await tx.query<{
          id: string;
          type: string;
          correct_option_ids: string[];
          accepted_answers: string[];
          config_json: { matchingPairs?: MatchingPair[]; orderingItems?: OrderingItem[] };
          points: number;
          is_bonus: boolean;
        }>(
          `SELECT id, type, correct_option_ids, accepted_answers, config_json,
                  points::float AS points, is_bonus
           FROM exam_question_snapshots WHERE exam_id = $1`,
          [examId],
        );
        const totalMax = allSnaps.rows.reduce((acc, s) => acc + s.points, 0);
        const hasEssay = allSnaps.rows.some((s) => s.type === 'ESSAY' && !s.is_bonus);

        for (const att of submittedAttempts.rows) {
          const ansRow = await tx.query<{ id: string; answer_json: AnswerPayload }>(
            'SELECT id, answer_json FROM attempt_answers WHERE attempt_id = $1 AND question_snapshot_id = $2',
            [att.id, snapshotId],
          );
          const scored = scoreQuestionAnswer(
            {
              type: prev.type,
              correctOptionIds: nextCorrectIds,
              acceptedAnswers: nextAccepted,
              configJson: nextConfig,
              points: nextPoints,
              isBonus: d.isBonus,
            },
            ansRow.rows[0]?.answer_json ?? null,
          );

          if (ansRow.rows.length > 0) {
            await tx.query(
              `UPDATE attempt_answers
               SET is_correct = $2,
                   auto_points = $3,
                   manual_points = CASE WHEN $4::boolean THEN NULL ELSE manual_points END
               WHERE id = $1`,
              [ansRow.rows[0].id, scored.isCorrect, scored.autoPoints, d.isBonus],
            );
          } else if (d.isBonus) {
            await tx.query(
              `INSERT INTO attempt_answers (tenant_id, attempt_id, question_snapshot_id, revision, answer_json, is_correct, auto_points)
               VALUES ($1, $2, $3, 1, '{}'::jsonb, TRUE, $4)`,
              [auth.user.tenantId, att.id, snapshotId, nextPoints],
            );
          }

          // Never double-count auto_points when manual_points override exists
          const sums = await tx.query<{ auto_sum: number; manual_sum: number; pending_essays: number }>(
            `SELECT COALESCE(SUM(CASE WHEN aa.manual_points IS NULL THEN aa.auto_points ELSE 0 END), 0)::float AS auto_sum,
                    COALESCE(SUM(aa.manual_points), 0)::float AS manual_sum,
                    COUNT(*) FILTER (WHERE s.type = 'ESSAY' AND s.is_bonus = FALSE AND aa.manual_points IS NULL)::int AS pending_essays
             FROM exam_question_snapshots s
             LEFT JOIN attempt_answers aa ON aa.question_snapshot_id = s.id AND aa.attempt_id = $1
             WHERE s.exam_id = $2`,
            [att.id, examId],
          );
          const autoSum = sums.rows[0]?.auto_sum ?? 0;
          const manualSum = sums.rows[0]?.manual_sum ?? 0;
          const pendingEssays = sums.rows[0]?.pending_essays ?? 0;
          const nextTotal = hasEssay && pendingEssays > 0 ? null : autoSum + manualSum;

          await tx.query(
            `UPDATE exam_attempts
             SET auto_score = $2, manual_score = $3, total_score = $4, max_score = $5, updated_at = NOW()
             WHERE id = $1`,
            [att.id, autoSum, manualSum, nextTotal, totalMax],
          );
          regradedCount++;
        }
      }

      const ev = await tx.query<{ id: number; created_at: string }>(
        `INSERT INTO attempt_events (tenant_id, exam_id, event_type, evidence_source, message, metadata_json, created_by)
         VALUES ($1, $2, 'QUESTION_REVISED_LIVE', 'HUMAN_OBSERVATION', $3, $4::jsonb, $5)
         RETURNING id, created_at`,
        [
          auth.user.tenantId,
          examId,
          `${auth.user.fullName} merevisi soal #${prev.order_index} (v${nextVersion}): ${d.reason}`,
          JSON.stringify({ snapshotId, version: nextVersion, isBonus: d.isBonus }),
          auth.user.id,
        ],
      );

      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'EXAM_QUESTION_REVISED_LIVE',
        targetType: 'EXAM_SNAPSHOT',
        targetId: snapshotId,
        reason: d.reason,
        after: {
          version: nextVersion,
          isBonus: d.isBonus,
          resetStudentAnswers: d.resetStudentAnswers,
          regradedCount,
        },
      });

      return {
        snapshotId,
        orderIndex: prev.order_index,
        type: prev.type,
        version: nextVersion,
        stem: d.stem,
        imageUrl: nextImageUrl,
        imageAlt: nextImageAlt,
        options: nextOptions,
        config: nextConfig,
        points: nextPoints,
        isBonus: d.isBonus,
        resetStudentAnswers: d.resetStudentAnswers,
        studentNote,
        regradedCount,
        activeAttemptIds,
        eventId: Number(ev.rows[0].id),
        updatedAt: ev.rows[0].created_at,
      };
    });

    if ('errorCode' in result && result.errorCode !== undefined) {
      return reply.code(result.errorCode).send({
        error: { code: result.errorCode === 404 ? 'NOT_FOUND' : 'REVISION_BLOCKED', message: result.message },
      });
    }

    // Build student-safe live patch (NEVER includes answer keys; uses server-only CSPRNG shuffle seed!)
    const serverOnlySeed = randomBytes(16).toString('hex');
    const matchingPairs = result.config.matchingPairs ?? [];
    const orderingItems = result.config.orderingItems ?? [];
    const patch = {
      snapshotId: result.snapshotId,
      version: result.version,
      type: result.type,
      stem: result.stem,
      imageUrl: result.imageUrl,
      imageAlt: result.imageAlt,
      options: result.options,
      matchingLefts:
        result.type === 'MATCHING' ? matchingPairs.map((p) => ({ id: p.id, left: p.left })) : undefined,
      matchingRightChoices:
        result.type === 'MATCHING'
          ? deterministicShuffle(
              matchingPairs.map((p) => p.right),
              `${serverOnlySeed}:match`,
            )
          : undefined,
      orderingItems:
        result.type === 'ORDERING' ? deterministicShuffle(orderingItems, `${serverOnlySeed}:ord`) : undefined,
      points: result.points,
      isBonus: result.isBonus,
      resetStudentAnswers: result.resetStudentAnswers,
      changeNote: result.studentNote,
    };

    // Broadcast live ONLY to students currently verified as 'AKTIF' (never locked/paused/unapproved!)
    wsHub.broadcastToActiveStudents(auth.user.tenantId, examId, result.activeAttemptIds, {
      type: 'QUESTION_UPDATED',
      examId,
      patch,
      updatedAt: result.updatedAt,
    });

    const staffEvent = {
      id: result.eventId,
      tenantId: auth.user.tenantId,
      examId,
      attemptId: null,
      userId: null,
      eventType: 'QUESTION_REVISED_LIVE',
      evidenceSource: 'HUMAN_OBSERVATION',
      message: `${auth.user.fullName} merevisi soal #${result.orderIndex} (v${result.version}).`,
      metadata: { snapshotId, version: result.version, regradedCount: result.regradedCount },
      createdAt: result.updatedAt,
    };
    proctorHub.publish(staffEvent);
    wsHub.broadcastToStaff(auth.user.tenantId, examId, { type: 'ROOM_EVENT', event: staffEvent });

    return {
      ok: true,
      orderIndex: result.orderIndex,
      version: result.version,
      regradedCount: result.regradedCount,
      patch,
    };
  });

  // Update exam status: DRAFT -> PUBLISHED -> CLOSED -> RESULTS_RELEASED
  app.post('/api/exams/:id/status', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };
    const parsed = z
      .object({ status: z.enum(['PUBLISHED', 'CLOSED', 'RESULTS_RELEASED']) })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Status ujian tidak valid.' } });
    }

    const updated = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const current = (
        await tx.query<{ status: string }>('SELECT status FROM exams WHERE id=$1 FOR UPDATE', [id])
      ).rows[0];
      if (!current) return null;
      if (
        current.status !==
        { PUBLISHED: 'DRAFT', CLOSED: 'PUBLISHED', RESULTS_RELEASED: 'CLOSED' }[parsed.data.status]
      )
        return 'invalid' as const;
      const snapCount = await tx.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM exam_question_snapshots WHERE exam_id = $1',
        [id],
      );
      if (parsed.data.status === 'PUBLISHED' && (snapCount.rows[0]?.cnt ?? 0) === 0) {
        return null;
      }

      const res = await tx.query(
        `UPDATE exams
         SET status = $2,
             published_at = CASE WHEN $2 = 'PUBLISHED' AND published_at IS NULL THEN NOW() ELSE published_at END
         WHERE id = $1
         RETURNING id, title, status, room_code, published_at`,
        [id, parsed.data.status],
      );
      if (res.rows.length === 0) return null;

      if (parsed.data.status === 'CLOSED') await finalizeExpired(tx, auth.user.tenantId, id);
      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: `EXAM_STATUS_${parsed.data.status}`,
        targetType: 'EXAM',
        targetId: id,
        after: res.rows[0],
      });
      return res.rows[0];
    });

    if (updated === 'invalid')
      return reply
        .code(409)
        .send({ error: { code: 'INVALID_TRANSITION', message: 'Status ujian sudah berubah.' } });
    if (!updated) {
      return reply.code(400).send({
        error: { code: 'CANNOT_UPDATE_STATUS', message: 'Ujian tidak ditemukan atau belum memiliki soal.' },
      });
    }
    return { exam: updated };
  });

  // Update Pure-Web Guard policy for an exam
  app.patch('/api/exams/:id/security-policy', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };
    const schema = z.object({
      securityProfile: z.enum(SECURITY_PROFILES),
      securityPolicy: WebGuardPolicySchema.partial().optional(),
      reason: z.string().min(3).max(300).optional().default('Pembaruan kebijakan pengamanan web'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Kebijakan pengamanan tidak valid.' } });
    }

    const mergedPolicy = mergeWebGuardPolicy(parsed.data.securityProfile, parsed.data.securityPolicy);

    const updated = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const prev = await tx.query('SELECT security_profile, security_policy_json FROM exams WHERE id = $1', [
        id,
      ]);
      if (prev.rows.length === 0) return null;

      const res = await tx.query(
        `UPDATE exams
         SET security_profile = $2, security_policy_json = $3::jsonb
         WHERE id = $1
         RETURNING id, title, security_profile, security_policy_json AS security_policy`,
        [id, parsed.data.securityProfile, JSON.stringify(mergedPolicy)],
      );
      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'EXAM_SECURITY_POLICY_UPDATED',
        targetType: 'EXAM',
        targetId: id,
        reason: parsed.data.reason,
        before: prev.rows[0],
        after: res.rows[0],
      });
      return res.rows[0];
    });

    if (!updated) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Ujian tidak ditemukan.' } });
    }
    return { exam: updated };
  });

  // Teacher "Preview as Student" (no answer keys exposed)
  app.get('/api/exams/:id/preview', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };

    const data = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const examRes = await tx.query(
        `SELECT id, title, subject, instructions, duration_minutes, security_profile,
                security_policy_json AS security_policy,
                allow_back_navigation, show_review_before_submit
         FROM exams WHERE id = $1`,
        [id],
      );
      if (examRes.rows.length === 0) return null;
      const qRes = await tx.query(
        `SELECT id, order_index, type, stem, image_url, image_alt, options_json AS options,
                config_json AS config, points::float AS points, version, is_bonus
         FROM exam_question_snapshots
         WHERE exam_id = $1
         ORDER BY order_index ASC`,
        [id],
      );
      return { exam: examRes.rows[0], questions: qRes.rows };
    });

    if (!data) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Ujian tidak ditemukan.' } });
    }
    return data;
  });

  // Individual accommodations (extra time / screen reader support)
  app.get('/api/exams/:id/accommodations', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'PROCTOR', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };

    const rows = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT a.id, a.user_id, u.identifier, u.full_name, a.extra_minutes,
                a.allow_screen_reader_mode, a.notes
         FROM exam_accommodations a
         JOIN users u ON u.id = a.user_id
         WHERE a.exam_id = $1
         ORDER BY u.full_name ASC`,
        [id],
      );
      return res.rows;
    });
    return { accommodations: rows };
  });

  app.post('/api/exams/:id/accommodations', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };

    const parsed = UpsertAccommodationSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Data akomodasi tidak valid.' } });
    }

    const row = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const res = await tx.query(
        `INSERT INTO exam_accommodations (tenant_id, exam_id, user_id, extra_minutes, allow_screen_reader_mode, notes, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (exam_id, user_id) DO UPDATE
         SET extra_minutes = EXCLUDED.extra_minutes,
             allow_screen_reader_mode = EXCLUDED.allow_screen_reader_mode,
             notes = EXCLUDED.notes
         RETURNING *`,
        [
          auth.user.tenantId,
          id,
          parsed.data.userId,
          parsed.data.extraMinutes,
          parsed.data.allowScreenReaderMode,
          parsed.data.notes,
          auth.user.id,
        ],
      );
      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'ACCOMMODATION_SAVED',
        targetType: 'EXAM',
        targetId: id,
        after: res.rows[0],
      });
      return res.rows[0];
    });

    return reply.code(201).send({ accommodation: row });
  });
}
