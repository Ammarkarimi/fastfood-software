/* Items and settings the same on all devices of a shop. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { inStep, edits } = require('../js/backup-check.js');
const sc = require('../server/sync-core.js');

const NOW = 1e6;
const item = (id, name, price, updatedAt, more) => Object.assign({ id, name, category: '', code: '', type: 'count', unit: 'piece', per: 1, price, active: true, image: '', stock: 0, updatedAt }, more);
const dev = (products, settings, e) => ({ products, settings: settings || {}, edits: edits(e) });
const go = (mine, lists, o) => inStep(mine, lists, Object.assign({ now: NOW }, o));
const rates = (r) => Object.fromEntries(r.products.map((p) => [p.name, p.price]));

test('the last change of each item counts, new items are added', () => {
  const r = go(dev([item('a', 'Khaman', 240, 10), item('b', 'Fafda', 400, 30)]), [dev([item('a', 'Khaman', 260, 20), item('b', 'Fafda', 380, 20), item('c', 'Lassi', 70, 5)])]);
  assert.deepEqual(rates(r), { Khaman: 260, Fafda: 400, Lassi: 70 });
  assert.equal(r.put.length, 2);
  assert.equal(r.covered, false); // Fafda is newer here: it still has to be sent
});

test('nothing to do and nothing to send when both are the same', () => {
  const a = dev([item('a', 'Khaman', 240, 10)], { kotCopies: 2 }, { set: { kotCopies: 5 }, gone: { x: 4 } });
  const r = go(a, [a]);
  assert.deepEqual([r.put.length, r.del.length, Object.keys(r.settings).length, r.covered], [0, 0, 0, true]);
});

test('a deleted item stays deleted, also under another id, unless it was changed later', () => {
  const gone = { gone: { a: 50, 'n:lassi': 50 } };
  const r = go(dev([item('a', 'Khaman', 240, 10), item('z', 'Lassi', 70, 10), item('k', 'Chai', 10, 10)]), [dev([item('k', 'Chai', 10, 10)], {}, gone)]);
  assert.deepEqual(rates(r), { Chai: 10 });
  assert.deepEqual(r.del.sort(), ['a', 'z']);
  assert.deepEqual(rates(go(dev([item('a', 'Khaman', 240, 60)]), [dev([], {}, gone)])), { Khaman: 240 });
  // an old list does not bring it back
  assert.deepEqual(rates(go(dev([], {}, gone), [dev([item('a', 'Khaman', 240, 10)])])), {});
});

test('the same name typed in on three devices is one item; two of a name in one list stay two', () => {
  const r = go(dev([item('a', 'Lassi', 70, 10)]), [dev([item('b', ' lassi', 80, 20)]), dev([item('c', 'Lassi', 60, 15), item('d', 'Vada', 20, 5)]), dev([item('e', 'Vada', 25, 6)])]);
  assert.deepEqual(r.products.map((p) => [p.id, p.price]), [['a', 80], ['d', 25]]);
  assert.equal(go(dev([]), [dev([item('a', 'Roll', 40, 5), item('b', 'Roll', 60, 5)])]).products.length, 2);
});

test('settings: the last change counts; device settings are never taken', () => {
  const r = go(dev([], { kotShopNames: true, kotCopies: 2, printerName: '', paperWidth: '80' }, { set: { kotCopies: 90 } }),
    [dev([], { kotShopNames: false, kotCopies: 1, printerName: 'EPSON', paperWidth: '58' }, { set: { kotShopNames: 80, kotCopies: 40, printerName: 99, paperWidth: 99 } })]);
  assert.deepEqual(r.settings, { kotShopNames: false });
  assert.deepEqual(r.edits.set, { kotCopies: 90, kotShopNames: 80 });
});

test('first time: the billing device keeps its rates and settings, and still gets items it does not have', () => {
  const r = go(dev([item('a', 'Khaman', 240, 10)], { kotCopies: 2 }), [dev([item('a', 'Khaman', 999, 20), item('b', 'Lassi', 70, 5)], { kotCopies: 3 }, { set: { kotCopies: 50 } })], { join: true, keep: true });
  assert.deepEqual(rates(r), { Khaman: 240, Lassi: 70 });
  assert.deepEqual(r.settings, {});
  assert.equal(r.products[0].updatedAt, NOW); // so the other device takes it over
  assert.equal(r.edits.set.kotCopies, NOW);
});

test('a sample menu of a new device never reaches the shop', () => {
  const fresh = dev([item('s1', 'Khaman', 1, 1), item('s2', 'Sample', 1, 1)]);
  for (const keep of [false, true]) assert.deepEqual(rates(go(fresh, [dev([item('a', 'Khaman', 240, 10)])], { join: true, keep })), { Khaman: 240 });
  assert.equal(go(fresh, [], { join: true, keep: true }).products.length, 2); // the first device of a shop
});

test('stock comes from where it last changed, not with a new rate', () => {
  const pc = item('a', 'Khaman', 240, 10, { trackStock: true, stock: 3, stockAt: 90 }), lap = item('a', 'Khaman', 260, 95, { trackStock: true, stock: 8, stockAt: 20 });
  for (const [m, l] of [[pc, lap], [lap, pc]]) {
    const p = go(dev([m]), [dev([l])]).products[0];
    assert.deepEqual([p.price, p.stock, p.stockAt], [260, 3, 90]);
  }
});

test('a clock that is ahead cannot win for ever', () => {
  const r = go(dev([item('a', 'Khaman', 240, 10)]), [dev([item('a', 'Khaman', 260, NOW * 9)])]);
  assert.equal(r.products[0].updatedAt, NOW);
});

test('server: change times are checked; the mark changes with another device only', () => {
  const e = sc.cleanEdits({ set: { kotCopies: 5, bad: 'x' }, gone: { a: 9e15 }, made: 7, other: 1 }, 100);
  assert.deepEqual(e, { set: { kotCopies: 5 }, gone: { a: 100 }, made: 7 });
  const shop = { sync: { devices: { A: { catalogAt: '1' }, B: { catalogAt: '2' } } } }, m = sc.catalogMark(shop, 'A');
  shop.sync.devices.A.catalogAt = '3';
  assert.equal(sc.catalogMark(shop, 'A'), m);
  shop.sync.devices.B.catalogAt = '4';
  assert.notEqual(sc.catalogMark(shop, 'A'), m);
  assert.equal(sc.catalogMark({}, 'A'), '');
});
