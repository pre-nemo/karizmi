import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthUser, UserRole } from '@karizmi/shared';
import type { DbAdapter } from '../db/client.js';
import { getEnv } from '../config/env.js';
import { sha256Hex } from '../lib/crypto.js';

export const SESSION_COOKIE_NAME = 'karizmi_sid';
export const CSRF_COOKIE_NAME = 'karizmi_csrf';

export interface RequestSession {
  sessionId: string;
  csrfToken: string;
  user: AuthUser;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth: RequestSession | null;
  }
  interface FastifyInstance {
    db: DbAdapter;
  }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function setSessionCookies(
  reply: FastifyReply,
  tenantId: string,
  rawToken: string,
  csrfToken: string,
  maxAgeSeconds: number,
): void {
  const env = getEnv();
  reply.setCookie(SESSION_COOKIE_NAME, `${tenantId}.${rawToken}`, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeSeconds,
  });
  reply.setCookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeSeconds,
  });
}

export function clearSessionCookies(reply: FastifyReply, sendClearSiteData = true): void {
  reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
  reply.clearCookie(CSRF_COOKIE_NAME, { path: '/' });
  if (sendClearSiteData) {
    // W3C Clear-Site-Data (W25) & OWASP Session Management (X13) for shared lab computers
    reply.header('Clear-Site-Data', '"cache", "cookies", "storage"');
  }
}

export function registerAuthHooks(app: FastifyInstance): void {
  app.decorateRequest('auth', null);

  // Strict security headers on all API responses (PRD SEC-006, X11, W5, W6)
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    reply.header('Pragma', 'no-cache');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), display-capture=(), payment=(), usb=()',
    );
    return payload;
  });

  // Resolve authenticated session cleanly under tenant FORCE RLS
  app.addHook('preHandler', async (req) => {
    const rawCookie = req.cookies?.[SESSION_COOKIE_NAME];
    if (!rawCookie || !rawCookie.includes('.')) {
      req.auth = null;
      return;
    }

    const [tenantId, token] = rawCookie.split('.', 2);
    if (!tenantId || !token || !UUID_REGEX.test(tenantId)) {
      req.auth = null;
      return;
    }

    const tokenHash = sha256Hex(token);
    const tenantRow = await app.db.query<{ id: string; name: string; slug: string }>(
      'SELECT id, name, slug FROM tenants WHERE id = $1',
      [tenantId],
    );
    if (tenantRow.rows.length === 0) {
      req.auth = null;
      return;
    }

    const sessionData = await app.db.withTenantTx(tenantId, async (tx) => {
      const res = await tx.query<{
        session_id: string;
        csrf_token: string;
        user_id: string;
        identifier: string;
        full_name: string;
        email: string | null;
        role: UserRole;
        mfa_enabled: boolean;
        locale: 'id' | 'en';
      }>(
        `SELECT s.id AS session_id, s.csrf_token, u.id AS user_id, u.identifier,
                u.full_name, u.email, u.role, u.mfa_enabled, u.locale
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1
           AND s.revoked_at IS NULL
           AND s.expires_at > NOW()
           AND u.active = TRUE`,
        [tokenHash],
      );
      if (res.rows.length === 0) return null;

      await tx.query('UPDATE sessions SET last_seen_at = NOW() WHERE id = $1', [
        res.rows[0].session_id,
      ]);
      return res.rows[0];
    });

    if (!sessionData) {
      req.auth = null;
      return;
    }

    req.auth = {
      sessionId: sessionData.session_id,
      csrfToken: sessionData.csrf_token,
      user: {
        id: sessionData.user_id,
        tenantId: tenantRow.rows[0].id,
        tenantName: tenantRow.rows[0].name,
        tenantSlug: tenantRow.rows[0].slug,
        identifier: sessionData.identifier,
        fullName: sessionData.full_name,
        email: sessionData.email,
        role: sessionData.role,
        mfaEnabled: sessionData.mfa_enabled,
        locale: sessionData.locale,
      },
    };
  });

  // CSRF check on authenticated state-changing requests (skip login endpoints)
  app.addHook('preHandler', async (req, reply) => {
    if (!req.auth) return;
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
    if (req.url.startsWith('/api/auth/login') || req.url.startsWith('/api/auth/student-login')) {
      return;
    }
    const headerToken = req.headers['x-csrf-token'];
    if (typeof headerToken !== 'string' || headerToken !== req.auth.csrfToken) {
      return reply.code(403).send({
        error: { code: 'CSRF_INVALID', message: 'Token keamanan sesi tidak cocok. Muat ulang halaman.' },
      });
    }
  });
}

export function requireAuth(req: FastifyRequest, reply: FastifyReply): RequestSession | null {
  if (!req.auth) {
    reply.code(401).send({
      error: { code: 'UNAUTHORIZED', message: 'Silakan masuk terlebih dahulu.' },
    });
    return null;
  }
  return req.auth;
}

export function requireRoles(
  req: FastifyRequest,
  reply: FastifyReply,
  roles: readonly UserRole[],
): RequestSession | null {
  const auth = requireAuth(req, reply);
  if (!auth) return null;
  if (!roles.includes(auth.user.role)) {
    reply.code(403).send({
      error: { code: 'FORBIDDEN', message: 'Peran Anda tidak memiliki akses ke tindakan ini.' },
    });
    return null;
  }
  return auth;
}
