import { finalizeExpired } from './modules/attempts/routes.js';
import PgBoss from 'pg-boss';
import { buildApp } from './app.js';
import { getEnv } from './config/env.js';
import { createDbAdapter } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { seedSyntheticData } from './db/seed.js';

async function main() {
  const env = getEnv();
  const db = await createDbAdapter(env.DATABASE_URL);

  // Auto-run migrations & synthetic seed on PGlite dev mode so first-run works immediately
  if (db.isPglite) {
    await runMigrations(db);
    await seedSyntheticData(db);
  }

  let boss: PgBoss | null = null;
  if (env.ENABLE_WORKERS && !db.isPglite) {
    boss = new PgBoss(env.DATABASE_ADMIN_URL || env.DATABASE_URL);
    await boss.start();
    // Periodic expired session cleanup worker (PRD §16.2)
    await boss.createQueue('cleanup-expired-sessions');
    await boss.schedule('cleanup-expired-sessions', '0 * * * *');
    await boss.work('cleanup-expired-sessions', async () => {
      await db.query("DELETE FROM sessions WHERE expires_at < NOW() - INTERVAL '1 day'");
    });
  }

  const app = await buildApp({ db });
  let running: Promise<void> | undefined;
  async function sweep() {
    const tenants = await db.query<{ id: string }>('SELECT id FROM tenants');
    for (const tenant of tenants.rows) {
      await db
        .withTenantTx(tenant.id, (tx) => finalizeExpired(tx, tenant.id))
        .catch(() => app.log.error('Finalisasi ujian tertunda. Akan dicoba lagi.'));
    }
  }
  function tick() {
    running ??= sweep()
      .catch(() => app.log.error('Pemeriksaan tenggat gagal.'))
      .finally(() => {
        running = undefined;
      });
  }
  const timer = setInterval(tick, 30000);
  timer.unref();
  app.addHook('onClose', async () => {
    clearInterval(timer);
    await running;
  });
  tick();
  await app.listen({ port: env.PORT, host: env.HOST });
  app.log.info(
    `Karizmi API siap di http://${env.HOST}:${env.PORT} (${db.isPglite ? 'PGlite dev' : 'PostgreSQL'})`,
  );

  const shutdown = async () => {
    await app.close();
    if (boss) await boss.stop();
    await db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Gagal menjalankan Karizmi API:', err);
  process.exit(1);
});
