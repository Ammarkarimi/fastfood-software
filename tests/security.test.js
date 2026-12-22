const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const core = require('../server/licence-core.js');
const BackupCheck = require('../js/backup-check.js');

const NOW = Date.parse('2026-11-29T04:30:00Z');
function shop() {
  const data = core.emptyData();
  const code = core.admin(data, 'create', { shopName: 'A', paidUntil: '2026-12-31' }, NOW).result.created;
  return { data, code };
}

test('device ids: odd values are ignored and cannot break the check', () => {
  const { data, code } = shop();
  for (const id of ['__proto__', 'constructor', 'toString', '../x', '<b>', 'a'.repeat(100), 'short']) {
    const r = core.check(data, { code, deviceId: id }, NOW + 86400e3 * 2);
    assert.equal(r.result.status, 'active');
  }
  // only ids of 8 to 64 letters and digits are kept, as plain entries ('constructor', 'toString')
  assert.deepEqual(Object.keys(data.shops[code].devices || {}).sort(), ['constructor', 'toString']);
  assert.equal(Object.getPrototypeOf(data.shops[code].devices || {}), Object.prototype);
  assert.equal(typeof ({}).toString, 'function');
});

test('a leaked code cannot force a storage write on every request', () => {
  const { data, code } = shop();
  assert.equal(core.check(data, { code, deviceId: 'device00001' }, NOW).changed, true);
  let writes = 0;
  for (let i = 0; i < 200; i++) if (core.check(data, { code, deviceId: 'fake' + String(i).padStart(6, '0') }, NOW + i * 1000).changed) writes++;
  // new devices are noted at once only up to 3 a day; after that within 10 minutes of the last write nothing is saved
  assert.equal(writes, 2);
  assert.equal(core.check(data, { code, deviceId: 'device00002' }, NOW + 11 * 60e3).changed, true);
  assert.equal(core.check(data, { code, deviceId: 'device00003' }, NOW + 12 * 60e3).changed, false);
});

test('licence API: rejects bad bodies, survives garbage, answers unknown codes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffp-'));
  process.env.LICENCE_FILE = path.join(dir, 'l.json');
  delete require.cache[require.resolve('../server/store.js')];
  delete require.cache[require.resolve('../server/handlers.js')];
  const h = require('../server/handlers.js');
  const call = (fn, method, body, headers) => new Promise((resolve) => {
    const res = { headers: {}, statusCode: 0, setHeader(k, v) { this.headers[k] = v; }, end(s) { resolve({ status: this.statusCode, body: s ? JSON.parse(s) : null, headers: this.headers }); } };
    fn({ method, body, headers: headers || {}, socket: { remoteAddress: '1.2.3.4' } }, res);
  });
  assert.equal((await call(h.licence, 'POST', '[1,2]')).status, 400);
  assert.equal((await call(h.licence, 'POST', 'x'.repeat(20000))).status, 400);
  assert.equal((await call(h.licence, 'POST', 'not json')).status, 400);
  // GET gives only the seller's contact for the landing page, nothing about shops
  const g = await call(h.licence, 'GET');
  assert.equal(g.status, 200);
  assert.deepEqual(Object.keys(g.body).sort(), ['ok', 'turnstile', 'vendor']);
  assert.deepEqual(Object.keys(g.body.vendor).sort(), ['name', 'phone']);
  assert.equal((await call(h.licence, 'PUT', '{}')).status, 405);
  const r = await call(h.licence, 'POST', JSON.stringify({ code: 'FFP-AAAA-AAAA' }));
  assert.equal(r.status, 200); assert.equal(r.body.status, 'invalid');
  assert.equal(r.headers['Access-Control-Allow-Origin'], '*');

  process.env.ADMIN_PASSWORD = 'right-password';
  const created = await call(h.admin, 'POST', { action: 'create', shopName: 'S', paidUntil: '2099-01-01' }, { 'x-admin-password': 'right-password' });
  assert.equal(created.status, 200);
  const ok = await call(h.licence, 'POST', { code: created.body.created, deviceId: 'abcdefgh1234' });
  assert.equal(ok.body.status, 'active');
  // a block made in the admin panel is seen by the next check (cache cleared on write)
  await call(h.admin, 'POST', { action: 'block', code: created.body.created }, { 'x-admin-password': 'right-password' });
  assert.equal((await call(h.licence, 'POST', { code: created.body.created })).body.status, 'blocked');
});

