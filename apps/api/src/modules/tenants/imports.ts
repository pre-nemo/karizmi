import { CreateClassSchema, CreateUserSchema, parseCsv } from '@karizmi/shared';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { requireRoles } from '../../plugins/auth.js';
import { recordAuditLog } from '../../lib/audit.js';
import { hashPassword } from '../../lib/crypto.js';

const csvSchema = z.object({
  csvText: z.string().min(5).max(500_000),
  role: z.enum(['STUDENT', 'TEACHER', 'PROCTOR']).default('STUDENT'),
  classId: z.string().uuid().nullish(),
  commit: z.boolean().default(false),
});
type Account = z.infer<typeof CreateUserSchema>;
type Classroom = z.infer<typeof CreateClassSchema>;

export function registerImports(app: FastifyInstance) {
  for (const classes of [true, false]) {
    app.post(classes ? '/api/classes/import-csv' : '/api/users/import-csv', async (req, reply) => {
      const auth = requireRoles(req, reply, ['INSTITUTION_ADMIN', 'PLATFORM_ADMIN']);
      if (!auth) return;
      const { tenantId } = auth.user;
      const invalid = (message: string) => reply.code(422).send({ error: { code: 'INVALID_CSV', message } });
      const parsed = csvSchema.safeParse(req.body);
      if (!parsed.success) return invalid('Periksa berkas CSV dan pilihan kelas.');
      const { role, classId, commit, csvText } = parsed.data;
      const student = !classes && role === 'STUDENT';
      if (!student && classId) return invalid('Hanya siswa yang bisa ditempatkan di kelas.');
      if ((csvText.match(/"/g)?.length ?? 0) % 2) return invalid('Periksa tanda kutip yang belum ditutup.');
      const [first, ...rows] = parseCsv(csvText);
      if (!rows.length || rows.length > 200)
        return invalid('Sertakan judul kolom dan 1–200 baris per berkas.');
      const headers = first.map((h) => h.toLowerCase());
      const required = classes
        ? ['name', 'grade_level', 'academic_year']
        : ['identifier', 'full_name', student ? 'pin' : 'password'];
      const allowed = classes
        ? required
        : [...required, 'email', ...(student ? ['class', 'academic_year', 'is_minor'] : [])];
      if (
        new Set(headers).size !== headers.length ||
        required.some((h) => !headers.includes(h)) ||
        headers.some((h) => !allowed.includes(h))
      )
        return invalid('Kolom tidak sesuai. Unduh templat untuk jenis data ini.');
      const existing = await app.db.withTenantTx(tenantId, async (tx) => {
        const groups = (
          await tx.query<{ id: string; name: string; academic_year: string }>(
            'SELECT id,name,academic_year FROM classes WHERE tenant_id=$1',
            [tenantId],
          )
        ).rows;
        const ids = classes
          ? []
          : (
              await tx.query<{ identifier: string }>(
                'SELECT identifier FROM users WHERE tenant_id=$1 AND identifier=ANY($2::text[])',
                [tenantId, rows.map((r) => r[headers.indexOf('identifier')])],
              )
            ).rows;
        return { groups, ids };
      });
      if (classId && !existing.groups.some((c) => c.id === classId))
        return invalid('Kelas tujuan tidak tersedia.');
      const key = (name: string, year: string) => JSON.stringify([name, year]);
      const used = new Set(
        classes
          ? existing.groups.map((c) => key(c.name, c.academic_year))
          : existing.ids.map((u) => u.identifier),
      );
      const accounts: Account[] = [];
      const groups: Classroom[] = [];
      const errors: { row: number; message: string }[] = [];
      rows.forEach((row, i) => {
        const reject = (message: string) => {
          errors.push({ row: i + 2, message });
        };
        if (row.length !== headers.length) return reject('Jumlah kolom tidak sesuai templat.');
        const value = (name: string) => row[headers.indexOf(name)] ?? '';
        if (classes) {
          const result = CreateClassSchema.safeParse({
            name: value('name'),
            gradeLevel: value('grade_level'),
            academicYear: value('academic_year'),
          });
          if (!result.success) return reject('Periksa nama, tingkat dan tahun ajaran.');
          const id = key(result.data.name, result.data.academicYear);
          if (used.has(id)) return reject('Kelas sudah ada pada tahun ajaran ini.');
          used.add(id);
          groups.push(result.data);
          return;
        }
        let target = classId;
        if (value('class') || value('academic_year')) {
          const found = existing.groups.filter(
            (c) =>
              c.name === value('class') &&
              (!value('academic_year') || c.academic_year === value('academic_year')),
          );
          if (found.length !== 1) return reject('Periksa nama kelas dan tahun ajaran.');
          if (classId && found[0].id !== classId) return reject('Kelas berbeda dengan pilihan impor.');
          target = found[0].id;
        }
        const minor = value('is_minor').toLowerCase();
        if (minor && !['true', 'false'].includes(minor))
          return reject('Isi is_minor dengan true atau false.');
        const result = CreateUserSchema.safeParse({
          role,
          classId: target,
          identifier: value('identifier'),
          fullName: value('full_name'),
          password: value(student ? 'pin' : 'password'),
          email: value('email') || null,
          isMinor: student && minor !== 'false',
        });
        if (!result.success) {
          const fields: Record<string, string> = {
            identifier: 'ID (1–80 karakter)',
            fullName: 'nama (2–120 karakter)',
            email: 'alamat email',
            password: student ? 'PIN (6–64 karakter)' : 'kata sandi (6–128 karakter)',
          };
          const problem = result.error.issues.map((i) => fields[String(i.path[0])] ?? 'isian');
          return reject('Periksa ' + [...new Set(problem)].join(' dan ') + '.');
        }
        if (student && result.data.password.length > 64) return reject('PIN maksimal 64 karakter.');
        if (used.has(result.data.identifier)) return reject('ID sudah terdaftar atau berulang di berkas.');
        used.add(result.data.identifier);
        accounts.push(result.data);
      });
      const sample = classes
        ? groups.slice(0, 10)
        : accounts.slice(0, 10).map(({ identifier, fullName, classId }) => {
            const cls = existing.groups.find((c) => c.id === classId);
            return { identifier, fullName, className: cls ? [cls.name, cls.academic_year].join(' ') : null };
          });
      const validCount = groups.length + accounts.length;
      if (!commit || errors.length) return { preview: true, validCount, errors, sample };
      // Selesaikan hashing sebelum membuka transaksi tulis.
      const hashes: string[] = [];
      for (const account of accounts) hashes.push(await hashPassword(account.password));
      try {
        await app.db.withTenantTx(tenantId, async (tx) => {
          for (const group of groups)
            await tx.query(
              'INSERT INTO classes (tenant_id,name,grade_level,academic_year) VALUES ($1,$2,$3,$4)',
              [tenantId, group.name, group.gradeLevel, group.academicYear],
            );
          for (const [index, u] of accounts.entries())
            await tx.query(
              'INSERT INTO users (tenant_id,class_id,identifier,full_name,email,role,password_hash,is_minor) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
              [
                tenantId,
                u.classId ?? null,
                u.identifier,
                u.fullName,
                u.email,
                role,
                hashes[index],
                u.isMinor,
              ],
            );
          await recordAuditLog(tx, {
            tenantId,
            actorUserId: auth.user.id,
            actorRole: auth.user.role,
            action: classes ? 'CLASSES_CSV_IMPORTED' : 'USERS_CSV_IMPORTED',
            targetType: 'TENANT',
            targetId: tenantId,
            after: { inserted: validCount, role: classes ? undefined : role },
          });
        });
      } catch (err) {
        if (['23505', '23503'].includes((err as { code: string }).code))
          return reply.code(409).send({
            error: {
              code: 'IMPORT_CHANGED',
              message: 'Data berubah. Periksa ulang berkas sebelum mengimpor.',
            },
          });
        throw err;
      }
      return { preview: false, inserted: validCount, skipped: 0, errors: [] };
    });
  }
}
