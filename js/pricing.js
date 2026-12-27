/*
 * Pricing engine: pure functions, no DOM.
 * Works in the browser (window.Pricing) and in Node (require) for tests.
 *
 * Product pricing model
 *   type: 'weight' -> quantities are in grams       (price is per `per` grams, e.g. 1000 = per kg, 100 = per 100 g)
 *   type: 'volume' -> quantities are in millilitres (price is per `per` ml,    e.g. 1000 = per litre)
 *   type: 'count'  -> quantities are in units       (price is per 1 unit; `unit` = piece, plate, dozen ...)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Pricing = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Round to 2 decimals without the usual floating point surprises (1.005 -> 1.01). */
  function round2(n) {
    n = Number(n) || 0;
    return Math.round((n + (n >= 0 ? Number.EPSILON : -Number.EPSILON)) * 100) / 100;
  }

  /** Units a "count" product can be sold in. */
  var COUNT_UNITS = {
    piece:  { one: 'piece',  many: 'pieces',  short: 'pc'  },
    plate:  { one: 'plate',  many: 'plates',  short: 'plt' },
    half:   { one: 'half plate', many: 'half plates', short: 'half' },
    dozen:  { one: 'dozen',  many: 'dozen',   short: 'dz'  },
    packet: { one: 'packet', many: 'packets', short: 'pkt' },
    box:    { one: 'box',    many: 'boxes',   short: 'box' },
    glass:  { one: 'glass',  many: 'glasses', short: 'gls' },
    cup:    { one: 'cup',    many: 'cups',    short: 'cup' },
    bowl:   { one: 'bowl',   many: 'bowls',   short: 'bowl'},
    bottle: { one: 'bottle', many: 'bottles', short: 'btl' }
  };

  /** "per" options for measured products. */
  var WEIGHT_BASES = [1000, 500, 250, 100];
  var VOLUME_BASES = [1000, 500, 250, 100];

  function isMeasured(type) { return type === 'weight' || type === 'volume'; }

  /** Normalise a product's `per` (base quantity). Count products are always per 1. */
  function baseOf(product) {
    if (!product || !isMeasured(product.type)) return 1;
    var per = Number(product.per);
    return per > 0 ? per : 1000;
  }

  /** A count item with rate 0 has no fixed price: billing asks for it each time (ice cream, cold drink). */
  function asksPrice(product) { return !!product && product.type === 'count' && !(Number(product.price) > 0); }

  /** Price of 1 gram / 1 ml / 1 unit. */
  function unitRate(product) {
    return (Number(product.price) || 0) / baseOf(product);
  }

  /** Amount for a quantity (grams, ml or units). */
  function amountFor(product, qty) {
    return round2(unitRate(product) * (Number(qty) || 0));
  }

  /**
   * Quantity a customer gets for a given amount of money ("give me ₹50 of khaman").
   * Grams / ml are kept to 2 decimals so the amount re-computes exactly.
   */
  function qtyForAmount(product, amount) {
    var rate = unitRate(product);
    if (!(rate > 0)) return 0;
    var q = (Number(amount) || 0) / rate;
    return isMeasured(product.type) ? round2(q) : Math.round(q * 1000) / 1000;
  }

  function trimNum(n, maxDecimals) {
    var s = Number(n).toFixed(maxDecimals);
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s;
  }

  /** Human quantity: 250 g, 1.25 kg, 500 ml, 1.5 L, 3 pieces. */
  function formatQty(type, qty, unit) {
    qty = Number(qty) || 0;
    if (type === 'weight') {
      return qty >= 1000 ? trimNum(qty / 1000, 3) + ' kg' : trimNum(qty, 0) + ' g';
    }
    if (type === 'volume') {
      return qty >= 1000 ? trimNum(qty / 1000, 3) + ' L' : trimNum(qty, 0) + ' ml';
    }
    var u = COUNT_UNITS[unit] || { one: unit || 'piece', many: (unit || 'piece') + 's' };
    return trimNum(qty, 2) + ' ' + (qty === 1 ? u.one : u.many);
  }

  /**
   * Packets on a bill line: "3 fafda of 100 g each" is one line with qty 300 (total grams) and packs 3.
   * Only weight / volume lines have packets; anything else counts as 1.
   */
  function packsOf(line) {
    if (!line || !isMeasured(line.type)) return 1;
    var n = Math.floor(Number(line.packs));
    return n > 1 ? Math.min(n, 999) : 1;
  }

  /** Quantity of a bill line as printed: "250 g", "100 g x 3", "3 pieces". */
  function lineQty(line) {
    var n = packsOf(line);
    if (n === 1) return formatQty(line.type, line.qty, line.unit);
    return formatQty(line.type, (Number(line.qty) || 0) / n, line.unit) + ' x ' + n;
  }

  /**
   * Change the number of packets of a weight / volume line, keeping the size of one packet.
   * A line sold "by amount" (Rs 20 of khaman per packet) keeps the amount of one packet.
   */
  function setPacks(line, n) {
    var old = packsOf(line);
    n = Math.max(1, Math.min(999, Math.floor(Number(n)) || 1));
    var eachQty = (Number(line.qty) || 0) / old;
    var eachAmt = line.byAmount ? (Number(line.amount) || 0) / old : amountFor(line, eachQty);
    line.packs = n;
    line.qty = round2(eachQty * n);
    line.amount = round2(eachAmt * n);
    return line;
  }

  /** A combined bill as the customer got it: all items and the full amount, status from this shop's part. */
  function wholeBill(part) {
    var f = part.combo && part.combo.full;
    if (!f) return part;
    return Object.assign({}, f, {
      id: part.id, billNo: part.billNo, serial: part.serial, createdAt: part.createdAt, day: part.day,
      status: part.status, payment: part.payment, paidAt: part.paidAt, cancelledAt: part.cancelledAt,
      combo: part.combo, edits: part.edits, editedAt: part.editedAt, editLog: part.editLog || f.editLog
    });
  }

  /** "kg", "100 g", "L", "250 ml", "piece": the label after "per". */
  function perLabel(product) {
    var per = baseOf(product);
    if (product.type === 'weight') return per === 1000 ? 'kg' : trimNum(per, 0) + ' g';
    if (product.type === 'volume') return per === 1000 ? 'L' : trimNum(per, 0) + ' ml';
    var u = COUNT_UNITS[product.unit];
    return u ? u.one : (product.unit || 'piece');
  }

  /**
   * Bill totals.
   * opts: { discountType: 'flat'|'percent', discountValue, taxEnabled, taxRate, taxInclusive, rounding }
   * rounding: 0 (none) or a step such as 0.5, 1, 5, 10.
   */
  function calcTotals(items, opts) {
    opts = opts || {};
    var subtotal = 0;
    (items || []).forEach(function (it) { subtotal += Number(it.amount) || 0; });
    subtotal = round2(subtotal);

    var dv = Math.max(0, Number(opts.discountValue) || 0);
    var discount = opts.discountType === 'percent'
      ? round2(subtotal * Math.min(dv, 100) / 100)
      : round2(Math.min(dv, subtotal));
    var afterDiscount = round2(subtotal - discount);

    var tax = 0, gross = afterDiscount, taxable = afterDiscount;
    var rate = Math.max(0, Number(opts.taxRate) || 0);
    if (opts.taxEnabled && rate > 0) {
      if (opts.taxInclusive) {
        taxable = round2(afterDiscount / (1 + rate / 100));
        tax = round2(afterDiscount - taxable);
        gross = afterDiscount;
      } else {
        tax = round2(afterDiscount * rate / 100);
        gross = round2(afterDiscount + tax);
      }
    }

    var step = Number(opts.rounding) || 0;
    var total = step > 0 ? round2(Math.round(gross / step) * step) : gross;
    return {
      subtotal: subtotal,
      discount: discount,
      taxable: taxable,
      tax: tax,
      roundOff: round2(total - gross),
      total: total
    };
  }

  /** Likely notes a customer pays with, for one-tap "cash received". */
  function cashSuggestions(total) {
    total = Number(total) || 0;
    if (total <= 0) return [];
    var out = [round2(total)];
    [10, 20, 50, 100, 200, 500, 2000].forEach(function (step) {
      var v = Math.ceil(total / step) * step;
      if (v > total && out.indexOf(v) < 0) out.push(v);
    });
    out.sort(function (a, b) { return a - b; });
    return out.slice(0, 6);
  }

  return {
    round2: round2,
    COUNT_UNITS: COUNT_UNITS,
    WEIGHT_BASES: WEIGHT_BASES,
    VOLUME_BASES: VOLUME_BASES,
    isMeasured: isMeasured,
    baseOf: baseOf,
    asksPrice: asksPrice,
    unitRate: unitRate,
    amountFor: amountFor,
    qtyForAmount: qtyForAmount,
    formatQty: formatQty,
    wholeBill: wholeBill,
    packsOf: packsOf,
    lineQty: lineQty,
    setPacks: setPacks,
    perLabel: perLabel,
    calcTotals: calcTotals,
    cashSuggestions: cashSuggestions,
    trimNum: trimNum
  };
});
