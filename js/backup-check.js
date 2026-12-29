/*
 * Cleans a backup file before it is restored: keeps only well-formed records and known
 * fields, so a damaged or hand-edited file cannot break the app or inject odd values.
 * Licence state is never taken from a backup (see settings.js restore()).
 * Works in the browser (window.BackupCheck) and in Node for tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./pricing.js'));
  else root.BackupCheck = factory(root.Pricing);
})(typeof self !== 'undefined' ? self : this, function (Pricing) {
  'use strict';

  var TYPES = ['weight', 'count', 'volume'];
  var PAY_BY = ['cash', 'upi', 'card'];
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  function str(v, max) { return typeof v === 'string' ? v.slice(0, max || 200) : (typeof v === 'number' && isFinite(v) ? String(v).slice(0, max || 200) : ''); }
  function num(v, def) { var n = Number(v); return typeof v !== 'boolean' && v !== null && v !== '' && isFinite(n) ? n : (def === undefined ? 0 : def); }
  function bool(v, def) { return typeof v === 'boolean' ? v : !!def; }
  function obj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
  function oneOf(v, list, def) { return list.indexOf(v) >= 0 ? v : def; }
  function color(c) { return /^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : '#c9a227'; }
  function dateKey(t) { var d = new Date(t); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

  function unitAndPer(type, unit, per) {
    if (type === 'count') return { unit: Pricing.COUNT_UNITS[unit] ? unit : 'piece', per: 1 };
    var bases = type === 'weight' ? Pricing.WEIGHT_BASES : Pricing.VOLUME_BASES;
    return { unit: undefined, per: bases.indexOf(Number(per)) >= 0 ? Number(per) : 1000 };
  }

  var DATA_IMG = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/;
  function image(v) {
    var s = typeof v === 'string' ? v : '';
    if (/^lib:[a-z0-9-]{1,40}$/.test(s)) return s;
    return s.length < 600000 && DATA_IMG.test(s) ? s : '';
  }

  function product(p) {
    if (!obj(p) || !str(p.id, 64) || !str(p.name, 80).trim()) return null;
    var type = oneOf(p.type, TYPES, 'count');
    var up = unitAndPer(type, p.unit, p.per);
    var out = {
      id: str(p.id, 64), name: str(p.name, 80).trim(), category: str(p.category, 40), code: str(p.code, 12),
      type: type, per: up.per, price: Math.max(0, num(p.price)), color: color(p.color),
      active: p.active !== false, trackStock: bool(p.trackStock), stock: num(p.stock), lowStock: Math.max(0, num(p.lowStock)),
      sort: num(p.sort), createdAt: num(p.createdAt, Date.now()), updatedAt: num(p.updatedAt, Date.now()),
      image: image(p.image)
    };
    if (up.unit) out.unit = up.unit;
    if (num(p.stockAt) > 0) out.stockAt = num(p.stockAt);
    return out;
  }

  function line(it) {
    if (!obj(it) || !str(it.name, 80)) return null;
    var type = oneOf(it.type, TYPES, 'count');
    var up = unitAndPer(type, it.unit, it.per);
    var qty = num(it.qty);
    if (!(qty > 0)) return null;
    return {
      productId: str(it.productId, 100), name: str(it.name, 80), type: type, per: up.per, unit: up.unit || 'piece',
      price: Math.max(0, num(it.price)), qty: qty, amount: Math.max(0, num(it.amount)), note: str(it.note, 60),
      lineId: str(it.lineId, 40) || undefined, byAmount: bool(it.byAmount),
      packs: type === 'count' ? 1 : Math.max(1, Math.min(999, Math.floor(num(it.packs)) || 1))
    };
  }

  function lines(arr) { return Array.isArray(arr) ? arr.map(line).filter(Boolean) : []; }

  function order(o) {
    if (!obj(o) || !str(o.id, 64)) return null;
    var createdAt = num(o.createdAt, NaN);
    if (!isFinite(createdAt) || createdAt <= 0) return null;
    var items = lines(o.items);
    if (!items.length) return null;
    var status = oneOf(o.status, ['paid', 'due', 'cancelled'], 'paid');
    var out = {
      id: str(o.id, 64), billNo: typeof o.billNo === 'number' ? o.billNo : str(o.billNo, 20), serial: num(o.serial),
      createdAt: createdAt, day: DATE_RE.test(o.day) ? o.day : dateKey(createdAt), items: items,
      subtotal: num(o.subtotal), discountType: oneOf(o.discountType, ['flat', 'percent'], 'flat'), discountValue: Math.max(0, num(o.discountValue)),
      discount: Math.max(0, num(o.discount)), taxRate: Math.max(0, num(o.taxRate)), taxInclusive: bool(o.taxInclusive, true),
      taxLabel: str(o.taxLabel, 20), tax: Math.max(0, num(o.tax)), roundOff: num(o.roundOff), total: num(o.total),
      payment: oneOf(o.payment, ['cash', 'upi', 'card', 'due'], 'cash'), status: status,
      cashReceived: Math.max(0, num(o.cashReceived)), change: num(o.change),
      customerName: str(o.customerName, 80), customerPhone: str(o.customerPhone, 20), orderType: str(o.orderType, 30), note: str(o.note, 200)
    };
    if (o.paidAt) out.paidAt = num(o.paidAt);
    if (o.cancelledAt) out.cancelledAt = num(o.cancelledAt);
    // bill edits (Full report) and the link between the parts of a combined bill
    if (o.editedAt) out.editedAt = num(o.editedAt);
    if (o.edits) out.edits = Math.max(0, Math.floor(num(o.edits)));
    var log = Array.isArray(o.editLog) ? plain(o.editLog.filter(obj).slice(-20)) : null;
    if (log && log.length) out.editLog = log;
    var combo = obj(o.combo) && str(o.combo.id, 64) && Array.isArray(o.combo.shops) ? plain(o.combo) : null;
    if (combo) out.combo = combo;
    // money taken earlier with an advance order (advance.js)
    if (num(o.advance) > 0) { out.advance = num(o.advance); out.advanceBy = oneOf(o.advanceBy, PAY_BY, 'cash'); }
    if (o.advanceId) out.advanceId = str(o.advanceId, 64);
    return out;
  }

  /** A copy of plain data, or null when it is too large or not plain. */
  function plain(v) {
    try { var s = JSON.stringify(v); return s && s.length < 200000 ? JSON.parse(s) : null; } catch (e) { return null; }
  }

  function expense(x) {
    if (!obj(x) || !str(x.id, 64) || !DATE_RE.test(x.date)) return null;
    return { id: str(x.id, 64), date: x.date, amount: Math.max(0, num(x.amount)), category: str(x.category, 40), method: str(x.method, 20), note: str(x.note, 200), createdAt: num(x.createdAt, Date.now()) };
  }

  /** An advance order (advance.js). */
  function advance(a) {
    if (!obj(a) || !str(a.id, 64)) return null;
    var items = lines(a.items), dueAt = num(a.dueAt), createdAt = num(a.createdAt);
    if (!items.length || !(dueAt > 0) || !(createdAt > 0)) return null;
    var out = {
      id: str(a.id, 64), createdAt: createdAt, updatedAt: num(a.updatedAt, createdAt), from: num(a.from, createdAt), dueAt: dueAt,
      status: oneOf(a.status, ['open', 'delivered', 'cancelled'], 'open'), items: items,
      discountType: oneOf(a.discountType, ['flat', 'percent'], 'flat'), discountValue: Math.max(0, num(a.discountValue)),
      orderType: str(a.orderType, 30), total: Math.max(0, num(a.total)),
      customerName: str(a.customerName, 80), customerPhone: str(a.customerPhone, 20), note: str(a.note, 200), shopName: str(a.shopName, 170),
      seen: (Array.isArray(a.seen) ? a.seen : []).filter(function (h) { return [24, 12, 1].indexOf(h) >= 0; }),
      pays: (Array.isArray(a.pays) ? a.pays : []).filter(function (p) { return obj(p) && DATE_RE.test(p.day); }).slice(0, 50)
        .map(function (p) { return { amount: num(p.amount), by: oneOf(p.by, PAY_BY, 'cash'), at: num(p.at), day: p.day }; })
    };
    out.advance = Pricing.round2(out.pays.reduce(function (s, p) { return s + p.amount; }, 0));
    if (a.deliveredAt) out.deliveredAt = num(a.deliveredAt);
    if (a.cancelledAt) out.cancelledAt = num(a.cancelledAt);
    if (a.reopenedAt) out.reopenedAt = num(a.reopenedAt);
    if (a.billNo != null) out.billNo = typeof a.billNo === 'number' ? a.billNo : str(a.billNo, 20);
    return out;
  }
  /**
   * Two copies of one advance order from different devices: does a replace b?
   * A delivered or cancelled order stays so whatever another device did to its own open copy later;
   * only opening it again (its bill was cancelled) counts more. Otherwise the last change counts.
   */
  function advanceNewer(a, b) {
    function closed(e) { return e.status === 'open' ? 0 : 1; }
    function since(e) { return Number(closed(e) ? e.deliveredAt || e.cancelledAt || e.updatedAt : e.reopenedAt) || 0; }
    return (since(a) - since(b) || closed(a) - closed(b) || (a.updatedAt || 0) - (b.updatedAt || 0)) > 0;
  }
  // settings that belong to the device, not to the shop: never taken from another device
  var DEVICE_SETTINGS = ['pin', 'pinHash', 'printerName', 'directPrint', 'lastBackupAt', 'theme', 'paperWidth'];
  function nameKey(n) { return String(n || '').trim().toLowerCase().replace(/\s+/g, ' '); }

  /** When settings were changed and items deleted: { set: { key: time }, gone: { item id or 'n:' + name: time } }. */
  function edits(e) {
    var out = { set: {}, gone: {} };
    ['set', 'gone'].forEach(function (part) {
      var from = obj(e) && obj(e[part]) ? e[part] : {};
      Object.keys(from).slice(-4000).forEach(function (k) { if (num(from[k]) > 0) out[part][k] = num(from[k]); });
    });
    return out;
  }

  /**
   * Keeps the items and settings of a shop the same on all its devices: for each item and each setting
   * the last change counts, and a deleted item stays deleted unless it was changed after that.
   *   mine   { products, settings, edits } of this device
   *   lists  [{ products, settings, edits }] of the other devices, the one sent last first
   *   o      { now, join, keep }  join: the first time for this device. keep: it is the billing device, so
   *          the first time its own rates and settings count, whatever the times say
   * Returns { put, del, products, settings, edits, covered }: items to save and to delete, the whole list,
   * the settings that change, and covered: the list sent last holds everything, so nothing needs to be sent.
   */
  function inStep(mine, lists, o) {
    var now = o.now, ed = edits(mine.edits), have = {}, put = {}, del = [], set = {};
    var time = function (t) { return Math.min(num(t), now); }; // the clock of another device may be wrong
    var stock = function (p) { return time(p.stockAt); };
    // a sample or menu loaded while setting up a further device (updatedAt 1) is not the shop's list
    var fresh = o.join && lists.some(function (l) { return l.products.length; }) && mine.products.some(function (p) { return p.updatedAt === 1; });
    var first = o.join && o.keep && !fresh;
    mine.products.forEach(function (p) { have[p.id] = p; });
    if (fresh) mine.products.forEach(function (p) { if (p.updatedAt === 1) { delete have[p.id]; del.push(p.id); } });
    lists.forEach(function (l) {
      Object.keys(l.edits.gone).forEach(function (k) { ed.gone[k] = Math.max(ed.gone[k] || 0, time(l.edits.gone[k])); });
    });
    var goneAt = function (p) { return Math.max(ed.gone[p.id] || 0, ed.gone['n:' + nameKey(p.name)] || 0); };
    Object.keys(have).forEach(function (id) {
      var p = have[id];
      if (goneAt(p) <= num(p.updatedAt)) return;
      if (first) put[id] = have[id] = Object.assign({}, p, { updatedAt: now });
      else { delete have[id]; del.push(id); }
    });
    function same(a, b) { return ['name', 'category', 'code', 'type', 'per', 'unit', 'price', 'active', 'image'].every(function (k) { return a[k] === b[k]; }); }
    function take(m, p) {
      var t = time(p.updatedAt), next = m;
      if (t > num(m.updatedAt)) {
        if (first) { if (same(m, p)) return; next = Object.assign({}, m, { updatedAt: now }); }
        else next = Object.assign({}, p, { id: m.id, updatedAt: t }, stock(p) < stock(m) ? { stock: m.stock, stockAt: m.stockAt } : null);
      } else if (!first && stock(p) > stock(m)) next = Object.assign({}, m, { stock: p.stock, stockAt: stock(p) });
      if (next !== m) put[m.id] = have[m.id] = next;
    }
    // first the same items, then the same names (an item typed in on both devices), then new ones
    lists.forEach(function (l) { l.products.forEach(function (p) { if (have[p.id]) take(have[p.id], p); }); });
    lists.forEach(function (l) {
      var names = {}; // before this list is added: two items of one list may have the same name
      Object.keys(have).forEach(function (id) { names[nameKey(have[id].name)] = id; });
      l.products.forEach(function (p) {
        if (have[p.id]) return take(have[p.id], p);
        if (time(p.updatedAt) < goneAt(p)) return;
        var id = names[nameKey(p.name)];
        if (id) return take(have[id], p);
        put[p.id] = have[p.id] = Object.assign({}, p, { updatedAt: time(p.updatedAt) });
      });
    });

    var keys = Object.keys(mine.settings).filter(function (k) { return DEVICE_SETTINGS.indexOf(k) < 0; });
    if (first) keys.forEach(function (k) { ed.set[k] = now; });
    lists.forEach(function (l) {
      keys.forEach(function (k) {
        var t = time(l.edits.set[k]);
        if (!(k in l.settings) || !(t > (ed.set[k] || 0))) return;
        ed.set[k] = t;
        set[k] = l.settings[k];
      });
    });
    Object.keys(set).forEach(function (k) { if (set[k] === mine.settings[k]) delete set[k]; });

    var products = Object.keys(have).map(function (id) { return have[id]; }), last = lists[0];
    var theirs = {};
    ((last && last.products) || []).forEach(function (p) { theirs[p.id] = theirs['n:' + nameKey(p.name)] = p; });
    var covered = !!last && products.every(function (p) {
      var t = theirs[p.id] || theirs['n:' + nameKey(p.name)];
      return t && time(t.updatedAt) >= num(p.updatedAt) && stock(t) >= stock(p);
    }) && ['set', 'gone'].every(function (part) {
      return Object.keys(ed[part]).every(function (k) { return time(last.edits[part][k]) >= ed[part][k]; });
    });
    del = del.filter(function (id) { return !have[id]; });
    return { put: Object.keys(put).filter(function (id) { return have[id]; }).map(function (id) { return put[id]; }), del: del, products: products, settings: set, edits: ed, covered: covered };
  }

  function advances(v) { return Array.isArray(v) ? v.map(advance).filter(Boolean) : []; }

  function cart(c) {
    if (!obj(c)) return null;
    var adv = obj(c.advance) && str(c.advance.id, 64) && !c.advance.billed ? { id: str(c.advance.id, 64), amount: Math.max(0, num(c.advance.amount)), by: oneOf(c.advance.by, PAY_BY, 'cash'), dueAt: num(c.advance.dueAt) } : null;
    return {
      advance: adv,
      items: lines(c.items), discountType: oneOf(c.discountType, ['flat', 'percent'], 'flat'), discountValue: Math.max(0, num(c.discountValue)),
      customerName: str(c.customerName, 80), customerPhone: str(c.customerPhone, 20), note: str(c.note, 200),
      orderType: str(c.orderType, 30), heldId: str(c.heldId, 64) || null
    };
  }

  function settings(s, defaults) {
    var out = {};
    if (!obj(s)) return out;
    Object.keys(defaults).forEach(function (k) {
      if (!(k in s)) return;
      var d = defaults[k], v = s[k];
      if (typeof d === 'string' && typeof v === 'string') out[k] = v.slice(0, 500);
      else if (typeof d === 'number' && typeof v === 'number' && isFinite(v)) out[k] = v;
      else if (typeof d === 'boolean' && typeof v === 'boolean') out[k] = v;
    });
    if (out.pin && !/^\d{4,8}$/.test(out.pin)) delete out.pin;
    if (out.pinHash && !/^pbkdf2\$\d+\$[0-9a-f]{32}\$[0-9a-f]{64}$/.test(out.pinHash)) delete out.pinHash;
    return out;
  }

  /**
   * Returns { products, orders, expenses, kv, skipped } ready for the database.
   * `defaults` is App.DEFAULT_SETTINGS. The licence and device id are not included.
   */
  function clean(data, defaults) {
    data = obj(data) ? data : {};
    var skipped = 0;
    function each(arr, fn) {
      if (!Array.isArray(arr)) return [];
      var out = [], seen = {};
      arr.forEach(function (x) { var r = fn(x); if (r && !seen[r.id]) { seen[r.id] = 1; out.push(r); } else skipped++; });
      return out;
    }
    var products = each(data.products, product);
    var orders = each(data.orders, order);
    var expenses = each(data.expenses, expense);
    var kv = [];
    (Array.isArray(data.kv) ? data.kv : []).forEach(function (e) {
      if (!obj(e)) return;
      var v = e.value;
      switch (e.key) {
        case 'settings': kv.push({ key: 'settings', value: settings(v, defaults) }); break;
        case 'held':
          if (Array.isArray(v)) kv.push({ key: 'held', value: v.filter(obj).map(function (h) {
            var c = cart(h.cart);
            return c && c.items.length ? { id: str(h.id, 64) || String(Math.random()).slice(2), label: str(h.label, 60), createdAt: num(h.createdAt, Date.now()), total: num(h.total), cart: c } : null;
          }).filter(Boolean) });
          break;
        case 'advance': kv.push({ key: 'advance', value: advances(v) }); break;
        case 'cart': { var c = cart(v); if (c) kv.push({ key: 'cart', value: c }); break; }
        case 'counter':
          if (obj(v)) kv.push({ key: 'counter', value: { day: DATE_RE.test(v.day) ? v.day : '', n: Math.max(0, Math.floor(num(v.n))), total: Math.max(0, Math.floor(num(v.total))) } });
          break;
        case 'setupDone': kv.push({ key: 'setupDone', value: v === true }); break;
        case 'lastOrderId': if (typeof v === 'string') kv.push({ key: 'lastOrderId', value: v.slice(0, 64) }); break;
        default: break; // licence and anything unknown are ignored
      }
    });
    var lic = (Array.isArray(data.kv) ? data.kv : []).filter(function (e) { return obj(e) && e.key === 'licence' && obj(e.value); })[0];
    return { products: products, orders: orders, expenses: expenses, kv: kv, skipped: skipped, licenceCode: lic ? str(lic.value.code, 20) : '' };
  }

  return { clean: clean, advances: advances, advanceNewer: advanceNewer, order: order, product: product, expense: expense, settings: settings, edits: edits, inStep: inStep, nameKey: nameKey, DEVICE_SETTINGS: DEVICE_SETTINGS };
});
