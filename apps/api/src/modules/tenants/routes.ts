import type { FastifyInstance } from 'fastify';
import {
  CreateClassSchema,
  CreateUserSchema,
  TenantSecuritySettingsSchema,
  mergeWebGuardPolicy,
  type SecurityProfile,
  type WebGuardPolicy,
} from '@karizmi/shared';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit.js';
import { hashPassword } from '../../lib/crypto.js';
import { requireRoles } from '../../plugins/auth.js';

import { registerImports } from './imports.js';
import { wsHub } from '../../lib/ws-hub.js';
import type { TxClient } from '../../db/client.js';
async function hasOngoingAttempt(tx: TxClient, tenantId: string, ids: string[]) {
  return (
    (
      await tx.query(
        "SELECT id FROM exam_attempts WHERE tenant_id=$1 AND user_id=ANY($2::uuid[]) AND status NOT IN ('SELESAI','DIBATALKAN_SAH','TERJADWAL') LIMIT 1",
        [tenantId, ids],
      )
    ).rows.length > 0
  );
}
export async function registerTenantRoutes(app: FastifyInstance): Promise<void> {
  // Classes management
  app.get('/api/classes', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'PROCTOR', 'INSTITUTION_ADMIN', 'PLATFORM_ADMIN']);
    if (!auth) return;

    const classes = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT c.id, c.name, c.grade_level, c.academic_year, c.created_at,
                COUNT(u.id)::int AS student_count
         FROM classes c
         LEFT JOIN users u ON u.class_id = c.id AND u.role = 'STUDENT' AND u.active = TRUE
         GROUP BY c.id
         ORDER BY c.academic_year DESC, c.name ASC`,
      );
      return res.rows;
    });
    return { classes };
  });

  app.post('/api/classes', async (req, reply) => {
    const auth = requireRoles(req, reply, ['INSTITUTION_ADMIN', 'TEACHER', 'PLATFORM_ADMIN']);
    if (!auth) return;

    const parsed = CreateClassSchema.safeParse(req.body);
    if (
      !parsed.success ||
      !parsed.data.name ||
      !parsed.data.gradeLevel ||
      parsed.data.academicYear.length < 4
    ) {
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Data kelas belum lengkap.' } });
    }

    try {
      const created = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
        const res = await tx.query(
          `INSERT INTO classes (tenant_id, name, grade_level, academic_year)
           VALUES ($1, $2, $3, $4)
           RETURNING id, name, grade_level, academic_year, created_at`,
          [auth.user.tenantId, parsed.data.name, parsed.data.gradeLevel, parsed.data.academicYear],
        );
        await recordAuditLog(tx, {
          tenantId: auth.user.tenantId,
          actorUserId: auth.user.id,
          actorRole: auth.user.role,
          action: 'CLASS_CREATED',
          targetType: 'CLASS',
          targetId: String(res.rows[0].id),
          after: res.rows[0],
        });
        return res.rows[0];
      });
      return reply.code(201).send({ class: created });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('unique') || msg.includes('duplicate')) {
        return reply.code(409).send({
          error: { code: 'DUPLICATE_CLASS', message: 'Nama kelas pada tahun ajaran ini sudah ada.' },
        });
      }
      throw err;
    }
  });

  app.patch('/api/classes/:id', async (req, reply) => {
    const auth = requireRoles(req, reply, ['INSTITUTION_ADMIN', 'PLATFORM_ADMIN']);
    if (!auth) return;
    const parsed = CreateClassSchema.safeParse(req.body);
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    if (
      !params.success ||
      !parsed.success ||
      !parsed.data.name ||
      !parsed.data.gradeLevel ||
      parsed.data.academicYear.length < 4
    )
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Periksa nama, tingkat dan tahun ajaran.' } });
    const { tenantId } = auth.user;
    const { name, gradeLevel, academicYear } = parsed.data;
    try {
      const group = await app.db.withTenantTx(tenantId, async (tx) => {
        const updated = await tx.query(
          'UPDATE classes SET name=$3, grade_level=$4, academic_year=$5 WHERE id=$1 AND tenant_id=$2 RETURNING id,name,grade_level,academic_year',
          [params.data.id, tenantId, name, gradeLevel, academicYear],
        );
        if (!updated.rows.length) return null;
        await recordAuditLog(tx, {
          tenantId,
          actorUserId: auth.user.id,
          actorRole: auth.user.role,
          action: 'CLASS_UPDATED',
          targetType: 'CLASS',
          targetId: params.data.id,
          after: updated.rows[0],
        });
        return updated.rows[0];
      });
      if (!group)
        return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Kelas tidak ditemukan.' } });
      return { class: group };
    } catch (err) {
      if ((err as { code?: string }).code === '23505')
        return reply.code(409).send({
          error: { code: 'DUPLICATE_CLASS', message: 'Nama kelas sudah digunakan di tahun ajaran ini.' },
        });
      throw err;
    }
  });
  // Users & participants directory
  app.get('/api/users', async (req, reply) => {
    const auth = requireRoles(req, reply, ['INSTITUTION_ADMIN', 'TEACHER', 'PROCTOR', 'PLATFORM_ADMIN']);
    if (!auth) return;

    const query = req.query as { role?: string; classId?: string };
    const users = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const params: unknown[] = [];
      const clauses: string[] = [];
      const admin = ['INSTITUTION_ADMIN', 'PLATFORM_ADMIN'].includes(auth.user.role);
      if (query.role === 'STUDENT' || !admin) clauses.push('u.active = TRUE');
      if (query.role) {
        params.push(query.role);
        clauses.push(`u.role = $${params.length}`);
      }
      if (query.classId) {
        params.push(query.classId);
        clauses.push(`u.class_id = $${params.length}`);
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const res = await tx.query(
        `SELECT u.id, u.identifier, u.full_name, u.email, u.role, u.class_id,
                c.name AS class_name, u.is_minor, u.mfa_enabled, u.active, u.created_at
         FROM users u
         LEFT JOIN classes c ON c.id = u.class_id
         ${where}
         ORDER BY u.role ASC, u.full_name ASC`,
        params,
      );
      return admin
        ? res.rows
        : res.rows.map(({ id, identifier, full_name, role, class_id, class_name, active }) => ({
            id,
            identifier,
            full_name,
            role,
            class_id,
            class_name,
            active,
          }));
    });
    return { users, total: users.length };
  });

  app.post('/api/users', async (req, reply) => {
    const auth = requireRoles(req, reply, ['INSTITUTION_ADMIN', 'PLATFORM_ADMIN']);
    if (!auth) return;

    const parsed = CreateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: { code: 'VALIDATION_ERROR', message: 'Periksa ID, nama, peran, dan kata sandi.' },
      });
    }

    const d = parsed.data;
    if (d.role === 'PLATFORM_ADMIN' && auth.user.role !== 'PLATFORM_ADMIN') {
      return reply
        .code(403)
        .send({ error: { code: 'FORBIDDEN', message: 'Tidak dapat membuat Admin Platform.' } });
    }

    if (
      !d.identifier ||
      d.fullName.length < 2 ||
      d.password.trim().length < 6 ||
      (d.role === 'STUDENT' && d.password.length > 64) ||
      (d.classId && d.role !== 'STUDENT')
    )
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Periksa ID, nama, kelas dan kata sandi.' } });
    const passwordHash = await hashPassword(d.password);
    try {
      const created = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
        if (
          d.classId &&
          !(
            await tx.query('SELECT id FROM classes WHERE id=$1 AND tenant_id=$2 FOR SHARE', [
              d.classId,
              auth.user.tenantId,
            ])
          ).rows.length
        )
          return null;
        const res = await tx.query(
          `INSERT INTO users (tenant_id, class_id, identifier, full_name, email, role, password_hash, is_minor)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id, identifier, full_name, email, role, class_id, is_minor, active, created_at`,
          [
            auth.user.tenantId,
            d.classId ?? null,
            d.identifier,
            d.fullName,
            d.email ?? null,
            d.role,
            passwordHash,
            d.isMinor,
          ],
        );
        await recordAuditLog(tx, {
          tenantId: auth.user.tenantId,
          actorUserId: auth.user.id,
          actorRole: auth.user.role,
          action: 'USER_CREATED',
          targetType: 'USER',
          targetId: String(res.rows[0].id),
          after: { identifier: d.identifier, role: d.role },
        });
        return res.rows[0];
      });
      if (!created)
        return reply
          .code(422)
          .send({ error: { code: 'INVALID_CLASS', message: 'Kelas tidak tersedia di sekolah ini.' } });
      return reply.code(201).send({ user: created });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('unique') || msg.includes('duplicate')) {
        return reply.code(409).send({
          error: {
            code: 'DUPLICATE_IDENTIFIER',
            message: 'ID peserta/pengguna sudah terdaftar di institusi ini.',
          },
        });
      }
      throw err;
    }
  });

  registerImports(app);

  app.post('/api/users/assign-class', async (req, reply) => {
    const auth = requireRoles(req, reply, ['INSTITUTION_ADMIN', 'PLATFORM_ADMIN']);
    if (!auth) return;
    const parsed = z
      .object({ userIds: z.array(z.string().uuid()).min(1).max(200), classId: z.string().uuid().nullable() })
      .safeParse(req.body);
    if (!parsed.success)
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Pilih siswa dan kelas tujuan.' } });
    const ids = [...new Set(parsed.data.userIds)];
    const { classId } = parsed.data;
    const { tenantId } = auth.user;
    const result = await app.db.withTenantTx(tenantId, async (tx) => {
      if (
        classId &&
        !(
          await tx.query('SELECT id FROM classes WHERE tenant_id=$1 AND id=$2 FOR SHARE', [tenantId, classId])
        ).rows.length
      )
        return 'MISSING';
      const found = await tx.query(
        "SELECT id FROM users WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND active AND role='STUDENT' ORDER BY id FOR UPDATE",
        [tenantId, ids],
      );
      if (found.rows.length !== ids.length) return 'MISSING';
      if (await hasOngoingAttempt(tx, tenantId, ids)) return 'BUSY';
      const changed = await tx.query(
        'UPDATE users SET class_id=$3 WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND class_id IS DISTINCT FROM $3 RETURNING id',
        [tenantId, ids, classId],
      );
      if (changed.rows.length)
        await recordAuditLog(tx, {
          tenantId,
          actorUserId: auth.user.id,
          actorRole: auth.user.role,
          action: 'STUDENTS_ASSIGNED',
          targetType: 'TENANT',
          targetId: tenantId,
          after: { classId, userIds: changed.rows.map((r) => r.id) },
        });
      return changed.rows.length;
    });
    if (result === 'MISSING')
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: 'Kelas atau siswa aktif tidak ditemukan. Muat ulang daftar.' },
      });
    if (result === 'BUSY')
      return reply.code(409).send({
        error: {
          code: 'ONGOING_ATTEMPT',
          message: 'Ada siswa yang masih mengikuti ujian. Tidak ada kelas yang diubah.',
        },
      });
    return { changed: result };
  });

  app.patch('/api/users/:id', async (req, reply) => {
    const auth = requireRoles(req, reply, ['INSTITUTION_ADMIN', 'PLATFORM_ADMIN']);
    if (!auth) return;
    const input = CreateUserSchema.pick({ fullName: true, email: true, isMinor: true })
      .partial()
      .extend({ active: z.boolean().optional() })
      .strict()
      .safeParse(req.body);
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    if (
      !params.success ||
      !input.success ||
      !Object.keys(input.data).length ||
      (input.data.fullName !== undefined && input.data.fullName.length < 2)
    )
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Periksa nama dan email akun.' } });
    const { tenantId } = auth.user;
    const id = params.data.id;
    const changes = input.data;
    const result = await app.db.withTenantTx(tenantId, async (tx) => {
      const current = (
        await tx.query<{ role: string; active: boolean }>(
          'SELECT role,active FROM users WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
          [tenantId, id],
        )
      ).rows[0];
      if (!current || current.role === 'PLATFORM_ADMIN' || (id === auth.user.id && changes.active === false))
        return null;
      if (changes.active === false && (await hasOngoingAttempt(tx, tenantId, [id]))) return 'BUSY';
      const updated = await tx.query(
        'UPDATE users SET full_name=COALESCE($3,full_name),email=CASE WHEN $4 THEN $5 ELSE email END,is_minor=COALESCE($6,is_minor),active=COALESCE($7,active) WHERE tenant_id=$1 AND id=$2 RETURNING id,active',
        [
          tenantId,
          id,
          changes.fullName ?? null,
          'email' in changes,
          changes.email ?? null,
          current.role === 'STUDENT' ? (changes.isMinor ?? null) : null,
          changes.active ?? null,
        ],
      );
      const revoked =
        changes.active === false
          ? (
              await tx.query<{ id: string }>(
                'UPDATE sessions SET revoked_at=NOW() WHERE user_id=$1 AND tenant_id=$2 AND revoked_at IS NULL RETURNING id',
                [id, tenantId],
              )
            ).rows
          : [];
      await recordAuditLog(tx, {
        tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'USER_UPDATED',
        targetType: 'USER',
        targetId: id,
        after: { fields: Object.keys(changes), active: updated.rows[0].active },
      });
      return { revoked, user: updated.rows[0] };
    });
    if (!result)
      return reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Akun ini tidak dapat diubah.' } });
    if (result === 'BUSY')
      return reply
        .code(409)
        .send({ error: { code: 'ONGOING_ATTEMPT', message: 'Tunggu sampai ujian siswa selesai.' } });
    for (const session of result.revoked) wsHub.disconnectSession(session.id);
    return { user: result.user };
  });

  // Institution settings, Pure-Web Guard defaults & proctor unlock governance
  app.get('/api/tenant/settings', async (req, reply) => {
    const auth = requireRoles(req, reply, ['INSTITUTION_ADMIN', 'TEACHER', 'PROCTOR', 'PLATFORM_ADMIN']);
    if (!auth) return;

    const res = await app.db.query<{
      id: string;
      slug: string;
      name: string;
      timezone: string;
      default_locale: string;
      allowed_profiles: string[];
      retention_days: number;
      default_security_profile: SecurityProfile;
      default_web_guard_policy_json: Partial<WebGuardPolicy> | null;
      proctor_can_unlock: boolean;
      max_proctor_unlocks: number;
    }>(
      `SELECT id, slug, name, timezone, default_locale, allowed_profiles, retention_days,
              default_security_profile, default_web_guard_policy_json,
              proctor_can_unlock, max_proctor_unlocks
       FROM tenants WHERE id = $1`,
      [auth.user.tenantId],
    );
    const row = res.rows[0];
    return {
      tenant: {
        ...row,
        default_web_guard_policy: mergeWebGuardPolicy(
          row.default_security_profile ?? 'WEB_STRICT',
          row.default_web_guard_policy_json,
        ),
      },
    };
  });

  app.patch('/api/tenant/settings', async (req, reply) => {
    const auth = requireRoles(req, reply, ['INSTITUTION_ADMIN', 'PLATFORM_ADMIN']);
    if (!auth) return;

    const parsed = TenantSecuritySettingsSchema.safeParse(req.body);
    if (!parsed.success || (parsed.data.name !== undefined && parsed.data.name.trim().length < 2)) {
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Pengaturan tidak valid.' } });
    }

    return app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const cur = await tx.query<{
        default_security_profile: SecurityProfile;
        default_web_guard_policy_json: Partial<WebGuardPolicy> | null;
      }>(
        'SELECT default_security_profile, default_web_guard_policy_json FROM tenants WHERE id = $1 FOR UPDATE',
        [auth.user.tenantId],
      );

      const nextProfile =
        parsed.data.defaultSecurityProfile ?? cur.rows[0]?.default_security_profile ?? 'WEB_STRICT';
      const nextPolicy = mergeWebGuardPolicy(nextProfile, {
        ...(nextProfile === cur.rows[0]?.default_security_profile
          ? cur.rows[0]?.default_web_guard_policy_json
          : {}),
        ...parsed.data.defaultWebGuardPolicy,
      });

      const updated = await tx.query(
        `UPDATE tenants
       SET name = COALESCE($2, name),
           default_locale = COALESCE($3, default_locale),
           retention_days = COALESCE($4, retention_days),
           default_security_profile = $5,
           default_web_guard_policy_json = $6::jsonb,
           proctor_can_unlock = COALESCE($7, proctor_can_unlock),
           max_proctor_unlocks = COALESCE($8, max_proctor_unlocks)
       WHERE id = $1
       RETURNING id, slug, name, timezone, default_locale, allowed_profiles, retention_days,
                 default_security_profile, default_web_guard_policy_json,
                 proctor_can_unlock, max_proctor_unlocks`,
        [
          auth.user.tenantId,
          parsed.data.name ?? null,
          parsed.data.defaultLocale ?? null,
          parsed.data.retentionDays ?? null,
          nextProfile,
          JSON.stringify(nextPolicy),
          parsed.data.proctorCanUnlock ?? null,
          parsed.data.maxProctorUnlocks ?? null,
        ],
      );

      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'TENANT_SETTINGS_UPDATED',
        targetType: 'TENANT',
        targetId: auth.user.tenantId,
        after: updated.rows[0],
      });

      return {
        tenant: {
          ...updated.rows[0],
          default_web_guard_policy: nextPolicy,
        },
      };
    });
  });

  // Institution integrity summary (operational calibration metrics — zero automatic misconduct labels)
  app.get('/api/admin/integrity-summary', async (req, reply) => {
    const auth = requireRoles(req, reply, ['INSTITUTION_ADMIN', 'TEACHER', 'PLATFORM_ADMIN']);
    if (!auth) return;

    const summary = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const totals = await tx.query<{
        total_violations: number;
        total_locks: number;
        dismissed_false_positives: number;
        total_exemptions: number;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE is_exemption = FALSE)::int AS total_violations,
           COUNT(*) FILTER (WHERE triggered_lock = TRUE)::int AS total_locks,
           COUNT(*) FILTER (WHERE dismissed_as_false_positive = TRUE)::int AS dismissed_false_positives,
           COUNT(*) FILTER (WHERE is_exemption = TRUE)::int AS total_exemptions
         FROM attempt_violations`,
      );

      const byType = await tx.query<{
        violation_type: string;
        is_exemption: boolean;
        total: number;
        dismissed: number;
      }>(
        `SELECT violation_type, is_exemption,
                COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE dismissed_as_false_positive = TRUE)::int AS dismissed
         FROM attempt_violations
         GROUP BY violation_type, is_exemption
         ORDER BY total DESC`,
      );

      const frequentUnlocks = await tx.query<{
        attempt_id: string;
        exam_title: string;
        identifier: string;
        full_name: string;
        violation_count: number;
        unlock_count: number;
        status: string;
      }>(
        `SELECT a.id AS attempt_id, e.title AS exam_title, u.identifier, u.full_name,
                a.violation_count, a.unlock_count, a.status
         FROM exam_attempts a
         JOIN users u ON u.id = a.user_id
         JOIN exams e ON e.id = a.exam_id
         WHERE a.unlock_count >= 1 OR a.status = 'TERKUNCI_PELANGGARAN'
         ORDER BY a.unlock_count DESC, a.violation_count DESC
         LIMIT 20`,
      );

      return {
        totals: totals.rows[0] ?? {
          total_violations: 0,
          total_locks: 0,
          dismissed_false_positives: 0,
          total_exemptions: 0,
        },
        byType: byType.rows,
        frequentUnlocks: frequentUnlocks.rows,
      };
    });

    return summary;
  });
}
