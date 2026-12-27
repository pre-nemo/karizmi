import type { TxClient } from '../../db/client.js';
import type { FastifyInstance } from 'fastify';
import { LoginSchema, StudentCodeLoginSchema } from '@karizmi/shared';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { recordAuditLog } from '../../lib/audit.js';
import { wsHub } from '../../lib/ws-hub.js';
import {
  decryptSecret,
  encryptSecret,
  generateBase32Secret,
  generateSecureToken,
  sha256Hex,
  verifyPassword,
  verifyTotpCode,
} from '../../lib/crypto.js';
import { clearSessionCookies, requireAuth, setSessionCookies } from '../../plugins/auth.js';

// Semua alias dan kedua jalur masuk diserialisasi pada baris pengguna tenant.
async function failed(tx: TxClient, id: string) {
  const blocked = await tx.query<{ tenant_id: string; cooldown: boolean }>(
    `UPDATE users SET
   login_failures=CASE WHEN login_last_failure IS NULL OR login_last_failure<NOW()-interval '10 minutes' THEN 1
                       WHEN login_failures>=4 THEN 0 ELSE login_failures+1 END,
   login_blocked_until=CASE WHEN login_failures>=4 AND login_last_failure>=NOW()-interval '10 minutes'
      THEN NOW()+interval '5 minutes' ELSE NULL END,
   login_last_failure=NOW()
 WHERE id=$1 RETURNING tenant_id,login_blocked_until IS NOT NULL AS cooldown`,
    [id],
  );
  const row = blocked.rows[0];
  if (row?.cooldown)
    await recordAuditLog(tx, {
      tenantId: row.tenant_id,
      actorUserId: null,
      actorRole: 'SYSTEM',
      action: 'AUTH_COOLDOWN',
      targetType: 'USER',
      targetId: id,
    });
}
async function prepareLogin(tx: TxClient, u: { id: string; role: string }) {
  await tx.query(
    'UPDATE users SET login_failures=0, login_last_failure=NULL, login_blocked_until=NULL WHERE id=$1',
    [u.id],
  );
  if (u.role !== 'STUDENT') return [];
  const ongoing = await tx.query(
    `SELECT id FROM exam_attempts WHERE user_id=$1
 AND status IN ('AKTIF','JEDA_AMAN','TERKUNCI_PELANGGARAN') AND active_lease_token_hash IS NOT NULL FOR UPDATE`,
    [u.id],
  );
  if (ongoing.rows.length) return null;
  return (
    await tx.query<{ id: string }>(
      'UPDATE sessions SET revoked_at=NOW() WHERE user_id=$1 AND revoked_at IS NULL RETURNING id',
      [u.id],
    )
  ).rows;
}
const limited = {
  error: { code: 'LOGIN_LIMIT', message: 'Terlalu banyak percobaan. Coba lagi dalam lima menit.' },
};
const busy = {
  error: {
    code: 'ATTEMPT_IN_PROGRESS',
    message: 'Ujian masih berjalan. Minta pengawas memindahkan perangkat.',
  },
};

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  // Public directory of available institutions (slug + name only, no PII)
  app.get('/api/auth/tenants', async () => {
    const res = await app.db.query<{ slug: string; name: string }>(
      'SELECT slug, name FROM tenants ORDER BY name ASC',
    );
    return { tenants: res.rows };
  });

  app.post(
    '/api/auth/login',
    { config: { rateLimit: { max: 120, timeWindow: '5 minutes' } } },
    async (req, reply) => {
      const parsed = LoginSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: { code: 'VALIDATION_ERROR', message: 'Periksa sekolah, ID, dan kata sandi.' },
        });
      }
      const { tenantSlug, identifier, password, totpCode } = parsed.data;
      const tenantRes = await app.db.query<{ id: string; name: string; slug: string }>(
        'SELECT id, name, slug FROM tenants WHERE slug = $1',
        [tenantSlug],
      );
      if (tenantRes.rows.length === 0) {
        return reply.code(401).send({
          error: { code: 'INVALID_CREDENTIALS', message: 'ID atau kata sandi tidak cocok.' },
        });
      }
      const tenant = tenantRes.rows[0];
      const env = getEnv();

      const result = await app.db.withTenantTx(tenant.id, async (tx) => {
        const userRes = await tx.query<{
          id: string;
          identifier: string;
          full_name: string;
          email: string | null;
          role: string;
          password_hash: string;
          mfa_enabled: boolean;
          mfa_secret_enc: string | null;
          locale: 'id' | 'en';
          active: boolean;
          blocked: boolean;
        }>(
          `SELECT id, identifier, full_name, email, role, password_hash,
                  mfa_enabled, mfa_secret_enc, locale, active, login_blocked_until > NOW() AS blocked
           FROM users
           WHERE tenant_id = $1 AND (identifier = $2 OR LOWER(email) = LOWER($2)) FOR UPDATE`,
          [tenant.id, identifier],
        );

        if (userRes.rows.length === 0 || !userRes.rows[0].active) {
          return { status: 'INVALID' as const };
        }
        const u = userRes.rows[0];
        if (u.blocked) return { status: 'LIMITED' as const };
        const ok = await verifyPassword(u.password_hash, password);
        if (!ok) {
          await failed(tx, u.id);
          return { status: 'INVALID' as const };
        }

        if (u.mfa_enabled) {
          if (!u.mfa_secret_enc) return { status: 'INVALID' as const };
          if (!totpCode) {
            return { status: 'MFA_REQUIRED' as const };
          }
          const secret = decryptSecret(u.mfa_secret_enc);
          if (!verifyTotpCode(secret, totpCode)) {
            await failed(tx, u.id);
            return { status: 'MFA_INVALID' as const };
          }
        }

        const revoked = await prepareLogin(tx, u);
        if (!revoked) return { status: 'BUSY' as const };
        const rawToken = generateSecureToken(24);
        const csrfToken = generateSecureToken(16);
        const ttlHours = u.role === 'STUDENT' ? env.STUDENT_SESSION_TTL_HOURS : env.SESSION_TTL_HOURS;
        const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();

        await tx.query(
          `INSERT INTO sessions (tenant_id, user_id, token_hash, csrf_token, expires_at, user_agent)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [tenant.id, u.id, sha256Hex(rawToken), csrfToken, expiresAt, req.headers['user-agent'] ?? ''],
        );

        await recordAuditLog(tx, {
          tenantId: tenant.id,
          actorUserId: u.id,
          actorRole: u.role,
          action: 'AUTH_LOGIN',
          targetType: 'USER',
          targetId: u.id,
        });

        return {
          status: 'OK' as const,
          revoked,
          rawToken,
          csrfToken,
          ttlSeconds: ttlHours * 3600,
          user: {
            id: u.id,
            tenantId: tenant.id,
            tenantName: tenant.name,
            tenantSlug: tenant.slug,
            identifier: u.identifier,
            fullName: u.full_name,
            email: u.email,
            role: u.role,
            mfaEnabled: u.mfa_enabled,
            locale: u.locale,
          },
        };
      });

      if (result.status === 'LIMITED') return reply.code(429).send(limited);
      if (result.status === 'BUSY') return reply.code(409).send(busy);
      if (result.status === 'INVALID') {
        return reply.code(401).send({
          error: { code: 'INVALID_CREDENTIALS', message: 'ID atau kata sandi tidak cocok.' },
        });
      }
      if (result.status === 'MFA_REQUIRED') {
        return reply.code(401).send({
          error: { code: 'MFA_REQUIRED', message: 'Masukkan kode 6 digit dari aplikasi autentikator.' },
        });
      }
      if (result.status === 'MFA_INVALID') {
        return reply.code(401).send({
          error: { code: 'MFA_INVALID', message: 'Kode autentikator tidak cocok atau kedaluwarsa.' },
        });
      }

      for (const old of result.revoked) wsHub.disconnectSession(old.id);
      setSessionCookies(reply, tenant.id, result.rawToken, result.csrfToken, result.ttlSeconds);
      return { user: result.user, csrfToken: result.csrfToken };
    },
  );

  // Student simplified login with optional room code locator (FR-003, FR-011)
  app.post(
    '/api/auth/student-login',
    { config: { rateLimit: { max: 300, timeWindow: '5 minutes' } } },
    async (req, reply) => {
      const parsed = StudentCodeLoginSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({
          error: { code: 'VALIDATION_ERROR', message: 'Lengkapi sekolah, nomor peserta, dan PIN.' },
        });
      }
      const { tenantSlug, identifier, pin, roomCode } = parsed.data;
      const tenantRes = await app.db.query<{ id: string; name: string; slug: string }>(
        'SELECT id, name, slug FROM tenants WHERE slug = $1',
        [tenantSlug],
      );
      if (tenantRes.rows.length === 0) {
        return reply.code(401).send({
          error: { code: 'INVALID_CREDENTIALS', message: 'Nomor peserta atau PIN tidak cocok.' },
        });
      }
      const tenant = tenantRes.rows[0];
      const env = getEnv();

      const out = await app.db.withTenantTx(tenant.id, async (tx) => {
        const userRes = await tx.query<{
          id: string;
          identifier: string;
          full_name: string;
          role: string;
          password_hash: string;
          locale: 'id' | 'en';
          active: boolean;
          blocked: boolean;
        }>(
          `SELECT id, identifier, full_name, role, password_hash, locale, active, login_blocked_until > NOW() AS blocked
           FROM users
           WHERE tenant_id = $1 AND identifier = $2 AND role = 'STUDENT' FOR UPDATE`,
          [tenant.id, identifier],
        );

        if (userRes.rows.length === 0 || !userRes.rows[0].active) return null;
        const u = userRes.rows[0];
        if (u.blocked) return 'LIMITED' as const;
        if (!(await verifyPassword(u.password_hash, pin))) {
          await failed(tx, u.id);
          return null;
        }

        const revoked = await prepareLogin(tx, u);
        if (!revoked) return 'BUSY' as const;
        let matchedExamId: string | null = null;
        if (roomCode) {
          const examRes = await tx.query<{ id: string }>(
            `SELECT id FROM exams WHERE tenant_id = $1 AND room_code = $2 AND status = 'PUBLISHED'`,
            [tenant.id, roomCode],
          );
          if (examRes.rows.length > 0) matchedExamId = examRes.rows[0].id;
        }

        const rawToken = generateSecureToken(24);
        const csrfToken = generateSecureToken(16);
        const ttlSeconds = env.STUDENT_SESSION_TTL_HOURS * 3600;
        const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();

        await tx.query(
          `INSERT INTO sessions (tenant_id, user_id, token_hash, csrf_token, expires_at, user_agent)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [tenant.id, u.id, sha256Hex(rawToken), csrfToken, expiresAt, req.headers['user-agent'] ?? ''],
        );

        return {
          rawToken,
          csrfToken,
          ttlSeconds,
          matchedExamId,
          revoked,
          user: {
            id: u.id,
            tenantId: tenant.id,
            tenantName: tenant.name,
            tenantSlug: tenant.slug,
            identifier: u.identifier,
            fullName: u.full_name,
            email: null,
            role: 'STUDENT' as const,
            mfaEnabled: false,
            locale: u.locale,
          },
        };
      });

      if (!out) {
        return reply.code(401).send({
          error: { code: 'INVALID_CREDENTIALS', message: 'Nomor peserta atau PIN tidak cocok.' },
        });
      }

      if (out === 'LIMITED') return reply.code(429).send(limited);
      if (out === 'BUSY') return reply.code(409).send(busy);
      for (const old of out.revoked) wsHub.disconnectSession(old.id);
      setSessionCookies(reply, tenant.id, out.rawToken, out.csrfToken, out.ttlSeconds);
      return { user: out.user, csrfToken: out.csrfToken, matchedExamId: out.matchedExamId };
    },
  );

  app.get('/api/auth/me', async (req) => {
    if (!req.auth) return { user: null, csrfToken: null };
    return { user: req.auth.user, csrfToken: req.auth.csrfToken };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    if (req.auth) {
      wsHub.disconnectSession(req.auth.sessionId);
      await app.db.withTenantTx(req.auth.user.tenantId, async (tx) => {
        await tx.query('UPDATE sessions SET revoked_at = NOW() WHERE id = $1', [req.auth!.sessionId]);
        await recordAuditLog(tx, {
          tenantId: req.auth!.user.tenantId,
          actorUserId: req.auth!.user.id,
          actorRole: req.auth!.user.role,
          action: 'AUTH_LOGOUT',
          targetType: 'SESSION',
          targetId: req.auth!.sessionId,
        });
      });
    }
    clearSessionCookies(reply, true);
    return { ok: true };
  });

  // Phase 3 TOTP MFA setup & enable for staff/admin accounts (SEC-005)
  app.post(
    '/api/auth/mfa/setup',
    { config: { rateLimit: { max: 120, timeWindow: '5 minutes' } } },
    async (req, reply) => {
      const auth = requireAuth(req, reply);
      if (!auth) return;
      if (auth.user.role === 'STUDENT') {
        return reply.code(403).send({
          error: { code: 'FORBIDDEN', message: 'MFA hanya tersedia untuk akun guru, pengawas, dan admin.' },
        });
      }

      const secret = generateBase32Secret(20);
      const enc = encryptSecret(secret);
      const setup = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
        return tx.query(
          'UPDATE users SET mfa_secret_enc = $1 WHERE id = $2 AND NOT mfa_enabled RETURNING id',
          [enc, auth.user.id],
        );
      });

      if (!setup.rowCount)
        return reply.code(409).send({ error: { code: 'MFA_ENABLED', message: 'MFA sudah aktif.' } });
      reply.header('Cache-Control', 'no-store');
      const issuer = encodeURIComponent('Karizmi');
      const account = encodeURIComponent(`${auth.user.tenantSlug}:${auth.user.identifier}`);
      return {
        secret,
        otpauthUrl: `otpauth://totp/${issuer}:${account}?secret=${secret}&issuer=${issuer}&digits=6&period=30`,
      };
    },
  );

  app.post(
    '/api/auth/mfa/verify',
    { config: { rateLimit: { max: 10, timeWindow: '5 minutes' } } },
    async (req, reply) => {
      const auth = requireAuth(req, reply);
      if (!auth) return;
      const parsed = z.object({ code: z.string().regex(/^\d{6}$/) }).safeParse(req.body);
      if (!parsed.success) {
        return reply.code(422).send({ error: { code: 'INVALID_CODE', message: 'Masukkan 6 digit angka.' } });
      }

      if (auth.user.role === 'STUDENT')
        return reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'MFA hanya untuk staf.' } });
      const ok = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
        const res = await tx.query<{ mfa_secret_enc: string | null; blocked: boolean }>(
          'SELECT mfa_secret_enc, login_blocked_until>NOW() AS blocked FROM users WHERE id = $1 AND NOT mfa_enabled FOR UPDATE',
          [auth.user.id],
        );
        if (res.rows[0]?.blocked) return 'LIMITED' as const;
        const enc = res.rows[0]?.mfa_secret_enc;
        if (!enc) return false;
        const secret = decryptSecret(enc);
        if (!verifyTotpCode(secret, parsed.data.code)) {
          await failed(tx, auth.user.id);
          return false;
        }

        await tx.query(
          'UPDATE users SET login_failures=0, login_last_failure=NULL, login_blocked_until=NULL,mfa_enabled = TRUE WHERE id = $1',
          [auth.user.id],
        );
        await recordAuditLog(tx, {
          tenantId: auth.user.tenantId,
          actorUserId: auth.user.id,
          actorRole: auth.user.role,
          action: 'MFA_ENABLED',
          targetType: 'USER',
          targetId: auth.user.id,
        });
        return (
          await tx.query<{ id: string }>(
            'UPDATE sessions SET revoked_at=NOW() WHERE user_id=$1 AND id<>$2 AND revoked_at IS NULL RETURNING id',
            [auth.user.id, auth.sessionId],
          )
        ).rows;
      });

      if (!ok) {
        return reply.code(400).send({
          error: { code: 'MFA_INVALID', message: 'Kode tidak cocok. Periksa waktu perangkat Anda.' },
        });
      }
      if (ok === 'LIMITED') return reply.code(429).send(limited);
      for (const session of ok) wsHub.disconnectSession(session.id);
      return { mfaEnabled: true };
    },
  );
}
