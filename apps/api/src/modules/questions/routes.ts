import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import {
  CreateQuestionCollectionSchema,
  CreateQuestionSchema,
  UpdateQuestionSchema,
  type QuestionImportPreview,
} from '@karizmi/shared';
import { parseImport } from './import.js';
import { workbook } from '../../lib/workbook.js';
import { z } from 'zod';
import { recordAuditLog } from '../../lib/audit.js';
import { requireAuth, requireRoles } from '../../plugins/auth.js';

const UPLOAD_ROOT = path.resolve(process.cwd(), 'data', 'uploads');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IMPORT_QUESTIONS = 500;

function assignOpaqueIds<T extends { id?: string }>(items: T[], prefix: string): Array<T & { id: string }> {
  return items.map((item) => {
    // Always replace sequential index-revealing IDs (e.g. O1, P2) with opaque random IDs
    const keepExisting =
      typeof item.id === 'string' && item.id.startsWith(`${prefix}_`) && item.id.length >= prefix.length + 7;
    return {
      ...item,
      id: keepExisting ? item.id! : `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 8)}`,
    };
  });
}

function detectImageType(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length < 12) return null;
  // Full 8-byte PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  // WebP: RIFF....WEBP
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

// Sertakan bank asal dan tautan baru, satu keanggotaan per pasangan soal dan bank.
const bankMemberships = `WITH memberships AS (
  SELECT id AS question_id, collection_id FROM questions WHERE collection_id IS NOT NULL
  UNION
  SELECT question_id, collection_id FROM question_bank_links
)`;

