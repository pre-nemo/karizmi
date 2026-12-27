import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEnv } from '../config/env.js';
import { createMaintenanceAdapter, type DbAdapter } from './client.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../../migrations');

export async function runMigrations(db: DbAdapter): Promise<string[]> {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const applied: string[] = [];

  for (const file of files) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    // Check if migration already applied (after table exists)
    let alreadyApplied = false;
    try {
      const check = await db.query<{ version: string }>(
        'SELECT version FROM schema_migrations WHERE version = $1',
        [file],
      );
      alreadyApplied = check.rows.length > 0;
    } catch {
      alreadyApplied = false;
    }

    if (!alreadyApplied) {
      await db.exec(sql);
      await db.query(
        'INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING',
        [file],
      );
      applied.push(file);
    }
  }

  return applied;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = getEnv();
  const url = env.DATABASE_ADMIN_URL || env.DATABASE_URL;
  const db = await createMaintenanceAdapter(url);
  try {
    const applied = await runMigrations(db);
    console.log(
      applied.length > 0
        ? `Migrasi diterapkan: ${applied.join(', ')}`
        : 'Seluruh migrasi sudah mutakhir.',
    );
  } finally {
    await db.close();
  }
}
