/*
 * Owner dashboard (owner.html): one login for an owner with several shops.
 * "All shops" shows today's figures of every shop side by side; choosing a shop opens that
 * shop's Reports, Orders, Expenses and Products (the same screens as in the shop's app).
 * Bills and expenses are view only; items and rates can be changed and reach the shop when it is online.
 *
 * Every read is counted by the server's storage. What was read is kept on this device and read again
 * only after the next of the CHECKS times, or when the owner presses Refresh. Refresh also asks the
 * shops' computers for their newest bills (sync.js, "the owner's Refresh") and waits for them.
 */
(function () {
  'use strict';
  var esc = App.esc, $ = App.$;
  var KEY = 'ffp-owner-token', SHOP_KEY = 'ffp-owner-shop', FRESH_KEY = 'ffp-owner-fresh';
  var o = { token: '', overview: null, shop: '', month: {}, freshAt: 0, missed: [] };
  try { o.token = localStorage.getItem(KEY) || ''; o.shop = localStorage.getItem(SHOP_KEY) || ''; o.freshAt = Number(localStorage.getItem(FRESH_KEY)) || 0; } catch (e) { /* private mode */ }

  App.ownerMode = true;
  App.homePage = 'overview';
  App.NAV.length = 0;
  [
    { id: 'overview', label: 'All shops', key: 'Ctrl+1' },
    { id: 'reports', label: 'Reports', key: 'Ctrl+2' },
    { id: 'orders', label: 'Orders', key: 'Ctrl+3' },
    { id: 'expenses', label: 'Expenses', key: 'Ctrl+4' },
    { id: 'products', label: 'Products', key: 'Ctrl+5' },
    { id: 'advance', label: 'Advance orders', key: 'Ctrl+6' }
  ].forEach(function (n) { App.NAV.push(n); });

  function api(action, payload) {
    return fetch('/api/owner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + o.token },
      body: JSON.stringify(Object.assign({ action: action }, payload || {})),
      cache: 'no-store'
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || !j.ok) {
          if (j.login) logout(j.error);
          var err = new Error(j.error || 'Could not reach the server (' + r.status + ')');
          err.status = r.status;
          throw err;
        }
        return j;
      });
    }, function () { throw new Error('No internet connection.'); });
  }

  // ---------------------------------------------------------------- what was read, kept on this device
  // [hour, minute] in India: five minutes after the shops send (TIMES in sync.js)
  var CHECKS = [[15, 35], [23, 5]], IST = 330 * 60e3;
  function lastCheck(now) {
    var day = Math.floor((now + IST) / 864e5) * 864e5 - IST, best = 0;
    CHECKS.forEach(function (c) {
      var t = day + (c[0] * 60 + c[1]) * 60e3;
      best = Math.max(best, t <= now ? t : t - 864e5);
    });
    return best;
  }
  /** Small key-value store in IndexedDB; in memory where the browser has none. */
  var Kept = (function () {
    var mem = {}, db = null;
    function open() {
      return db || (db = new Promise(function (ok) {
        try {
          var q = indexedDB.open('yumtrix-owner', 1);
          q.onupgradeneeded = function () { q.result.createObjectStore('kept'); };
          q.onsuccess = function () { ok(q.result); };
          q.onerror = q.onblocked = function () { ok(null); };
        } catch (e) { ok(null); }
      }));
    }
    function run(mode, job) {
      return open().then(function (d) {
        return d && new Promise(function (ok) {
          var t = d.transaction('kept', mode), q = job(t.objectStore('kept'));
          t.oncomplete = function () { ok(q.result); };
          t.onerror = t.onabort = function () { ok(undefined); };
        });
      }).catch(function () { /* the copy in memory is used */ });
    }
    return {
      get: function (k) { return mem[k] ? Promise.resolve(mem[k]) : run('readonly', function (s) { return s.get(k); }).then(function (v) { if (v && !mem[k]) mem[k] = v; return mem[k]; }); },
      set: function (k, v) { mem[k] = v; return run('readwrite', function (s) { return s.put(v, k); }); },
      del: function (k) { delete mem[k]; return run('readwrite', function (s) { return s.delete(k); }); },
      clear: function () { mem = {}; return run('readwrite', function (s) { return s.clear(); }); }
    };
  })();
  var READS = ['overview', 'month', 'catalog', 'advance'], asking = {};
  function keyOf(action, payload) { return action + JSON.stringify(payload || {}); }
  function isNew(v) { var now = Date.now(); return !!v && v.at <= now && v.at >= Math.max(lastCheck(now), o.freshAt); }

  /** The kept reply while it is new enough, otherwise from the server. force: always from the server. */
  function read(action, payload, force) {
    var k = keyOf(action, payload), token = o.token;
    if (asking[k] && !force) return asking[k].then(JSON.parse);
    var p = Kept.get(k).then(function (v) {
      if (!force && isNew(v)) return v.r;
      var at = Date.now();
      return api(action, payload).then(function (j) {
        j.readAt = at;
        var r = JSON.stringify(j);
        return (token === o.token ? Kept.set(k, { at: at, r: r }) : Promise.resolve()).then(function () { return r; });
      }, function (e) {
        // no internet or the server is busy: the older copy is better than nothing
        if (!force && v && (!e.status || e.status >= 500)) return v.r;
        throw e;
      });
    });
    asking[k] = p;
    var done = function () { if (asking[k] === p) delete asking[k]; };
    p.then(done, done);
    return p.then(JSON.parse);
  }
  DB.api = function (action, payload) {
    if (READS.indexOf(action) >= 0) return read(action, payload);
    if (action !== 'items') return api(action, payload);
    // the item list has changed at the server: read again when it is needed
    var drop = function () { return Kept.del(keyOf('catalog', { code: payload.code })); };
    return api(action, payload).then(function (r) { return drop().then(function () { return r; }); }, function (e) { return drop().then(function () { throw e; }); });
  };

  // ---------------------------------------------------------------- login
  function loginView(msg) {
    document.body.classList.add('owner-login');
    $('#o-shell').hidden = true;
    var box = $('#o-login');
    box.hidden = false;
    box.innerHTML =
      '<div class="lock-wrap"><form class="card lock-card" id="o-form" autocomplete="on">' +
        '<div class="lang-pick">' + I18N.selectHtml('o-lang-login') + '</div>' +
        '<div class="owner-login-head"><span class="brand-mark" aria-hidden="true">FF</span><div><h1>Owner dashboard</h1><p class="muted">Sales, bills and items of all your shops.</p></div></div>' +
        '<label class="field"><span>Mobile number</span><input class="input input-lg" name="phone" type="tel" inputmode="tel" autocomplete="username" required></label>' +
        '<label class="field"><span>Password</span><input class="input input-lg" name="password" type="password" autocomplete="current-password" required></label>' +
        '<p class="field-error" id="o-err" ' + (msg ? '' : 'hidden') + '>' + esc(msg || '') + '</p>' +
        '<div class="btn-row" style="margin-top:14px"><button class="btn btn-primary btn-lg-w">Log in</button></div>' +
        '<p class="muted small" style="margin-top:12px">Your login is given by your software provider.</p>' +
      '</form></div>';
    var f = $('#o-form');
    $('#o-lang-login').addEventListener('change', function (e) { I18N.set(e.target.value); });
    f.elements.phone.focus();
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = f.querySelector('button');
      btn.disabled = true;
      fetch('/api/owner', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ action: 'login', phone: f.elements.phone.value, password: f.elements.password.value })
      }).then(function (r) { return r.json().catch(function () { return { error: 'Server error' }; }); }).then(function (j) {
        if (!j.ok) throw new Error(j.error || 'Could not log in');
        o.token = j.token;
        try { localStorage.setItem(KEY, o.token); } catch (e2) { /* ignore */ }
        return Kept.clear().then(start);
      }).catch(function (e2) {
        btn.disabled = false;
        var err = $('#o-err'); err.textContent = e2.message === 'Failed to fetch' ? 'No internet connection.' : e2.message; err.hidden = false;
      });
    });
  }

  var loggedOut = false;
  function logout(msg) {
    if (loggedOut) return;
    loggedOut = true;
    o.token = '';
    OwnerPush.reset();
    Kept.clear();
    DB.forget(); o.overview = null; o.month = {};
    try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
    location.hash = '';
    loginView(msg);
  }

  // ---------------------------------------------------------------- shop switcher
  function shops() { return (o.overview && o.overview.shops) || []; }
  function curShop() { return shops().find(function (s) { return s.code === o.shop; }); }
  var ALL = '*'; // chosen in the shop list: all shops together
  function together() { return o.shop === ALL && shops().length > 1; }
  function togetherName() { return shops().length === 2 ? 'Both shops' : 'All shops'; }

  function drawSwitch() {
    var sel = $('#o-switch');
    sel.innerHTML = (shops().length > 1 ? '<option value="' + ALL + '"' + (o.shop === ALL ? ' selected' : '') + '>' + esc(I18N.t(togetherName())) + '</option>' : '') + shops().map(function (s) {
      return '<option value="' + esc(s.code) + '"' + (s.code === o.shop ? ' selected' : '') + '>' + esc(s.shopName) + '</option>';
    }).join('');
    drawNote();
  }
  function drawNote() {
    var s = curShop();
    if (together()) {
      // the older of the times: up to then the figures of every shop are complete
      var at = shops().map(sentAt).filter(Boolean).sort()[0];
      $('#o-shop-note').innerHTML = at ? '<span class="muted">' + esc(upTo(at)) + '</span>' : '';
      return;
    }
    $('#o-shop-note').innerHTML = s ? statusBadge(s) + ' <span class="muted">' + esc(updatedText(s)) + '</span>' : '';
  }

  function statusBadge(s) {
    if (s.status === 'blocked') return '<span class="badge bad">Licence blocked</span>';
    if (s.status === 'expired') return '<span class="badge bad">Licence expired</span>';
    return '';
  }
  function sentAt(s) { return (s.today && s.today.updatedAt) || s.lastSyncAt; }
  function updatedText(s) { return sentAt(s) ? upTo(sentAt(s)) : 'No data received from this shop yet'; }
  function upTo(at) {
    return 'Data up to ' + (new Date(at).toDateString() === new Date().toDateString() ? App.fmtTime(at) + ' today' : App.fmtDateTime(at));
  }

  /** Loads the chosen shop's items and bill settings; the screens then show that shop. */
  function selectShop(code) {
    o.shop = code;
    try { localStorage.setItem(SHOP_KEY, code); } catch (e) { /* ignore */ }
    drawSwitch();
    if (together()) return selectAll();
    var s = curShop();
    App.settings = Object.assign({}, App.DEFAULT_SETTINGS, { shopName: s ? s.shopName : '' });
    App.products = DB.setShop(code, null);
    App.applyLook();
    return read('catalog', { code: code }).then(function (c) {
      if (code !== o.shop) return;
      App.settings = Object.assign({}, App.DEFAULT_SETTINGS, c.settings || {}, { shopName: (c.settings && c.settings.shopName) || (s && s.shopName) || '' });
      App.products = DB.setShop(code, c);
      App.applyLook();
      document.title = 'Owner dashboard - ' + App.settings.shopName;
    });
  }

  /** All shops together: their bills, expenses and items joined (owner-db.js). */
  function selectAll() {
    var list = shops().map(function (s) { return { code: s.code, name: s.shopName }; });
    var names = list.map(function (s) { return s.name; }).join(' & ');
    var show = function () {
      // name and address: of all; tax settings: of the shop with a GSTIN
      var main = (list.find(function (s) { return s.settings && s.settings.gstin; }) || list[0]).settings || {};
      var each = function (k) { return list.map(function (s) { return (s.settings && s.settings[k]) || ''; }).filter(function (v, i, a) { return v && a.indexOf(v) === i; }); };
      var pre = each('billPrefix');
      App.settings = Object.assign({}, App.DEFAULT_SETTINGS, main, { shopName: names, gstin: each('gstin').join(', '), billPrefix: pre.length === 1 ? pre[0] : '' });
      App.products = DB.setShops(ALL, list);
      App.applyLook();
      document.title = 'Owner dashboard - ' + names;
    };
    show();
    return Promise.all(list.map(function (s) {
      return read('catalog', { code: s.code }).then(function (c) { s.settings = c.settings || {}; s.products = c.products || []; });
    })).then(function () { if (o.shop === ALL) show(); });
  }

  DB.onItemsSaved = function () { App.toast('Saved. It reaches the shop when its billing app is next online.', 'ok'); };
  DB.onItemsFailed = function () { selectShop(o.shop).then(function () { if (App.current === 'products') App.refresh(); }); };

  // ---------------------------------------------------------------- all shops
  function money(n) { return App.money(n || 0); }

  /** The day of the figures when it is not today (last night's check, seen in the morning). */
  function oldDay() {
    var d = o.overview && o.overview.today;
    return d && d < App.dateKey() ? new Date(d + 'T12:00:00').getTime() : 0;
  }

  /** The shops that did not answer the last Refresh. */
  function missedText() {
    return 'No reply from the billing device of ' + o.missed.join(', ') + '. The newest bills may be missing here. Open Yumtrix there with the internet on, then press Refresh again.';
  }

  function overviewPage(el) {
    var list = shops(), seen = {};
    var all = list.reduce(function (a, s) {
      var t = s.today || {};
      (t.combined || []).forEach(function (id) { if (seen[id]) a.bills--; seen[id] = 1; }); // a combined bill is one bill
      a.sales += t.sales || 0; a.bills += t.bills || 0; a.expenses += t.expenses || 0; a.due += (t.pay && t.pay.due) || 0;
      return a;
    }, { sales: 0, bills: 0, expenses: 0, due: 0 });
    var old = oldDay();
    drawNote();
    el.innerHTML =
      '<div class="page-head"><div><h1>All shops</h1><p class="muted small">' + esc(App.fmtDate(old || Date.now())) + (o.overview && o.overview.owner ? ', ' + esc(o.overview.owner.name) : '') + '</p></div></div>' +
      (old ? '<p class="notice">These are the sales of ' + esc(App.fmtDate(old)) + '. The sales of today come after 3:30 pm, or when you press Refresh.</p>' : '') +
      (o.missed.length ? '<p class="notice">' + esc(missedText()) + '</p>' : '') +
      (list.length > 1 ?
        '<div class="kpis ov-total">' +
          '<div class="kpi"><span>' + (old ? 'Sales, all shops' : 'Sales today, all shops') + '</span><b>' + esc(money(all.sales)) + '</b></div>' +
          '<div class="kpi"><span>' + (old ? 'Bills' : 'Bills today') + '</span><b>' + all.bills + '</b></div>' +
          '<div class="kpi"><span>' + (old ? 'Expenses' : 'Expenses today') + '</span><b>' + esc(money(all.expenses)) + '</b></div>' +
          '<div class="kpi' + (all.due > 0 ? ' warn' : '') + '"><span>' + (old ? 'Credit (due)' : 'Credit given today') + '</span><b>' + esc(money(all.due)) + '</b></div>' +
        '</div>' : '') +
      OwnerPush.card() +
      advanceCard(list) +
      (list.length ? '<div class="ov-grid">' + list.map(shopCard).join('') + '</div>' :
        '<div class="empty"><h2>No shops yet</h2><p class="muted">Ask your software provider to add your shops to your login.</p></div>') +
      '<p class="muted small ov-note">Each shop sends its bills at 3:30 pm and 11:00 pm, and advance orders within about a minute, while its billing app is open and online. This page checks for new bills at 3:35 pm and 11:05 pm. To get the newest bills at any other time, press Refresh: the shop sends them within about half a minute. Figures are from the time shown on each shop.</p>';
    el.addEventListener('click', function (e) {
      if (e.target.closest('[data-all-adv]')) return App.go('advance');
      var b = e.target.closest('[data-open]');
      if (!b) return;
      var go = function () { App.go(b.dataset.page); };
      if (b.dataset.open !== o.shop) selectShop(b.dataset.open).then(go, go); else go();
    });
    list.forEach(function (s) { monthFigures(s.code, el); });
    Advance.drawBadge(openAdvance());
  }

  // ---------------------------------------------------------------- advance orders
  /** Orders still to deliver, of all shops (sent with the overview). */
  function openAdvance() {
    return shops().reduce(function (a, s) {
      return a.concat((s.advance || []).map(function (e) { return Object.assign({ shopName: s.shopName }, e); }));
    }, []).sort(function (a, b) { return a.dueAt - b.dueAt; });
  }
  function advanceCard() {
    var all = openAdvance();
    if (!all.length) return '';
    var soon = Advance.soon(all).length;
    return '<section class="card adv-card"><div class="ov-head"><h2>Advance orders</h2>' +
      (soon ? '<span class="badge warn">' + soon + ' in next 24 hours</span>' : '<span class="badge">' + all.length + ' to deliver</span>') + '</div>' +
      all.slice(0, Math.max(3, Math.min(6, soon))).map(function (e) {
        return '<div class="adv-row"><div class="ov-head"><b>' + esc(Advance.when(e.dueAt)) + '</b>' + Advance.badge(e) + '</div>' +
          '<div class="notranslate">' + esc(e.customerName) + (e.customerPhone ? ' <span class="muted">' + esc(e.customerPhone) + '</span>' : '') + '</div>' +
          '<div class="muted small notranslate">' + esc(Advance.itemsText(e)) + '</div>' +
          '<div class="small"><span class="muted notranslate">' + esc(e.shopName) + '</span> <span>Balance ' + esc(money(e.total - (e.advance || 0))) + '</span></div></div>';
      }).join('') +
      '<button class="btn" data-all-adv>See all advance orders</button></section>';
  }
  // the page of the shop app, for all shops: the open orders of the overview, the others when asked for
  Advance.load = function () {
    return Promise.all(shops().map(function (s) {
      return read('advance', { code: s.code }).then(function (r) {
        return (r.advance || []).map(function (e) { return Object.assign({ shopName: s.shopName }, e); });
      });
    })).then(function (x) { return x.reduce(function (a, y) { return a.concat(y); }, []); });
  };

  function shopCard(s) {
    var t = s.today || { pay: {} }, old = oldDay();
    var pay = t.pay || {};
    return '<section class="card ov-card">' +
      '<div class="ov-head"><h2>' + esc(s.shopName) + '</h2>' + statusBadge(s) + '</div>' +
      '<p class="muted small">' + esc(updatedText(s)) + '</p>' +
      '<div class="ov-big"><span>' + (old ? 'Sales' : 'Sales today') + '</span><b>' + esc(money(t.sales)) + '</b></div>' +
      '<div class="ov-row"><span>Bills</span><b>' + (t.bills || 0) + '</b></div>' +
      '<div class="ov-row"><span>Cash</span><b>' + esc(money(pay.cash)) + '</b></div>' +
      '<div class="ov-row"><span>UPI</span><b>' + esc(money(pay.upi)) + '</b></div>' +
      '<div class="ov-row"><span>Card</span><b>' + esc(money(pay.card)) + '</b></div>' +
      '<div class="ov-row"><span>Credit (due)</span><b>' + esc(money(pay.due)) + '</b></div>' +
      (pay.advance ? '<div class="ov-row"><span>Paid in advance</span><b>' + esc(money(pay.advance)) + '</b></div>' : '') +
      (t.advanceTaken ? '<div class="ov-row"><span>' + (old ? 'Advance taken' : 'Advance taken today') + '</span><b>' + esc(money(t.advanceTaken)) + '</b></div>' : '') +
      '<div class="ov-row"><span>' + (old ? 'Expenses' : 'Expenses today') + '</span><b>' + esc(money(t.expenses)) + '</b></div>' +
      (t.cancelled ? '<div class="ov-row"><span>Cancelled bills</span><b class="warn-text">' + t.cancelled + '</b></div>' : '') +
      '<div class="ov-row ov-month" data-month="' + esc(s.code) + '"><span>Sales this month</span><b class="muted">...</b></div>' +
      '<div class="btn-row ov-actions">' +
        '<button class="btn btn-primary" data-open="' + esc(s.code) + '" data-page="reports">' + Icons.svg('reports') + 'Reports</button>' +
        '<button class="btn" data-open="' + esc(s.code) + '" data-page="orders">' + Icons.svg('orders') + 'Orders</button>' +
        '<button class="btn" data-open="' + esc(s.code) + '" data-page="products">' + Icons.svg('products') + 'Items</button>' +
      '</div>' +
    '</section>';
  }

  /** "Sales this month" on a shop card. */
  function monthFigures(code, el) {
    var mo = App.dateKey().slice(0, 7);
    var key = code + '|' + mo;
    if (!o.month[key] || Date.now() - o.month[key].at > 5 * 60e3) {
      o.month[key] = { at: Date.now(), p: read('month', { code: code, month: mo }) };
      o.month[key].p.catch(function () { delete o.month[key]; });
    }
    o.month[key].p.then(function (r) {
      var ok = (r.orders || []).filter(function (x) { return x.status !== 'cancelled'; });
      var sum = ok.reduce(function (a, x) { return a + (Number(x.total) || 0); }, 0);
      var exp = (r.expenses || []).reduce(function (a, x) { return a + (Number(x.amount) || 0); }, 0);
      var row = el.querySelector('[data-month="' + code + '"]');
      if (row) row.innerHTML = '<span>Sales this month</span><b>' + esc(money(sum)) + '</b>';
      if (row && exp) row.insertAdjacentHTML('afterend', '<div class="ov-row"><span>Expenses this month</span><b>' + esc(money(exp)) + '</b></div>');
    }).catch(function () {
      var row = el.querySelector('[data-month="' + code + '"] b');
      if (row) row.textContent = '-';
    });
  }

  App.pages.overview = { render: overviewPage };

  // the shop screens need a chosen shop
  ['reports', 'orders', 'expenses', 'products'].forEach(function (id) {
    var page = App.pages[id];
    var render = page.render;
    page.render = function (el) {
      if (together() && id === 'products') {
        el.innerHTML = '<div class="page-head"><div><h1>Products</h1></div></div><div class="empty"><h2>Choose a shop</h2><p class="muted">Each shop has its own items and rates.</p><div class="btn-row" style="justify-content:center">' +
          shops().map(function (s) { return '<button class="btn notranslate" data-pick="' + esc(s.code) + '">' + esc(s.shopName) + '</button>'; }).join('') + '</div></div>';
        el.querySelector('.btn-row').addEventListener('click', function (e) {
          var b = e.target.closest('[data-pick]');
          if (b) selectShop(b.dataset.pick).then(App.refresh, function (err) { App.toast(err.message, 'warn'); });
        });
        return;
      }
      if (!curShop() && !together()) { el.innerHTML = '<div class="empty"><h2>No shop selected</h2></div>'; return; }
      drawNote();
      render(el);
    };
  });

  function loadOverview(force) {
    return read('overview', null, force).then(function (r) {
      o.overview = r;
      App.syncMinutes = r.syncMinutes;
      if (!curShop() && !together() && r.shops.length) o.shop = r.shops[0].code;
      $('#o-owner').textContent = r.owner.name;
      var words = String(r.owner.name || '').split(/\s+/).filter(Boolean);
      $('#o-mark').textContent = ((words[0] || 'F')[0] + (words[1] ? words[1][0] : '')).toUpperCase();
      drawSwitch();
      OwnerPush.start(r, r.readAt > openedAt);
      return r;
    });
  }

  /** An order from a tapped notification: its details over the list. */
  function openOrder(id) {
    if (!o.token || !routerOn) return;
    App.go('advance');
    var find = function () { return openAdvance().find(function (x) { return x.id === id; }); };
    // an order taken after the last check is read now
    (find() ? Promise.resolve() : loadOverview(true)).then(function () { return find() || Advance.get(id); }).then(function (e) {
      if (e) Advance.open(e); else App.toast('This advance order is already billed or cancelled.', 'warn');
    }).catch(function (e) { App.toast(e.message, 'warn'); });
  }
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', function (e) { if (e.data && e.data.order) openOrder(String(e.data.order)); });

  // ---------------------------------------------------------------- start
  var routerOn = false, openedAt = Date.now();
  function start() {
    loggedOut = false;
    if (!o.token) return loginView();
    $('#o-login').hidden = true;
    document.body.classList.remove('owner-login');
    $('#o-shell').hidden = false;
    var lg = $('#o-lang');
    if (lg && !lg.firstChild) {
      lg.innerHTML = I18N.selectHtml('o-lang-sel');
      $('#o-lang-sel').addEventListener('change', function (e) { I18N.set(e.target.value); });
    }
    $('#page').innerHTML = '<div class="empty small">Loading...</div>';
    loadOverview().then(function (r) {
      return r.shops.length ? selectShop(o.shop) : null;
    }).then(function () {
      if (!routerOn) { routerOn = true; App.startRouter(); } else App.refresh();
      var id = new URLSearchParams(location.search).get('order');
      if (id) { history.replaceState(null, '', location.pathname + location.hash); openOrder(id); }
    }).catch(function (e) {
      if (!o.token) return;
      $('#page').innerHTML = '<div class="empty"><h2>Could not load</h2><p class="muted">' + esc(e.message) + '</p><p><button class="btn btn-primary" id="o-retry">Try again</button></p></div>';
      $('#o-retry').addEventListener('click', start);
    });
  }

  $('#o-switch').addEventListener('change', function (e) {
    selectShop(e.target.value).then(function () {
      if (App.current === 'overview') App.go('reports'); else App.refresh();
    }, function (err) { App.toast(err.message, 'warn'); });
  });
  $('#o-logout').addEventListener('click', function () { OwnerPush.off().then(function () { logout(); }); });
  // ---------------------------------------------------------------- new data: at the CHECKS times, or by Refresh
  var DATA_PAGES = ['overview', 'advance', 'reports', 'orders', 'expenses'], loading = false, triedAt = 0;
  function typing() {
    var a = document.activeElement;
    return !!(a && /INPUT|SELECT|TEXTAREA/.test(a.tagName) && a.closest('#page'));
  }
  /** Draws the page again, keeping where the owner had scrolled to. */
  function redraw(page) {
    var box = $('#page'), top = box ? box.scrollTop : 0, win = window.scrollY;
    App.refresh();
    [60, 400].forEach(function (ms) {
      setTimeout(function () {
        if (App.current !== page) return;
        var b = $('#page');
        if (b && b.scrollTop !== top) b.scrollTop = top;
        if (window.scrollY !== win) window.scrollTo(0, win);
      }, ms);
    });
  }
  /** Forgets what was read before the time at; the open page reads what it needs. */
  function renew(at) {
    o.freshAt = at; o.month = {};
    try { localStorage.setItem(FRESH_KEY, String(at)); } catch (e) { /* ignore */ }
    DB.forget();
  }
  var ASK_GAP = 2500, ASK_WAIT = 45e3;
  function pause(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  /** Reads the first page again and draws the open page. quiet: not over something the owner is doing. */
  function reload(quiet) {
    var at = Date.now();
    return loadOverview(true).then(function () {
      renew(at);
      if (App.current !== 'products') return true;
      return quiet || App.topModal() ? false : selectShop(o.shop).then(function () { return true; });
    }).then(function (draw) {
      if (!draw) return;
      (function wait(n) {
        if (App.topModal() || (quiet && typing())) { if (n && quiet) setTimeout(function () { wait(n - 1); }, 1000); return; }
        redraw(App.current);
      })(60);
    });
  }
  /** Waits for the bills of the shops that were asked; shows each shop's as they come. Resolves the codes that did not answer. */
  function waitForShops(ask) {
    var end = Date.now() + ASK_WAIT, left = ask.shops;
    function next() {
      if (!left.length || Date.now() > end || !o.token) return left;
      return pause(ASK_GAP).then(function () { return api('asked', { at: ask.at, shops: left }); }).then(function (r) {
        var now = left.filter(function (c) { return r.answered.indexOf(c) < 0; });
        if (now.length === left.length) return;
        return reload(true).then(function () { left = now; });
      }).catch(function () { /* asked again */ }).then(next);
    }
    return Promise.resolve(next());
  }
  $('#o-refresh').addEventListener('click', function (e) {
    var btn = e.currentTarget, label = btn.querySelector('span');
    if (loading || !o.token || !routerOn) return;
    loading = btn.disabled = true;
    label.textContent = 'Getting bills...';
    o.missed = [];
    api('ask').then(function (ask) {
      // what is in the cloud already is shown while the shops send
      return reload().then(function () { return waitForShops(ask); }).then(function (left) {
        if (!o.token) return;
        o.missed = shops().filter(function (s) { return left.indexOf(s.code) >= 0; }).map(function (s) { return s.shopName; });
        if (!o.missed.length) return App.toast(ask.shops.length ? 'The newest bills are here.' : 'Updated.', 'ok');
        if (App.current === 'overview' && !App.topModal()) redraw('overview'); else App.toast(missedText(), 'warn');
      });
    }).catch(function (e2) { if (o.token) App.toast(e2.message, 'warn'); })
      .then(function () { loading = btn.disabled = false; label.textContent = 'Refresh'; });
  });
  function check() {
    var now = Date.now(), page = App.current;
    if (!o.token || !routerOn || !o.overview || document.hidden || loading || App.topModal() || typing() || DATA_PAGES.indexOf(page) < 0) return;
    if (o.overview.readAt >= lastCheck(now) || now - triedAt < 10 * 60e3) return;
    loading = true; triedAt = now;
    loadOverview(true).then(function () {
      renew(now);
      if (App.current === page && !App.topModal() && !typing()) redraw(page);
    }).catch(function () { /* tried again in 10 minutes */ }).then(function () { loading = false; });
  }
  setInterval(check, 60e3);
  document.addEventListener('visibilitychange', check);

  App.applyLook();
  start();
})();
