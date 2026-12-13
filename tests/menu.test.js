/* Shop menu: set in the admin panel, announced in the licence check, fetched by the shop's app. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffp-menu-'));
process.env.LICENCE_FILE = path.join(dir, 'licences.json');
process.env.SYNC_DIR = dir;
process.env.ADMIN_PASSWORD = 'test-admin-pw';
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;

const mc = require('../server/menu-core.js');
const api = require('../server/handlers.js');

let server, base;
test.before(async () => {
  server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/api/licence') return api.licence(req, res);
    if (p === '/api/admin') return api.admin(req, res);
    if (p === '/api/menu') return api.menu(req, res);
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, r));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function post(p, body, headers) {
  const r = await fetch(base + p, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}), body: JSON.stringify(body) });
  return { status: r.status, headers: r.headers, body: await r.json() };
}
const admin = (action, payload) => post('/api/admin', Object.assign({ action }, payload), { 'X-Admin-Password': 'test-admin-pw' });

const ITEMS = [
  { id: 'a1', name: 'Nylon Fafda', category: 'Farsan', type: 'weight', per: 1000, price: 750, image: 'data:image/png;base64,AAAA' },
  { id: 'a2', name: 'Punjabi Samosa', category: 'Kachori and Samosa', type: 'count', unit: 'piece', price: 25, stock: 40, image: 'lib:samosa' },
  { name: 'Extra Chutney', type: 'count', unit: 'packet', price: 20 },
  { id: 'bad' }
];

test('cleanMenu keeps good items, gives ids, drops own photos and stock', () => {
  const out = mc.cleanMenu(ITEMS);
  assert.equal(out.length, 3);
  assert.equal(out[0].image, '');
  assert.equal(out[1].image, 'lib:samosa');
  assert.equal(out[1].stock, 0);
  assert.equal(out[2].id, 'menu3');
  assert.throws(() => mc.cleanMenu([]), /No items/);
  assert.throws(() => mc.cleanMenu('x'), /no items/);
  assert.throws(() => mc.cleanMenu(new Array(mc.MAX_ITEMS + 1).fill({ name: 'x' })), /up to/);
});

test('menu set in the admin panel reaches the shop', async () => {
  const code = (await admin('create', { shopName: 'GathiyaRath', paidUntil: '2099-01-01' })).body.created;
  let lic = await post('/api/licence', { code, deviceId: 'dev12345678' });
  assert.equal(lic.body.menu, undefined);
  let m = await post('/api/menu', { code });
  assert.deepEqual(m.body.products, []);

  const set = await admin('menu-set', { code, products: ITEMS });
  assert.equal(set.status, 200);
  const row = set.body.shops.find((s) => s.code === code);
  assert.equal(row.menu.count, 3);

  lic = await post('/api/licence', { code, deviceId: 'dev12345678' });
  assert.equal(lic.body.menu.count, 3);
  assert.equal(lic.body.menu.rev, row.menu.rev);

  m = await post('/api/menu', { code: code.toLowerCase(), rev: row.menu.rev });
  assert.equal(m.status, 200);
  assert.equal(m.headers.get('access-control-allow-origin'), '*');
  assert.equal(m.body.rev, row.menu.rev);
  assert.deepEqual(m.body.products.map((p) => p.name), ['Nylon Fafda', 'Punjabi Samosa', 'Extra Chutney']);

  const got = await admin('menu-get', { code });
  assert.equal(got.body.products.length, 3);

  // blocked shops do not get it; unknown codes neither
  await admin('block', { code });
  assert.equal((await post('/api/menu', { code })).status, 403);
  await admin('unblock', { code });
  assert.equal((await post('/api/menu', { code: 'FFP-ZZZZ-ZZZZ' })).status, 403);

  // removed: the licence check no longer offers it and the app gets no items
  await admin('menu-clear', { code });
  lic = await post('/api/licence', { code, deviceId: 'dev12345678' });
  assert.equal(lic.body.menu, undefined);
  assert.deepEqual((await post('/api/menu', { code })).body.products, []);
});

test('menu actions need the admin password and a known code', async () => {
  const r = await post('/api/admin', { action: 'menu-set', code: 'X', products: ITEMS }, { 'X-Admin-Password': 'wrong' });
  assert.equal(r.status, 401);
  const n = await admin('menu-set', { code: 'FFP-ZZZZ-ZZZZ', products: ITEMS });
  assert.equal(n.status, 400);
  assert.match(n.body.error, /not found/);
  const e = await admin('menu-set', { code: 'FFP-ZZZZ-ZZZZ', products: [] });
  assert.equal(e.status, 400);
});
