/* Advance orders: checks on what a shop sends, joining devices, the owner's figures, and the backup check. */
const test = require('node:test');
const assert = require('node:assert/strict');
const sc = require('../server/sync-core.js');
const BackupCheck = require('../js/backup-check.js');

const now = Date.parse('2026-12-24T06:00:00Z'), H = 3600e3;
const item = { productId: 'p1', name: 'Samosa', type: 'count', per: 1, unit: 'piece', price: 15, qty: 2, amount: 30 };
const adv = (o) => Object.assign({ id: 'a1', createdAt: now, updatedAt: now, dueAt: now + 30 * H, status: 'open', items: [item], total: 30, advance: 10,
  pays: [{ amount: 10, by: 'cash', at: now, day: '2026-12-24' }], customerName: 'R', seen: [] }, o);

test('a live file carries the advance orders; bad ones are refused', () => {
  const live = (list) => ({ live: { date: '2026-12-24', orders: [], expenses: [], advance: list } });
  assert.equal(sc.readPush(live([adv()]), now).live.advance.length, 1);
  assert.equal('advance' in sc.readPush({ live: { date: '2026-12-24' } }, now).live, false);
  for (const bad of [{ dueAt: 'x' }, { status: 'gone' }, { items: 'x' }, { id: '../x' }, { items: [null] }, { pays: [3] }]) assert.throws(() => sc.readPush(live([adv(bad)]), now), sc.SyncError);
  assert.throws(() => sc.readPush(live(Array.from({ length: 2001 }, (_, i) => adv({ id: 'a' + i }))), now), /Too many/);
});

test('devices are joined: the newest copy of an order counts, the open ones go to the owner', () => {
  const lives = [{ advance: [adv(), adv({ id: 'a2', dueAt: now + H })] }, null, { advance: [adv({ status: 'delivered', updatedAt: now + 5 })] }, { orders: [] }];
  assert.deepEqual(sc.mergeAdvance(lives).map((e) => [e.id, e.status]), [['a2', 'open'], ['a1', 'delivered']]);
  assert.deepEqual(sc.openAdvance(lives, now).map((e) => e.id), ['a2']);
  assert.equal(sc.openAdvance([{ advance: [adv({ dueAt: now - 8 * 864e5 })] }], now).length, 0);
});

test("today's figures: the advance on a bill is not counted as today's cash", () => {
  const bill = { id: 'b1', createdAt: now, items: [item], total: 50, advance: 20, payment: 'cash', status: 'paid' };
  const t = sc.todaySummary([{ date: '2026-12-24', orders: [bill], expenses: [], advance: [adv()] }], '2026-12-24');
  assert.equal(t.sales, 50); assert.equal(t.pay.cash, 30); assert.equal(t.pay.advance, 20); assert.equal(t.advanceTaken, 10);
});

test('backup check keeps good advance orders and works the advance out again', () => {
  const list = BackupCheck.advances([adv({ advance: 999, note: 5 }), adv({ id: '', x: 1 }), adv({ items: [] }), null]);
  assert.equal(list.length, 1); assert.equal(list[0].advance, 10); assert.equal(list[0].dueAt, now + 30 * H);
  const o = BackupCheck.order({ id: 'b1', createdAt: now, items: [item], total: 30, payment: 'cash', status: 'paid', advance: 10, advanceBy: 'upi', advanceId: 'a1' });
  assert.deepEqual([o.advance, o.advanceBy, o.advanceId], [10, 'upi', 'a1']);
});
