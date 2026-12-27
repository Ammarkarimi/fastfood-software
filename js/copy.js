/*
 * Second copy of the bills on this device, for when the browser's database is damaged or emptied,
 * e.g. by a power cut. Every bill, expense and advance order is also written to a file of its own
 * (copy-worker.js) at the moment it is saved; the last KEEP_DAYS days are kept. When the app opens,
 * bills missing in the database are put back from there and then sent to the cloud copy.
 *
 * It is found by the licence code, so it also works after the code had to be entered again.
 * It is part of this browser's data: clearing the browser data removes it too.
 */
(function () {
  'use strict';
  var KEEP_DAYS = 31, worker = null, calls = {}, nextId = 0;
  var C = { error: '' };

  function open() {
    if (worker !== null) return worker;
    worker = false;
    if (!/^https?:$/.test(location.protocol) || !window.Worker || !navigator.storage || !navigator.storage.getDirectory) return worker;
    try {
      worker = new Worker('js/copy-worker.js');
      worker.onmessage = function (e) {
        var c = calls[e.data.id];
        delete calls[e.data.id];
        if (c) { if (e.data.error) c.no(new Error(e.data.error)); else c.ok(e.data.r); }
      };
      worker.onerror = function () {
        Object.keys(calls).forEach(function (k) { calls[k].no(new Error('The second copy could not be started.')); });
        calls = {}; worker = false;
      };
    } catch (e) { worker = false; }
    return worker;
  }
  function call(job, x) {
    var w = open();
    if (!w) return Promise.reject(new Error('Not available in this browser.'));
    return new Promise(function (ok, no) {
      var id = ++nextId;
      calls[id] = { ok: ok, no: no };
      setTimeout(function () { if (calls[id]) { delete calls[id]; no(new Error('No answer from the disk.')); } }, 20000);
      w.postMessage({ id: id, job: job, x: x });
    });
  }

  function clean(code) { return String(code || '').toUpperCase().replace(/[^A-Z0-9-]/g, ''); }
  /** Licence code of the open shop (db null) or of another shop's data. */
  function codeOf(db) {
    if (!db) return Promise.resolve(clean(window.Licence && Licence.state && Licence.state.code));
    if (!db.copyCode) db.copyCode = db.getKV('licence', null).then(function (l) { return clean(l && l.code); });
    return db.copyCode;
  }
  function firstDay() { return App.addDays(App.dateKey(), 1 - KEEP_DAYS); }
  function dayOf(store, v) { return store === 'orders' ? (v.day || App.dateKey(v.createdAt)) : v.date; }

  function add(db, lines) {
    if (!lines.length || !open()) return Promise.resolve();
    return codeOf(db).then(function (code) {
      if (!code) return;
      return call('add', { code: code, day: App.dateKey(), lines: lines }).then(function () { C.error = ''; });
    }).catch(function (e) { C.error = e.message; console.error(e); });
  }

  /**
   * Called by db.js with every change. db: null for the open shop.
   * Resolves when it is on the disk. Billing does not wait for a new bill; for removed ones it does.
   */
  DB.wrote = function (db, op, store, v) {
    var from;
    if (store === 'kv') {
      if (v.key !== 'advance' || !Array.isArray(v.value)) return Promise.resolve();
      if (!v.value.length) return add(db, [{ clear: 'advance' }]);
      from = Date.now() - 60e3;
      return add(db, v.value.filter(function (e) { return e.updatedAt >= from; }).map(function (e) { return { s: 'advance', v: e }; }));
    }
    if (store !== 'orders' && store !== 'expenses') return Promise.resolve();
    if (op === 'delete') return add(db, [{ s: store, del: v }]);
    if (op === 'clear') return add(db, store === 'orders' ? [{ clear: store }, { clear: 'advance' }] : [{ clear: store }]);
    from = firstDay();
    return add(db, v.filter(function (x) { return dayOf(store, x) >= from; }).map(function (x) { return { s: store, v: x }; }));
  };

  /**
   * Compares one shop's database with the second copy, both ways: what is missing in the database
   * is put back, what is missing in the copy (e.g. the first time) is added to it.
   * Resolves { bills, others } put back.
   */
  function compare(db) {
    var d = db || DB, back = { bills: 0, others: 0 }, from = firstDay(), stamp = Sync.stamp;
    return codeOf(db).then(function (code) {
      if (!code) return back;
      return Promise.all([
        call('read', { code: code, from: from, prune: true }),
        d.range('orders', 'createdAt', App.startOfDay(from), Date.now() + 864e5),
        d.range('expenses', 'date', from, '9999'),
        d.getKV('advance', [])
      ]).then(function (r) {
        var x = r[0], adv = Array.isArray(r[3]) ? r[3] : [], lines = [];
        function byId(l) { var o = {}; l.forEach(function (v) { o[v.id] = v; }); return o; }
        var mine = { orders: byId(r[1]), expenses: byId(r[2]), advance: byId(adv) };
        var kept = { orders: byId(x.orders), expenses: byId(x.expenses), advance: byId(x.advance) };
        r[1].forEach(function (o) { var k = kept.orders[o.id]; if (!k || stamp(o) > stamp(k)) lines.push({ s: 'orders', v: o }); });
        r[2].forEach(function (e) { if (!kept.expenses[e.id]) lines.push({ s: 'expenses', v: e }); });
        adv.forEach(function (e) { var k = kept.advance[e.id]; if (!k || BackupCheck.advanceNewer(e, k)) lines.push({ s: 'advance', v: e }); });

        var orders = x.orders.filter(function (o) { var m = mine.orders[o.id]; return !m || stamp(o) > stamp(m); }).map(BackupCheck.order).filter(Boolean);
        var expenses = x.expenses.filter(function (e) { return !mine.expenses[e.id]; }).map(BackupCheck.expense).filter(Boolean);
        var advance = BackupCheck.advances(x.advance.filter(function (e) { var m = mine.advance[e.id]; return !m || BackupCheck.advanceNewer(e, m); }));
        back.bills = orders.length; back.others = expenses.length + advance.length;
        return add(db, lines).then(function () {
          if (!back.bills && !back.others) return;
          var days = {};
          orders.forEach(function (o) { days[dayOf('orders', o)] = 1; });
          expenses.forEach(function (e) { days[e.date] = 1; });
          return (orders.length ? d.putMany('orders', orders) : Promise.resolve()).then(function () {
            return expenses.length ? d.putMany('expenses', expenses) : null;
          }).then(function () {
            if (!advance.length) return;
            return d.getKV('advance', []).then(function (now) {
              var all = byId(Array.isArray(now) ? now : []);
              advance.forEach(function (e) { if (!all[e.id] || BackupCheck.advanceNewer(e, all[e.id])) all[e.id] = e; });
              return d.setKV('advance', Object.keys(all).map(function (k) { return all[k]; }));
            });
          }).then(function () { return Sync.nextNumbers(r[1].concat(orders), db); })
            .then(function () { return Sync.sendSoon(db, Object.keys(days)); });
        });
      });
    }).then(function () { return back; });
  }

  var job = null;
  /** All shops of this device, one after the other. Resolves { bills, others } put back. */
  C.check = function () {
    if (job) return job;
    var sum = { bills: 0, others: 0 };
    if (!open()) return Promise.resolve(sum);
    job = DB.shops.list().sort(function (a, b) { return b.current - a.current; }).reduce(function (chain, s) {
      return chain.then(function () { return s.current ? null : DB.shops.openOther(s.id); }).then(function (db) {
        return s.current || db ? compare(db) : null;
      }).then(function (r) { if (r) { sum.bills += r.bills; sum.others += r.others; } });
    }, Promise.resolve()).then(function () {
      if (sum.bills || sum.others) { App.updateStatus(); if (!App.topModal()) App.refresh(); }
      return sum;
    });
    var free = function () { job = null; };
    job.then(free, free);
    return job;
  };
  function text(r) {
    return !r.others ? (r.bills === 1 ? '1 bill was put back from the second copy.' : r.bills + ' bills were put back from the second copy.')
      : (r.bills + r.others) + ' entries were put back from the second copy.';
  }
  /** When the app opens, and after a licence code is entered. */
  C.start = function () {
    return C.check().then(function (r) { if (r.bills || r.others) App.toast(text(r), 'ok'); }, function (e) { C.error = e.message; console.error(e); });
  };

  /** The part in Settings, Backup and data. */
  C.html = function () { return open() ? '<div class="second-copy" id="s-copy"></div>' : ''; };
  C.draw = function (el) {
    if (!el) return;
    codeOf(null).then(function (code) { return call('read', { code: code, from: firstDay() }); }).then(function (x) {
      el.innerHTML = '<h2>Second copy on this computer</h2>' +
        '<p class="muted small">Each bill is also written to a second file at once. If the light goes and bills are missing, they come back when Yumtrix opens. Clearing the browser data removes this copy too.</p>' +
        '<p>' + (C.error ? '<span class="badge bad">Not saved</span> <span class="small">' + App.esc(C.error) + '</span>'
          : '<span class="badge good">On</span> <span class="small">' + x.orders.length + ' bills of the last ' + KEEP_DAYS + ' days</span>' + (x.at ? ' <span class="muted small">Last saved: ' + App.esc(App.fmtDateTime(x.at)) + '</span>' : '')) + '</p>' +
        '<button class="btn" data-copy-back>Bring back missing bills</button>';
      el.querySelector('[data-copy-back]').addEventListener('click', function (e) {
        e.currentTarget.disabled = true;
        C.check().then(function (r) {
          App.toast(r.bills || r.others ? text(r) : 'No bills are missing.', 'ok');
        }, function (e2) { App.toast('Could not read the second copy: ' + e2.message, 'warn'); }).then(function () { C.draw(document.getElementById('s-copy')); });
      });
    }).catch(function (e) { el.innerHTML = '<p class="muted small">Could not read the second copy: ' + App.esc(e.message) + '</p>'; });
  };

  // a shop removed from this device takes its second copy with it
  var remove = DB.shops.remove, removeAll = DB.shops.removeAll;
  DB.shops.remove = function (id) {
    return DB.shops.otherCodes().then(function (l) { return clean((l.find(function (s) { return s.id === id; }) || {}).code); }).then(function (code) {
      return remove.call(DB.shops, id).then(function (r) { return code && open() ? call('remove', { code: code }).then(function () { return r; }) : r; });
    });
  };
  DB.shops.removeAll = function () {
    return removeAll.call(DB.shops).then(function () { return open() ? call('remove', {}) : null; });
  };

  window.Copy = C;
})();
