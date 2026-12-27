import { sha256Hex } from '../../lib/crypto.js';
import type { FastifyInstance } from 'fastify';
import type { WsClientMessage } from '@karizmi/shared';
import { getEnv } from '../../config/env.js';
import { wsHub } from '../../lib/ws-hub.js';

const TERMINAL_ATTEMPT_STATUSES = new Set(['SELESAI', 'REKONSILIASI_TERTUNDA', 'DIBATALKAN_SAH']);

export async function registerWebSocketRoutes(app: FastifyInstance): Promise<void> {
  const env = getEnv();
  const allowedOrigins = new Set(
    env.APP_ORIGIN.split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  );

  app.get(
    '/api/ws/exams/:examId',
    {
      websocket: true,
      // Authenticate, validate Origin (CSWSH defense), and authorize strictly BEFORE 101 upgrade
      preHandler: async (req, reply) => {
        const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
        if (originHeader && !allowedOrigins.has(originHeader)) {
          return reply.code(403).send({
            error: { code: 'ORIGIN_FORBIDDEN', message: 'Asal koneksi WebSocket tidak diizinkan.' },
          });
        }
        if (env.NODE_ENV === 'production' && !originHeader) {
          return reply.code(403).send({
            error: { code: 'ORIGIN_REQUIRED', message: 'Header Origin wajib pada produksi.' },
          });
        }

        if (!req.auth) {
          return reply.code(401).send({
            error: { code: 'UNAUTHORIZED', message: 'Sesi login diperlukan untuk koneksi langsung.' },
          });
        }
        const { examId } = req.params as { examId: string };
        const { attemptId } = req.query as { attemptId?: string };

        const allowed = await app.db.withTenantTx(req.auth.user.tenantId, async (tx) => {
          const ex = await tx.query<{ id: string }>('SELECT id FROM exams WHERE id = $1', [examId]);
          if (ex.rows.length === 0) return false;

          if (req.auth!.user.role === 'STUDENT') {
            const lease = req.headers['sec-websocket-protocol']
              ?.split(',')
              .map((v) => v.trim())
              .find((v) => /^lease\.[0-9a-f]{48}$/.test(v))
              ?.slice(6);
            if (!attemptId || !lease) return false;
            const att = await tx.query<{ id: string; status: string }>(
              'SELECT id, status FROM exam_attempts WHERE id = $1 AND exam_id = $2 AND user_id = $3 AND active_session_id=$4 AND active_lease_token_hash=$5',
              [attemptId, examId, req.auth!.user.id, req.auth!.sessionId, sha256Hex(lease)],
            );
            if (att.rows.length === 0) return false;
            return !TERMINAL_ATTEMPT_STATUSES.has(att.rows[0].status);
          }
          return true;
        });

        if (!allowed) {
          return reply.code(403).send({
            error: { code: 'FORBIDDEN', message: 'Tidak berwenang mengakses ruang ujian ini.' },
          });
        }
      },
    },
    (socket, req) => {
      const auth = req.auth!;
      const { examId } = req.params as { examId: string };
      const { attemptId } = req.query as { attemptId?: string };

      const leave = wsHub.join({
        socket,
        tenantId: auth.user.tenantId,
        examId,
        userId: auth.user.id,
        sessionId: auth.sessionId,
        role: auth.user.role,
        attemptId,
      });

      socket.send(
        JSON.stringify({
          type: 'CONNECTED',
          examId,
          role: auth.user.role,
          serverTime: new Date().toISOString(),
        }),
      );

      let lastProgressAt = 0;

      socket.on('message', (raw: Buffer | string) => {
        try {
          const msg = JSON.parse(String(raw)) as WsClientMessage;
          if (msg.type === 'PING') {
            socket.send(JSON.stringify({ type: 'PONG', serverTime: new Date().toISOString() }));
            return;
          }
          if (msg.type === 'PROGRESS' && auth.user.role === 'STUDENT' && attemptId) {
            const now = Date.now();
            // Rate-limit PROGRESS updates to max 1 per second per student socket
            if (now - lastProgressAt < 900) return;
            lastProgressAt = now;

            const qNum = Number(msg.currentQuestionNumber);
            const ansCnt = Number(msg.answeredCount);
            if (!Number.isSafeInteger(qNum) || qNum < 1 || qNum > 500) return;
            if (!Number.isSafeInteger(ansCnt) || ansCnt < 0 || ansCnt > 500) return;

            wsHub.broadcastToStaff(auth.user.tenantId, examId, {
              type: 'PARTICIPANT_PROGRESS',
              attemptId,
              userId: auth.user.id,
              currentQuestionNumber: qNum,
              answeredCount: ansCnt,
              updatedAt: new Date().toISOString(),
            });
          }
        } catch {
          // Ignore malformed frames
        }
      });

      socket.on('close', () => {
        leave();
      });
      socket.on('error', () => {
        leave();
      });
    },
  );
}
