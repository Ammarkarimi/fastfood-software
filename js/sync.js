/*
 * Owner dashboard, shop side. Only for shops whose owner has the dashboard turned on
 * (the licence server says so). Then this device sends its bills, expenses and items to the server,
 * so the owner can see all shops at /owner, and it applies item and rate changes made by the owner.
 *
 * Data is sent only when something changed, at most every 15 to 120 minutes (set by the vendor),
 * and only when online. Billing never waits for it: without internet everything works as before.
 */
(function () {
  'use strict';
  var REMOTE = 'https://fastfood-pos-xi.vercel.app';
  var API = (/^https?:$/.test(location.protocol) ? '' : REMOTE) + '/api/sync';
  var KEY = 'sync';
  // bill settings the owner's screens need; never the PIN or printer
  var SETTING_KEYS = ['shopName', 'tagline', 'address', 'phone', 'gstin', 'footer', 'currency', 'locale', 'taxEnabled', 'taxRate', 'taxInclusive', 'taxLabel',
    'rounding', 'upiId', 'upiName', 'showUpiOnReceipt', 'paperWidth', 'billPrefix', 'tokenReset', 'orderTypes', 'defaultOrderType'];

  var S = { state: null, running: false };
  var ready = null;

  function blank() { return { dirty: {}, ownerRev: -1, initDone: false, liveHash: '', liveDate: '', catalogHash: '', lastSentAt: 0, lastTryAt: 0, lastError: '' }; }
  function load() {
    if (!ready) ready = DB.getKV(KEY, null).then(function (s) { S.state = Object.assign(blank(), s || {}); return S.state; });
    return ready;
  }
  function save() { return DB.setKV(KEY, S.state); }
  function on() { return !!(window.Licence && Licence.state && Licence.state.sync && Licence.state.code && !Licence.locked()); }
  S.enabled = on;

  // ---------------------------------------------------------------- what changed
  function mark(day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) return;
    load().then(function (st) {
      if (st.dirty[day]) return;
      st.dirty[day] = 1;
      return save();
    });
  }
  function markValue(store, v) {
    if (!v) return;
    if (store === 'orders') mark(v.day || App.dateKey(v.createdAt));
    else if (store === 'expenses') mark(v.date);
    if (store === 'orders' || store === 'expenses' || store === 'products') soon();
  }

  /*
   * Website, tablet and phone: a new bill, expense or item change is sent within about a minute
   * (at most one send a minute), so the owner dashboard is nearly live. The Windows app keeps
   * the normal interval.
   */
  var LIVE_GAP = 60e3, soonTimer = null;
  function soon() {
    if (window.desktopApp || soonTimer || !on()) return;
    var last = (S.state && S.state.lastTryAt) || 0;
    var wait = Math.max(5000, Math.min(LIVE_GAP, last + LIVE_GAP - Date.now()));
    soonTimer = setTimeout(function () {
      soonTimer = null;
      if (!navigator.onLine || !on()) return;
      if (S.running) { soon(); return; }
      S.run(false); // if it fails, the normal timer and "back online" send it later
    }, wait);
  }

  // every change to a bill or expense marks its day, so that day is sent again
  var put = DB.put, putMany = DB.putMany, del = DB.delete, clear = DB.clear;
  DB.put = function (store, value) { markValue(store, value); return put.apply(DB, arguments); };
  DB.putMany = function (store, values) { (values || []).forEach(function (v) { markValue(store, v); }); return putMany.apply(DB, arguments); };
  DB.delete = function (store, key) {
    var args = arguments;
    if (store !== 'expenses' && store !== 'orders') return del.apply(DB, args);
    return DB.get(store, key).then(function (v) { markValue(store, v); return del.apply(DB, args); });
  };
  DB.clear = function (store) {
    // data restored from a backup: send everything again
    if (store === 'orders' || store === 'expenses') load().then(function (st) { st.initDone = false; return save(); });
    return clear.apply(DB, arguments);
  };

  function hash(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return s.length + ':' + h.toString(36);
  }
  function monthEnd(m) { var p = m.split('-'); return App.dateKey(new Date(+p[0], +p[1], 0)); }

  /** Bills and expenses of days from..to (date keys). db: another shop's data (combined billing). */
  function daysData(from, to, db) {
    db = db || DB;
    return Promise.all([
      db.range('orders', 'createdAt', App.startOfDay(from), App.endOfDay(to)),
      db.range('expenses', 'date', from, to)
    ]).then(function (r) { return { orders: r[0], expenses: r[1] }; });
  }

  /** Months that hold data, the last 13 months (first time this device sends). */
  function allMonths(today, db) {
    var d = App.parseDateKey(today); d.setDate(1); d.setMonth(d.getMonth() - 12);
    var from = App.dateKey(d), seen = {};
    return daysData(from, App.addDays(today, -1), db).then(function (x) {
      x.orders.forEach(function (o) { seen[(o.day || App.dateKey(o.createdAt)).slice(0, 7)] = 1; });
      x.expenses.forEach(function (e) { seen[e.date.slice(0, 7)] = 1; });
      return Object.keys(seen).sort();
    });
  }

  function gzip(text) {
    if (!window.CompressionStream || !window.Response || !window.Blob) return Promise.resolve(null);
    try {
      var stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
      return new Response(stream).blob();
    } catch (e) { return Promise.resolve(null); }
  }

  function post(body) {
    var text = JSON.stringify(body);
    return gzip(text).then(function (gz) {
      var ctrl = window.AbortController ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 60000) : null;
      return fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': gz ? 'application/octet-stream' : 'application/json' },
        body: gz || text,
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (r) {
        if (timer) clearTimeout(timer);
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok || !j.ok) throw new Error(j.error || ('HTTP ' + r.status));
          return j;
        });
      });
    });
  }

  // ---------------------------------------------------------------- owner changes
  function findProduct(c) {
    var p = App.productById(c.id);
    if (!p && c.name) {
      var n = c.name.toLowerCase();
      p = App.products.find(function (x) { return String(x.name || '').toLowerCase() === n; });
    }
    return p;
  }

  /** Applies the item changes made on the owner dashboard. Returns the names changed. */
  function applyChanges(changes) {
    var names = [];
    return changes.reduce(function (chain, c) {
      return chain.then(function () {
        var p = findProduct(c);
        if (c.delete) {
          if (!p) return;
          names.push(p.name);
          return App.deleteProduct(p.id);
        }
        if (!p && !c.isNew) return;
        var np = Object.assign({}, p || { id: c.id, active: true, trackStock: false, stock: 0, lowStock: 0, createdAt: Date.now(), sort: App.products.length }, c.fields || {});
        if (np.unit == null) delete np.unit;
        names.push(np.name);
        return App.saveProduct(np);
      });
    }, Promise.resolve()).then(function () {
      if (names.length) {
        App.toast('Items updated from the owner dashboard: ' + names.slice(0, 4).join(', ') + (names.length > 4 ? ' and ' + (names.length - 4) + ' more' : ''), 'ok');
        if ((App.current === 'billing' || App.current === 'products') && !App.topModal()) App.refresh();
      }
      return names;
    });
  }

  function afterReply(res) {
    var st = S.state;
    if (res.sync === false) {
      Licence.state.sync = false;
      return DB.setKV('licence', Licence.state);
    }
    if (res.syncMinutes) Licence.state.syncMinutes = res.syncMinutes;
    var changes = Array.isArray(res.changes) ? res.changes : [];
    return applyChanges(changes).then(function () {
      st.ownerRev = Number(res.ownerRev) || 0;
      Licence.state.ownerRev = st.ownerRev;
    });
  }

  // ---------------------------------------------------------------- send
  /** Sends what changed. force: also ask for owner changes when nothing changed here. */
  S.run = function (force) {
    if (!on() || S.running) return Promise.resolve({ skipped: true });
    S.running = true;
    var st, today = App.dateKey(), sentDirty = {}, months, liveHash, catHash, catalog, live;
    return load().then(function (s) {
      st = s;
      st.lastTryAt = Date.now();
      Object.keys(st.dirty).forEach(function (d) { sentDirty[d] = 1; });
      // the day the last "today" file was for is now an old day: it goes into its month
      if (st.liveDate && st.liveDate !== today) sentDirty[st.liveDate] = 1;
      var m = {};
      Object.keys(sentDirty).forEach(function (d) { if (d < today) m[d.slice(0, 7)] = 1; });
      return (st.initDone ? Promise.resolve([]) : allMonths(today)).then(function (all) {
        all.forEach(function (x) { m[x] = 1; });
        months = Object.keys(m).sort();
        return daysData(today, today);
      });
    }).then(function (t) {
      live = { date: today, orders: t.orders, expenses: t.expenses };
      liveHash = hash(JSON.stringify(live));
      var settings = {};
      SETTING_KEYS.forEach(function (k) { if (k in App.settings) settings[k] = App.settings[k]; });
      catalog = { products: App.products, settings: settings };
      catHash = hash(JSON.stringify(catalog));
      var needLive = liveHash !== st.liveHash || st.liveDate !== today;
      var needCat = catHash !== st.catalogHash;
      var pull = st.ownerRev >= 0 && (Licence.state.ownerRev || 0) > st.ownerRev;
      if (!needLive && !needCat && !months.length && !pull && !force && st.ownerRev >= 0) return { nothing: true };
      var first = { code: Licence.state.code, deviceId: Licence.state.deviceId };
      if (st.ownerRev >= 0) first.ownerRev = st.ownerRev;
      if (needLive) first.live = live;
      if (needCat) first.catalog = Object.assign({ ownerRev: Math.max(0, st.ownerRev) }, catalog);
      return post(first).then(function (res) {
        if (needLive) { st.liveHash = liveHash; st.liveDate = today; }
        if (needCat) st.catalogHash = catHash;
        return afterReply(res).then(function () {
          // one month per request keeps each request small
          return months.reduce(function (chain, mo) {
            return chain.then(function () {
              if (!on()) return;
              var to = monthEnd(mo);
              if (to >= today) to = App.addDays(today, -1);
              return daysData(mo + '-01', to).then(function (x) {
                return post({ code: Licence.state.code, deviceId: Licence.state.deviceId, ownerRev: st.ownerRev, months: [{ month: mo, orders: x.orders, expenses: x.expenses }] });
              }).then(afterReply);
            });
          }, Promise.resolve());
        });
      }).then(function () {
        Object.keys(sentDirty).forEach(function (d) { delete st.dirty[d]; });
        st.initDone = true;
        st.lastSentAt = Date.now();
        st.lastError = '';
        return { sent: true };
      });
    }).catch(function (e) {
      st = st || S.state || blank();
      st.lastError = (e && e.name === 'AbortError') ? 'No reply from the server' : String((e && e.message) || e);
      return { error: st.lastError };
    }).then(function (r) {
      S.running = false;
      return Promise.all([save(), DB.setKV('licence', Licence.state)]).then(function () {
        var box = document.getElementById('s-sync');
        if (box) S.renderStatus(box);
        return r;
      });
    });
  };

  // ---------------------------------------------------------------- the other shop (combined billing)
  /** Marks a day of another shop's data as changed, so it is sent again. */
  S.markOther = function (db, day) {
    if (!db || !/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) return Promise.resolve();
    return db.getKV(KEY, null).then(function (s) {
      var st = Object.assign(blank(), s || {});
      if (st.dirty[day]) return;
      st.dirty[day] = 1;
      return db.setKV(KEY, st);
    });
  };

  var otherRunning = false;
  /**
   * Sends another shop's bills and expenses from this screen, for combined billing, where that
   * shop's own tab may not be opened for days. Its items and the owner's item changes are left
   * to that shop's own tab.
   */
  S.runOther = function (db, lic) {
    var li = lic && Licence.info(lic).mode;
    if (!db || !lic || !lic.sync || !lic.code || li === 'locked' || li === 'none' || otherRunning || !navigator.onLine) return Promise.resolve({ skipped: true });
    otherRunning = true;
    var st, today = App.dateKey(), sentDirty = {}, months, live, liveHash;
    return db.getKV(KEY, null).then(function (s) {
      st = Object.assign(blank(), s || {});
      Object.keys(st.dirty).forEach(function (d) { sentDirty[d] = 1; });
      if (st.liveDate && st.liveDate !== today) sentDirty[st.liveDate] = 1;
      var m = {};
      Object.keys(sentDirty).forEach(function (d) { if (d < today) m[d.slice(0, 7)] = 1; });
      return (st.initDone ? Promise.resolve([]) : allMonths(today, db)).then(function (all) {
        all.forEach(function (x) { m[x] = 1; });
        months = Object.keys(m).sort();
        return daysData(today, today, db);
      });
    }).then(function (t) {
      live = { date: today, orders: t.orders, expenses: t.expenses };
      liveHash = hash(JSON.stringify(live));
      var needLive = liveHash !== st.liveHash || st.liveDate !== today;
      if (!needLive && !months.length) return { nothing: true };
      var base = { code: lic.code, deviceId: lic.deviceId };
      if (st.ownerRev >= 0) base.ownerRev = st.ownerRev;
      return (needLive ? post(Object.assign({ live: live }, base)) : Promise.resolve()).then(function () {
        if (needLive) { st.liveHash = liveHash; st.liveDate = today; }
        return months.reduce(function (chain, mo) {
          return chain.then(function () {
            var to = monthEnd(mo);
            if (to >= today) to = App.addDays(today, -1);
            return daysData(mo + '-01', to, db).then(function (x) {
              return post(Object.assign({ months: [{ month: mo, orders: x.orders, expenses: x.expenses }] }, base));
            });
          });
        }, Promise.resolve());
      }).then(function () {
        Object.keys(sentDirty).forEach(function (d) { delete st.dirty[d]; });
        st.initDone = true;
        st.lastSentAt = Date.now();
        st.lastError = '';
        return { sent: true };
      });
    }).catch(function (e) {
      if (st) st.lastError = (e && e.name === 'AbortError') ? 'No reply from the server' : String((e && e.message) || e);
      return { error: st ? st.lastError : String(e) };
    }).then(function (r) {
      otherRunning = false;
      return (st ? db.setKV(KEY, st) : Promise.resolve()).then(function () { return r; });
    });
  };

  // ---------------------------------------------------------------- settings
  S.renderStatus = function (box) {
    if (!box) return;
    if (!on()) { box.hidden = true; box.innerHTML = ''; return; }
    var st = S.state || blank();
    var every = (Licence.state.syncMinutes || 60);
    box.hidden = false;
    box.innerHTML =
      '<table class="kv-table">' +
        '<tr><th>Owner dashboard</th><td><span class="badge good">On</span></td></tr>' +
        '<tr><th>Last sent</th><td>' + App.esc(st.lastSentAt ? App.fmtDateTime(st.lastSentAt) : 'not yet') + '</td></tr>' +
        (st.lastError ? '<tr><th>Last try</th><td><span class="badge warn">' + App.esc(st.lastError) + '</span></td></tr>' : '') +
      '</table>' +
      '<div class="btn-row"><button class="btn" data-sync-now>' + Icons.svg('upload') + 'Send now</button></div>' +
      '<p class="muted small">Bills, expenses and items of this shop are sent to the owner dashboard ' + (window.desktopApp ? 'about every ' + every + ' minutes' : 'within about a minute of each change') + ' when online. Item and rate changes made by the owner arrive here about every ' + every + ' minutes.</p>';
    var b = box.querySelector('[data-sync-now]');
    b.onclick = function () {
      b.disabled = true;
      S.run(true).then(function (r) {
        App.toast(r.error ? 'Could not send: ' + r.error : 'Sent to the owner dashboard', r.error ? 'warn' : 'ok');
      });
    };
  };

  // ---------------------------------------------------------------- timer
  S.start = function () {
    load().then(function () {
      function due() {
        if (!on() || !navigator.onLine) return;
        var every = (Licence.state.syncMinutes || 60) * 60e3;
        if (Date.now() - (S.state.lastTryAt || 0) >= every || S.state.lastTryAt > Date.now()) S.run(false);
      }
      // combined billing: the other shop's bills go out on the same timer
      function dueOther() {
        var c = window.Combo && Combo.partner;
        if (!c || !navigator.onLine) return;
        var every = (c.lic.syncMinutes || 60) * 60e3;
        if (Date.now() - (c.lastSyncTry || 0) >= every) { c.lastSyncTry = Date.now(); S.runOther(c.db, c.lic); }
      }
      setTimeout(function () { due(); dueOther(); }, 20000);
      setInterval(function () { due(); dueOther(); }, 60000);
      window.addEventListener('online', function () { if (S.state.lastError) setTimeout(function () { S.run(false); }, 5000); });
    });
  };

  window.Sync = S;
})();
