import { staffChanges } from '../../plugins/ownership.js';
import type { FastifyInstance } from 'fastify';
import {
  BulkUnlockSchema,
  ProctorActionSchema,
  RoomAnnouncementSchema,
  UnlockAttemptSchema,
  mergeWebGuardPolicy,
  type SecurityProfile,
  type WebGuardPolicy,
} from '@karizmi/shared';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit.js';
import { generateSixDigitPin, sha256Hex } from '../../lib/crypto.js';
import { proctorHub, type ProctorEventMessage } from '../../lib/sse.js';
import { wsHub } from '../../lib/ws-hub.js';
import { requireRoles } from '../../plugins/auth.js';

export async function registerProctorRoutes(app: FastifyInstance): Promise<void> {
  // Live room overview with explicit denominators & eligibility filtering
  app.get('/api/proctor/exams/:examId/room', async (req, reply) => {
    const auth = requireRoles(req, reply, ['PROCTOR', 'TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { examId } = req.params as { examId: string };

    const tenantPolicyRes = await app.db.query<{
      proctor_can_unlock: boolean;
      max_proctor_unlocks: number;
    }>('SELECT proctor_can_unlock, max_proctor_unlocks FROM tenants WHERE id = $1', [auth.user.tenantId]);
    const proctorCanUnlock = tenantPolicyRes.rows[0]?.proctor_can_unlock ?? true;
    const maxProctorUnlocks = tenantPolicyRes.rows[0]?.max_proctor_unlocks ?? 3;

    const data = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const examRes = await tx.query<{
        id: string;
        title: string;
        subject: string;
        room_code: string;
        status: string;
        eligibility_mode: string;
        class_id: string | null;
        class_ids: string[];
        security_profile: SecurityProfile;
        security_policy_json: Partial<WebGuardPolicy> | null;
        duration_minutes: number;
        starts_at: string;
        ends_at: string;
      }>('SELECT * FROM exams WHERE id = $1', [examId]);
      if (examRes.rows.length === 0) return null;
      const exam = examRes.rows[0];

      const participantsRes = await tx.query<{
        user_id: string;
        identifier: string;
        full_name: string;
        attempt_id: string | null;
        attempt_status: string | null;
        lease_version: number | null;
        extra_minutes: number | null;
        started_at: string | null;
        submitted_at: string | null;
        final_receipt_code: string | null;
        last_heartbeat_at: string | null;
        locked_at: string | null;
        lock_reason: string | null;
        lock_violation_type: string | null;
        violation_count: number;
        dismissed_violation_count: number;
        unlock_count: number;
        answered_count: number;
        event_count: number;
      }>(
        `SELECT u.id AS user_id, u.identifier, u.full_name,
                a.id AS attempt_id, a.status AS attempt_status, a.lease_version,
                a.extra_minutes, a.started_at, a.submitted_at, a.final_receipt_code,
                a.last_heartbeat_at, a.locked_at, a.lock_reason, a.lock_violation_type,
                COALESCE(a.violation_count, 0) AS violation_count,
                COALESCE(a.dismissed_violation_count, 0) AS dismissed_violation_count,
                COALESCE(a.unlock_count, 0) AS unlock_count,
                COALESCE((SELECT COUNT(*)::int FROM attempt_answers aa WHERE aa.attempt_id = a.id), 0) AS answered_count,
                COALESCE((SELECT COUNT(*)::int FROM attempt_events ae WHERE ae.attempt_id = a.id AND ae.event_type IN ('ATTEMPT_LOCKED', 'VIOLATION_WARNING', 'VISIBILITY_HIDDEN', 'NETWORK_OFFLINE', 'STORAGE_WRITE_ERROR', 'HELP_REQUESTED')), 0) AS event_count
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
         ORDER BY
           CASE WHEN a.status = 'TERKUNCI_PELANGGARAN' THEN 0 ELSE 1 END,
           a.locked_at ASC NULLS LAST,
           u.full_name ASC`,
        [examId, exam.eligibility_mode, exam.class_id, exam.class_ids ?? []],
      );

      const qCountRes = await tx.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM exam_question_snapshots WHERE exam_id = $1',
        [examId],
      );
      const totalQuestions = qCountRes.rows[0]?.cnt ?? 0;

      const eventsRes = await tx.query<{
        id: number;
        attempt_id: string | null;
        user_id: string | null;
        event_type: string;
        evidence_source: string;
        message: string;
        metadata_json: Record<string, unknown>;
        created_at: string;
      }>(
        `SELECT id, attempt_id, user_id, event_type, evidence_source, message, metadata_json, created_at
         FROM attempt_events
         WHERE exam_id = $1
         ORDER BY id DESC
         LIMIT 60`,
        [examId],
      );

      const violationsRes = await tx.query<{
        id: string;
        attempt_id: string;
        user_id: string;
        identifier: string;
        full_name: string;
        violation_type: string;
        is_exemption: boolean;
        exemption_reason: string;
        triggered_lock: boolean;
        dismissed_as_false_positive: boolean;
        dismissed_reason: string;
        created_at: string;
      }>(
        `SELECT v.id, v.attempt_id, v.user_id, u.identifier, u.full_name,
                v.violation_type, v.is_exemption, v.exemption_reason,
                v.triggered_lock, v.dismissed_as_false_positive, v.dismissed_reason, v.created_at
         FROM attempt_violations v
         JOIN users u ON u.id = v.user_id
         WHERE v.exam_id = $1
         ORDER BY v.created_at DESC
         LIMIT 100`,
        [examId],
      );

      const annRes = await tx.query<{
        id: string;
        message: string;
        created_at: string;
        sender_name: string | null;
      }>(
        `SELECT ea.id, ea.message, ea.created_at, u.full_name AS sender_name
         FROM exam_announcements ea
         LEFT JOIN users u ON u.id = ea.created_by
         WHERE ea.exam_id = $1
         ORDER BY ea.created_at DESC
         LIMIT 15`,
        [examId],
      );

      const nowMs = Date.now();
      const participants = participantsRes.rows.map((p) => {
        const lastBeatMs = p.last_heartbeat_at ? new Date(p.last_heartbeat_at).getTime() : 0;
        const staleConnection = p.attempt_status === 'AKTIF' && lastBeatMs > 0 && nowMs - lastBeatMs > 45_000;
        return {
          ...p,
          status: p.attempt_status ?? 'BELUM_MASUK',
          staleConnection,
        };
      });

      const denominators = {
        totalScheduled: participants.length,
        locked: participants.filter((p) => p.status === 'TERKUNCI_PELANGGARAN').length,
        active: participants.filter((p) => p.status === 'AKTIF' && !p.staleConnection).length,
        staleConnection: participants.filter((p) => p.staleConnection).length,
        paused: participants.filter((p) => p.status === 'JEDA_AMAN').length,
        held: participants.filter((p) => p.status === 'DITAHAN_PRASYARAT' || p.status === 'PRA_CEK').length,
        submitted: participants.filter((p) => p.status === 'SELESAI').length,
        reconciliation: participants.filter((p) => p.status === 'REKONSILIASI_TERTUNDA').length,
        notStarted: participants.filter((p) => p.status === 'BELUM_MASUK').length,
      };

      return {
        exam,
        totalQuestions,
        denominators,
        participants,
        events: eventsRes.rows,
        violations: violationsRes.rows,
        announcements: annRes.rows,
        connectedSockets: wsHub.getConnectedCounts(auth.user.tenantId, examId),
        unlockGovernance: {
          proctorCanUnlock,
          maxProctorUnlocks,
        },
        serverTime: new Date().toISOString(),
      };
    });

    if (!data) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Ruang ujian tidak ditemukan.' } });
    }
    return data;
  });

  // Live Room Announcement Broadcast (via WebSocket to all active students!)
  app.post('/api/proctor/exams/:examId/announcements', async (req, reply) => {
    const auth = requireRoles(req, reply, ['PROCTOR', 'TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { examId } = req.params as { examId: string };

    const parsed = RoomAnnouncementSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: { code: 'VALIDATION_ERROR', message: 'Tuliskan isi pengumuman (minimal 3 karakter).' },
      });
    }

    const row = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const inserted = await tx.query<{ id: string; message: string; created_at: string }>(
        `INSERT INTO exam_announcements (tenant_id, exam_id, created_by, message)
         VALUES ($1, $2, $3, $4)
         RETURNING id, message, created_at`,
        [auth.user.tenantId, examId, auth.user.id, parsed.data.message],
      );
      const ann = inserted.rows[0];

      const ev = await tx.query<{ id: number; created_at: string }>(
        `INSERT INTO attempt_events (tenant_id, exam_id, event_type, evidence_source, message, created_by)
         VALUES ($1, $2, 'ROOM_ANNOUNCEMENT', 'HUMAN_OBSERVATION', $3, $4)
         RETURNING id, created_at`,
        [
          auth.user.tenantId,
          examId,
          `Pengumuman (${auth.user.fullName}): ${parsed.data.message}`,
          auth.user.id,
        ],
      );

      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'ROOM_ANNOUNCEMENT_SENT',
        targetType: 'EXAM',
        targetId: examId,
        reason: parsed.data.message,
      });

      return { ...ann, eventId: Number(ev.rows[0].id) };
    });

    wsHub.broadcastToStudents(auth.user.tenantId, examId, {
      type: 'ROOM_ANNOUNCEMENT',
      id: row.id,
      examId,
      senderName: auth.user.fullName,
      message: row.message,
      createdAt: row.created_at,
    });

    const roomEv = {
      id: row.eventId,
      tenantId: auth.user.tenantId,
      examId,
      attemptId: null,
      userId: null,
      eventType: 'ROOM_ANNOUNCEMENT',
      evidenceSource: 'HUMAN_OBSERVATION',
      message: `Pengumuman (${auth.user.fullName}): ${row.message}`,
      metadata: {},
      createdAt: row.created_at,
    };
    proctorHub.publish(roomEv);
    wsHub.broadcastToStaff(auth.user.tenantId, examId, { type: 'ROOM_EVENT', event: roomEv });

    return reply.code(201).send({ announcement: row });
  });

  // Fallback SSE stream for strict proxy environments
  app.get('/api/proctor/exams/:examId/stream', async (req, reply) => {
    const auth = requireRoles(req, reply, ['PROCTOR', 'TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { examId } = req.params as { examId: string };

    const lastEventHeader = req.headers['last-event-id'];
    const queryLastId = (req.query as { lastEventId?: string }).lastEventId;
    const lastId = Number(lastEventHeader || queryLastId || 0) || 0;

    reply.hijack();
    const raw = reply.raw;
    const key = examId + ':' + auth.user.id;
    const endStream = () => raw.end();
    staffChanges.once(key, endStream);
    raw.once('close', () => staffChanges.off(key, endStream));
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const writeEvent = (ev: ProctorEventMessage) => {
      raw.write(`id: ${ev.id}\n`);
      raw.write(`event: room_event\n`);
      raw.write(`data: ${JSON.stringify(ev)}\n\n`);
    };

    if (lastId > 0) {
      const missed = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
        const res = await tx.query<{
          id: number;
          exam_id: string;
          attempt_id: string | null;
          user_id: string | null;
          event_type: string;
          evidence_source: string;
          message: string;
          metadata_json: Record<string, unknown>;
          created_at: string;
        }>(
          `SELECT id, exam_id, attempt_id, user_id, event_type, evidence_source,
                  message, metadata_json, created_at
           FROM attempt_events
           WHERE exam_id = $1 AND id > $2
           ORDER BY id ASC
           LIMIT 100`,
          [examId, lastId],
        );
        return res.rows;
      });
      for (const m of missed) {
        writeEvent({
          id: Number(m.id),
          tenantId: auth.user.tenantId,
          examId: m.exam_id,
          attemptId: m.attempt_id,
          userId: m.user_id,
          eventType: m.event_type,
          evidenceSource: m.evidence_source,
          message: m.message,
          metadata: m.metadata_json,
          createdAt: m.created_at,
        });
      }
    } else {
      raw.write(`event: connected\ndata: ${JSON.stringify({ serverTime: new Date().toISOString() })}\n\n`);
    }

    const unsubscribe = proctorHub.subscribe(auth.user.tenantId, examId, writeEvent);
    const keepalive = setInterval(() => {
      raw.write(`: ping ${Date.now()}\n\n`);
    }, 20_000);

    req.raw.on('close', () => {
      clearInterval(keepalive);
      unsubscribe();
      raw.end();
    });
  });

  // Unlock a locked student attempt + instant WebSocket push to student!
  app.post('/api/proctor/attempts/:attemptId/unlock', async (req, reply) => {
    const auth = requireRoles(req, reply, ['PROCTOR', 'TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { attemptId } = req.params as { attemptId: string };

    const parsed = UnlockAttemptSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: { code: 'VALIDATION_ERROR', message: 'Tuliskan alasan buka kunci (minimal 3 karakter).' },
      });
    }

    const tenantRes = await app.db.query<{ proctor_can_unlock: boolean; max_proctor_unlocks: number }>(
      'SELECT proctor_can_unlock, max_proctor_unlocks FROM tenants WHERE id = $1',
      [auth.user.tenantId],
    );
    const proctorCanUnlock = tenantRes.rows[0]?.proctor_can_unlock ?? true;
    const maxProctorUnlocks = tenantRes.rows[0]?.max_proctor_unlocks ?? 3;

    if (auth.user.role === 'PROCTOR' && !proctorCanUnlock) {
      return reply.code(403).send({
        error: {
          code: 'PROCTOR_UNLOCK_DISABLED',
          message: 'Kebijakan sekolah menetapkan buka kunci hanya dilakukan oleh Guru atau Admin.',
        },
      });
    }

    const out = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const attRes = await tx.query<{
        id: string;
        exam_id: string;
        user_id: string;
        status: string;
        locked_at: string | null;
        violation_count: number;
        unlock_count: number;
        extra_minutes: number;
      }>('SELECT * FROM exam_attempts WHERE id = $1 FOR UPDATE', [attemptId]);

      if (attRes.rows.length === 0) return { status: 404 as const };
      const att = attRes.rows[0];
      if (att.status !== 'TERKUNCI_PELANGGARAN') return { status: 409 as const };

      if (auth.user.role === 'PROCTOR' && att.unlock_count >= maxProctorUnlocks) {
        return {
          status: 403 as const,
          code: 'ESCALATION_REQUIRED',
          message: `Batas buka kunci pengawas (${maxProctorUnlocks}×) tercapai. Eskalasikan ke Guru atau Admin.`,
        };
      }

      const examRes = await tx.query<{
        security_profile: SecurityProfile;
        security_policy_json: Partial<WebGuardPolicy> | null;
      }>('SELECT security_profile, security_policy_json FROM exams WHERE id = $1', [att.exam_id]);
      const policy = mergeWebGuardPolicy(
        examRes.rows[0].security_profile,
        examRes.rows[0].security_policy_json,
      );

      const lockedSec =
        policy.pauseTimerOnLock && att.locked_at
          ? Math.max(0, Math.round((Date.now() - new Date(att.locked_at).getTime()) / 1000))
          : 0;
      const addMin = parsed.data.extraMinutes ?? 0;

      if (parsed.data.dismissAsFalsePositive) {
        await tx.query(
          `UPDATE attempt_violations
           SET dismissed_as_false_positive = TRUE,
               dismissed_by = $2,
               dismissed_reason = $3
           WHERE id = (
             SELECT id FROM attempt_violations
             WHERE attempt_id = $1 AND is_exemption = FALSE AND dismissed_as_false_positive = FALSE
             ORDER BY created_at DESC LIMIT 1
           )`,
          [attemptId, auth.user.id, parsed.data.reason],
        );
      }

      const nextViolationCount = parsed.data.dismissAsFalsePositive
        ? Math.max(0, att.violation_count - 1)
        : att.violation_count;

      await tx.query(
        `UPDATE exam_attempts
         SET status = 'AKTIF',
             locked_at = NULL,
             lock_reason = NULL,
             lock_violation_type = NULL,
             unlock_pin_failed_attempts = 0, unlock_pin_hash = NULL,
             unlock_pin_expires_at = NULL,
             violation_count = $2,
             dismissed_violation_count = dismissed_violation_count + $3,
             unlock_count = unlock_count + 1,
             extra_minutes = extra_minutes + $4,
             total_paused_seconds = total_paused_seconds + $5,
             last_heartbeat_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [attemptId, nextViolationCount, parsed.data.dismissAsFalsePositive ? 1 : 0, addMin, lockedSec],
      );

      const notes = [
        `Kunci dibuka oleh ${auth.user.fullName}.`,
        parsed.data.dismissAsFalsePositive ? 'Ditandai bukan pelanggaran.' : '',
        addMin > 0 ? `Tambahan +${addMin} menit.` : '',
        `Alasan: ${parsed.data.reason}`,
      ]
        .filter(Boolean)
        .join(' ');

      const ev = await tx.query<{ id: number; created_at: string }>(
        `INSERT INTO attempt_events (tenant_id, exam_id, attempt_id, user_id, event_type, evidence_source, message, metadata_json, created_by)
         VALUES ($1, $2, $3, $4, 'ATTEMPT_UNLOCKED', 'HUMAN_OBSERVATION', $5, $6::jsonb, $7)
         RETURNING id, created_at`,
        [
          auth.user.tenantId,
          att.exam_id,
          attemptId,
          att.user_id,
          notes,
          JSON.stringify({
            extraMinutes: addMin,
            dismissAsFalsePositive: parsed.data.dismissAsFalsePositive,
          }),
          auth.user.id,
        ],
      );

      const roomEv = {
        id: Number(ev.rows[0].id),
        tenantId: auth.user.tenantId,
        examId: att.exam_id,
        attemptId,
        userId: att.user_id,
        eventType: 'ATTEMPT_UNLOCKED',
        evidenceSource: 'HUMAN_OBSERVATION',
        message: notes,
        metadata: { extraMinutes: addMin, dismissAsFalsePositive: parsed.data.dismissAsFalsePositive },
        createdAt: ev.rows[0].created_at,
      };
      proctorHub.publish(roomEv);
      wsHub.broadcastToStaff(auth.user.tenantId, att.exam_id, { type: 'ROOM_EVENT', event: roomEv });
      // Instant WebSocket push straight to locked student!
      wsHub.sendToAttempt(auth.user.tenantId, att.exam_id, attemptId, {
        type: 'ATTEMPT_UNLOCKED',
        attemptId,
        extraMinutesAdded: addMin,
        dismissedAsFalsePositive: parsed.data.dismissAsFalsePositive,
        message: notes,
        serverTime: new Date().toISOString(),
      });

      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'PROCTOR_UNLOCK_ATTEMPT',
        targetType: 'ATTEMPT',
        targetId: attemptId,
        reason: parsed.data.reason,
        before: { status: att.status, violationCount: att.violation_count, unlockCount: att.unlock_count },
        after: {
          status: 'AKTIF',
          violationCount: nextViolationCount,
          unlockCount: att.unlock_count + 1,
          extraMinutesAdded: addMin,
          dismissAsFalsePositive: parsed.data.dismissAsFalsePositive,
        },
      });

      return { status: 200 as const, ok: true, message: notes };
    });

    if (out.status === 409)
      return reply.code(409).send({ error: { code: 'NOT_LOCKED', message: 'Sesi tidak terkunci.' } });
    if (out.status === 404) {
      return reply
        .code(404)
        .send({ error: { code: 'NOT_FOUND', message: 'Upaya peserta tidak ditemukan.' } });
    }
    if (out.status === 403) {
      return reply.code(403).send({ error: { code: out.code, message: out.message } });
    }
    return { ok: true, message: out.message };
  });

  // Issue single-use 6-digit unlock PIN
  app.post('/api/proctor/attempts/:attemptId/unlock-pin', async (req, reply) => {
    const auth = requireRoles(req, reply, ['PROCTOR', 'TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { attemptId } = req.params as { attemptId: string };

    const tenantRes = await app.db.query<{ proctor_can_unlock: boolean; max_proctor_unlocks: number }>(
      'SELECT proctor_can_unlock, max_proctor_unlocks FROM tenants WHERE id = $1',
      [auth.user.tenantId],
    );
    const proctorCanUnlock = tenantRes.rows[0]?.proctor_can_unlock ?? true;
    const maxProctorUnlocks = tenantRes.rows[0]?.max_proctor_unlocks ?? 3;

    if (auth.user.role === 'PROCTOR' && !proctorCanUnlock) {
      return reply.code(403).send({
        error: {
          code: 'PROCTOR_UNLOCK_DISABLED',
          message: 'Kebijakan sekolah menetapkan PIN buka kunci hanya dibuat oleh Guru atau Admin.',
        },
      });
    }

    const out = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const attRes = await tx.query<{ id: string; exam_id: string; status: string; unlock_count: number }>(
        'SELECT id, exam_id, status, unlock_count FROM exam_attempts WHERE id = $1 FOR UPDATE',
        [attemptId],
      );
      if (attRes.rows.length === 0) return { status: 404 as const };
      const att = attRes.rows[0];
      if (auth.user.role === 'PROCTOR' && att.unlock_count >= maxProctorUnlocks) {
        return {
          status: 403 as const,
          code: 'ESCALATION_REQUIRED',
          message: `Batas buka kunci pengawas (${maxProctorUnlocks}×) tercapai. Eskalasikan ke Guru atau Admin.`,
        };
      }

      if (att.status !== 'TERKUNCI_PELANGGARAN') return { status: 409 as const };
      const pin = generateSixDigitPin();
      const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
      await tx.query(
        `UPDATE exam_attempts
         SET unlock_pin_failed_attempts = 0, unlock_pin_hash = $2, unlock_pin_expires_at = $3, updated_at = NOW()
         WHERE id = $1`,
        [attemptId, sha256Hex(pin), expiresAt],
      );

      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'UNLOCK_PIN_ISSUED',
        targetType: 'ATTEMPT',
        targetId: attemptId,
        reason: 'Pembuatan PIN buka kunci 6 digit (berlaku 5 menit)',
        after: { expiresAt },
      });

      return { status: 200 as const, pin, expiresAt };
    });

    if (out.status === 409)
      return reply.code(409).send({ error: { code: 'NOT_LOCKED', message: 'Sesi tidak terkunci.' } });
    if (out.status === 404) {
      return reply
        .code(404)
        .send({ error: { code: 'NOT_FOUND', message: 'Upaya peserta tidak ditemukan.' } });
    }
    if (out.status === 403) {
      return reply.code(403).send({ error: { code: out.code, message: out.message } });
    }
    return { pin: out.pin, expiresAt: out.expiresAt };
  });

  // Bulk unlock all locked participants + instant WebSocket push
  app.post('/api/proctor/exams/:examId/unlock-all', async (req, reply) => {
    const auth = requireRoles(req, reply, ['PROCTOR', 'TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { examId } = req.params as { examId: string };

    const parsed = BulkUnlockSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Tuliskan alasan buka kunci massal (minimal 3 karakter).',
        },
      });
    }

    let limit: number | undefined;
    if (auth.user.role === 'PROCTOR') {
      const tenantRes = await app.db.query<{ proctor_can_unlock: boolean; max_proctor_unlocks: number }>(
        'SELECT proctor_can_unlock,max_proctor_unlocks FROM tenants WHERE id = $1',
        [auth.user.tenantId],
      );
      limit = tenantRes.rows[0]?.max_proctor_unlocks ?? 0;
      if (!tenantRes.rows[0]?.proctor_can_unlock) {
        return reply.code(403).send({
          error: {
            code: 'PROCTOR_UNLOCK_DISABLED',
            message: 'Buka kunci massal hanya dapat dilakukan oleh Guru atau Admin.',
          },
        });
      }
    }

    const result = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const locked = await tx.query<{ id: string; unlock_count: number }>(
        `SELECT id,unlock_count FROM exam_attempts
         WHERE exam_id = $1 AND status = 'TERKUNCI_PELANGGARAN'
         FOR UPDATE`,
        [examId],
      );
      if (locked.rows.length === 0) return { unlockedCount: 0, ids: [] as string[] };

      if (limit !== undefined && locked.rows.some((row) => row.unlock_count >= limit)) return null;
      const addMin = parsed.data.extraMinutes ?? 0;
      const ids = locked.rows.map((r) => r.id);

      if (parsed.data.dismissAsFalsePositive) {
        await tx.query(
          `UPDATE attempt_violations
           SET dismissed_as_false_positive = TRUE, dismissed_by = $2, dismissed_reason = $3
           WHERE attempt_id = ANY($1::uuid[]) AND is_exemption = FALSE AND dismissed_as_false_positive = FALSE`,
          [ids, auth.user.id, parsed.data.reason],
        );
      }

      await tx.query(
        `UPDATE exam_attempts
         SET status = 'AKTIF',
             locked_at = NULL,
             lock_reason = NULL,
             lock_violation_type = NULL,
             unlock_pin_failed_attempts = 0, unlock_pin_hash = NULL,
             unlock_pin_expires_at = NULL,
             unlock_count = unlock_count + 1,
             extra_minutes = extra_minutes + $2,
             last_heartbeat_at = NOW(),
             updated_at = NOW()
         WHERE id = ANY($1::uuid[])`,
        [ids, addMin],
      );

      const msg = `${auth.user.fullName} membuka kunci ${ids.length} peserta serentak. Alasan: ${parsed.data.reason}`;
      const ev = await tx.query<{ id: number; created_at: string }>(
        `INSERT INTO attempt_events (tenant_id, exam_id, event_type, evidence_source, message, created_by)
         VALUES ($1, $2, 'BULK_UNLOCKED', 'HUMAN_OBSERVATION', $3, $4)
         RETURNING id, created_at`,
        [auth.user.tenantId, examId, msg, auth.user.id],
      );
      const roomEv = {
        id: Number(ev.rows[0].id),
        tenantId: auth.user.tenantId,
        examId,
        attemptId: null,
        userId: null,
        eventType: 'BULK_UNLOCKED',
        evidenceSource: 'HUMAN_OBSERVATION',
        message: msg,
        metadata: { unlockedCount: ids.length, extraMinutes: addMin },
        createdAt: ev.rows[0].created_at,
      };
      proctorHub.publish(roomEv);
      wsHub.broadcastToStaff(auth.user.tenantId, examId, { type: 'ROOM_EVENT', event: roomEv });

      for (const attId of ids) {
        wsHub.sendToAttempt(auth.user.tenantId, examId, attId, {
          type: 'ATTEMPT_UNLOCKED',
          attemptId: attId,
          extraMinutesAdded: addMin,
          dismissedAsFalsePositive: parsed.data.dismissAsFalsePositive,
          message: msg,
          serverTime: new Date().toISOString(),
        });
      }

      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'PROCTOR_BULK_UNLOCK',
        targetType: 'EXAM',
        targetId: examId,
        reason: parsed.data.reason,
        after: { unlockedCount: ids.length, extraMinutes: addMin },
      });

      return { unlockedCount: ids.length };
    });

    if (!result)
      return reply.code(403).send({
        error: {
          code: 'ESCALATION_REQUIRED',
          message:
            'Ada sesi yang sudah mencapai batas pengawas. Tidak ada kunci yang dibuka. Hubungi guru atau admin.',
        },
      });
    return { ok: true, unlockedCount: result.unlockedCount };
  });

  // Proctor actions: Approve / Pause / Resume / Transfer Device / Extra Time (with instant WebSocket push!)
  app.post('/api/proctor/attempts/:attemptId/:action', async (req, reply) => {
    const auth = requireRoles(req, reply, ['PROCTOR', 'TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { attemptId, action } = req.params as { attemptId: string; action: string };

    if (!['approve', 'pause', 'resume', 'transfer-device', 'extra-time'].includes(action)) {
      return reply
        .code(404)
        .send({ error: { code: 'UNKNOWN_ACTION', message: 'Aksi pengawas tidak dikenali.' } });
    }

    const parsed = ProctorActionSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: { code: 'VALIDATION_ERROR', message: 'Tuliskan alasan tindakan (minimal 3 karakter).' },
      });
    }

    const result = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const attRes = await tx.query<{
        id: string;
        exam_id: string;
        user_id: string;
        status: string;
        started_at: string | null;
        paused_at: string | null;
        total_paused_seconds: number;
        extra_minutes: number;
        lease_version: number;
      }>('SELECT * FROM exam_attempts WHERE id = $1 FOR UPDATE', [attemptId]);

      if (attRes.rows.length === 0) return null;
      const att = attRes.rows[0];
      if (
        ['SELESAI', 'REKONSILIASI_TERTUNDA', 'DIBATALKAN_SAH'].includes(att.status) ||
        (action === 'pause' && att.status !== 'AKTIF') ||
        (action === 'resume' && att.status !== 'JEDA_AMAN')
      )
        return 'INVALID_STATE' as const;
      let msg = '';
      let eventType = '';

      if (action === 'approve') {
        await tx.query('UPDATE exam_attempts SET approved_by = $2, updated_at = NOW() WHERE id = $1', [
          attemptId,
          auth.user.id,
        ]);
        eventType = 'PROCTOR_APPROVED';
        msg = `${auth.user.fullName} menyetujui peserta masuk. Alasan: ${parsed.data.reason}`;
      } else if (action === 'pause') {
        await tx.query(
          `UPDATE exam_attempts SET status = 'JEDA_AMAN', paused_at = NOW(), updated_at = NOW() WHERE id = $1`,
          [attemptId],
        );
        eventType = 'PROCTOR_PAUSED';
        msg = `Sesi dijeda oleh ${auth.user.fullName}. Alasan: ${parsed.data.reason}`;
        wsHub.sendToAttempt(auth.user.tenantId, att.exam_id, attemptId, {
          type: 'ATTEMPT_STATE_CHANGED',
          attemptId,
          status: 'JEDA_AMAN',
          message: msg,
        });
      } else if (action === 'resume') {
        const pausedSec = att.paused_at
          ? Math.max(0, Math.round((Date.now() - new Date(att.paused_at).getTime()) / 1000))
          : 0;
        await tx.query(
          `UPDATE exam_attempts
           SET status = 'AKTIF', paused_at = NULL,
               total_paused_seconds = total_paused_seconds + $2,
               updated_at = NOW()
           WHERE id = $1`,
          [attemptId, pausedSec],
        );
        eventType = 'PROCTOR_RESUMED';
        msg = `Sesi dilanjutkan oleh ${auth.user.fullName}. Alasan: ${parsed.data.reason}`;
        wsHub.sendToAttempt(auth.user.tenantId, att.exam_id, attemptId, {
          type: 'ATTEMPT_STATE_CHANGED',
          attemptId,
          status: 'AKTIF',
          message: msg,
        });
      } else if (action === 'transfer-device') {
        await tx.query(
          `UPDATE sessions SET revoked_at=NOW() WHERE id=(SELECT active_session_id FROM exam_attempts WHERE id=$1)
          AND user_id=$2 AND revoked_at IS NULL`,
          [attemptId, att.user_id],
        );
        await tx.query(
          `UPDATE exam_attempts
           SET active_session_id=NULL, active_lease_token_hash = NULL,
               lease_version = lease_version + 1,
               unlock_pin_hash=NULL,unlock_pin_expires_at=NULL,
               updated_at = NOW()
           WHERE id = $1`,
          [attemptId],
        );
        eventType = 'DEVICE_TRANSFERRED';
        msg = `Alih perangkat diotorisasi oleh ${auth.user.fullName}. Alasan: ${parsed.data.reason}`;
      } else if (action === 'extra-time') {
        const addMin = parsed.data.extraMinutes ?? 10;
        const nextExtra = att.extra_minutes + addMin;
        await tx.query(`UPDATE exam_attempts SET extra_minutes = $2, updated_at = NOW() WHERE id = $1`, [
          attemptId,
          nextExtra,
        ]);
        eventType = 'EXTRA_TIME_GRANTED';
        msg = `Tambahan waktu +${addMin} menit diberikan oleh ${auth.user.fullName}. Alasan: ${parsed.data.reason}`;

        const examRow = await tx.query<{ duration_minutes: number; ends_at: string }>(
          'SELECT duration_minutes, ends_at FROM exams WHERE id = $1',
          [att.exam_id],
        );
        if (att.started_at && examRow.rows[0]) {
          const durationMs =
            (examRow.rows[0].duration_minutes + nextExtra) * 60_000 + att.total_paused_seconds * 1000;
          const attemptEndMs = new Date(att.started_at).getTime() + durationMs;
          const windowEndMs = new Date(examRow.rows[0].ends_at).getTime() + nextExtra * 60_000;
          const newDeadlineAt = new Date(Math.min(attemptEndMs, windowEndMs)).toISOString();
          wsHub.sendToAttempt(auth.user.tenantId, att.exam_id, attemptId, {
            type: 'EXTRA_TIME_GRANTED',
            attemptId,
            extraMinutesAdded: addMin,
            newDeadlineAt,
            reason: parsed.data.reason,
          });
        }
      }

      const ev = await tx.query<{ id: number; created_at: string }>(
        `INSERT INTO attempt_events (tenant_id, exam_id, attempt_id, user_id, event_type, evidence_source, message, created_by)
         VALUES ($1, $2, $3, $4, $5, 'HUMAN_OBSERVATION', $6, $7)
         RETURNING id, created_at`,
        [auth.user.tenantId, att.exam_id, attemptId, att.user_id, eventType, msg, auth.user.id],
      );

      const roomEv = {
        id: Number(ev.rows[0].id),
        tenantId: auth.user.tenantId,
        examId: att.exam_id,
        attemptId,
        userId: att.user_id,
        eventType,
        evidenceSource: 'HUMAN_OBSERVATION',
        message: msg,
        metadata: { reason: parsed.data.reason },
        createdAt: ev.rows[0].created_at,
      };
      proctorHub.publish(roomEv);
      wsHub.broadcastToStaff(auth.user.tenantId, att.exam_id, { type: 'ROOM_EVENT', event: roomEv });

      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: `PROCTOR_${action.toUpperCase().replace('-', '_')}`,
        targetType: 'ATTEMPT',
        targetId: attemptId,
        reason: parsed.data.reason,
        before: { status: att.status, extraMinutes: att.extra_minutes, leaseVersion: att.lease_version },
      });

      return { ok: true, eventType, message: msg, examId: att.exam_id };
    });
    if (result === 'INVALID_STATE')
      return reply
        .code(409)
        .send({
          error: { code: 'INVALID_STATE', message: 'Tindakan tidak tersedia untuk status sesi ini.' },
        });

    if (!result) {
      return reply
        .code(404)
        .send({ error: { code: 'NOT_FOUND', message: 'Upaya peserta tidak ditemukan.' } });
    }
    if (action === 'transfer-device') wsHub.disconnectAttempt(auth.user.tenantId, result.examId, attemptId);
    return { ok: result.ok, eventType: result.eventType, message: result.message };
  });

  // Record direct human observation in room
  app.post('/api/proctor/exams/:examId/observations', async (req, reply) => {
    const auth = requireRoles(req, reply, ['PROCTOR', 'TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { examId } = req.params as { examId: string };

    const parsed = z
      .object({
        attemptId: z.string().uuid().optional().nullable(),
        note: z.string().min(4).max(1000).trim(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Catatan observasi terlalu singkat.' } });
    }

    const row = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      if (
        parsed.data.attemptId &&
        !(
          await tx.query('SELECT id FROM exam_attempts WHERE id=$1 AND exam_id=$2', [
            parsed.data.attemptId,
            examId,
          ])
        ).rows.length
      )
        throw Object.assign(new Error('Upaya tidak sesuai ruang.'), { statusCode: 422 });
      const ev = await tx.query<{ id: number; created_at: string }>(
        `INSERT INTO attempt_events (tenant_id, exam_id, attempt_id, event_type, evidence_source, message, created_by)
         VALUES ($1, $2, $3, 'ROOM_OBSERVATION', 'HUMAN_OBSERVATION', $4, $5)
         RETURNING id, created_at`,
        [
          auth.user.tenantId,
          examId,
          parsed.data.attemptId ?? null,
          `Observasi langsung (${auth.user.fullName}): ${parsed.data.note}`,
          auth.user.id,
        ],
      );
      const roomEv = {
        id: Number(ev.rows[0].id),
        tenantId: auth.user.tenantId,
        examId,
        attemptId: parsed.data.attemptId ?? null,
        userId: null,
        eventType: 'ROOM_OBSERVATION',
        evidenceSource: 'HUMAN_OBSERVATION',
        message: `Observasi langsung (${auth.user.fullName}): ${parsed.data.note}`,
        metadata: {},
        createdAt: ev.rows[0].created_at,
      };
      proctorHub.publish(roomEv);
      wsHub.broadcastToStaff(auth.user.tenantId, examId, { type: 'ROOM_EVENT', event: roomEv });
      return ev.rows[0];
    });

    return reply.code(201).send({ observation: row });
  });
}
