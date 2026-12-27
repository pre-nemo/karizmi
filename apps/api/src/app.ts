import { registerOwnership } from './plugins/ownership.js';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { getEnv } from './config/env.js';
import type { DbAdapter } from './db/client.js';
import { registerAppealRoutes } from './modules/appeals/routes.js';
import { registerAttemptRoutes } from './modules/attempts/routes.js';
import {
  httpRequestDuration,
  httpRequestsTotal,
  registerAuditAndHealthRoutes,
} from './modules/audit/routes.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { registerExamRoutes } from './modules/exams/routes.js';
import { registerGradingRoutes } from './modules/grading/routes.js';
import { registerProctorRoutes } from './modules/proctor/routes.js';
import { registerQuestionRoutes } from './modules/questions/routes.js';
import { registerTenantRoutes } from './modules/tenants/routes.js';
import { registerWebSocketRoutes } from './modules/ws/routes.js';
import { registerAuthHooks } from './plugins/auth.js';

export interface BuildAppOptions {
  db: DbAdapter;
  logger?: boolean;
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const env = getEnv();
  const proxy = env.TRUST_PROXY;
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: env.LOG_LEVEL,
            // Never log credentials, cookies, or raw student answers.
            redact: [
              'req.headers.cookie',
              'req.headers.authorization',
              'req.headers["x-attempt-lease"]',
              'req.headers["sec-websocket-protocol"]',
              'req.headers["x-csrf-token"]',
            ],
          },
    trustProxy: typeof proxy === 'number' ? (_address: string, hop: number) => hop < proxy : proxy,
    bodyLimit: 5 * 1024 * 1024, // 5 MiB max JSON / import payload
  });

  app.decorate('db', options.db);

  await app.register(cookie, { secret: env.SESSION_SECRET });
  await app.register(cors, {
    origin: env.APP_ORIGIN.split(',').map((o) => o.trim()),
    credentials: true,
  });
  await app.register(helmet, {
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
  });
  await app.register(rateLimit, {
    max: 6000, // Batas umum per IP untuk lab. Autentikasi dibatasi juga per akun.
    timeWindow: '1 minute',
  });
  await app.register(multipart, {
    limits: {
      fileSize: 5 * 1024 * 1024,
      files: 1,
    },
  });
  await app.register(websocket, {
    options: {
      maxPayload: 256 * 1024,
    },
  });

  // Request latency & count metrics (no PII)
  app.addHook('onResponse', async (req, reply) => {
    const route = req.routeOptions?.url || 'unknown';
    httpRequestsTotal.inc({ method: req.method, route, status: String(reply.statusCode) });
    httpRequestDuration.observe({ method: req.method, route }, reply.elapsedTime / 1000);
  });

  registerAuthHooks(app);
  registerOwnership(app);

  await registerAuditAndHealthRoutes(app);
  await registerAuthRoutes(app);
  await registerTenantRoutes(app);
  await registerQuestionRoutes(app);
  await registerExamRoutes(app);
  await registerAttemptRoutes(app);
  await registerProctorRoutes(app);
  await registerGradingRoutes(app);
  await registerAppealRoutes(app);
  await registerWebSocketRoutes(app);

  app.setErrorHandler((err, _req, reply) => {
    const errorObj = err instanceof Error ? err : new Error('Unexpected error');
    const statusCode =
      typeof err === 'object' &&
      err !== null &&
      'statusCode' in err &&
      typeof (err as { statusCode?: unknown }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    if (statusCode >= 500) {
      app.log.error({ err: { message: errorObj.message, name: errorObj.name } }, 'Unhandled API error');
    }
    return reply.code(statusCode).send({
      error: {
        code: statusCode >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR',
        message:
          statusCode >= 500 ? 'Terjadi kendala pada server. Coba beberapa saat lagi.' : errorObj.message,
      },
    });
  });

  return app;
}
