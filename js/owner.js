/*
 * Owner dashboard (owner.html): one login for an owner with several shops.
 * "All shops" shows today's figures of every shop side by side; choosing a shop opens that
 * shop's Reports, Orders, Expenses and Products (the same screens as in the shop's app).
 * Bills and expenses are view only; items and rates can be changed and reach the shop when it is online.
 */
(function () {
  'use strict';
  var esc = App.esc, $ = App.$;
  var KEY = 'ffp-owner-token', SHOP_KEY = 'ffp-owner-shop';
  var o = { token: '', overview: null, shop: '', month: {} };
  try { o.token = localStorage.getItem(KEY) || ''; o.shop = localStorage.getItem(SHOP_KEY) || ''; } catch (e) { /* private mode */ }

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
  DB.api = api;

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
        start();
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
    try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
    location.hash = '';
    loginView(msg);
  }

  // ---------------------------------------------------------------- shop switcher
  function shops() { return (o.overview && o.overview.shops) || []; }
  function curShop() { return shops().find(function (s) { return s.code === o.shop; }); }

  function drawSwitch() {
    var sel = $('#o-switch');
    sel.innerHTML = shops().map(function (s) {
      return '<option value="' + esc(s.code) + '"' + (s.code === o.shop ? ' selected' : '') + '>' + esc(s.shopName) + '</option>';
    }).join('');
    var s = curShop();
    $('#o-shop-note').innerHTML = s ? statusBadge(s) + ' <span class="muted">' + esc(updatedText(s)) + '</span>' : '';
  }

  function statusBadge(s) {
    if (s.status === 'blocked') return '<span class="badge bad">Licence blocked</span>';
    if (s.status === 'expired') return '<span class="badge bad">Licence expired</span>';
    return '';
  }
  function updatedText(s) {
    var at = (s.today && s.today.updatedAt) || s.lastSyncAt;
    if (!at) return 'No data received from this shop yet';
    return 'Data up to ' + (new Date(at).toDateString() === new Date().toDateString() ? App.fmtTime(at) + ' today' : App.fmtDateTime(at));
  }

  /** Loads the chosen shop's items and bill settings; the screens then show that shop. */
  function selectShop(code) {
    o.shop = code;
    try { localStorage.setItem(SHOP_KEY, code); } catch (e) { /* ignore */ }
    drawSwitch();
    var s = curShop();
    App.settings = Object.assign({}, App.DEFAULT_SETTINGS, { shopName: s ? s.shopName : '' });
    App.products = DB.setShop(code, null);
    App.applyLook();
    return api('catalog', { code: code }).then(function (c) {
      if (code !== o.shop) return;
      App.settings = Object.assign({}, App.DEFAULT_SETTINGS, c.settings || {}, { shopName: (c.settings && c.settings.shopName) || (s && s.shopName) || '' });
      App.products = DB.setShop(code, c);
      App.applyLook();
      document.title = 'Owner dashboard - ' + App.settings.shopName;
    });
  }

  DB.onItemsSaved = function () { App.toast('Saved. It reaches the shop when its billing app is next online.', 'ok'); };
  DB.onItemsFailed = function () { selectShop(o.shop).then(function () { if (App.current === 'products') App.refresh(); }); };

  // ---------------------------------------------------------------- all shops
  function money(n) { return App.money(n || 0); }

  function overviewPage(el) {
    var list = shops();
    var all = list.reduce(function (a, s) {
      var t = s.today || {};
      a.sales += t.sales || 0; a.bills += t.bills || 0; a.expenses += t.expenses || 0; a.due += (t.pay && t.pay.due) || 0;
      return a;
    }, { sales: 0, bills: 0, expenses: 0, due: 0 });
    el.innerHTML =
      '<div class="page-head"><div><h1>All shops</h1><p class="muted small">' + esc(App.fmtDate(Date.now())) + (o.overview && o.overview.owner ? ', ' + esc(o.overview.owner.name) : '') + '</p></div>' +
        '<div class="head-actions"><button class="btn" id="ov-refresh">' + Icons.svg('reprint') + 'Refresh</button></div></div>' +
      (list.length > 1 ?
        '<div class="kpis ov-total">' +
          '<div class="kpi"><span>Sales today, all shops</span><b>' + esc(money(all.sales)) + '</b></div>' +
          '<div class="kpi"><span>Bills today</span><b>' + all.bills + '</b></div>' +
          '<div class="kpi"><span>Expenses today</span><b>' + esc(money(all.expenses)) + '</b></div>' +
          '<div class="kpi' + (all.due > 0 ? ' warn' : '') + '"><span>Credit given today</span><b>' + esc(money(all.due)) + '</b></div>' +
        '</div>' : '') +
      OwnerPush.card() +
      advanceCard(list) +
      (list.length ? '<div class="ov-grid">' + list.map(shopCard).join('') + '</div>' :
        '<div class="empty"><h2>No shops yet</h2><p class="muted">Ask your software provider to add your shops to your login.</p></div>') +
      '<p class="muted small ov-note">Shops billing on the website, a tablet or a phone send each bill within about a minute; the Windows app sends about every ' + ((o.overview && o.overview.syncMinutes) || 60) + ' minutes. Only while the billing app is open and online. This page updates itself every 30 seconds. Figures are from the time shown on each shop.</p>';
    $('#ov-refresh', el).addEventListener('click', function (e) {
      e.currentTarget.disabled = true;
      loadOverview().then(function () { DB.forget(); o.month = {}; App.refresh(); });
    });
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
      return api('advance', { code: s.code }).then(function (r) {
        return (r.advance || []).map(function (e) { return Object.assign({ shopName: s.shopName }, e); });
      });
    })).then(function (x) { return x.reduce(function (a, y) { return a.concat(y); }, []); });
  };

  function shopCard(s) {
    var t = s.today || { pay: {} };
    var pay = t.pay || {};
    return '<section class="card ov-card">' +
      '<div class="ov-head"><h2>' + esc(s.shopName) + '</h2>' + statusBadge(s) + '</div>' +
      '<p class="muted small">' + esc(updatedText(s)) + '</p>' +
      '<div class="ov-big"><span>Sales today</span><b>' + esc(money(t.sales)) + '</b></div>' +
      '<div class="ov-row"><span>Bills</span><b>' + (t.bills || 0) + '</b></div>' +
      '<div class="ov-row"><span>Cash</span><b>' + esc(money(pay.cash)) + '</b></div>' +
      '<div class="ov-row"><span>UPI</span><b>' + esc(money(pay.upi)) + '</b></div>' +
      '<div class="ov-row"><span>Card</span><b>' + esc(money(pay.card)) + '</b></div>' +
      '<div class="ov-row"><span>Credit (due)</span><b>' + esc(money(pay.due)) + '</b></div>' +
      (pay.advance ? '<div class="ov-row"><span>Paid in advance</span><b>' + esc(money(pay.advance)) + '</b></div>' : '') +
      (t.advanceTaken ? '<div class="ov-row"><span>Advance taken today</span><b>' + esc(money(t.advanceTaken)) + '</b></div>' : '') +
      '<div class="ov-row"><span>Expenses today</span><b>' + esc(money(t.expenses)) + '</b></div>' +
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
      o.month[key] = { at: Date.now(), p: api('month', { code: code, month: mo }) };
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
      if (!curShop()) { el.innerHTML = '<div class="empty"><h2>No shop selected</h2></div>'; return; }
      render(el);
    };
  });

  function loadOverview() {
    return api('overview').then(function (r) {
      o.overview = r;
      lastLoad = Date.now();
      App.syncMinutes = r.syncMinutes;
      if (!curShop() && r.shops.length) o.shop = r.shops[0].code;
      $('#o-owner').textContent = r.owner.name;
      var words = String(r.owner.name || '').split(/\s+/).filter(Boolean);
      $('#o-mark').textContent = ((words[0] || 'F')[0] + (words[1] ? words[1][0] : '')).toUpperCase();
      drawSwitch();
      OwnerPush.start(r);
      return r;
    });
  }

  /** An order from a tapped notification: its details over the list. */
  function openOrder(id) {
    if (!o.token || !routerOn) return;
    App.go('advance');
    loadOverview().then(function () {
      var e = openAdvance().find(function (x) { return x.id === id; });
      return e || Advance.get(id);
    }).then(function (e) {
      if (e) Advance.open(e); else App.toast('This advance order is already billed or cancelled.', 'warn');
    }).catch(function (e) { App.toast(e.message, 'warn'); });
  }
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', function (e) { if (e.data && e.data.order) openOrder(String(e.data.order)); });

  // ---------------------------------------------------------------- start
  var routerOn = false;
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
  // All shops: updated every 30 seconds while the page is in view, and at once when it comes back into view
  var LIVE_MS = 30e3, lastLoad = 0, loading = false;
  // Reports and Orders of one shop: today's new bills appear by themselves too
  var LIVE_PAGES = ['reports', 'orders', 'expenses'];
  var lastCheck = 0;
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
  function liveUpdate() {
    if (!o.token || document.hidden || App.topModal() || loading) return;
    var page = App.current;
    if (page === 'overview' || page === 'advance') {
      if (Date.now() - lastLoad < LIVE_MS - 1000) return;
      loading = true;
      loadOverview().then(function () { if (App.current === page && !App.topModal()) redraw(page); }).catch(function () {}).then(function () { loading = false; lastLoad = Date.now(); });
      return;
    }
    if (LIVE_PAGES.indexOf(page) < 0 || typing() || Date.now() - lastCheck < LIVE_MS - 1000) return;
    loading = true;
    var code = o.shop;
    DB.checkLive().then(function (changed) {
      if (!changed || code !== o.shop) return;
      // the "Data up to" time under the shop name
      return loadOverview().catch(function () {}).then(function () {
        if (App.current === page && code === o.shop && !App.topModal() && !typing() && !document.hidden) redraw(page);
      });
    }).catch(function () {}).then(function () { loading = false; lastCheck = Date.now(); });
  }
  setInterval(liveUpdate, LIVE_MS);
  document.addEventListener('visibilitychange', liveUpdate);

  App.applyLook();
  start();
})();