export async function registerQuestionRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/subjects', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const subjects = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const result = await tx.query<{ subject: string }>(`
        SELECT name AS subject FROM school_subjects
        UNION SELECT subject FROM exams
        UNION SELECT subject FROM questions WHERE NOT archived
        UNION SELECT subject FROM question_collections
        ORDER BY subject`);
      return result.rows;
    });
    return { subjects };
  });

  app.post('/api/subjects', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const parsed = z.object({ name: z.string().trim().min(1).max(80) }).safeParse(req.body);
    if (!parsed.success)
      return reply.code(422).send({
        error: { code: 'VALIDATION_ERROR', message: 'Isi nama mata pelajaran hingga 80 karakter.' },
      });
    const name = parsed.data.name.normalize('NFC').replace(/\s+/g, ' ');
    const { user } = auth;
    const subject = await app.db.withTenantTx(user.tenantId, async (tx) => {
      const result = await tx.query<{ id: string; name: string }>(
        `INSERT INTO school_subjects(tenant_id,name,name_key,created_by)
         VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id,name_key) DO NOTHING RETURNING id,name`,
        [user.tenantId, name, name.toLocaleLowerCase('id'), user.id],
      );
      const row = result.rows[0];
      if (row)
        await recordAuditLog(tx, {
          tenantId: user.tenantId,
          actorUserId: user.id,
          actorRole: user.role,
          action: 'SUBJECT_CREATED',
          targetType: 'SUBJECT',
          targetId: row.id,
        });
      return row;
    });
    if (!subject)
      return reply.code(409).send({
        error: { code: 'DUPLICATE_SUBJECT', message: 'Mata pelajaran sudah tersedia. Muat ulang daftar.' },
      });
    return reply.code(201).send({ subject });
  });

  app.patch('/api/question-collections/:id/questions', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { user } = auth;
    const { id } = req.params as { id: string };
    const parsed = z
      .object({ action: z.enum(['add', 'remove']), questionIds: z.array(z.string().uuid()).min(1).max(500) })
      .safeParse(req.body);
    if (!UUID_RE.test(id) || !parsed.success)
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Pilih 1 hingga 500 soal.' } });
    const { action, questionIds } = parsed.data;
    const ids = [...new Set(questionIds)];
    const result = await app.db.withTenantTx(user.tenantId, async (tx) => {
      const bank = await tx.query(
        'SELECT id FROM question_collections WHERE tenant_id=$1 AND id=$2 FOR SHARE',
        [user.tenantId, id],
      );
      if (!bank.rows.length) return null;
      const valid = await tx.query(
        'SELECT id FROM questions WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND NOT archived ORDER BY id FOR UPDATE',
        [user.tenantId, ids],
      );
      if (valid.rows.length !== ids.length) return null;
      const params = [user.tenantId, id, ids];
      if (action === 'add') {
        await tx.query(
          `INSERT INTO question_bank_links(tenant_id,collection_id,question_id)
         SELECT tenant_id, $2, id FROM questions WHERE tenant_id=$1 AND id=ANY($3::uuid[])
          AND collection_id IS DISTINCT FROM $2::uuid ON CONFLICT DO NOTHING`,
          params,
        );
      } else {
        await tx.query(
          'DELETE FROM question_bank_links WHERE tenant_id=$1 AND collection_id=$2 AND question_id=ANY($3::uuid[])',
          params,
        );
        await tx.query(
          'UPDATE questions SET collection_id=NULL WHERE tenant_id=$1 AND collection_id=$2 AND id=ANY($3::uuid[])',
          params,
        );
      }
      await recordAuditLog(tx, {
        tenantId: user.tenantId,
        actorUserId: user.id,
        actorRole: user.role,
        action: action === 'add' ? 'QUESTIONS_LINKED' : 'QUESTIONS_UNLINKED',
        targetType: 'QUESTION_COLLECTION',
        targetId: id,
        after: { questionIds: ids },
      });
      return { ok: true, count: ids.length };
    });
    if (!result)
      return reply
        .code(404)
        .send({ error: { code: 'NOT_FOUND', message: 'Bank atau soal tidak tersedia. Muat ulang daftar.' } });
    return result;
  });

  // --- Reusable Question Bank Collections ---
  app.get('/api/question-collections', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;

    const collections = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const res = await tx.query(
        `${bankMemberships} SELECT c.id, c.name, c.subject, c.description, c.created_at,
                COUNT(q.id) FILTER (WHERE q.archived = FALSE)::int AS question_count
         FROM question_collections c
         LEFT JOIN memberships m ON m.collection_id = c.id
         LEFT JOIN questions q ON q.id = m.question_id
         WHERE $1::boolean OR c.created_by=$2
         GROUP BY c.id
         ORDER BY c.created_at DESC`,
        [auth.user.role === 'INSTITUTION_ADMIN', auth.user.id],
      );
      return res.rows;
    });
    return { collections };
  });

  app.post('/api/question-collections', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;

    const parsed = CreateQuestionCollectionSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Nama koleksi minimal 2 karakter.' } });
    }

    try {
      const created = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
        const res = await tx.query(
          `INSERT INTO question_collections (tenant_id, name, subject, description, created_by)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, name, subject, description, created_at`,
          [auth.user.tenantId, parsed.data.name, parsed.data.subject, parsed.data.description, auth.user.id],
        );
        return res.rows[0];
      });
      return reply.code(201).send({ collection: created });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('unique') || msg.includes('duplicate')) {
        return reply
          .code(409)
          .send({ error: { code: 'DUPLICATE_COLLECTION', message: 'Nama koleksi sudah ada.' } });
      }
      throw err;
    }
  });

  app.delete('/api/question-collections/:id', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };
    await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      await tx.query('DELETE FROM question_collections WHERE id = $1', [id]);
    });
    return { deleted: true };
  });

  // --- Question Bank CRUD ---
  app.get('/api/questions', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;

    const query = req.query as {
      subject?: string;
      type?: string;
      difficulty?: string;
      collectionId?: string;
      search?: string;
    };
    const questions = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const params: unknown[] = [];
      const clauses = ['q.archived = FALSE'];
      if (auth.user.role !== 'INSTITUTION_ADMIN') {
        params.push(auth.user.id);
        clauses.push('q.created_by=$1');
      }

      if (query.subject) {
        params.push(query.subject);
        clauses.push(`q.subject = $${params.length}`);
      }
      if (query.type) {
        params.push(query.type);
        clauses.push(`q.type = $${params.length}`);
      }
      if (query.difficulty) {
        params.push(query.difficulty);
        clauses.push(`q.difficulty = $${params.length}`);
      }
      if (query.collectionId) {
        params.push(query.collectionId);
        clauses.push(`q.id IN (SELECT question_id FROM memberships WHERE collection_id = $${params.length})`);
      }
      if (query.search) {
        params.push(`%${query.search}%`);
        clauses.push(
          `(q.stem ILIKE $${params.length} OR q.topic ILIKE $${params.length} OR q.subject ILIKE $${params.length})`,
        );
      }

      const res = await tx.query(
        `${bankMemberships} SELECT q.id, q.subject, q.topic, q.collection_id, c.name AS collection_name,
                COALESCE(links.ids, ARRAY[]::uuid[]) AS collection_ids,
                q.difficulty, q.tags, q.type, q.stem, q.image_url, q.image_alt,
                q.options_json AS options, q.correct_option_ids, q.accepted_answers,
                q.config_json AS config, q.points::float AS points, q.rubric, q.explanation,
                q.created_at, q.updated_at
         FROM questions q
         LEFT JOIN question_collections c ON c.id = q.collection_id
         LEFT JOIN (
           SELECT question_id, array_agg(collection_id ORDER BY collection_id) AS ids
           FROM memberships GROUP BY question_id
         ) links ON links.question_id = q.id
         WHERE ${clauses.join(' AND ')}
         ORDER BY q.updated_at DESC, q.created_at DESC`,
        params,
      );
      return res.rows;
    });

    return { questions, total: questions.length };
  });

  app.post('/api/questions', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;

    const parsed = CreateQuestionSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Periksa pertanyaan, opsi, dan kunci jawaban.',
          details: parsed.error.flatten().fieldErrors,
        },
      });
    }

    const d = parsed.data;
    const configJson = {
      matchingPairs: assignOpaqueIds(d.matchingPairs ?? [], 'pair'),
      orderingItems: assignOpaqueIds(d.orderingItems ?? [], 'ord'),
      caseSensitive: d.caseSensitive ?? false,
    };

    const created = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      if (d.collectionId) {
        const colCheck = await tx.query('SELECT id FROM question_collections WHERE id = $1', [
          d.collectionId,
        ]);
        if (colCheck.rows.length === 0) return null;
      }
      const res = await tx.query(
        `INSERT INTO questions (
           tenant_id, created_by, collection_id, subject, topic, difficulty, tags,
           type, stem, image_url, image_alt, options_json, correct_option_ids,
           accepted_answers, config_json, points, rubric, explanation
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7,
           $8, $9, $10, $11, $12::jsonb, $13::jsonb,
           $14::jsonb, $15::jsonb, $16, $17, $18
         )
         RETURNING id, subject, topic, collection_id, difficulty, tags, type, stem,
                   image_url, image_alt, options_json AS options, correct_option_ids,
                   accepted_answers, config_json AS config, points::float AS points,
                   rubric, explanation, created_at`,
        [
          auth.user.tenantId,
          auth.user.id,
          d.collectionId ?? null,
          d.subject,
          d.topic,
          d.difficulty,
          d.tags,
          d.type,
          d.stem,
          d.imageUrl ?? null,
          d.imageAlt ?? null,
          JSON.stringify(d.options),
          JSON.stringify(d.correctOptionIds),
          JSON.stringify(d.acceptedAnswers),
          JSON.stringify(configJson),
          d.points,
          d.rubric,
          d.explanation,
        ],
      );
      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'QUESTION_CREATED',
        targetType: 'QUESTION',
        targetId: String(res.rows[0].id),
      });
      return res.rows[0];
    });

    if (!created) {
      return reply
        .code(422)
        .send({ error: { code: 'INVALID_COLLECTION', message: 'Koleksi bank soal tidak ditemukan.' } });
    }
    return reply.code(201).send({ question: created });
  });

  // Edit bank question (does NOT alter snapshots of published exams)
  app.put('/api/questions/:id', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };

    const parsed = UpdateQuestionSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(422).send({
        error: { code: 'VALIDATION_ERROR', message: 'Data perubahan soal tidak valid.' },
      });
    }
    const d = parsed.data;

    const updated = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      if (d.collectionId) {
        const colCheck = await tx.query('SELECT id FROM question_collections WHERE id = $1', [
          d.collectionId,
        ]);
        if (colCheck.rows.length === 0) return null;
      }
      const existing = await tx.query<{ config_json: Record<string, unknown> }>(
        'SELECT config_json FROM questions WHERE id = $1 AND archived = FALSE',
        [id],
      );
      if (existing.rows.length === 0) return null;

      const nextConfig = {
        ...(existing.rows[0].config_json ?? {}),
        ...(d.matchingPairs !== undefined ? { matchingPairs: assignOpaqueIds(d.matchingPairs, 'pair') } : {}),
        ...(d.orderingItems !== undefined ? { orderingItems: assignOpaqueIds(d.orderingItems, 'ord') } : {}),
        ...(d.caseSensitive !== undefined ? { caseSensitive: d.caseSensitive } : {}),
      };

      const res = await tx.query(
        `UPDATE questions
         SET subject = COALESCE($2, subject),
             topic = COALESCE($3, topic),
             collection_id = CASE WHEN $4::boolean THEN $5::uuid ELSE collection_id END,
             difficulty = COALESCE($6, difficulty),
             tags = COALESCE($7, tags),
             type = COALESCE($8, type),
             stem = COALESCE($9, stem),
             image_url = CASE WHEN $10::boolean THEN $11 ELSE image_url END,
             image_alt = CASE WHEN $10::boolean THEN $12 ELSE image_alt END,
             options_json = COALESCE($13::jsonb, options_json),
             correct_option_ids = COALESCE($14::jsonb, correct_option_ids),
             accepted_answers = COALESCE($15::jsonb, accepted_answers),
             config_json = $16::jsonb,
             points = COALESCE($17, points),
             rubric = COALESCE($18, rubric),
             explanation = COALESCE($19, explanation),
             updated_at = NOW()
         WHERE id = $1
         RETURNING id, subject, topic, collection_id, difficulty, tags, type, stem,
                   image_url, image_alt, options_json AS options, correct_option_ids,
                   accepted_answers, config_json AS config, points::float AS points,
                   rubric, explanation, updated_at`,
        [
          id,
          d.subject ?? null,
          d.topic ?? null,
          d.collectionId !== undefined,
          d.collectionId ?? null,
          d.difficulty ?? null,
          d.tags ?? null,
          d.type ?? null,
          d.stem ?? null,
          d.imageUrl !== undefined,
          d.imageUrl ?? null,
          d.imageAlt ?? null,
          d.options ? JSON.stringify(d.options) : null,
          d.correctOptionIds ? JSON.stringify(d.correctOptionIds) : null,
          d.acceptedAnswers ? JSON.stringify(d.acceptedAnswers) : null,
          JSON.stringify(nextConfig),
          d.points ?? null,
          d.rubric ?? null,
          d.explanation ?? null,
        ],
      );

      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'QUESTION_UPDATED',
        targetType: 'QUESTION',
        targetId: id,
      });
      return res.rows[0];
    });

    if (!updated) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Soal tidak ditemukan.' } });
    }
    return { question: updated };
  });

  app.post('/api/questions/:id/duplicate', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };

    const copy = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const res = await tx.query(
        `INSERT INTO questions (
           tenant_id, created_by, collection_id, subject, topic, difficulty, tags,
           type, stem, image_url, image_alt, options_json, correct_option_ids,
           accepted_answers, config_json, points, rubric, explanation
         )
         SELECT tenant_id, $2, collection_id, subject, topic, difficulty, tags,
                type, stem || ' (Salinan)', image_url, image_alt, options_json, correct_option_ids,
                accepted_answers, config_json, points, rubric, explanation
         FROM questions WHERE id = $1 AND archived = FALSE
         RETURNING id, subject, topic, type, stem, points::float AS points`,
        [id, auth.user.id],
      );
      if (res.rows[0]) {
        await tx.query(
          `INSERT INTO question_bank_links(tenant_id,question_id,collection_id)
           SELECT tenant_id,$2,collection_id FROM question_bank_links WHERE question_id=$1`,
          [id, res.rows[0].id],
        );
      }
      return res.rows[0] ?? null;
    });

    if (!copy) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Soal tidak ditemukan.' } });
    }
    return reply.code(201).send({ question: copy });
  });

  app.delete('/api/questions/:id', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const { id } = req.params as { id: string };

    await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      await tx.query('UPDATE questions SET archived = TRUE, updated_at = NOW() WHERE id = $1', [id]);
      await recordAuditLog(tx, {
        tenantId: auth.user.tenantId,
        actorUserId: auth.user.id,
        actorRole: auth.user.role,
        action: 'QUESTION_ARCHIVED',
        targetType: 'QUESTION',
        targetId: id,
      });
    });
    return { archived: true };
  });

  // --- Download Ready-to-Fill Excel Template ---
  app.get('/api/questions/template.xlsx', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;

    const sampleRows = [
      {
        Mapel: 'Matematika',
        Topik: 'Aljabar',
        Kesulitan: 'Mudah',
        Tipe: 'MULTIPLE_CHOICE',
        Pertanyaan: 'Jika 2x + 4 = 10, berapakah nilai x?',
        Opsi_A: '2',
        Opsi_B: '3',
        Opsi_C: '4',
        Opsi_D: '5',
        Kunci: 'B',
        Poin: 10,
        Pembahasan: '2x = 6 sehingga x = 3.',
      },
      {
        Mapel: 'Fisika',
        Topik: 'Besaran',
        Kesulitan: 'Sedang',
        Tipe: 'MATCHING',
        Pertanyaan: 'Pasangkan besaran pokok berikut dengan satuan SI-nya.',
        Opsi_A: '',
        Opsi_B: '',
        Opsi_C: '',
        Opsi_D: '',
        Kunci: 'Massa=Kilogram;Waktu=Sekon;Panjang=Meter',
        Poin: 15,
        Pembahasan: 'Satuan SI untuk massa, waktu, dan panjang.',
      },
      {
        Mapel: 'Biologi',
        Topik: 'Pembelahan Sel',
        Kesulitan: 'Sedang',
        Tipe: 'ORDERING',
        Pertanyaan: 'Urutkan tahapan mitosis dari awal sampai akhir.',
        Opsi_A: '',
        Opsi_B: '',
        Opsi_C: '',
        Opsi_D: '',
        Kunci: 'Profase|Metafase|Anafase|Telofase',
        Poin: 15,
        Pembahasan: 'Urutan baku fase mitosis.',
      },
      {
        Mapel: 'Matematika',
        Topik: 'Penalaran',
        Kesulitan: 'Sulit',
        Tipe: 'ESSAY',
        Pertanyaan: 'Jelaskan syarat dua garis saling tegak lurus di bidang Kartesius.',
        Opsi_A: '',
        Opsi_B: '',
        Opsi_C: '',
        Opsi_D: '',
        Kunci: '',
        Poin: 25,
        Pembahasan: 'Hasil kali gradien m1 x m2 = -1.',
      },
    ];

    const buf = await workbook(sampleRows, 'Template Soal');
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    reply.header('Content-Disposition', 'attachment; filename="Template-Soal-Karizmi.xlsx"');
    return reply.send(buf);
  });

  // --- Export Question Bank (.xlsx / .json) ---
  app.get('/api/questions/export', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;
    const q = req.query as { format?: string; collectionId?: string };
    const format = (q.format || 'xlsx').toLowerCase();
    const collectionId = q.collectionId && UUID_RE.test(q.collectionId) ? q.collectionId : null;

    const rows = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
      const params: unknown[] = [];
      let where = 'archived = FALSE';
      if (auth.user.role !== 'INSTITUTION_ADMIN') {
        params.push(auth.user.id);
        where += ' AND created_by=$1';
      }
      if (collectionId) {
        params.push(collectionId);
        where += ` AND id IN (SELECT question_id FROM memberships WHERE collection_id = $${params.length})`;
      }
      const res = await tx.query<{
        subject: string;
        topic: string;
        difficulty: string;
        type: string;
        stem: string;
        options: Array<{ id: string; text: string }>;
        correct_option_ids: string[];
        accepted_answers: string[];
        config: {
          matchingPairs?: Array<{ left: string; right: string }>;
          orderingItems?: Array<{ text: string }>;
        };
        points: number;
        rubric: string;
        explanation: string;
      }>(
        `${bankMemberships} SELECT subject, topic, difficulty, type, stem, options_json AS options,
                correct_option_ids, accepted_answers, config_json AS config,
                points::float AS points, rubric, explanation
         FROM questions WHERE ${where} ORDER BY created_at ASC`,
        params,
      );
      return res.rows;
    });

    if (format === 'json') {
      reply.header('Content-Type', 'application/json; charset=utf-8');
      reply.header('Content-Disposition', 'attachment; filename="Bank-Soal-Karizmi.json"');
      return reply.send(JSON.stringify({ questions: rows }, null, 2));
    }

    const flat = rows.map((q) => {
      const optMap = new Map((q.options ?? []).map((o) => [o.id, o.text]));
      let kunci = '';
      if (q.type === 'SHORT_ANSWER') kunci = (q.accepted_answers ?? []).join(';');
      else if (q.type === 'MATCHING')
        kunci = (q.config?.matchingPairs ?? []).map((p) => `${p.left}=${p.right}`).join(';');
      else if (q.type === 'ORDERING') kunci = (q.config?.orderingItems ?? []).map((i) => i.text).join('|');
      else kunci = (q.correct_option_ids ?? []).join(',');

      return {
        Mapel: q.subject,
        Topik: q.topic,
        Kesulitan: q.difficulty,
        Tipe: q.type,
        Pertanyaan: q.stem,
        Opsi_A: optMap.get('A') ?? '',
        Opsi_B: optMap.get('B') ?? '',
        Opsi_C: optMap.get('C') ?? '',
        Opsi_D: optMap.get('D') ?? '',
        Kunci: kunci,
        Poin: q.points,
        Rubrik: q.rubric,
        Pembahasan: q.explanation,
      };
    });

    const buf = await workbook(flat, 'Bank Soal');
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    reply.header('Content-Disposition', 'attachment; filename="Bank-Soal-Karizmi.xlsx"');
    return reply.send(buf);
  });

  async function commitImportedQuestions(
    tenantId: string,
    userId: string,
    role: string,
    sourceLabel: string,
    collectionId: string | null,
    preview: QuestionImportPreview,
  ): Promise<number> {
    let inserted = 0;
    const batch = preview.valid.slice(0, MAX_IMPORT_QUESTIONS);
    await app.db.withTenantTx(tenantId, async (tx) => {
      if (collectionId) {
        const colCheck = await tx.query('SELECT id FROM question_collections WHERE id = $1', [collectionId]);
        if (colCheck.rows.length === 0) {
          throw Object.assign(new Error('Koleksi bank soal tidak ditemukan.'), { statusCode: 422 });
        }
      }
      for (const q of batch) {
        await tx.query(
          `INSERT INTO questions (
             tenant_id, created_by, collection_id, subject, topic, difficulty, tags,
             type, stem, image_url, image_alt, options_json, correct_option_ids,
             accepted_answers, config_json, points, rubric, explanation
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7,
             $8, $9, $10, $11, $12::jsonb, $13::jsonb,
             $14::jsonb, $15::jsonb, $16, $17, $18
           )`,
          [
            tenantId,
            userId,
            collectionId,
            q.subject,
            q.topic,
            q.difficulty,
            q.tags,
            q.type,
            q.stem,
            q.imageUrl ?? null,
            q.imageAlt ?? null,
            JSON.stringify(q.options),
            JSON.stringify(q.correctOptionIds),
            JSON.stringify(q.acceptedAnswers),
            JSON.stringify({
              matchingPairs: assignOpaqueIds(q.matchingPairs ?? [], 'pair'),
              orderingItems: assignOpaqueIds(q.orderingItems ?? [], 'ord'),
            }),
            q.points,
            q.rubric,
            q.explanation,
          ],
        );
        inserted++;
      }

      await recordAuditLog(tx, {
        tenantId,
        actorUserId: userId,
        actorRole: role,
        action: 'QUESTIONS_IMPORTED',
        targetType: 'QUESTION_BANK',
        targetId: sourceLabel,
        after: { inserted, errorCount: preview.errors.length },
      });
    });
    return inserted;
  }

  // --- Text-based Importer (CSV, QTI/Moodle XML, Word Text, JSON) ---
  app.post('/api/questions/import', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;

    const schema = z.object({
      format: z.enum(['CSV', 'QTI_XML', 'MOODLE_XML', 'DOCX_TEXT', 'JSON']),
      content: z.string().min(5).max(2_000_000),
      defaultSubject: z.string().max(80).optional().default('Impor Soal'),
      collectionId: z.string().uuid().optional().nullable(),
      commit: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Format impor tidak valid.' } });
    }

    const { format, content, defaultSubject, collectionId, commit } = parsed.data;
    let preview: QuestionImportPreview;
    try {
      preview = await parseImport(format, Buffer.from(content), defaultSubject);
    } catch {
      return reply
        .code(422)
        .send({ error: { code: 'PARSE_FAILED', message: 'Periksa format dan ukuran soal.' } });
    }
    if (preview.valid.length > MAX_IMPORT_QUESTIONS)
      return reply.code(422).send({ error: { code: 'TOO_MANY_QUESTIONS', message: 'Maksimal 500 soal.' } });
    if (!commit) {
      return {
        preview: true,
        validCount: preview.valid.length,
        errors: preview.errors,
        sample: preview.valid.slice(0, 15),
      };
    }

    const inserted = await commitImportedQuestions(
      auth.user.tenantId,
      auth.user.id,
      auth.user.role,
      format,
      collectionId ?? null,
      preview,
    );
    return { preview: false, inserted, errors: preview.errors };
  });

  // --- Drag & Drop Multipart File Importer (.xlsx, .docx, .csv, .xml, .json) ---
  app.post('/api/questions/import-file', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;

    const query = req.query as { commit?: string; defaultSubject?: string; collectionId?: string };
    const commit = query.commit === 'true';
    const defaultSubject = (query.defaultSubject || 'Impor Berkas').trim();
    const collectionId = query.collectionId && UUID_RE.test(query.collectionId) ? query.collectionId : null;

    const part = await req.file();
    if (!part) {
      return reply
        .code(422)
        .send({ error: { code: 'NO_FILE', message: 'Pilih berkas soal terlebih dahulu.' } });
    }

    const filename = (part.filename || '').toLowerCase();
    const ext = path.extname(filename);
    const buffer = await part.toBuffer();

    let preview: QuestionImportPreview;
    try {
      if (!['.xlsx', '.docx', '.csv', '.xml', '.json'].includes(ext))
        return reply
          .code(422)
          .send({ error: { code: 'INVALID_FILE', message: 'Gunakan XLSX, DOCX, CSV, XML atau JSON.' } });
      preview = await parseImport(ext.slice(1).toUpperCase(), buffer, defaultSubject);
    } catch {
      return reply.code(422).send({
        error: { code: 'PARSE_FAILED', message: 'Berkas soal rusak atau tidak dapat dibaca.' },
      });
    }

    if (preview.valid.length > MAX_IMPORT_QUESTIONS) {
      return reply.code(422).send({
        error: {
          code: 'TOO_MANY_QUESTIONS',
          message: `Maksimal ${MAX_IMPORT_QUESTIONS} soal per unggahan.`,
        },
      });
    }

    if (!commit) {
      return {
        preview: true,
        filename: part.filename,
        validCount: preview.valid.length,
        errors: preview.errors,
        sample: preview.valid.slice(0, 15),
      };
    }

    const inserted = await commitImportedQuestions(
      auth.user.tenantId,
      auth.user.id,
      auth.user.role,
      `FILE:${ext.replace('.', '').toUpperCase()}`,
      collectionId,
      preview,
    );
    return { preview: false, filename: part.filename, inserted, errors: preview.errors };
  });

  // --- Tenant-Isolated Question Image Upload & Retrieval (PNG/JPEG/WebP, max 2 MB) ---
  app.post('/api/media/question-image', async (req, reply) => {
    const auth = requireRoles(req, reply, ['TEACHER', 'INSTITUTION_ADMIN']);
    if (!auth) return;

    const part = await req.file({ limits: { fileSize: 2 * 1024 * 1024, files: 1 } });
    if (!part) {
      return reply.code(422).send({ error: { code: 'NO_FILE', message: 'Pilih berkas gambar soal.' } });
    }
    const buf = await part.toBuffer();
    if (buf.length > 2 * 1024 * 1024) {
      return reply
        .code(413)
        .send({ error: { code: 'FILE_TOO_LARGE', message: 'Ukuran gambar maksimal 2 MB.' } });
    }
    const detected = detectImageType(buf);
    if (!detected) {
      return reply.code(422).send({
        error: { code: 'INVALID_IMAGE', message: 'Hanya gambar PNG, JPG, atau WebP yang diizinkan.' },
      });
    }

    const fileId = `${randomUUID()}.${detected.ext}`;
    const tenantDir = path.join(UPLOAD_ROOT, auth.user.tenantId);
    await fs.mkdir(tenantDir, { recursive: true });
    await fs.writeFile(path.join(tenantDir, fileId), buf);

    return reply.code(201).send({
      imageUrl: `/api/media/${fileId}`,
      mime: detected.mime,
      size: buf.length,
    });
  });

  app.get('/api/media/:fileId', async (req, reply) => {
    const auth = requireAuth(req, reply);
    if (!auth) return;
    const { fileId } = req.params as { fileId: string };
    // Strict UUID + extension check prevents path traversal
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(png|jpg|webp)$/.test(fileId)) {
      return reply.code(400).send({ error: { code: 'INVALID_FILE', message: 'Berkas tidak valid.' } });
    }
    // Students may only view images referenced by a question in their currently ACTIVE exam attempt
    if (auth.user.role === 'STUDENT') {
      const mediaPath = `/api/media/${fileId}`;
      const allowed = await app.db.withTenantTx(auth.user.tenantId, async (tx) => {
        const res = await tx.query<{ id: string }>(
          `SELECT s.id FROM exam_question_snapshots s
           JOIN exam_attempts a ON a.exam_id = s.exam_id
           WHERE s.image_url = $1 AND a.user_id = $2 AND a.status = 'AKTIF'
           LIMIT 1`,
          [mediaPath, auth.user.id],
        );
        return res.rows.length > 0;
      });
      if (!allowed) {
        return reply
          .code(403)
          .send({ error: { code: 'FORBIDDEN', message: 'Media tidak tersedia untuk sesi Anda.' } });
      }
    }

    const fullPath = path.join(UPLOAD_ROOT, auth.user.tenantId, fileId);
    try {
      const buf = await fs.readFile(fullPath);
      const ext = path.extname(fileId);
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      reply.header('Content-Type', mime);
      reply.header('Cache-Control', 'private, no-store');
      return reply.send(buf);
    } catch {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Gambar tidak ditemukan.' } });
    }
  });
}
