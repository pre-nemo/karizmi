import type { FastifyInstance } from 'fastify';
import { CreateAppealSchema, ResolveAppealSchema } from '@karizmi/shared';
import { recordAuditLog } from '../../lib/audit.js';
import { requireAuth, requireRoles } from '../../plugins/auth.js';

export async function registerAppealRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/appeals', async (req, reply) => {
    const auth = requireAuth(req, reply);
    if (!auth) return;

    const appeals = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT ap.id, ap.exam_id, ap.attempt_id, ap.category, ap.statement, ap.status,
                ap.decision_note, ap.adjusted_score::float AS adjusted_score,
                ap.decided_at, ap.created_at,
                e.title AS exam_title,
                u.identifier AS student_identifier, u.full_name AS student_name,
                d.full_name AS decided_by_name
         FROM appeals ap
         JOIN exams e ON e.id = ap.exam_id
         JOIN exam_attempts a ON a.id = ap.attempt_id
         JOIN users u ON u.id = a.user_id
         LEFT JOIN users d ON d.id = ap.decided_by
         WHERE $2='INSTITUTION_ADMIN' OR ($2='STUDENT' AND a.user_id=$1)
         OR ($2='TEACHER' AND e.created_by=$1)
         OR ($2='PROCTOR' AND EXISTS(SELECT 1 FROM exam_staff es WHERE es.exam_id=e.id AND es.user_id=$1))
         ORDER BY ap.created_at DESC`,
        [auth.user.id, auth.user.role],
      );
      return res.rows;
    });

    return { appeals, total: appeals.length };
  });

  app.post('/api/appeals', async (req, reply) => {
    const auth = requireRoles(req, reply, ['STUDENT', 'TEACHER', 'PROCTOR', 'INSTITUTION_ADMIN']);
    if (!auth) return;

    const parsed = CreateAppealSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Jelaskan kronologi atau keberatan minimal 10 karakter.',
        },
      });
    }

    const created = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const attRes = await tx.query<{ id: string; exam_id: string; user_id: string }>(
        'SELECT id, exam_id, user_id FROM exam_attempts WHERE id = $1',
        [parsed.data.attemptId],
      );
      if (attRes.rows.length === 0) return null;
      if (auth.user.role === 'STUDENT' && attRes.rows[0].user_id !== auth.user.id) return null;

      const res = await tx.query(
        `INSERT INTO appeals (tenant_id, exam_id, attempt_id, submitted_by, category, statement)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [
          auth.user.tenantId,
          attRes.rows[0].exam_id,
          parsed.data.attemptId,
          auth.user.id,
          parsed.data.category,
          parsed.data.statement,
        ],
      );

      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'APPEAL_SUBMITTED',
        targetType: 'APPEAL',
        targetId: String(res.rows[0].id),
        after: { category: parsed.data.category, attemptId: parsed.data.attemptId },
      });
      return res.rows[0];
    });

    if (!created) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Upaya ujian tidak ditemukan.' } });
    }
    return reply.code(201).send({ appeal: created });
  });

  app.patch('/api/appeals/:id', async (req, reply) => {
    const auth = requireRoles(req, reply, ['INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };

    const parsed = ResolveAppealSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Keputusan memerlukan catatan tertulis minimal 5 karakter.',
        },
      });
    }

    const updated = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const prev = await tx.query<{ id: string; attempt_id: string; status: string }>(
        'SELECT id, attempt_id, status FROM appeals WHERE id = $1 FOR UPDATE',
        [id],
      );
      if (prev.rows.length === 0) return null;
      if (['DISETUJUI', 'DITOLAK'].includes(prev.rows[0].status)) return 'closed' as const;
      if (parsed.data.adjustedScore != null) {
        const att = (
          await tx.query<{ max_score: number | null }>(
            'SELECT max_score::float FROM exam_attempts WHERE id=$1 FOR UPDATE',
            [prev.rows[0].attempt_id],
          )
        ).rows[0];
        if (
          att?.max_score == null ||
          parsed.data.adjustedScore < 0 ||
          parsed.data.adjustedScore > att.max_score
        )
          return 'limit' as const;
      }

      const res = await tx.query(
        `UPDATE appeals
         SET status = $2, decision_note = $3, adjusted_score = $4,
             decided_by = $5, decided_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [id, parsed.data.status, parsed.data.decisionNote, parsed.data.adjustedScore ?? null, auth.user.id],
      );

      if (
        parsed.data.status === 'DISETUJUI' &&
        parsed.data.adjustedScore !== undefined &&
        parsed.data.adjustedScore !== null
      ) {
        await tx.query('UPDATE exam_attempts SET total_score = $2, updated_at = NOW() WHERE id = $1', [
          prev.rows[0].attempt_id,
          parsed.data.adjustedScore,
        ]);
      }

      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: `APPEAL_${parsed.data.status}`,
        targetType: 'APPEAL',
        targetId: id,
        reason: parsed.data.decisionNote,
        before: prev.rows[0],
        after: { status: parsed.data.status, adjustedScore: parsed.data.adjustedScore ?? null },
      });
      return res.rows[0];
    });

    if (updated === 'closed')
      return reply.code(409).send({ error: { code: 'APPEAL_CLOSED', message: 'Banding sudah diputuskan.' } });
    if (updated === 'limit')
      return reply
        .code(422)
        .send({ error: { code: 'SCORE_LIMIT', message: 'Periksa nilai maksimum ujian.' } });
    if (!updated) {
      return reply
        .code(404)
        .send({ error: { code: 'NOT_FOUND', message: 'Pengajuan banding tidak ditemukan.' } });
    }
    return { appeal: updated };
  });
}