test('licence API: a code saved by another server instance is not reported invalid', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffp-'));
  process.env.LICENCE_FILE = path.join(dir, 'l.json');
  for (const m of ['../server/store.js', '../server/handlers.js']) delete require.cache[require.resolve(m)];
  const h = require('../server/handlers.js');
  const store = require('../server/store.js');
  const call = (body) => new Promise((resolve) => {
    const res = { setHeader() {}, end(s) { resolve(JSON.parse(s)); } };
    h.licence({ method: 'POST', body, headers: {} }, res);
  });
  assert.equal((await call({ code: 'FFP-AAAA-AAAA' })).status, 'invalid'); // fills this instance's cache
  // another instance creates, then blocks, a shop: this instance's cache does not know
  const made = await store.update((d) => core.admin(d, 'create', { shopName: 'Elsewhere', paidUntil: '2099-01-01' }));
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal((await call({ code: made.created })).status, 'active');
  await store.update((d) => core.admin(d, 'block', { code: made.created }));
  await new Promise((r) => setTimeout(r, 5100));
  assert.equal((await call({ code: made.created })).status, 'blocked');
  await store.update((d) => core.admin(d, 'unblock', { code: made.created }));
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal((await call({ code: made.created })).status, 'active'); // blocked answer re-checked
});

test('admin API: locks out after 10 wrong passwords from one address', async () => {
  process.env.ADMIN_PASSWORD = 'right-password';
  const h = require('../server/handlers.js');
  const call = (pw, ip) => new Promise((resolve) => {
    const res = { setHeader() {}, end(s) { resolve({ status: this.statusCode, body: JSON.parse(s) }); } };
    h.admin({ method: 'POST', body: { action: 'list' }, headers: { 'x-admin-password': pw, 'x-real-ip': ip } }, res);
  });
  for (let i = 0; i < 10; i++) assert.equal((await call('wrong', '9.9.9.9')).status, 401);
  assert.equal((await call('right-password', '9.9.9.9')).status, 429); // even the right one, until the wait is over
  assert.equal((await call('right-password', '8.8.8.8')).status, 200); // other addresses are not affected
});

test('admin API: a short or wrong 2-step key is refused, not used', async () => {
  const h = require('../server/handlers.js');
  process.env.ADMIN_PASSWORD = 'right-password';
  process.env.ADMIN_TOTP_SECRET = '234567';
  try {
    const r = await new Promise((resolve) => {
      const res = { setHeader() {}, end(s) { resolve({ status: this.statusCode, body: JSON.parse(s) }); } };
      h.admin({ method: 'POST', body: { action: 'list' }, headers: { 'x-admin-password': 'right-password', 'x-admin-code': '000000', 'x-real-ip': '7.7.7.7' } }, res);
    });
    assert.equal(r.status, 503);
    assert.equal(r.body.shops, undefined);
  } finally { delete process.env.ADMIN_TOTP_SECRET; }
});

test('contact form: a flood from many addresses is stopped and keeps the earlier enquiries', async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  process.env.SYNC_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'leads-'));
  const h = require('../server/handlers.js');
  const call = (i) => new Promise((resolve) => {
    const res = { setHeader() {}, end(s) { resolve({ status: this.statusCode, body: JSON.parse(s) }); } };
    h.contact({ method: 'POST', body: { name: 'Shop ' + i, phone: '9876543210' }, headers: { 'x-real-ip': '10.0.0.' + i } }, res);
  });
  for (let i = 0; i < 40; i++) assert.equal((await call(i)).status, 200);
  assert.equal((await call(41)).status, 429);
  const saved = (await require('../server/store.js').getFiles().read('sync/LEADS/list.json')).data.leads;
  assert.equal(saved.length, 40);
  assert.equal(saved[39].name, 'Shop 0');
});

