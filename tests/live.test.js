/* The live channel: the server knocks at the shop's room when there is something to ask for. */
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-'));
const knocks = [];
let room, hang = false, srv, base;
before(async () => {
  room = http.createServer((q, r) => { knocks.push(q.method + ' ' + q.url); if (!hang) r.end('{}'); });
  await new Promise((r) => room.listen(0, r));
  process.env.LIVE_URL = 'http://127.0.0.1:' + room.address().port;
  process.env.ADMIN_PASSWORD = 'live-test-pass';
  process.env.LICENCE_FILE = path.join(dir, 'licences.json');
  process.env.SYNC_DIR = dir;
  delete process.env.BLOB_READ_WRITE_TOKEN;
  const h = require('../server/handlers');
  srv = http.createServer((q, r) => h[q.url.slice(5)](q, r));
  await new Promise((r) => srv.listen(0, r));
  base = 'http://127.0.0.1:' + srv.address().port;
});
after(() => { room.closeAllConnections(); room.close(); srv.closeAllConnections(); srv.close(); });

const post = async (p, body, headers) => {
  const r = await fetch(base + p, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

test('one random room for each shop; Refresh, new items and a new billing device knock there', async () => {
  const admin = (action, more) => post('/api/admin', Object.assign({ action }, more), { 'X-Admin-Password': 'live-test-pass' });
  const made = [];
  for (const shopName of ['A', 'B']) made.push((await admin('create', { shopName, paidUntil: '2099-12-31' })).body.created);
  await admin('owner-save', { name: 'O', phone: '9700000002', password: 'khaman123', shops: made, dashboard: true });
  const pc = 'devpc' + 'a'.repeat(15), lap = 'devlap' + 'b'.repeat(15), code = made[0];
  for (const c of made) for (const deviceId of [pc, lap]) await post('/api/licence', { code: c, deviceId, platform: 'browser' });
  const look = async (c, deviceId) => (await post('/api/sync', { code: c, deviceId, look: true })).body.live;

  const [a, a2, b] = [await look(code, pc), await look(code, lap), await look(made[1], pc)];
  assert.match(a, /^ws:\/\/127\.0\.0\.1:\d+\/[A-Za-z0-9_-]{43}$/);
  assert.equal(a, a2, 'the same room for all devices of the shop');
  assert.notEqual(a, b);
  assert.ok(!a.includes(code));
  assert.deepEqual(knocks, []);
  const knock = 'POST ' + new URL(a).pathname;

  await post('/api/sync', { code, deviceId: pc, main: true });
  assert.deepEqual(knocks.splice(0), [knock]);
  await post('/api/sync', { code, deviceId: pc, catalog: { products: [{ id: 'p', name: 'X' }], settings: {} } });
  assert.deepEqual(knocks.splice(0), [knock]);
  const date = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
  await post('/api/sync', { code, deviceId: pc, live: { date, orders: [], expenses: [] } });
  assert.deepEqual(knocks, [], 'sending bills knocks at nothing');

  const token = (await post('/api/owner', { action: 'login', phone: '9700000002', password: 'khaman123' })).body.token;
  const ask = () => post('/api/owner', { action: 'ask' }, { Authorization: 'Bearer ' + token });
  assert.equal((await ask()).status, 200);
  assert.deepEqual(knocks.splice(0), [knock], 'only shops in use');
  assert.equal(await look(code, pc), a, 'the room stays');

  hang = true; // Cloudflare does not answer: the owner's Refresh works all the same
  const t = Date.now(), r = await ask();
  assert.equal(r.status, 200);
  assert.ok(Date.now() - t < 4000);
  assert.equal((await post('/api/sync', { code, deviceId: pc, look: true })).body.ask, r.body.at);
});
