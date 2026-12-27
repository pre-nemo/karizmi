import type { FastifyInstance } from 'fastify';
import { Registry, collectDefaultMetrics, Counter, Histogram } from 'prom-client';
import { getEnv } from '../../config/env.js';
import { requireRoles } from '../../plugins/auth.js';

export const metricsRegistry = new Registry();
collectDefaultMetrics({ register: metricsRegistry });

export const httpRequestsTotal = new Counter({
  name: 'karizmi_http_requests_total',
  help: 'Total HTTP requests processed by Karizmi API',
  labelNames: ['method', 'route', 'status'],
  registers: [metricsRegistry],
});

export const httpRequestDuration = new Histogram({
  name: 'karizmi_http_request_duration_seconds',
  help: 'HTTP request latency histogram',
  labelNames: ['method', 'route'],
  buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2.5],
  registers: [metricsRegistry],
});

export async function registerAuditAndHealthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/health', async () => {
    const dbCheck = await app.db.query<{ ok: number }>('SELECT 1 AS ok');
    return {
      status: dbCheck.rows[0]?.ok === 1 ? 'ok' : 'degraded',
      engine: app.db.isPglite ? 'pglite-embedded-postgres' : 'postgresql',
      serverTime: new Date().toISOString(),
    };
  });

  app.get('/api/audit', async (req, reply) => {
    const auth = requireRoles(req, reply, ['INSTITUTION_ADMIN']);
    if (!auth) return;

    const limit = Math.min(200, Math.max(10, Number((req.query as { limit?: string }).limit || 100)));
    const logs = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT l.id, l.actor_role, l.action, l.target_type, l.target_id, l.reason,
                l.before_json, l.after_json, l.created_at,
                u.full_name AS actor_name, u.identifier AS actor_identifier
         FROM audit_logs l
         LEFT JOIN users u ON u.id = l.actor_user_id
         ORDER BY l.id DESC
         LIMIT $1`,
        [limit],
      );
      return res.rows;
    });

    return { logs, total: logs.length };
  });

  // Prometheus observability metrics (Phase 3 — optional bearer protection)
  app.get('/metrics', async (req, reply) => {
    const env = getEnv();
    if (!env.METRICS_ENABLED) {
      return reply.code(404).send({ error: { code: 'DISABLED', message: 'Metrics dinonaktifkan.' } });
    }
    if (env.METRICS_TOKEN && req.headers.authorization !== `Bearer ${env.METRICS_TOKEN}`) {
      return reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Token metrics diperlukan.' } });
    }
    reply.header('Content-Type', metricsRegistry.contentType);
    return reply.send(await metricsRegistry.metrics());
  });
}
