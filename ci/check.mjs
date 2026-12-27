import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createDbAdapter } from './dist/db/client.js';

const db = await createDbAdapter(process.env.DATABASE_URL);
try {
  const { rows } = await db.query('SELECT id FROM tenants');
  assert.equal(rows.length, 2);
  const query = "SELECT tenant_id FROM users WHERE identifier = '2026001'";
  assert.deepEqual((await db.query(query)).rows, []);
  for (const { id } of rows) {
    await db.withTenantTx(id, async (tx) => {
      assert.deepEqual((await tx.query(query)).rows, [{ tenant_id: id }]);
    });
  }
  console.log('Isolasi baca dua sekolah lulus');
} finally {
  await db.close();
}

const get = (path) => fetch(new URL(path, 'http://web:8080'), { signal: AbortSignal.timeout(3000) });
for (let i = 0; i < 30; i++) {
  if ((await get('/api/health').catch(() => null))?.ok) break;
  await delay(1000);
}
const health = await (await get('/api/health')).json();
assert.equal(health.status, 'ok');
assert.equal(health.engine, 'postgresql');
assert.equal((await (await get('/api/auth/tenants')).json()).tenants.length, 2);
assert.equal((await get('/api/audit')).status, 401);

const html = await (await get('/')).text();
for (const ext of ['js', 'css']) {
  const asset = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)]
    .find(([, path]) => path.endsWith('.' + ext));
  assert.ok(asset, 'Missing ' + ext);
  const response = await get(asset[1]);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), ext === 'js' ? /javascript/ : /text\/css/);
}
console.log('Web, reverse proxy dan API lulus');
