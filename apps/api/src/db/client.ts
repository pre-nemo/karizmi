import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

export interface QueryResultRow {
  [key: string]: unknown;
}

export interface QueryResult<T extends QueryResultRow = QueryResultRow> {
  rows: T[];
  rowCount: number;
}

export interface TxClient {
  query<T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export interface DbAdapter {
  readonly isPglite: boolean;
  query<T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]): Promise<QueryResult<T>>;
  exec(sql: string): Promise<void>;
  withTransaction<T>(fn: (tx: TxClient) => Promise<T>): Promise<T>;
  withTenantTx<T>(tenantId: string, fn: (tx: TxClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertValidTenantId(tenantId: string): void {
  if (!UUID_REGEX.test(tenantId)) {
    throw new Error('Invalid tenant UUID context.');
  }
}

export const createDbAdapter = (url: string) => connectDatabase(url, false);
// Hanya dipakai CLI migrasi dan seed, tidak oleh server HTTP.
export const createMaintenanceAdapter = (url: string) => connectDatabase(url, true);
export async function assertRuntimeRole(client: Pick<TxClient, 'query'>) {
  const { rows } = await client.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
    'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
  );
  if (rows[0]?.rolsuper !== false || rows[0]?.rolbypassrls !== false)
    throw new Error('Koneksi API harus memakai peran NOSUPERUSER NOBYPASSRLS.');
}
async function connectDatabase(connectionString: string, maintenance: boolean): Promise<DbAdapter> {
  if (connectionString.startsWith('pglite://')) {
    const target = connectionString.slice('pglite://'.length);
    let dataDir: string | undefined;
    if (target !== 'memory' && target !== ':memory:') {
      dataDir = path.resolve(process.cwd(), target);
      fs.mkdirSync(path.dirname(dataDir), { recursive: true });
    }
    const pglite = new PGlite(dataDir);
    await pglite.waitReady;

    // In PGlite, default user is postgres (superuser). Create a non-superuser role
    // so FORCE ROW LEVEL SECURITY is genuinely enforced in local dev & Vitest tests!
    await pglite.exec(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'karizmi_app') THEN
          CREATE ROLE karizmi_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
        END IF;
      END $$;
    `);

    const adapter: DbAdapter = {
      isPglite: true,
      async query<T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) {
        const res = await pglite.query<T>(text, params);
        return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
      },
      async exec(sql: string) {
        await pglite.exec(sql);
      },
      async withTransaction<T>(fn: (tx: TxClient) => Promise<T>): Promise<T> {
        return pglite.transaction(async (rawTx) => {
          const tx: TxClient = {
            async query<R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) {
              const res = await rawTx.query<R>(text, params);
              return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
            },
          };
          return fn(tx);
        });
      },
      async withTenantTx<T>(tenantId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
        assertValidTenantId(tenantId);
        return pglite.transaction(async (rawTx) => {
          // Drop to non-superuser role inside transaction so RLS policies execute identically to production!
          await rawTx.query('SET LOCAL ROLE karizmi_app');
          await rawTx.query("SELECT set_config('app.current_tenant', $1, true)", [tenantId]);
          const tx: TxClient = {
            async query<R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) {
              const res = await rawTx.query<R>(text, params);
              return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
            },
          };
          return fn(tx);
        });
      },
      async close() {
        await pglite.close();
      },
    };
    return adapter;
  }

  const pool = new pg.Pool({
    connectionString,
    max: 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  if (!maintenance) {
    try {
      await assertRuntimeRole(pool);
    } catch (err) {
      await pool.end();
      throw err;
    }
  }
  return {
    isPglite: false,
    async query<T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) {
      const res = await pool.query<T>(text, params);
      return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
    },
    async exec(sql: string) {
      await pool.query(sql);
    },
    async withTransaction<T>(fn: (tx: TxClient) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const tx: TxClient = {
          async query<R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) {
            const res = await client.query<R>(text, params);
            return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
          },
        };
        const out = await fn(tx);
        await client.query('COMMIT');
        return out;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async withTenantTx<T>(tenantId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
      assertValidTenantId(tenantId);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.current_tenant', $1, true)", [tenantId]);
        const tx: TxClient = {
          async query<R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) {
            const res = await client.query<R>(text, params);
            return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
          },
        };
        const out = await fn(tx);
        await client.query('COMMIT');
        return out;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}
