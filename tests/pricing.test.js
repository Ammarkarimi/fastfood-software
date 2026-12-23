const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../js/pricing.js');

const khaman = { type: 'weight', price: 240, per: 1000 };        // ₹240 per kg
const sevKhamani = { type: 'weight', price: 30, per: 100 };      // ₹30 per 100 g
const samosa = { type: 'count', price: 15, unit: 'piece' };      // ₹15 per piece
const chaas = { type: 'volume', price: 60, per: 1000 };          // ₹60 per litre

test('price for any weight, from a per-kg price', () => {
  assert.equal(P.amountFor(khaman, 1000), 240);
  assert.equal(P.amountFor(khaman, 250), 60);
  assert.equal(P.amountFor(khaman, 100), 24);
  assert.equal(P.amountFor(khaman, 50), 12);
  assert.equal(P.amountFor(khaman, 1500), 360);
  assert.equal(P.amountFor(khaman, 333), 79.92);
});

test('price for any weight, from a per-100 g price', () => {
  assert.equal(P.amountFor(sevKhamani, 100), 30);
  assert.equal(P.amountFor(sevKhamani, 250), 75);
  assert.equal(P.amountFor(sevKhamani, 1000), 300);
  assert.equal(P.amountFor(sevKhamani, 50), 15);
});

test('packets: 3 fafda of 100 g each', () => {
  const fafda = { type: 'weight', price: 400, per: 1000, qty: 100, amount: 40 };
  assert.equal(P.packsOf(fafda), 1);
  assert.equal(P.lineQty(fafda), '100 g');
  P.setPacks(fafda, 3);
  assert.equal(fafda.packs, 3);
  assert.equal(fafda.qty, 300);
  assert.equal(fafda.amount, 120);
  assert.equal(P.lineQty(fafda), '100 g x 3');
  P.setPacks(fafda, 2);
  assert.deepEqual([fafda.qty, fafda.amount, P.lineQty(fafda)], [200, 80, '100 g x 2']);
  P.setPacks(fafda, 0); // never below one packet
  assert.deepEqual([fafda.packs, fafda.qty, fafda.amount], [1, 100, 40]);

  // sold by amount: Rs 20 of khaman per packet, 4 packets
  const k = { type: 'weight', price: 240, per: 1000, qty: P.qtyForAmount(khaman, 20), amount: 20, byAmount: true };
  P.setPacks(k, 4);
  assert.equal(k.amount, 80);
  assert.equal(P.lineQty(k), '83 g x 4');

  // a kilo and a half per packet, and piece items have no packets
  const big = { type: 'weight', price: 240, per: 1000, qty: 3000, amount: 720, packs: 2 };
  assert.equal(P.lineQty(big), '1.5 kg x 2');
  assert.equal(P.packsOf({ type: 'count', qty: 3, packs: 5 }), 1);
  assert.equal(P.lineQty({ type: 'count', qty: 3, unit: 'piece', packs: 5 }), '3 pieces');
  assert.equal(P.packsOf({ type: 'weight', packs: 'x' }), 1);
});

test('per piece and per litre', () => {
  assert.equal(P.amountFor(samosa, 1), 15);
  assert.equal(P.amountFor(samosa, 6), 90);
  assert.equal(P.amountFor(chaas, 250), 15);
  assert.equal(P.amountFor(chaas, 2000), 120);
});

test('quantity for an amount of money', () => {
  assert.equal(P.qtyForAmount(khaman, 60), 250);
  assert.equal(P.qtyForAmount(khaman, 50), 208.33);
  assert.equal(P.amountFor(khaman, P.qtyForAmount(khaman, 50)), 50);
  assert.equal(P.qtyForAmount(sevKhamani, 15), 50);
  assert.equal(P.qtyForAmount(samosa, 45), 3);
  assert.equal(P.qtyForAmount({ type: 'weight', price: 0, per: 1000 }, 50), 0);
});

test('formats quantities for people', () => {
  assert.equal(P.formatQty('weight', 250), '250 g');
  assert.equal(P.formatQty('weight', 208.33), '208 g');
  assert.equal(P.formatQty('weight', 1000), '1 kg');
  assert.equal(P.formatQty('weight', 1250), '1.25 kg');
  assert.equal(P.formatQty('volume', 500), '500 ml');
  assert.equal(P.formatQty('volume', 1500), '1.5 L');
  assert.equal(P.formatQty('count', 1, 'piece'), '1 piece');
  assert.equal(P.formatQty('count', 3, 'piece'), '3 pieces');
  assert.equal(P.formatQty('count', 2, 'plate'), '2 plates');
  assert.equal(P.formatQty('count', 2, 'dozen'), '2 dozen');
});

test('per labels', () => {
  assert.equal(P.perLabel(khaman), 'kg');
  assert.equal(P.perLabel(sevKhamani), '100 g');
  assert.equal(P.perLabel(samosa), 'piece');
  assert.equal(P.perLabel(chaas), 'L');
  assert.equal(P.perLabel({ type: 'volume', per: 250 }), '250 ml');
});

test('totals: discount, tax and round-off', () => {
  const items = [{ amount: 60 }, { amount: 45 }, { amount: 12.5 }];
  assert.deepEqual(P.calcTotals(items, {}), {
    subtotal: 117.5, discount: 0, taxable: 117.5, tax: 0, roundOff: 0, total: 117.5
  });

  // 10% discount, round to nearest rupee
  let t = P.calcTotals(items, { discountType: 'percent', discountValue: 10, rounding: 1 });
  assert.equal(t.discount, 11.75);
  assert.equal(t.total, 106);
  assert.equal(t.roundOff, 0.25);

  // flat discount can never exceed the bill
  t = P.calcTotals(items, { discountType: 'flat', discountValue: 500 });
  assert.equal(t.discount, 117.5);
  assert.equal(t.total, 0);

  // 5% GST added on top
  t = P.calcTotals([{ amount: 200 }], { taxEnabled: true, taxRate: 5 });
  assert.equal(t.tax, 10);
  assert.equal(t.total, 210);

  // 5% GST included in prices
  t = P.calcTotals([{ amount: 210 }], { taxEnabled: true, taxRate: 5, taxInclusive: true });
  assert.equal(t.taxable, 200);
  assert.equal(t.tax, 10);
  assert.equal(t.total, 210);

  // tax rate ignored when tax is switched off
  t = P.calcTotals([{ amount: 200 }], { taxEnabled: false, taxRate: 5 });
  assert.equal(t.total, 200);
});

test('cash suggestions', () => {
  assert.deepEqual(P.cashSuggestions(0), []);
  assert.deepEqual(P.cashSuggestions(86), [86, 90, 100, 200, 500, 2000]);
  assert.deepEqual(P.cashSuggestions(100), [100, 200, 500, 2000]);
});

test('round2 avoids floating point drift', () => {
  assert.equal(P.round2(0.1 + 0.2), 0.3);
  assert.equal(P.round2(1.005), 1.01);
  assert.equal(P.round2(-1.005), -1.01);
});

test('count item with rate 0 has no fixed price, so billing asks for it', () => {
  assert.equal(P.asksPrice({ type: 'count', price: 0 }), true);
  assert.equal(P.asksPrice({ type: 'count', price: 20 }), false);
  assert.equal(P.asksPrice({ type: 'weight', per: 1000, price: 0 }), false);
});
