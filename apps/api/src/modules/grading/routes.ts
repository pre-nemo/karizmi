import type { FastifyInstance } from 'fastify';
import { ManualGradeSchema } from '@karizmi/shared';
import {workbook} from '../../lib/workbook.js';
import { recordAuditLog } from '../../lib/audit.js';
import { requireRoles } from '../../plugins/auth.js';

export async function registerGradingRoutes(app: FastifyInstance): Promise<void> {
  // Full results list with real denominator respecting eligibility_mode & exam_participants
  app.get('/api/grading/exams/:examId/results', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { examId } = req.params as { examId: string };

    const data = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const examRes = await tx.query<{
        id: string;
        title: string;
        subject: string;
        status: string;
        eligibility_mode: string;
        class_id: string | null;
        class_ids: string[];
      }>(
        'SELECT id, title, subject, status, eligibility_mode, class_id, class_ids FROM exams WHERE id = $1',
        [examId],
      );
      if (examRes.rows.length === 0) return null;
      const exam = examRes.rows[0];

      const rowsRes = await tx.query<{
        user_id: string;
        identifier: string;
        full_name: string;
        attempt_id: string | null;
        status: string | null;
        submitted_at: string | null;
        final_receipt_code: string | null;
        auto_score: number | null;
        manual_score: number | null;
        total_score: number | null;
        max_score: number | null;
        pending_manual_count: number;
      }>(
        `SELECT u.id AS user_id, u.identifier, u.full_name,
                a.id AS attempt_id, a.status, a.submitted_at, a.final_receipt_code,
                a.auto_score::float AS auto_score, a.manual_score::float AS manual_score,
                a.total_score::float AS total_score, a.max_score::float AS max_score,
                COALESCE((
                  SELECT COUNT(*)::int
                  FROM attempt_answers aa
                  JOIN exam_question_snapshots s ON s.id = aa.question_snapshot_id
                  WHERE aa.attempt_id = a.id AND s.type = 'ESSAY' AND s.is_bonus = FALSE AND aa.manual_points IS NULL
                ), 0) AS pending_manual_count
         FROM users u
         LEFT JOIN exam_attempts a ON a.user_id = u.id AND a.exam_id = $1
         WHERE u.role = 'STUDENT' AND u.active = TRUE
           AND (
             a.id IS NOT NULL
             OR $2 = 'ALL_STUDENTS'
             OR ($2 = 'CLASS' AND ($3::uuid IS NULL OR u.class_id = $3::uuid OR u.class_id = ANY($4::uuid[])))
             OR ($2 = 'SELECTED' AND EXISTS (
               SELECT 1 FROM exam_participants ep WHERE ep.exam_id = $1 AND ep.user_id = u.id
             ))
           )
         ORDER BY u.full_name ASC`,
        [examId, exam.eligibility_mode, exam.class_id, exam.class_ids ?? []],
      );

      const snapshotsRes = await tx.query<{
        id: string;
        order_index: number;
        type: string;
        stem: string;
        points: number;
      }>(
        `SELECT id, order_index, type, stem, points::float AS points
         FROM exam_question_snapshots WHERE exam_id = $1 ORDER BY order_index ASC`,
        [examId],
      );

      const results = rowsRes.rows.map((r) => ({
        ...r,
        status: r.status ?? 'BELUM_MASUK',
      }));

      const scored = results.filter((r) => r.total_score !== null && r.pending_manual_count === 0);
      const averageScore =
        scored.length > 0
          ? Number((scored.reduce((acc, r) => acc + (r.total_score ?? 0), 0) / scored.length).toFixed(2))
          : null;

      return {
        exam,
        snapshots: snapshotsRes.rows,
        denominators: {
          totalScheduled: results.length,
          submitted: results.filter((r) => r.status === 'SELESAI').length,
          locked: results.filter((r) => r.status === 'TERKUNCI_PELANGGARAN').length,
          fullyGraded: scored.length,
          pendingManual: results.filter((r) => r.pending_manual_count > 0).length,
          notSubmitted: results.filter((r) => r.status !== 'SELESAI').length,
        },
        averageScore,
        results,
      };
    });

    if (!data) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Ujian tidak ditemukan.' } });
    }
    return data;
  });

  // Grade-by-Question Mode: inspect & score 1 question across all students sequentially!
  app.get('/api/grading/exams/:examId/by-question/:snapshotId', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { examId, snapshotId } = req.params as { examId: string; snapshotId: string };
    const blind = (req.query as { blind?: string }).blind === 'true';

    const data = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const snapRes = await tx.query<{
        id: string;
        order_index: number;
        type: string;
        stem: string;
        points: number;
        rubric: string;
        is_bonus: boolean;
        version: number;
      }>(
        `SELECT id, order_index, type, stem, points::float AS points, rubric, is_bonus, version
         FROM exam_question_snapshots WHERE id = $1 AND exam_id = $2`,
        [snapshotId, examId],
      );
      if (snapRes.rows.length === 0) return null;

      const responses = await tx.query<{
        attempt_id: string;
        status: string;
        identifier: string;
        full_name: string;
        answer: Record<string, unknown> | null;
        auto_points: number | null;
        manual_points: number | null;
        feedback: string | null;
      }>(
        `SELECT a.id AS attempt_id, a.status, u.identifier, u.full_name,
                aa.answer_json AS answer, aa.auto_points::float AS auto_points,
                aa.manual_points::float AS manual_points, aa.feedback
         FROM exam_attempts a
         JOIN users u ON u.id = a.user_id
         LEFT JOIN attempt_answers aa ON aa.attempt_id = a.id AND aa.question_snapshot_id = $2
         WHERE a.exam_id = $1 AND a.status IN ('SELESAI', 'REKONSILIASI_TERTUNDA')
         ORDER BY u.full_name ASC`,
        [examId, snapshotId],
      );

      return {
        question: snapRes.rows[0],
        responses: responses.rows.map((r, i) => ({
          ...r,
          identifier: blind ? `ANON-${String(i + 1).padStart(2, '0')}` : r.identifier,
          full_name: blind ? `Peserta #${i + 1} (Mode Anonim)` : r.full_name,
        })),
      };
    });

    if (!data) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Butir soal tidak ditemukan.' } });
    }
    return data;
  });

  // Compact Item Analysis for Teachers (which questions students missed most)
  app.get('/api/grading/exams/:examId/item-analysis', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { examId } = req.params as { examId: string };

    const analysis = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const subCount = await tx.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM exam_attempts WHERE exam_id = $1 AND status IN ('SELESAI', 'REKONSILIASI_TERTUNDA')`,
        [examId],
      );
      const totalSubmitted = subCount.rows[0]?.cnt ?? 0;

      const rows = await tx.query<{
        snapshot_id: string;
        order_index: number;
        type: string;
        stem: string;
        max_points: number;
        version: number;
        is_bonus: boolean;
        answered_count: number;
        correct_count: number;
        avg_points: number | null;
      }>(
        `SELECT s.id AS snapshot_id, s.order_index, s.type, s.stem, s.points::float AS max_points,
                s.version, s.is_bonus,
                COUNT(aa.id)::int AS answered_count,
                COUNT(aa.id) FILTER (WHERE aa.is_correct = TRUE)::int AS correct_count,
                ROUND(AVG(COALESCE(aa.manual_points, aa.auto_points))::numeric, 2)::float AS avg_points
         FROM exam_question_snapshots s
         LEFT JOIN exam_attempts a ON a.exam_id = s.exam_id AND a.status IN ('SELESAI', 'REKONSILIASI_TERTUNDA')
         LEFT JOIN attempt_answers aa ON aa.attempt_id = a.id AND aa.question_snapshot_id = s.id
         WHERE s.exam_id = $1
         GROUP BY s.id
         ORDER BY s.order_index ASC`,
        [examId],
      );

      return {
        totalSubmitted,
        items: rows.rows.map((r) => ({
          ...r,
          correctRatePct:
            totalSubmitted > 0 ? Math.round((r.correct_count / totalSubmitted) * 100) : null,
        })),
      };
    });

    return analysis;
  });

  // Attempt grading detail (supports ?blind=true)
  app.get('/api/grading/attempts/:attemptId', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { attemptId } = req.params as { attemptId: string };
    const blind = (req.query as { blind?: string }).blind === 'true';

    const detail = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const attRes = await tx.query<{
        id: string;
        exam_id: string;
        status: string;
        final_receipt_code: string | null;
        submitted_at: string | null;
        auto_score: number | null;
        manual_score: number | null;
        total_score: number | null;
        max_score: number | null;
        identifier: string;
        full_name: string;
        exam_title: string;
      }>(
        `SELECT a.id, a.exam_id, a.status, a.final_receipt_code, a.submitted_at,
                a.auto_score::float AS auto_score, a.manual_score::float AS manual_score,
                a.total_score::float AS total_score, a.max_score::float AS max_score,
                u.identifier, u.full_name, e.title AS exam_title
         FROM exam_attempts a
         JOIN users u ON u.id = a.user_id
         JOIN exams e ON e.id = a.exam_id
         WHERE a.id = $1`,
        [attemptId],
      );
      if (attRes.rows.length === 0) return null;
      const att = attRes.rows[0];

      const itemsRes = await tx.query(
        `SELECT s.id AS snapshot_id, s.order_index, s.type, s.stem, s.options_json AS options,
                s.correct_option_ids, s.accepted_answers, s.config_json AS config,
                s.points::float AS max_points, s.rubric, s.explanation, s.is_bonus, s.version,
                aa.id AS answer_id, aa.answer_json AS answer, aa.is_correct,
                aa.auto_points::float AS auto_points, aa.manual_points::float AS manual_points,
                aa.feedback, aa.graded_at
         FROM exam_question_snapshots s
         LEFT JOIN attempt_answers aa ON aa.question_snapshot_id = s.id AND aa.attempt_id = $1
         WHERE s.exam_id = $2
         ORDER BY s.order_index ASC`,
        [attemptId, att.exam_id],
      );

      const eventsRes = await tx.query(
        `SELECT id, event_type, evidence_source, message, created_at
         FROM attempt_events
         WHERE attempt_id = $1
         ORDER BY id ASC`,
        [attemptId],
      );

      const violationsRes = await tx.query(
        `SELECT id, violation_type, is_exemption, exemption_reason, triggered_lock,
                dismissed_as_false_positive, dismissed_reason, created_at
         FROM attempt_violations
         WHERE attempt_id = $1
         ORDER BY created_at ASC`,
        [attemptId],
      );

      return {
        attempt: {
          ...att,
          identifier: blind ? `ANON-${att.id.slice(0, 6).toUpperCase()}` : att.identifier,
          full_name: blind ? 'Peserta (Mode Penilaian Anonim)' : att.full_name,
          blindMode: blind,
        },
        items: itemsRes.rows,
        incidents: eventsRes.rows,
        violations: violationsRes.rows,
      };
    });

    if (!detail) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Data pengerjaan tidak ditemukan.' } });
    }
    return detail;
  });

  // Grade manual essay or adjust score
  app.put('/api/grading/attempts/:attemptId/snapshots/:snapshotId', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { attemptId, snapshotId } = req.params as { attemptId: string; snapshotId: string };

    const parsed = ManualGradeSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({ error: { code: 'VALIDATION_ERROR', message: 'Skor atau umpan balik tidak valid.' } });
    }

    const updated = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const snapRes = await tx.query<{ points: number; exam_id: string }>(
        'SELECT points::float AS points, exam_id FROM exam_question_snapshots WHERE id = $1 AND exam_id=(SELECT exam_id FROM exam_attempts WHERE id=$2)',
        [snapshotId,attemptId],
      );
      if (snapRes.rows.length === 0) return null;
      if (parsed.data.score > snapRes.rows[0].points) {
        return { invalidMax: snapRes.rows[0].points };
      }

      const prevAns = await tx.query<{ id: string; manual_points: number | null; feedback: string }>(
        'SELECT id, manual_points::float AS manual_points, feedback FROM attempt_answers WHERE attempt_id = $1 AND question_snapshot_id = $2',
        [attemptId, snapshotId],
      );

      if (prevAns.rows.length === 0) {
        await tx.query(
          `INSERT INTO attempt_answers (tenant_id, attempt_id, question_snapshot_id, revision, answer_json, manual_points, feedback, graded_by, graded_at)
           VALUES ($1, $2, $3, 1, '{}'::jsonb, $4, $5, $6, NOW())`,
          [auth.user.tenantId, attemptId, snapshotId, parsed.data.score, parsed.data.feedback, auth.user.id],
        );
      } else {
        await tx.query(
          `UPDATE attempt_answers
           SET manual_points = $2, feedback = $3, graded_by = $4, graded_at = NOW()
           WHERE id = $1`,
          [prevAns.rows[0].id, parsed.data.score, parsed.data.feedback, auth.user.id],
        );
      }

      const totals = await tx.query<{ auto_sum: number; manual_sum: number }>(
        `SELECT COALESCE(SUM(CASE WHEN manual_points IS NULL THEN auto_points ELSE 0 END), 0)::float AS auto_sum,
                COALESCE(SUM(manual_points), 0)::float AS manual_sum
         FROM attempt_answers WHERE attempt_id = $1`,
        [attemptId],
      );
      const autoSum = totals.rows[0]?.auto_sum ?? 0;
      const manualSum = totals.rows[0]?.manual_sum ?? 0;
      const totalScore = autoSum + manualSum;

      await tx.query(
        `UPDATE exam_attempts
         SET auto_score = $2, manual_score = $3, total_score = $4, updated_at = NOW()
         WHERE id = $1`,
        [attemptId, autoSum, manualSum, totalScore],
      );

      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'MANUAL_GRADE_SAVED',
        targetType: 'ATTEMPT',
        targetId: attemptId,
        reason: parsed.data.reason || 'Penilaian rubrik guru',
        before: prevAns.rows[0] ?? null,
        after: { snapshotId, score: parsed.data.score, totalScore },
      });

      return { autoScore: autoSum, manualScore: manualSum, totalScore };
    });

    if (!updated) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Butir soal tidak ditemukan.' } });
    }
    if ('invalidMax' in updated) {
      return reply.code(422).send({
        error: { code: 'SCORE_EXCEEDS_MAX', message: `Skor tidak boleh melebihi bobot maksimal (${updated.invalidMax}).` },
      });
    }
    return updated;
  });

  // Export CSV / XLSX
  app.get('/api/grading/exams/:examId/export', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { examId } = req.params as { examId: string };
    const format = ((req.query as { format?: string }).format || 'csv').toLowerCase();

    const exportData = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const examRes = await tx.query<{
        title: string;
        eligibility_mode: string;
        class_id: string | null;
        class_ids: string[];
      }>('SELECT title, eligibility_mode, class_id, class_ids FROM exams WHERE id = $1', [examId]);
      if (examRes.rows.length === 0) return null;
      const exam = examRes.rows[0];

      const rows = await tx.query<{
        identifier: string;
        full_name: string;
        status: string | null;
        final_receipt_code: string | null;
        auto_score: number | null;
        manual_score: number | null;
        total_score: number | null;
        max_score: number | null;
        submitted_at: string | null;
      }>(
        `SELECT u.identifier, u.full_name, COALESCE(a.status, 'BELUM_MASUK') AS status,
                a.final_receipt_code, a.auto_score::float AS auto_score,
                a.manual_score::float AS manual_score, a.total_score::float AS total_score,
                a.max_score::float AS max_score, a.submitted_at
         FROM users u
         LEFT JOIN exam_attempts a ON a.user_id = u.id AND a.exam_id = $1
         WHERE u.role = 'STUDENT' AND u.active = TRUE
           AND (
             a.id IS NOT NULL
             OR $2 = 'ALL_STUDENTS'
             OR ($2 = 'CLASS' AND ($3::uuid IS NULL OR u.class_id = $3::uuid OR u.class_id = ANY($4::uuid[])))
             OR ($2 = 'SELECTED' AND EXISTS (
               SELECT 1 FROM exam_participants ep WHERE ep.exam_id = $1 AND ep.user_id = u.id
             ))
           )
         ORDER BY u.full_name ASC`,
        [examId, exam.eligibility_mode, exam.class_id, exam.class_ids ?? []],
      );

      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'RESULTS_EXPORTED',
        targetType: 'EXAM',
        targetId: examId,
        after: { format, rowCount: rows.rows.length },
      });

      return { title: exam.title, rows: rows.rows };
    });

    if (!exportData) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Ujian tidak ditemukan.' } });
    }

    const safeName = exportData.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 50);
    const sheetRows = exportData.rows.map((r) => ({
      ID_Peserta: r.identifier,
      Nama: r.full_name,
      Status: r.status ?? 'BELUM_MASUK',
      Tanda_Terima: r.final_receipt_code ?? '',
      Skor_Otomatis: r.auto_score ?? '',
      Skor_Manual: r.manual_score ?? '',
      Skor_Total: r.total_score ?? '',
      Skor_Maksimal: r.max_score ?? '',
      Waktu_Kumpul: r.submitted_at ?? '',
    }));

    if (format === 'xlsx') {
      const buf = await workbook(sheetRows,'Hasil Ujian');
      reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      reply.header('Content-Disposition', `attachment; filename="${safeName}.xlsx"`);
      return reply.send(buf);
    }

    const sanitizeCsvCell = (val: unknown): string => {
      const str = String(val ?? '');
      // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
      const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const headers = Object.keys(sheetRows[0] ?? { ID_Peserta: '', Nama: '', Status: '' });
    const csvLines = [
      headers.join(','),
      ...sheetRows.map((row) =>
        headers
          .map((h) => sanitizeCsvCell((row as Record<string, unknown>)[h]))
          .join(','),
      ),
    ];
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="${safeName}.csv"`);
    return reply.send(csvLines.join('\n'));
  });
}
