const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const core = require('../server/licence-core.js');
const { fileStore, update, Conflict } = require('../server/store.js');

// 29 Nov 2026, 10:00 India time
const NOW = Date.parse('2026-11-29T04:30:00Z');

function withShop(fields) {
  const data = core.emptyData();
  const r = core.admin(data, 'create', Object.assign({ shopName: 'Jay Ambe Khaman', phone: '9876543210', paidUntil: '2026-12-31' }, fields), NOW);
  return { data, code: r.result.created };
}

test('dates', () => {
  assert.equal(core.todayIn('Asia/Kolkata', NOW), '2026-11-29');
  assert.equal(core.addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(core.addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(core.addMonths('2026-11-29', 12), '2027-11-29');
  assert.equal(core.daysBetween('2026-11-29', '2026-12-31'), 32);
  assert.ok(core.isDate('2026-02-28'));
  assert.ok(!core.isDate('2026-02-30'));
  assert.ok(!core.isDate('29-11-2026'));
});

test('licence codes', () => {
  const code = core.newCode({});
  assert.match(code, /^FFP-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(core.normCode(code.toLowerCase().replace(/-/g, ' ')), code);
  assert.equal(core.normCode(code.replace(/-/g, '').slice(3)), code);
  assert.equal(core.normCode('FFP-123'), '');
});

test('check: active, expired, blocked, unknown', () => {
  const { data, code } = withShop();
  let r = core.check(data, { code, deviceId: 'device0001', platform: 'web' }, NOW).result;
  assert.equal(r.status, 'active');
  assert.equal(r.shopName, 'Jay Ambe Khaman');
  assert.equal(r.daysLeft, 32);

  r = core.check(data, { code }, Date.parse('2027-01-01T04:30:00Z')).result;
  assert.equal(r.status, 'expired');

  core.admin(data, 'block', { code }, NOW);
  assert.equal(core.check(data, { code }, NOW).result.status, 'blocked');
  core.admin(data, 'unblock', { code }, NOW);
  assert.equal(core.check(data, { code }, NOW).result.status, 'active');

  assert.equal(core.check(data, { code: 'FFP-AAAA-AAAA' }, NOW).result.status, 'invalid');
  assert.equal(core.check(data, {}, NOW).result.status, 'invalid');
});

test('paid until the last day, inclusive', () => {
  const { data, code } = withShop({ paidUntil: '2026-11-29' });
  assert.equal(core.check(data, { code }, NOW).result.status, 'active');
  assert.equal(core.check(data, { code }, NOW).result.daysLeft, 0);
});

test('check records the device once per day', () => {
  const { data, code } = withShop();
  assert.equal(core.check(data, { code, deviceId: 'device0001' }, NOW).changed, true);
  assert.equal(core.check(data, { code, deviceId: 'device0001' }, NOW + 3600e3).changed, false);
  assert.equal(core.check(data, { code, deviceId: 'device0002' }, NOW + 3600e3).changed, true);
  assert.equal(core.check(data, { code, deviceId: 'device0001' }, NOW + 86400e3).changed, true);
  const list = core.admin(data, 'list', {}, NOW).result;
  assert.equal(list.shops[0].deviceCount, 2);
});

test('extend renews from today when expired, from the end date when still active', () => {
  const { data, code } = withShop({ paidUntil: '2026-12-31' });
  core.admin(data, 'extend', { code, months: 1 }, NOW);
  assert.equal(data.shops[code].paidUntil, '2027-01-31');

  core.admin(data, 'update', { code, paidUntil: '2026-10-15' }, NOW);
  core.admin(data, 'extend', { code, months: 3 }, NOW);
  assert.equal(data.shops[code].paidUntil, '2027-02-28');
});

test('admin input validation', () => {
  const data = core.emptyData();
  assert.throws(() => core.admin(data, 'create', { shopName: '', paidUntil: '2026-12-31' }, NOW), core.InputError);
  assert.throws(() => core.admin(data, 'create', { shopName: 'A', paidUntil: 'soon' }, NOW), core.InputError);
  assert.throws(() => core.admin(data, 'block', { code: 'FFP-AAAA-AAAA' }, NOW), core.InputError);
  assert.throws(() => core.admin(data, 'extend', { code: 'x', months: 2 }, NOW), core.InputError);
  assert.throws(() => core.admin(data, 'nope', {}, NOW), core.InputError);
});

test('delete and vendor settings', () => {
  const { data, code } = withShop();
  core.admin(data, 'settings', { name: 'Ammar Software', phone: '9000000000' }, NOW);
  assert.deepEqual(core.check(data, { code }, NOW).result.vendor, { name: 'Ammar Software', phone: '9000000000' });
  core.admin(data, 'delete', { code }, NOW);
  assert.equal(core.check(data, { code }, NOW).result.status, 'invalid');
});

test('store: conditional writes and retry on conflict', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffp-'));
  const store = fileStore(path.join(dir, 'licences.json'));
  const r = await update((d) => core.admin(d, 'create', { shopName: 'A', paidUntil: '2026-12-31' }, NOW), store);
  assert.equal(r.shops.length, 1);

  // a stale write is refused
  const a = await store.read();
  const b = await store.read();
  a.data.settings.vendor.name = 'changed';
  await store.write(a.data, a.etag);
  await assert.rejects(store.write(b.data, b.etag), Conflict);

  // update() retries: simulate another save happening between read and write once
  let first = true;
  const racing = {
    read: () => store.read(),
    async write(data, etag) {
      if (first) { first = false; const cur = await store.read(); cur.data.settings.vendor.name = 'other'; await store.write(cur.data, cur.etag); }
      return store.write(data, etag);
    }
  };
  await update((d) => core.admin(d, 'create', { shopName: 'B', paidUntil: '2026-12-31' }, NOW), racing);
  const final = (await store.read()).data;
  assert.equal(Object.keys(final.shops).length, 2);
  assert.equal(final.settings.vendor.name, 'other');
});
