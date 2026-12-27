/*
 * Owner dashboard (owner.html): stands in for the shop's DB (db.js), so the shop app's
 * Reports, Orders, Expenses and Products screens work unchanged on one shop's data from the server.
 * With "Both shops" chosen the bills of all shops are joined; a combined bill is one bill, as the customer got it.
 * Bills and expenses are read only. Item changes are sent to the server for the shop to apply.
 */
(function () {
  'use strict';
  var FIELDS = ['name', 'category', 'code', 'type', 'per', 'unit', 'price', 'color', 'image', 'active', 'trackStock', 'stock', 'lowStock', 'sort'];
  var LIVE_MS = 60 * 1000, OLD_MS = 10 * 60 * 1000;
  var st = { code: '', parts: null, months: {}, products: [], base: {}, kv: {} };

  var DB = { api: null };
  function copy(o) { return JSON.parse(JSON.stringify(o)); }
  function readOnly() { return Promise.reject(new Error('Bills and expenses can only be changed at the shop.')); }

  /** Switch to another shop: forget the previous shop's data. */
  DB.setShop = function (code, catalog) {
    st.code = code; st.parts = null; st.months = {}; st.base = {}; st.adv = null;
    st.products = (catalog && catalog.products) || [];
    st.products.forEach(function (p) { st.base[p.id] = copy(p); });
    return st.products;
  };
  /** All shops together. parts: [{ code, name, settings, products }]. */
  DB.setShops = function (code, parts) {
    var seen = {};
    DB.setShop(code, null);
    st.parts = parts;
    st.products = parts.reduce(function (a, s) { return a.concat(s.products || []); }, []).filter(function (p) { return seen[p.id] ? false : (seen[p.id] = true); });
    return st.products;
  };
  function codes() { return st.parts ? st.parts.map(function (s) { return s.code; }) : [st.code]; }

  /** The replies for one month of several shops as one. */
  function join(replies, parts) {
    var orders = [], combined = {}, expenses = [];
    replies.forEach(function (r, i) {
      var s = parts[i], h = s.settings || {};
      (r.orders || []).forEach(function (o) {
        var k = o.combo && o.combo.id;
        if (k && combined[k]) { orders[combined[k] - 1] = Pricing.wholeBill(combined[k + ':part']); return; }
        // a bill printed again has the name and address of its own shop
        orders.push(Object.assign({ head: { shopName: h.shopName || s.name, tagline: h.tagline, address: h.address, phone: h.phone, gstin: h.gstin, footer: h.footer, billPrefix: h.billPrefix } }, o, { shopTag: s.name }));
        if (k) { combined[k] = orders.length; combined[k + ':part'] = o; }
      });
      (r.expenses || []).forEach(function (e) { expenses.push(Object.assign({}, e, { shopTag: s.name })); });
    });
    return { orders: orders, expenses: expenses, updatedAt: replies.reduce(function (a, r) { return r.updatedAt && (!a || r.updatedAt > a) ? r.updatedAt : a; }, null) };
  }

  DB.forget = function () { st.months = {}; st.adv = null; };

  function monthKeys(from, to) {
    // the server keeps about a year; older ranges ("all credit bills") start 13 months back
    var d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 12);
    var min = App.dateKey(d);
    if (from < min) from = min;
    var out = [], y = +from.slice(0, 4), m = +from.slice(5, 7), ty = +to.slice(0, 4), tm = +to.slice(5, 7);
    while ((y < ty || (y === ty && m <= tm)) && out.length < 25) {
      out.push(y + '-' + (m < 10 ? '0' : '') + m);
      if (++m > 12) { m = 1; y++; }
    }
    return out;
  }

  function month(mo) {
    var c = st.months[mo], cur = mo === App.dateKey().slice(0, 7);
    if (c && Date.now() - c.at < (cur ? LIVE_MS : OLD_MS)) return c.promise;
    var code = st.code;
    var parts = st.parts;
    var p = Promise.all(codes().map(function (c1) { return DB.api('month', { code: c1, month: mo }); })).then(function (r) {
      return parts ? join(r, parts) : r[0];
    }).then(function (r) {
      if (code !== st.code) return { orders: [], expenses: [] };
      if (r.updatedAt && (!DB.updatedAt || r.updatedAt > DB.updatedAt)) DB.updatedAt = r.updatedAt;
      return r;
    });
    st.months[mo] = { at: Date.now(), promise: p };
    p.catch(function () { delete st.months[mo]; });
    return p;
  }

  DB.open = function () { return Promise.resolve(); };
  DB.kind = function () { return 'remote'; };

  DB.range = function (store, index, lower, upper) {
    if (store !== 'orders' && store !== 'expenses') return Promise.resolve([]);
    var from = store === 'orders' ? App.dateKey(lower) : String(lower);
    var to = store === 'orders' ? App.dateKey(Math.min(upper, Date.now() + 864e5 * 400)) : String(upper);
    if (to < from) return Promise.resolve([]);
    return Promise.all(monthKeys(from, to).map(month)).then(function (parts) {
      var out = [];
      parts.forEach(function (r) {
        (r[store] || []).forEach(function (v) { if (v[index] >= lower && v[index] <= upper) out.push(copy(v)); });
      });
      return out;
    });
  };

  DB.getAll = function (store) { return Promise.resolve(store === 'products' ? st.products : []); };
  DB.get = function (store, key) {
    return Promise.resolve(store === 'products' ? st.products.find(function (p) { return p.id === key; }) : undefined);
  };
  // the shop's advance orders (Reports: money taken in advance)
  function advance() {
    var code = st.code;
    if (!st.adv || st.adv.code !== code || Date.now() - st.adv.at > LIVE_MS) st.adv = { code: code, at: Date.now(), p: Promise.all(codes().map(function (c1) { return DB.api('advance', { code: c1 }).then(function (r) { return r.advance || []; }, function () { return []; }); })).then(function (l) { return [].concat.apply([], l); }) };
    return st.adv.p;
  }
  DB.getKV = function (key, def) {
    if (key === 'advance') return advance(); return Promise.resolve(key in st.kv ? st.kv[key] : def); };
  DB.setKV = function (key, value) { st.kv[key] = value; return Promise.resolve(value); };
  DB.clear = readOnly;

  // ---------------------------------------------------------------- item changes
  function same(a, b) { return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b); }
  function changeFor(p) {
    var was = st.base[p.id];
    var fields = {}, n = 0;
    FIELDS.forEach(function (k) {
      if (!was || !same(was[k], p[k])) { fields[k] = p[k] === undefined ? null : p[k]; n++; }
    });
    if (!n) return null;
    return { id: p.id, name: was ? was.name : p.name, fields: fields, isNew: !was };
  }
  function send(changes, after) {
    if (!changes.length) return Promise.resolve();
    var code = st.code;
    return DB.api('items', { code: code, changes: changes }).then(function (r) {
      if (code === st.code) after();
      if (DB.onItemsSaved) DB.onItemsSaved(r);
      return r;
    }).catch(function (e) {
      App.toast('Not saved: ' + e.message, 'warn');
      // show the item list as it is on the server again
      if (DB.onItemsFailed) DB.onItemsFailed();
      throw e;
    });
  }

  DB.put = function (store, value) {
    if (store !== 'products') return readOnly();
    var c = changeFor(value);
    return send(c ? [c] : [], function () { st.base[value.id] = copy(value); }).then(function () { return value; });
  };
  DB.putMany = function (store, values) {
    if (store !== 'products') return readOnly();
    var list = (values || []).map(changeFor).filter(Boolean);
    return send(list, function () { values.forEach(function (v) { st.base[v.id] = copy(v); }); });
  };
  DB.delete = function (store, key) {
    if (store !== 'products') return readOnly();
    var was = st.base[key];
    if (!was) return Promise.resolve();
    return send([{ id: key, name: was.name, delete: true }], function () { delete st.base[key]; });
  };

  window.DB = DB;
})();
