/*
 * Owner dashboard (owner.html): stands in for the shop's DB (db.js), so the shop app's
 * Reports, Orders, Expenses and Products screens work unchanged on one shop's data from the server.
 * Bills and expenses are read only. Item changes are sent to the server for the shop to apply.
 */
(function () {
  'use strict';
  var FIELDS = ['name', 'category', 'code', 'type', 'per', 'unit', 'price', 'color', 'image', 'active', 'trackStock', 'stock', 'lowStock', 'sort'];
  var LIVE_MS = 60 * 1000, OLD_MS = 10 * 60 * 1000;
  var st = { code: '', months: {}, products: [], base: {}, kv: {} };

  var DB = { api: null };
  function copy(o) { return JSON.parse(JSON.stringify(o)); }
  function readOnly() { return Promise.reject(new Error('Bills and expenses can only be changed at the shop.')); }

  /** Switch to another shop: forget the previous shop's data. */
  DB.setShop = function (code, catalog) {
    st.code = code; st.months = {}; st.base = {};
    st.products = (catalog && catalog.products) || [];
    st.products.forEach(function (p) { st.base[p.id] = copy(p); });
    return st.products;
  };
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
    var p = DB.api('month', { code: code, month: mo }).then(function (r) {
      if (code !== st.code) return { orders: [], expenses: [] };
      if (r.updatedAt && (!DB.updatedAt || r.updatedAt > DB.updatedAt)) DB.updatedAt = r.updatedAt;
      return r;
    });
    st.months[mo] = { at: Date.now(), promise: p };
    p.catch(function () { delete st.months[mo]; });
    return p;
  }

  function sig(r) { return r ? JSON.stringify([r.orders || [], r.expenses || []]) : ''; }

  /**
   * Reads this month's bills and expenses again (new bills from the shop).
   * Resolves true when a screen that already showed this month has something new to show.
   */
  DB.checkLive = function () {
    var mo = App.dateKey().slice(0, 7), old = st.months[mo], code = st.code;
    if (!code) return Promise.resolve(false);
    var before = old ? old.promise.catch(function () { return null; }) : Promise.resolve(null);
    return Promise.all([before, DB.api('month', { code: code, month: mo })]).then(function (x) {
      var r = x[1];
      if (code !== st.code) return false;
      if (r.updatedAt && (!DB.updatedAt || r.updatedAt > DB.updatedAt)) DB.updatedAt = r.updatedAt;
      st.months[mo] = { at: Date.now(), promise: Promise.resolve(r) };
      return !!x[0] && sig(x[0]) !== sig(r);
    });
  };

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
    if (!st.adv || st.adv.code !== code || Date.now() - st.adv.at > LIVE_MS) st.adv = { code: code, at: Date.now(), p: DB.api('advance', { code: code }).then(function (r) { return r.advance || []; }, function () { return []; }) };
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
