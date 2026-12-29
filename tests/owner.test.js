/* Owner dashboard: owners in the admin panel, shop data sent to the server, owner login and item changes. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffp-owner-'));
process.env.LICENCE_FILE = path.join(dir, 'licences.json');
process.env.SYNC_DIR = dir;
process.env.ADMIN_PASSWORD = 'test-admin-pw';
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;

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
    if (p === '/api/owner') return api.owner(req, res);
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, r));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function post(p, body, headers, raw) {
  const r = await fetch(base + p, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}), body: raw || JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
const admin = (action, payload) => post('/api/admin', Object.assign({ action }, payload), { 'X-Admin-Password': 'test-admin-pw' });
const today = () => core.todayIn(core.TZ);

function order(id, total, extra) {
  return Object.assign({ id, billNo: 1, createdAt: Date.now(), day: today(), items: [{ name: 'Khaman', qty: 500, amount: total }], total, payment: 'cash', status: 'paid' }, extra || {});
}

test('passwords and sessions', () => {
  const o = { id: 'own_1', sv: 1, pw: core.hashPassword('secret12') };
  assert.ok(core.passwordMatches(o, 'secret12'));
  assert.ok(!core.passwordMatches(o, 'secret13'));
  const data = { owners: { own_1: o } };
  const t = sc.signSession(o);
  assert.equal(sc.readSession(data, t).id, 'own_1');
  assert.equal(sc.readSession(data, t.slice(0, -2) + 'xx'), null);
  o.sv = 2; // password changed: old logins end
  assert.equal(sc.readSession(data, t), null);
  assert.equal(core.normPhone('+91 98765-43210'), '9876543210');
});

test('owner changes: matching by id or name, new and deleted items', () => {
  const list = [{ id: 'a', name: 'Khaman', price: 240, stock: 5 }, { id: 'b', name: 'Samosa', price: 15 }];
  sc.applyChange(list, sc.cleanChange({ id: 'x', name: 'khaman', fields: { price: 260 } }));
  assert.equal(list[0].price, 260);
  assert.equal(list[0].stock, 5, 'fields not sent stay as they are');
  sc.applyChange(list, sc.cleanChange({ id: 'b', name: 'Samosa', delete: true }));
  assert.equal(list.length, 1);
  sc.applyChange(list, Object.assign({ at: new Date().toISOString() }, sc.cleanChange({ id: 'n1', name: 'Dhokla', isNew: true, fields: { name: 'Dhokla', type: 'weight', per: 1000, price: 200 } })));
  assert.equal(list[1].name, 'Dhokla');
  assert.throws(() => sc.cleanChange({ id: 'a', fields: { image: 'javascript:alert(1)' } }));
  assert.throws(() => sc.cleanChange({ id: 'a', fields: { type: 'liquid' } }));
  assert.throws(() => sc.cleanChange({ id: 'a', isNew: true, fields: { name: 'X' } }));
});

test('admin owners, shop sync and owner dashboard', async () => {
  const a = (await admin('create', { shopName: 'Sarvoday Khaman', phone: '9000000001', paidUntil: '2099-12-31' })).body.created;
  const b = (await admin('create', { shopName: 'Gathiyarath', phone: '9000000002', paidUntil: '2099-12-31' })).body.created;
  const c = (await admin('create', { shopName: 'Other Owner Shop', paidUntil: '2099-12-31' })).body.created;

  // owners
  let r = await admin('owner-save', { name: 'Ramesh Patel', phone: '98765 43210', password: 'short', shops: [a, b], dashboard: true });
  assert.equal(r.status, 400, 'short password refused');
  r = await admin('owner-save', { name: 'Ramesh Patel', phone: '98765 43210', password: 'khaman123', shops: [a, b], dashboard: false });
  assert.equal(r.status, 200);
  const ownerId = r.body.createdOwner;
  assert.equal(r.body.owners[0].pw, undefined, 'password hash never sent to the admin page');
  assert.equal(r.body.shops.find((s) => s.code === a).ownerName, 'Ramesh Patel');
  r = await admin('owner-save', { name: 'Other', phone: '9123456789', password: 'other1234', shops: [b], dashboard: true });
  assert.equal(r.status, 400, 'a shop belongs to one owner');
  r = await admin('owner-save', { name: 'Other', phone: '9876543210', password: 'other1234', shops: [c], dashboard: true });
  assert.equal(r.status, 400, 'mobile numbers are unique');

  // shop device registers with the licence check; no sync while the dashboard is off
  const dev = 'dev' + 'a'.repeat(20);
  r = await post('/api/licence', { code: a, deviceId: dev, platform: 'browser' });
  assert.equal(r.body.sync, undefined);
  r = await post('/api/owner', { action: 'login', phone: '9876543210', password: 'khaman123' });
  assert.equal(r.status, 403, 'dashboard off: no login');

  r = await admin('owner-save', { id: ownerId, name: 'Ramesh Patel', phone: '9876543210', shops: [a, b], dashboard: true });
  assert.equal(r.status, 200, 'edit without a new password');
  r = await post('/api/licence', { code: a, deviceId: dev, platform: 'browser' });
  assert.equal(r.body.sync, true);
  assert.equal(r.body.ownerRev, 0);
  assert.equal(r.body.syncMinutes, 60);

  // unknown device or code
  r = await post('/api/sync', { code: a, deviceId: 'unknown' + 'b'.repeat(10) });
  assert.equal(r.status, 403);
  r = await post('/api/sync', { code: c, deviceId: dev });
  assert.equal(r.status, 403);

  // first push, gzip body like the app sends
  const lastMonth = core.addMonths(today(), -1).slice(0, 7);
  const body = {
    code: a, deviceId: dev,
    live: { date: today(), orders: [order('o1', 120), order('o2', 80, { status: 'due', payment: 'due' }), order('o3', 50, { status: 'cancelled' })], expenses: [{ id: 'e1', date: today(), amount: 300, category: 'Oil & ghee' }] },
    catalog: { products: [{ id: 'p1', name: 'Khaman', type: 'weight', per: 1000, price: 240, stock: 7000 }], settings: { shopName: 'Sarvoday Khaman', currency: '₹', pinHash: 'secret' } }
  };
  r = await post('/api/sync', null, { 'Content-Type': 'application/octet-stream' }, zlib.gzipSync(JSON.stringify(body)));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.sync, true);
  r = await post('/api/sync', { code: a, deviceId: dev, ownerRev: 0, months: [{ month: lastMonth, orders: [order('m1', 1000, { createdAt: Date.parse(lastMonth + '-10T06:00:00Z'), day: lastMonth + '-10' })], expenses: [] }] });
  assert.equal(r.status, 200);

  // owner login
  r = await post('/api/owner', { action: 'login', phone: '9876543210', password: 'wrong-one' });
  assert.equal(r.status, 401);
  r = await post('/api/owner', { action: 'login', phone: '+91 98765 43210', password: 'khaman123' });
  assert.equal(r.status, 200);
  const auth = { Authorization: 'Bearer ' + r.body.token };
  r = await post('/api/owner', { action: 'overview' }, { Authorization: 'Bearer nonsense.token' });
  assert.equal(r.status, 401);

  r = await post('/api/owner', { action: 'overview' }, auth);
  assert.equal(r.status, 200);
  assert.equal(r.body.shops.length, 2);
  const sa = r.body.shops.find((s) => s.code === a);
  assert.equal(sa.today.sales, 200, 'credit bills count as sales, cancelled ones do not');
  assert.equal(sa.today.bills, 2);
  assert.equal(sa.today.pay.due, 80);
  assert.equal(sa.today.pay.cash, 120);
  assert.equal(sa.today.cancelled, 1);
  assert.equal(sa.today.expenses, 300);
  assert.ok(sa.today.updatedAt);
  assert.equal(r.body.shops.find((s) => s.code === b).today.bills, 0);

  // another owner's shop is not reachable
  r = await post('/api/owner', { action: 'month', code: c, month: today().slice(0, 7) }, auth);
  assert.equal(r.status, 404);

  r = await post('/api/owner', { action: 'month', code: a, month: today().slice(0, 7) }, auth);
  assert.equal(r.body.orders.length, 3);
  assert.equal(r.body.expenses.length, 1);
  r = await post('/api/owner', { action: 'month', code: a, month: lastMonth }, auth);
  assert.equal(r.body.orders.length, 1);
  assert.equal(r.body.orders[0].total, 1000);

  r = await post('/api/owner', { action: 'catalog', code: a }, auth);
  assert.equal(r.body.products[0].price, 240);
  assert.equal(r.body.settings.pinHash, undefined, 'PIN never leaves the shop');

  // owner changes a rate; the shop gets it with its next push
  r = await post('/api/owner', { action: 'items', code: a, changes: [{ id: 'p1', name: 'Khaman', fields: { price: 260 } }] }, auth);
  assert.equal(r.status, 200);
  assert.equal(r.body.rev, 1);
  r = await post('/api/owner', { action: 'catalog', code: a }, auth);
  assert.equal(r.body.products[0].price, 260, 'owner sees the change before the shop applies it');
  assert.equal(r.body.pending, 1);
  r = await post('/api/licence', { code: a, deviceId: dev, platform: 'browser' });
  assert.equal(r.body.ownerRev, 1);
  r = await post('/api/sync', { code: a, deviceId: dev, ownerRev: 0 });
  assert.equal(r.body.changes.length, 1);
  assert.equal(r.body.changes[0].fields.price, 260);
  r = await post('/api/sync', { code: a, deviceId: dev, ownerRev: 1 });
  assert.equal(r.body.changes.length, 0);

  // a device the licence server has not recorded yet (new devices are recorded at most every 10 minutes per shop)
  r = await post('/api/sync', { code: a, deviceId: 'dev' + 'c'.repeat(20), live: { date: today(), orders: [order('t1', 40)], expenses: [] } });
  assert.equal(r.status, 403);

  // password change by the vendor ends the owner's sessions; turning the dashboard off stops sync
  await admin('owner-save', { id: ownerId, name: 'Ramesh Patel', phone: '9876543210', password: 'newpass123', shops: [a, b], dashboard: true });
  r = await post('/api/owner', { action: 'overview' }, auth);
  assert.equal(r.status, 401);
  await admin('owner-save', { id: ownerId, name: 'Ramesh Patel', phone: '9876543210', shops: [a, b], dashboard: false });
  r = await post('/api/sync', { code: a, deviceId: dev, ownerRev: 1 });
  assert.equal(r.body.sync, false);

  // sync interval setting
  r = await admin('settings', { name: 'Vendor', phone: '1', syncMinutes: 15 });
  assert.equal(r.body.settings.syncMinutes, 15);
  r = await admin('settings', { name: 'Vendor', phone: '1', syncMinutes: 7 });
  assert.equal(r.status, 400);

  // deleting a shop removes it from its owner
  await admin('delete', { code: b });
  r = await admin('list', {});
  assert.deepEqual(r.body.owners[0].shops, [a]);
});

test('two devices of one shop add up; the newer copy of a bill wins', () => {
  const t = '2026-12-09';
  const d1 = { date: t, pushedAt: '2026-12-09T05:00:00Z', orders: [order('a', 100), order('b', 50)], expenses: [] };
  const d2 = { date: t, pushedAt: '2026-12-09T06:00:00Z', orders: [order('c', 30), order('b', 50, { status: 'cancelled' })], expenses: [{ id: 'e', date: t, amount: 20 }] };
  const old = { date: '2026-12-08', pushedAt: '2026-12-08T09:00:00Z', orders: [order('z', 999)], expenses: [] };
  const sum = sc.todaySummary([d1, d2, old], t);
  assert.equal(sum.sales, 130);
  assert.equal(sum.bills, 2);
  assert.equal(sum.cancelled, 1);
  assert.equal(sum.expenses, 20);
  assert.equal(sum.updatedAt, '2026-12-09T06:00:00Z');
});

test('bad pushes are refused', () => {
  assert.throws(() => sc.readPush({ live: { date: 'yesterday', orders: [] } }), /Bad live/);
  assert.throws(() => sc.readPush({ live: { date: today(), orders: [{ id: '<x>', createdAt: 1, items: [] }] } }), /Bad bills/);
  assert.throws(() => sc.readPush({ months: [{ month: '2026-13', orders: [] }] }), /Bad month/);
  assert.throws(() => sc.readPush({ months: [1, 2, 3, 4] }), /at most 3/);
  const ok = sc.readPush({ catalog: { products: [{ id: 'p', name: 'X' }], settings: { shopName: 'S', pinHash: 'h', printerName: 'P' } } });
  assert.deepEqual(ok.catalog.settings, { shopName: 'S' });
});

test("the owner's Refresh: the shop's computer is asked, and the answer is recognised", async () => {
  const code = (await admin('create', { shopName: 'Ask Shop', paidUntil: '2099-12-31' })).body.created;
  const none = (await admin('create', { shopName: 'Never Used', paidUntil: '2099-12-31' })).body.created;
  await admin('owner-save', { name: 'Asker', phone: '9700000001', password: 'khaman123', shops: [code, none], dashboard: true });
  const pc = 'devpc' + 'a'.repeat(15), laptop = 'devlap' + 'b'.repeat(15);
  for (const deviceId of [pc, laptop]) assert.equal((await post('/api/licence', { code, deviceId, platform: 'browser' })).status, 200);
  const live = (deviceId, orders, x) => post('/api/sync', { code, deviceId, live: Object.assign({ date: today(), orders, expenses: [] }, x) });
  const look = async () => (await post('/api/sync', { code, deviceId: pc, look: true })).body.ask;
  await live(pc, [order('a1', 100)], { made: Date.now(), asked: 0 });
  await live(laptop, [order('a1', 100)], { made: 0, asked: 0 });
  assert.equal(await look(), 0, 'nothing asked yet');

  const token = (await post('/api/owner', { action: 'login', phone: '9700000001', password: 'khaman123' })).body.token;
  const own = (b) => post('/api/owner', b, { Authorization: 'Bearer ' + token });
  assert.equal((await post('/api/owner', { action: 'ask' })).status, 401);
  const ask = (await own({ action: 'ask' })).body;
  assert.deepEqual(ask.shops, [code], 'a shop that never sent anything is not waited for');
  assert.equal(await look(), ask.at);
  const done = async () => (await own({ action: 'asked', at: ask.at, shops: ask.shops })).body.answered;
  assert.deepEqual(await done(), []);
  await live(laptop, [order('a1', 100)], { made: 0, asked: ask.at });
  assert.deepEqual(await done(), [], 'a laptop that only looks does not count for the billing computer');
  await live(pc, [order('a1', 100), order('a2', 50)], { made: Date.now(), asked: ask.at });
  assert.deepEqual(await done(), [code]);
  assert.equal((await own({ action: 'overview' })).body.shops.find((s) => s.code === code).today.sales, 150);

  // light goes: billing moves to the laptop ("This is the billing device"); the computer is not waited for
  const as = (deviceId, more) => post('/api/sync', Object.assign({ code, deviceId }, more));
  const on = (await as(laptop, { main: true })).body.main;
  assert.equal(on.me, true);
  assert.deepEqual((await as(pc, { look: true })).body.main, { me: false, at: on.at });
  const ask2 = (await own({ action: 'ask' })).body;
  const done2 = async () => (await own({ action: 'asked', at: ask2.at, shops: [code] })).body.answered;
  assert.deepEqual((await as(laptop, { look: true })).body, { ok: true, ask: ask2.at, main: { me: true, at: on.at }, items: '' }, 'a Refresh keeps the choice');
  assert.deepEqual(await done2(), []);
  await live(laptop, [order('a3', 70)], { made: Date.now(), asked: ask2.at });
  assert.deepEqual(await done2(), [code]);
  // the computer is back and makes a bill: it counts too, although nobody turned it on there
  await live(pc, [order('a1', 100), order('a2', 50), order('a4', 10)], { made: on.at + 1000, asked: ask.at });
  assert.deepEqual(await done2(), []);
  // turned off on the laptop; only the device itself can do that
  await as(pc, { main: false });
  assert.equal((await as(laptop, { look: true })).body.main.me, true);
  await as(laptop, { main: false });
  assert.equal((await as(laptop, { look: true })).body.main, null);

  // a future time from a wrong clock is not kept; other values are ignored
  const now = Date.now(), p = sc.readPush({ live: { date: today(), asked: now + 864e5, made: 'x', orders: [], expenses: [] } }, now).live;
  assert.equal(p.asked, now);
  assert.equal(p.made, undefined);
  assert.equal((await post('/api/sync', { code, deviceId: 'unknown' + 'c'.repeat(12), look: true })).status, 403);
});
