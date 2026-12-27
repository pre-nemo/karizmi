import { EventEmitter } from 'node:events';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { recordAuditLog } from '../lib/audit.js';
import { wsHub } from '../lib/ws-hub.js';
import { requireRoles } from './auth.js';

export const staffChanges = new EventEmitter();
const uuid = z.string().uuid();
export function registerOwnership(app: FastifyInstance) {
  app.addHook('preHandler', async (req, reply) => {
    const user = req.auth?.user;
    if (!user || user.role === 'STUDENT' || user.role === 'INSTITUTION_ADMIN') return;
    const route = req.routeOptions.url ?? '';
    const params = req.params as Record<string, string>;
    const body = req.body as Record<string, unknown> | null;
    const questions = route.startsWith('/api/questions') || route.startsWith('/api/question-collections');
    const examId = route.startsWith('/api/exams/:id') ? params.id : params.examId;
    const attemptId = params.attemptId ?? (route === '/api/appeals' ? body?.attemptId : undefined);
    const withQuestions = questions || (route === '/api/exams' && req.method === 'POST');
    if (!examId && !attemptId && !withQuestions) return;
    const access = await app.db.withTenantTx(user.tenantId, async (tx) => {
      if (examId || attemptId) {
        const id = uuid.safeParse(examId || attemptId);
        if (!id.success) return 404;
        const scope = await tx.query<{ created_by: string; assigned: boolean }>(
          `SELECT e.created_by,
          EXISTS(SELECT 1 FROM exam_staff es WHERE es.exam_id=e.id AND es.user_id=$2) AS assigned
          FROM exams e WHERE e.id=${examId ? '$1' : '(SELECT exam_id FROM exam_attempts WHERE id=$1)'}`,
          [id.data, user.id],
        );
        const exam = scope.rows[0];
        if (!exam) return 404;
        if (user.role === 'PROCTOR') {
          if (
            !exam.assigned ||
            !(
              route.startsWith('/api/proctor/') ||
              route.startsWith('/api/ws/') ||
              route.endsWith('/receipt') ||
              route === '/api/appeals' ||
              (req.method === 'GET' && (route.endsWith('/participants') || route.endsWith('/accommodations')))
            )
          )
            return 403;
        } else if (user.role !== 'TEACHER' || exam.created_by !== user.id) return 403;
      }
      if (withQuestions) {
        const bank = route.startsWith('/api/question-collections/')
          ? params.id
          : (body?.collectionId ?? (req.query as Record<string, string>).collectionId);
        const ids = route.startsWith('/api/questions/:id') ? [params.id] : body?.questionIds;
        if (bank && uuid.safeParse(bank).success) {
          const found = await tx.query(
            'SELECT id FROM question_collections WHERE id=$1 AND created_by IS DISTINCT FROM $2',
            [bank, user.id],
          );
          if (found.rows.length) return 403;
        }
        if (Array.isArray(ids) && ids.length) {
          if (ids.length > 500 || !ids.every((id) => uuid.safeParse(id).success)) return 422;
          const found = await tx.query(
            'SELECT id FROM questions WHERE id=ANY($1::uuid[]) AND created_by IS DISTINCT FROM $2 LIMIT 1',
            [ids, user.id],
          );
          if (found.rows.length) return 403;
        }
      }
      return 200;
    });
    if (access !== 200)
      return reply
        .code(access)
        .send({
          error: {
            code: access === 403 ? 'FORBIDDEN' : access === 404 ? 'NOT_FOUND' : 'VALIDATION_ERROR',
            message: 'Periksa data dan hak akses Anda.',
          },
        });
  });

  app.get('/api/exams/:id/proctors', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };
    return app.db.withTenantTx(auth.user.tenantId, async (tx) => ({
      proctors: (
        await tx.query(
          `SELECT u.id,u.full_name,es.user_id IS NOT NULL AS assigned
   FROM users u LEFT JOIN exam_staff es ON es.user_id=u.id AND es.exam_id=$1
   WHERE u.active AND u.role='PROCTOR' ORDER BY u.full_name`,
          [id],
        )
      ).rows,
    }));
  });
  app.put('/api/exams/:id/proctors', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };
    const parsed = z.object({ userIds: z.array(uuid).max(100) }).safeParse(req.body);
    if (!parsed.success)
      return reply
        .code(422)
        .send({ error: { code: 'INVALID_PROCTORS', message: 'Periksa pilihan pengawas.' } });
    const ids = [...new Set(parsed.data.userIds)];
    const { tenantId, id: actorUserId, role: actorRole } = auth.user;
    const removed = await app.db.withTenantTx(tenantId, async (tx) => {
      if (!(await tx.query('SELECT id FROM exams WHERE id=$1 FOR UPDATE', [id])).rows.length) return null;
      const users = await tx.query(
        "SELECT id FROM users WHERE active AND role='PROCTOR' AND id=ANY($1::uuid[]) FOR SHARE",
        [ids],
      );
      if (users.rows.length !== ids.length) return null;
      const deleted = await tx.query<{ user_id: string }>(
        'DELETE FROM exam_staff WHERE exam_id=$1 AND NOT(user_id=ANY($2::uuid[])) RETURNING user_id',
        [id, ids],
      );
      await tx.query(
        'INSERT INTO exam_staff (tenant_id,exam_id,user_id) SELECT $1,$2,unnest($3::uuid[]) ON CONFLICT DO NOTHING',
        [tenantId, id, ids],
      );
      await recordAuditLog(tx, {
        tenantId,
        actorUserId,
        actorRole,
        action: 'EXAM_PROCTORS_SET',
        targetType: 'EXAM',
        targetId: id,
        after: { userIds: ids },
      });
      return deleted.rows;
    });
    if (!removed)
      return reply
        .code(422)
        .send({ error: { code: 'INVALID_PROCTORS', message: 'Ujian atau pengawas tidak tersedia.' } });
    for (const row of removed) {
      wsHub.disconnectStaff(tenantId, id, row.user_id);
      staffChanges.emit(id + ':' + row.user_id);
    }
    return { userIds: ids };
  });
}
