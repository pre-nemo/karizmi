import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPresetWebGuardPolicy } from '@karizmi/shared';
import { hashPassword } from '../lib/crypto.js';
import { getEnv } from '../config/env.js';
import { createMaintenanceAdapter, type DbAdapter } from './client.js';
import { runMigrations } from './migrate.js';

/**
 * Seeds synthetic institutions and users for local development.
 * Includes all 7 question types, a reusable question collection, and 2 live Pure-Web exams.
 */
export async function seedSyntheticData(db: DbAdapter): Promise<{ tenantId: string }> {
  await runMigrations(db);

  const existing = await db.query<{ id: string }>('SELECT id FROM tenants WHERE slug = $1', [
    'sma-nusantara',
  ]);
  if (existing.rows.length > 0) {
    return { tenantId: existing.rows[0].id };
  }

  const t1 = await db.query<{ id: string }>(
    `INSERT INTO tenants (slug, name, timezone, default_locale, default_security_profile, default_web_guard_policy_json)
     VALUES ('sma-nusantara', 'SMA Nusantara (Simulasi)', 'Asia/Jakarta', 'id', 'WEB_STRICT', $1::jsonb)
     RETURNING id`,
    [JSON.stringify(getPresetWebGuardPolicy('WEB_STRICT'))],
  );
  const tenantId = t1.rows[0].id;

  const t2 = await db.query<{ id: string }>(
    `INSERT INTO tenants (slug, name, timezone, default_locale, default_security_profile, default_web_guard_policy_json)
     VALUES ('sma-harapan', 'SMA Harapan (Simulasi)', 'Asia/Jakarta', 'id', 'WEB_STRICT', $1::jsonb)
     RETURNING id`,
    [JSON.stringify(getPresetWebGuardPolicy('WEB_STRICT'))],
  );
  const tenant2Id = t2.rows[0].id;

  const staffHash = await hashPassword('Karizmi2026!');
  const studentHash = await hashPassword('123456');

  await db.withTenantTx(tenantId, async (tx) => {
    const cls = await tx.query<{ id: string }>(
      `INSERT INTO classes (tenant_id, name, grade_level, academic_year)
       VALUES ($1, 'XI-IPA-1', 'Kelas XI', '2026/2027')
       RETURNING id`,
      [tenantId],
    );
    const classId = cls.rows[0].id;

    await tx.query(
      `INSERT INTO users (tenant_id, identifier, full_name, email, role, password_hash, is_minor)
       VALUES
         ($1, 'admin', 'Ratna Kusuma', 'admin@nusantara.simulasi', 'INSTITUTION_ADMIN', $2, FALSE),
         ($1, 'guru1', 'Sari Wulandari', 'sari@nusantara.simulasi', 'TEACHER', $2, FALSE),
         ($1, 'proktor1', 'Budi Santoso', 'budi@nusantara.simulasi', 'PROCTOR', $2, FALSE)`,
      [tenantId, staffHash],
    );

    const teacherRes = await tx.query<{ id: string }>(
      `SELECT id FROM users WHERE tenant_id = $1 AND identifier = 'guru1'`,
      [tenantId],
    );
    const teacherId = teacherRes.rows[0].id;

    await tx.query(
      `INSERT INTO users (tenant_id, class_id, identifier, full_name, email, role, password_hash, is_minor)
       VALUES
         ($1, $2, '2026001', 'Raka Pratama (Simulasi)', NULL, 'STUDENT', $3, TRUE),
         ($1, $2, '2026002', 'Nadia Putri (Simulasi)', NULL, 'STUDENT', $3, TRUE),
         ($1, $2, '2026003', 'Dimas Saputra (Simulasi)', NULL, 'STUDENT', $3, TRUE)`,
      [tenantId, classId, studentHash],
    );

    const col = await tx.query<{ id: string }>(
      `INSERT INTO question_collections (tenant_id, name, subject, description, created_by)
       VALUES ($1, 'Paket UTS Matematika XI', 'Matematika', 'Kumpulan soal semester ganjil kelas XI.', $2)
       RETURNING id`,
      [tenantId, teacherId],
    );
    const colId = col.rows[0].id;

    // Seed all 7 question types!
    const q1 = await tx.query<{ id: string }>(
      `INSERT INTO questions (tenant_id, created_by, collection_id, subject, topic, difficulty, type, stem, options_json, correct_option_ids, points, explanation)
       VALUES (
         $1, $2, $3, 'Matematika', 'Persamaan Linear', 'EASY', 'MULTIPLE_CHOICE',
         'Jika $3x - 5 = 16$, berapakah nilai $x$?',
         $4::jsonb, $5::jsonb, 15, 'Tambahkan 5 pada kedua sisi sehingga 3x = 21, lalu bagi 3 menjadi x = 7.'
       ) RETURNING id`,
      [
        tenantId,
        teacherId,
        colId,
        JSON.stringify([
          { id: 'A', label: 'A', text: '5' },
          { id: 'B', label: 'B', text: '6' },
          { id: 'C', label: 'C', text: '7' },
          { id: 'D', label: 'D', text: '8' },
        ]),
        JSON.stringify(['C']),
      ],
    );

    const q2 = await tx.query<{ id: string }>(
      `INSERT INTO questions (tenant_id, created_by, collection_id, subject, topic, difficulty, type, stem, options_json, correct_option_ids, points, explanation)
       VALUES (
         $1, $2, $3, 'Matematika', 'Bilangan Prima', 'MEDIUM', 'MULTIPLE_SELECT',
         'Pilih semua bilangan prima di bawah ini.',
         $4::jsonb, $5::jsonb, 15, '11 dan 17 hanya habis dibagi 1 dan dirinya sendiri.'
       ) RETURNING id`,
      [
        tenantId,
        teacherId,
        colId,
        JSON.stringify([
          { id: 'A', label: 'A', text: '9' },
          { id: 'B', label: 'B', text: '11' },
          { id: 'C', label: 'C', text: '15' },
          { id: 'D', label: 'D', text: '17' },
        ]),
        JSON.stringify(['B', 'D']),
      ],
    );

    const q3 = await tx.query<{ id: string }>(
      `INSERT INTO questions (tenant_id, created_by, collection_id, subject, topic, difficulty, type, stem, options_json, correct_option_ids, points, explanation)
       VALUES (
         $1, $2, $3, 'Matematika', 'Geometri', 'EASY', 'TRUE_FALSE',
         'Jumlah sudut dalam setiap segitiga pada bidang datar adalah $180^\\circ$.',
         $4::jsonb, $5::jsonb, 10, 'Pada geometri Euclidean, jumlah sudut dalam segitiga selalu 180 derajat.'
       ) RETURNING id`,
      [
        tenantId,
        teacherId,
        colId,
        JSON.stringify([
          { id: 'T', label: 'A', text: 'Benar' },
          { id: 'F', label: 'B', text: 'Salah' },
        ]),
        JSON.stringify(['T']),
      ],
    );

    const q4 = await tx.query<{ id: string }>(
      `INSERT INTO questions (tenant_id, created_by, collection_id, subject, topic, difficulty, type, stem, accepted_answers, points, explanation)
       VALUES (
         $1, $2, $3, 'Matematika', 'Aritmetika', 'EASY', 'SHORT_ANSWER',
         'Sebuah ruang ujian berisi 36 kursi yang dibagi merata ke dalam 4 baris. Berapa kursi pada tiap baris?',
         $4::jsonb, 10, '36 dibagi 4 sama dengan 9 kursi.'
       ) RETURNING id`,
      [tenantId, teacherId, colId, JSON.stringify(['9', 'sembilan'])],
    );

    const q5 = await tx.query<{ id: string }>(
      `INSERT INTO questions (tenant_id, created_by, collection_id, subject, topic, difficulty, type, stem, config_json, points, explanation)
       VALUES (
         $1, $2, $3, 'Matematika', 'Bangun Datar', 'MEDIUM', 'MATCHING',
         'Pasangkan bangun datar berikut dengan rumus luasnya.',
         $4::jsonb, 15, 'Cocokkan tiap bangun dengan rumus luas bakunya.'
       ) RETURNING id`,
      [
        tenantId,
        teacherId,
        colId,
        JSON.stringify({
          matchingPairs: [
            { id: 'pair_sq7a', left: 'Persegi', right: 's × s' },
            { id: 'pair_tr3m', left: 'Segitiga', right: '½ × alas × tinggi' },
            { id: 'pair_ci9k', left: 'Lingkaran', right: 'π × r²' },
          ],
        }),
      ],
    );

    const q6 = await tx.query<{ id: string }>(
      `INSERT INTO questions (tenant_id, created_by, collection_id, subject, topic, difficulty, type, stem, config_json, points, explanation)
       VALUES (
         $1, $2, $3, 'Matematika', 'Aljabar', 'MEDIUM', 'ORDERING',
         'Urutkan bilangan berikut dari yang paling kecil ke paling besar.',
         $4::jsonb, 15, 'Urutan naik: -4, 0, 3, 7.'
       ) RETURNING id`,
      [
        tenantId,
        teacherId,
        colId,
        JSON.stringify({
          orderingItems: [
            { id: 'ord_k9x2', text: '-4' },
            { id: 'ord_b4m7', text: '0' },
            { id: 'ord_q8p1', text: '3' },
            { id: 'ord_z5n6', text: '7' },
          ],
        }),
      ],
    );

    const q7 = await tx.query<{ id: string }>(
      `INSERT INTO questions (tenant_id, created_by, collection_id, subject, topic, difficulty, type, stem, points, rubric)
       VALUES (
         $1, $2, $3, 'Matematika', 'Penalaran', 'HARD', 'ESSAY',
         'Jelaskan dengan langkah ringkas cara memastikan apakah dua garis lurus di bidang koordinat saling sejajar.',
         20, 'Skor penuh (20) jika menyebut gradien sama (m1 = m2) dan tidak berimpit.'
       ) RETURNING id`,
      [tenantId, teacherId, colId],
    );

    const now = new Date();
    const startsAt = new Date(now.getTime() - 15 * 60 * 1000).toISOString();
    const endsAt = new Date(now.getTime() + 12 * 60 * 60 * 1000).toISOString();

    const exam1 = await tx.query<{ id: string }>(
      `INSERT INTO exams (
         tenant_id, class_id, class_ids, eligibility_mode, created_by, title, subject, instructions, room_code,
         status, duration_minutes, starts_at, ends_at, security_profile,
         security_policy_json, randomize_questions, randomize_options, allow_back_navigation,
         show_review_before_submit, show_results_after_close, published_at
       ) VALUES (
         $1, $2, ARRAY[$2]::uuid[], 'CLASS', $3, 'Latihan UTS Matematika XI', 'Matematika',
         'Kerjakan dengan tenang di layar penuh. Layar mati karena lama diam tidak dicatat sebagai pelanggaran.',
         'MTK2026', 'PUBLISHED', 45, $4, $5, 'WEB_STRICT',
         $6::jsonb, TRUE, TRUE, TRUE, TRUE, TRUE, NOW()
       ) RETURNING id`,
      [
        tenantId,
        classId,
        teacherId,
        startsAt,
        endsAt,
        JSON.stringify(getPresetWebGuardPolicy('WEB_STRICT')),
      ],
    );
    const exam1Id = exam1.rows[0].id;

    const qIds = [
      q1.rows[0].id,
      q2.rows[0].id,
      q3.rows[0].id,
      q4.rows[0].id,
      q5.rows[0].id,
      q6.rows[0].id,
      q7.rows[0].id,
    ];
    for (let i = 0; i < qIds.length; i++) {
      await tx.query(
        `INSERT INTO exam_question_snapshots (
           tenant_id, exam_id, source_question_id, order_index, type, difficulty, stem,
           image_url, image_alt, options_json, correct_option_ids, accepted_answers,
           config_json, points, rubric, explanation
         )
         SELECT tenant_id, $1, id, $2, type, difficulty, stem, image_url, image_alt,
                options_json, correct_option_ids, accepted_answers, config_json,
                points, rubric, explanation
         FROM questions WHERE id = $3 AND tenant_id = $4`,
        [exam1Id, i + 1, qIds[i], tenantId],
      );
    }

    const exam2 = await tx.query<{ id: string }>(
      `INSERT INTO exams (
         tenant_id, class_id, class_ids, eligibility_mode, created_by, title, subject, instructions, room_code,
         status, duration_minutes, starts_at, ends_at, security_profile,
         security_policy_json, require_proctor_approval, show_results_after_close, published_at
       ) VALUES (
         $1, $2, ARRAY[$2]::uuid[], 'CLASS', $3, 'Kuis Harian Matematika XI', 'Matematika',
         'Mode moderat: 1 kali peringatan sebelum ujian dikunci.',
         'KUIS2026', 'PUBLISHED', 30, $4, $5, 'WEB_MODERATE',
         $6::jsonb, FALSE, TRUE, NOW()
       ) RETURNING id`,
      [
        tenantId,
        classId,
        teacherId,
        startsAt,
        endsAt,
        JSON.stringify(getPresetWebGuardPolicy('WEB_MODERATE')),
      ],
    );
    const exam2Id = exam2.rows[0].id;
    for (let i = 0; i < 3; i++) {
      await tx.query(
        `INSERT INTO exam_question_snapshots (
           tenant_id, exam_id, source_question_id, order_index, type, difficulty, stem,
           options_json, correct_option_ids, accepted_answers, config_json, points, rubric, explanation
         )
         SELECT tenant_id, $1, id, $2, type, difficulty, stem, options_json, correct_option_ids,
                accepted_answers, config_json, points, rubric, explanation
         FROM questions WHERE id = $3 AND tenant_id = $4`,
        [exam2Id, i + 1, qIds[i], tenantId],
      );
    }
    await tx.query(`INSERT INTO exam_staff (tenant_id,exam_id,user_id)
    SELECT e.tenant_id,e.id,u.id FROM exams e JOIN users u ON u.tenant_id=e.tenant_id
    WHERE u.role='PROCTOR' AND e.tenant_id=$1 ON CONFLICT DO NOTHING`,[tenantId]);
  });

  await db.withTenantTx(tenant2Id, async (tx) => {
    await tx.query(
      `INSERT INTO users (tenant_id, identifier, full_name, email, role, password_hash, is_minor)
       VALUES
         ($1, 'admin', 'Admin Harapan', 'admin@harapan.simulasi', 'INSTITUTION_ADMIN', $2, FALSE),
         ($1, '2026001', 'Siswa Harapan (Simulasi)', NULL, 'STUDENT', $3, TRUE)`,
      [tenant2Id, staffHash, studentHash],
    );
  });

  return { tenantId };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = getEnv();
  const url = env.DATABASE_ADMIN_URL || env.DATABASE_URL;
  const db = await createMaintenanceAdapter(url);
  try {
    await seedSyntheticData(db);
    console.log('Seed data sintetis berhasil (tenant: sma-nusantara & sma-harapan).');
  } finally {
    await db.close();
  }
}