test('cloud copy: only real months, and no file too large to read back', async () => {
  const sc = require('../server/sync-core.js'), store = require('../server/store.js');
  const now = Date.parse('2026-12-22T06:00:00Z');
  const push = (month) => sc.readPush({ months: [{ month, orders: [], expenses: [] }] }, now);
  assert.equal(push('2026-12').months.length, 1);
  assert.equal(push('2024-02').months.length, 1);
  ['9999-01', '2027-03', '0001-01'].forEach((m) => assert.throws(() => push(m), /Bad month/));
  await assert.rejects(store.localFiles(require('os').tmpdir()).write('sync/FFP-AAAA-AAAA/x.json', { a: 'x'.repeat(41 * 1024 * 1024) }), store.TooLarge);
});

test('backup check: keeps good records, drops broken ones, never imports a licence', () => {
  const DEFAULTS = { shopName: 'My Shop', taxRate: 5, taxEnabled: false, pin: '', pinHash: '' };
  const d = BackupCheck.clean({
    products: [
      { id: 'p1', name: 'Khaman', type: 'weight', per: 1000, price: 240, color: '#c9a227' },
      { id: 'p2', name: 'Bad colour', type: 'count', unit: 'piece', price: 10, color: 'red; background:url(https://x)' },
      { id: 'p3', name: '', price: 5 }, null, 'junk', { id: 'p1', name: 'duplicate', price: 1 },
      { id: 'p4', name: 'Odd', type: 'nonsense', unit: 'spaceship', price: -5, per: 7 }
    ],
    orders: [
      { id: 'o1', createdAt: NOW, items: [{ name: 'Khaman', type: 'weight', per: 1000, price: 240, qty: 250, amount: 60 }], total: 60, status: 'paid', payment: 'cash' },
      { id: 'o2', createdAt: 'yesterday', items: [] }, { id: 'o3', createdAt: NOW, items: 'none' }
    ],
    expenses: [{ id: 'e1', date: '2026-11-29', amount: 100 }, { id: 'e2', date: 'today', amount: 5 }],
    kv: [
      { key: 'settings', value: { shopName: 'Shop <b>', taxRate: 'lots', taxEnabled: true, pin: 'abcd', unknownKey: 1 } },
      { key: 'licence', value: { code: 'FFP-AAAA-BBBB', status: 'active', paidUntil: '2099-01-01', lastVerifiedAt: 4102444800000 } },
      { key: 'counter', value: { day: '2026-11-29', n: 12, total: 99 } },
      { key: 'evil', value: 1 }
    ]
  }, DEFAULTS);
  assert.deepEqual(d.products.map((p) => p.id), ['p1', 'p2', 'p4']);
  assert.equal(d.products[1].color, '#c9a227');
  assert.equal(d.products[2].type, 'count'); assert.equal(d.products[2].unit, 'piece'); assert.equal(d.products[2].price, 0);
  assert.deepEqual(d.orders.map((o) => o.id), ['o1']);
  assert.equal(d.orders[0].day.length, 10);
  assert.deepEqual(d.expenses.map((x) => x.id), ['e1']);
  const settings = d.kv.find((e) => e.key === 'settings').value;
  assert.deepEqual(settings, { shopName: 'Shop <b>', taxEnabled: true }); // wrong types and a non-numeric PIN dropped
  assert.equal(d.kv.some((e) => e.key === 'licence' || e.key === 'evil'), false);
  assert.equal(d.licenceCode, 'FFP-AAAA-BBBB');
  assert.ok(d.skipped >= 6);
  assert.doesNotThrow(() => BackupCheck.clean(null, DEFAULTS));
  assert.doesNotThrow(() => BackupCheck.clean({ products: 'x', orders: {}, kv: 'y' }, DEFAULTS));
});
