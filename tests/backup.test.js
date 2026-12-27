/* Cloud copy of every shop, and restore on a new device. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffp-backup-'));
process.env.LICENCE_FILE = path.join(dir, 'licences.json');
process.env.SYNC_DIR = dir;
process.env.ADMIN_PASSWORD = 'test-admin-pw';
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;
for (const m of ['../server/store.js', '../server/handlers.js']) delete require.cache[require.resolve(m)];

const core = require('../server/licence-core.js');
const sc = require('../server/sync-core.js');
const api = require('../server/handlers.js');

let server, base;
test.before(async () => {
  server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/api/licence') return api.licence(req, res);
    if (p === '/api/admin') return api.admin(req, res);
    if (p === '/api/sync') return api.sync(req, res);
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, r));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function post(p, body, headers) {
  const r = await fetch(base + p, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}), body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
const admin = (action, payload) => post('/api/admin', Object.assign({ action }, payload), { 'X-Admin-Password': 'test-admin-pw' });
const today = () => core.todayIn(core.TZ);
const order = (id, total, extra) => Object.assign({ id, billNo: 1, createdAt: Date.now(), day: today(), items: [{ name: 'Khaman', qty: 500, amount: total }], total, payment: 'cash', status: 'paid' }, extra || {});

test('backup settings: never the PIN or the device printer', () => {
  const s = sc.cleanBackupSettings({ shopName: 'A', kotCopies: 3, pin: '1234', pinHash: 'x', printerName: 'EPSON', directPrint: true, lastBackupAt: 5, quickWeights: '100, 250', 'bad key': 1, obj: { a: 1 }, n: NaN });
  assert.deepEqual(s, { shopName: 'A', kotCopies: 3, quickWeights: '100, 250' });
});

test('every shop keeps a cloud copy; a new device restores it', async () => {
  const code = (await admin('create', { shopName: 'Copy Shop', paidUntil: '2099-12-31' })).body.created;
  const devA = 'devA' + 'a'.repeat(16), devB = 'devB' + 'b'.repeat(16);

  // off until the vendor turns on "Cloud copy for every shop" (shops with the owner dashboard always have it)
  let r = await post('/api/licence', { code, deviceId: devA, platform: 'browser' });
  assert.equal(r.body.backup, undefined);
  r = await post('/api/sync', { code, deviceId: devA, live: { date: today(), orders: [order('x1', 10)], expenses: [] } });
  assert.deepEqual(r.body, { ok: true, sync: false, backup: false });
  r = await admin('settings', { name: 'Seller', phone: '9000000000', syncMinutes: 60, backupAll: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.settings.backupAll, true);

  // no owner dashboard: backup on, sync (dashboard) off
  r = await post('/api/licence', { code, deviceId: devA, platform: 'browser' });
  assert.equal(r.body.backup, true);
  assert.equal(r.body.sync, undefined);

  // nothing in the cloud yet
  r = await post('/api/sync', { code, deviceId: devA, restore: 'index' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.months, []);
  assert.equal(r.body.catalog, null);

  const lastMonth = core.addMonths(today(), -1).slice(0, 7);
  r = await post('/api/sync', {
    code, deviceId: devA,
    live: { date: today(), orders: [order('t1', 100)], expenses: [] },
    months: [{ month: lastMonth, orders: [order('m1', 50, { createdAt: Date.parse(lastMonth + '-10T10:00:00+05:30'), day: lastMonth + '-10' })], expenses: [{ id: 'e1', date: lastMonth + '-11', amount: 20 }] }],
    catalog: { products: [{ id: 'p1', name: 'Khaman', type: 'weight', per: 1000, price: 240 }], settings: { shopName: 'Copy Shop' }, backup: { shopName: 'Copy Shop', footer: 'Visit again', kotCopies: 3, pinHash: 'secret', printerName: 'EPSON' } }
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.sync, false);
  assert.equal(r.body.backup, true);
  assert.equal(r.body.changes, undefined, 'no owner changes without the dashboard');

  // a new device: registered at once by its licence check, then reads the copy
  r = await post('/api/licence', { code, deviceId: devB, platform: 'tablet' });
  assert.equal(r.body.backup, true);
  r = await post('/api/sync', { code, deviceId: devB, restore: 'index' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.months, [lastMonth, today().slice(0, 7)].sort());
  assert.equal(r.body.catalog.products.length, 1);
  assert.equal(r.body.catalog.settings.footer, 'Visit again');
  assert.equal(r.body.catalog.settings.kotCopies, 3);
  assert.equal(r.body.catalog.settings.pinHash, undefined);
  assert.equal(r.body.catalog.settings.printerName, undefined);
  assert.ok(r.body.lastCopyAt);

  r = await post('/api/sync', { code, deviceId: devB, restore: 'month', month: lastMonth });
  assert.deepEqual(r.body.orders.map((o) => o.id), ['m1']);
  assert.deepEqual(r.body.expenses.map((x) => x.id), ['e1']);
  r = await post('/api/sync', { code, deviceId: devB, restore: 'month', month: today().slice(0, 7) });
  assert.deepEqual(r.body.orders.map((o) => o.id), ['t1']);

  // device B sends its own bills: both devices' bills come back
  r = await post('/api/sync', { code, deviceId: devB, live: { date: today(), orders: [order('t1', 100), order('t2', 70)], expenses: [] } });
  assert.equal(r.status, 200);
  r = await post('/api/sync', { code, deviceId: devA, restore: 'month', month: today().slice(0, 7) });
  assert.deepEqual(r.body.orders.map((o) => o.id).sort(), ['t1', 't2']);

  // "Bring back items": the item lists of every device, also the one that is not the newest
  r = await post('/api/sync', { code, deviceId: devB, catalog: { products: [{ id: 'p2', name: 'Samosa', type: 'count', price: 15 }], settings: {} } });
  assert.equal(r.status, 200);
  r = await post('/api/sync', { code, deviceId: devB, restore: 'items' });
  assert.deepEqual(r.body.lists.map((l) => l[0].name).sort(), ['Khaman', 'Samosa']);

  // bad requests
  r = await post('/api/sync', { code, deviceId: devB, restore: 'month', month: '2026-13' });
  assert.equal(r.status, 400);
  r = await post('/api/sync', { code, deviceId: devB, restore: 'all' });
  assert.equal(r.status, 400);
  r = await post('/api/sync', { code, deviceId: 'devC' + 'c'.repeat(16), restore: 'index' });
  assert.equal(r.status, 403, 'a device that never checked the licence cannot read the copy');

  // blocked shop: no copy sent or read
  await admin('block', { code });
  r = await post('/api/licence', { code, deviceId: devA, platform: 'browser' });
  assert.equal(r.body.backup, undefined);
  r = await post('/api/sync', { code, deviceId: devA, restore: 'index' });
  assert.equal(r.status, 403);
});
