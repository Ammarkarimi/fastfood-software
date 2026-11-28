/*
 * App core: state, settings, helpers, router, modals, toasts.
 * Pages register themselves in App.pages and are rendered into #page.
 */
(function () {
  'use strict';

  var DEFAULT_SETTINGS = {
    shopName: 'My Fast Food',
    tagline: 'Fresh & Hot',
    address: '',
    phone: '',
    gstin: '',
    footer: 'Thank you! Visit again 🙏',
    currency: '₹',
    locale: 'en-IN',
    taxEnabled: false,
    taxRate: 5,
    taxInclusive: true,
    taxLabel: 'GST',
    rounding: 1,                 // 0 = none, 0.5, 1, 5, 10
    upiId: '',
    upiName: '',
    showUpiOnReceipt: true,
    paperWidth: '80',            // '58' | '80' | 'a4'
    autoPrint: false,
    printTokenBig: true,
    tokenReset: 'daily',         // 'daily' | 'never'
    billPrefix: '',
    quickWeights: '50, 100, 200, 250, 500, 750, 1000, 2000',
    quickAmounts: '10, 20, 30, 50, 100, 200, 500',
    quickAddCount: true,         // tap a piece item = add 1 instantly
    defaultOrderType: 'Takeaway',
    orderTypes: 'Takeaway, Dine-in, Parcel, Delivery',
    theme: 'auto',               // 'auto' | 'light' | 'dark'
    pin: '',                     // owner PIN (empty = no lock)
    lastBackupAt: 0
  };

  var App = {
    pages: {},
    settings: Object.assign({}, DEFAULT_SETTINGS),
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    products: [],
    held: [],
    unlocked: false,
    current: null
  };

  // ---------------------------------------------------------------- helpers
  App.esc = function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  App.$ = function (sel, root) { return (root || document).querySelector(sel); };
  App.$$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  App.uid = function () {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  };
  App.num = function (v, fallback) {
    var n = parseFloat(String(v).replace(/,/g, ''));
    return isFinite(n) ? n : (fallback === undefined ? 0 : fallback);
  };
  App.list = function (csv) {
    return String(csv || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  };
  App.numList = function (csv) {
    return App.list(csv).map(Number).filter(function (n) { return n > 0; });
  };

  var moneyFmtCache = {};
  App.money = function (n, opts) {
    opts = opts || {};
    var s = App.settings;
    var dec = opts.decimals != null ? opts.decimals : 2;
    if (opts.auto) dec = Math.round(n * 100) % 100 === 0 ? 0 : 2;
    var key = s.locale + dec;
    if (!moneyFmtCache[key]) {
      try {
        moneyFmtCache[key] = new Intl.NumberFormat(s.locale || 'en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
      } catch (e) {
        moneyFmtCache[key] = new Intl.NumberFormat('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
      }
    }
    var v = Number(n) || 0;
    return (v < 0 ? '−' : '') + (s.currency || '') + moneyFmtCache[key].format(Math.abs(v));
  };
  App.priceTag = function (p) {
    return App.money(p.price, { auto: true }) + ' / ' + Pricing.perLabel(p);
  };

  // dates -------------------------------------------------------------------
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  App.dateKey = function (d) { d = d ? new Date(d) : new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  App.parseDateKey = function (k) { var p = k.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); };
  App.startOfDay = function (k) { return App.parseDateKey(k).getTime(); };
  App.endOfDay = function (k) { var d = App.parseDateKey(k); d.setDate(d.getDate() + 1); return d.getTime() - 1; };
  App.addDays = function (k, n) { var d = App.parseDateKey(k); d.setDate(d.getDate() + n); return App.dateKey(d); };
  App.fmtDate = function (t) {
    return new Date(t).toLocaleDateString(App.settings.locale || 'en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  };
  App.fmtTime = function (t) {
    return new Date(t).toLocaleTimeString(App.settings.locale || 'en-IN', { hour: '2-digit', minute: '2-digit' });
  };
  App.fmtDateTime = function (t) { return App.fmtDate(t) + ', ' + App.fmtTime(t); };

  // ---------------------------------------------------------------- toasts
  App.toast = function (msg, type) {
    var wrap = App.$('#toasts');
    var el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.setAttribute('role', 'status');
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(function () { el.classList.add('out'); }, 2600);
    setTimeout(function () { el.remove(); }, 3000);
  };

  // ---------------------------------------------------------------- modals
  var modalStack = [];
  /**
   * App.modal({ title, body (html), wide, onOpen(el), onClose(), footer (html) })
   * Returns { el, close }.
   */
  App.modal = function (opts) {
    var root = document.createElement('div');
    root.className = 'modal-backdrop';
    root.innerHTML =
      '<div class="modal ' + (opts.size ? 'modal-' + opts.size : '') + '" role="dialog" aria-modal="true" aria-label="' + App.esc(opts.title || '') + '">' +
        (opts.title !== false ? '<div class="modal-head"><h2>' + (opts.titleHtml || App.esc(opts.title || '')) + '</h2>' +
          '<button class="icon-btn modal-x" data-close aria-label="Close">✕</button></div>' : '') +
        '<div class="modal-body">' + (opts.body || '') + '</div>' +
        (opts.footer ? '<div class="modal-foot">' + opts.footer + '</div>' : '') +
      '</div>';
    document.body.appendChild(root);
    var handle = {
      el: root.querySelector('.modal'),
      closed: false,
      close: function (result) {
        if (handle.closed) return;
        handle.closed = true;
        root.classList.add('out');
        setTimeout(function () { root.remove(); }, 150);
        modalStack.splice(modalStack.indexOf(handle), 1);
        if (opts.onClose) opts.onClose(result);
      }
    };
    root.addEventListener('mousedown', function (e) { if (e.target === root && opts.dismissible !== false) handle.close(); });
    root.addEventListener('click', function (e) { if (e.target.closest('[data-close]')) handle.close(); });
    modalStack.push(handle);
    if (opts.onOpen) opts.onOpen(handle.el, handle);
    requestAnimationFrame(function () {
      root.classList.add('in');
      var f = handle.el.querySelector('[autofocus]');
      if (f) { f.focus(); if (f.select) f.select(); }
    });
    return handle;
  };
  App.topModal = function () { return modalStack[modalStack.length - 1]; };

  App.confirm = function (message, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var done = false;
      var m = App.modal({
        title: opts.title || 'Please confirm',
        size: 'sm',
        body: '<p class="confirm-msg">' + App.esc(message) + '</p>',
        footer: '<button class="btn" data-close>Cancel</button>' +
          '<button class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" data-ok autofocus>' + App.esc(opts.ok || 'OK') + '</button>',
        onOpen: function (el, h) {
          el.querySelector('[data-ok]').addEventListener('click', function () { done = true; h.close(); resolve(true); });
        },
        onClose: function () { if (!done) resolve(false); }
      });
      return m;
    });
  };

  App.prompt = function (message, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var done = false;
      App.modal({
        title: opts.title || message,
        size: 'sm',
        body: (opts.title ? '<p>' + App.esc(message) + '</p>' : '') +
          '<form data-form><input class="input input-lg" name="v" autocomplete="off" ' +
          (opts.type ? 'type="' + opts.type + '" ' : '') + (opts.inputmode ? 'inputmode="' + opts.inputmode + '" ' : '') +
          'value="' + App.esc(opts.value || '') + '" placeholder="' + App.esc(opts.placeholder || '') + '" autofocus></form>',
        footer: '<button class="btn" data-close>Cancel</button><button class="btn btn-primary" data-ok>' + App.esc(opts.ok || 'OK') + '</button>',
        onOpen: function (el, h) {
          var input = el.querySelector('input');
          function ok(e) { if (e) e.preventDefault(); done = true; var v = input.value; h.close(); resolve(v); }
          el.querySelector('[data-ok]').addEventListener('click', ok);
          el.querySelector('[data-form]').addEventListener('submit', ok);
        },
        onClose: function () { if (!done) resolve(null); }
      });
    });
  };

  /** Owner PIN gate. Resolves true if no PIN is set, already unlocked, or the right PIN is entered. */
  App.requirePin = function (reason) {
    if (!App.settings.pin || App.unlocked) return Promise.resolve(true);
    return new Promise(function (resolve) {
      var done = false;
      App.modal({
        title: 'Owner PIN',
        size: 'sm',
        body: '<p class="muted">' + App.esc(reason || 'Enter the owner PIN to continue.') + '</p>' +
          '<form data-form><input class="input input-lg pin-input" type="password" inputmode="numeric" maxlength="8" autocomplete="off" autofocus></form>' +
          '<p class="field-error" hidden>Wrong PIN, try again.</p>',
        footer: '<button class="btn" data-close>Cancel</button><button class="btn btn-primary" data-ok>Unlock</button>',
        onOpen: function (el, h) {
          var input = el.querySelector('input');
          function check(e) {
            if (e) e.preventDefault();
            if (input.value === String(App.settings.pin)) {
              App.unlocked = true; done = true; h.close(); updateLockBtn(); resolve(true);
            } else {
              el.querySelector('.field-error').hidden = false; input.value = ''; input.focus();
            }
          }
          el.querySelector('[data-ok]').addEventListener('click', check);
          el.querySelector('[data-form]').addEventListener('submit', check);
        },
        onClose: function () { if (!done) resolve(false); }
      });
    });
  };

  function updateLockBtn() {
    var b = App.$('#lock-btn');
    if (!b) return;
    b.hidden = !App.settings.pin;
    b.textContent = App.unlocked ? '🔓' : '🔒';
    b.title = App.unlocked ? 'Lock owner screens' : 'Owner screens are locked';
  }
  App.updateLockBtn = updateLockBtn;

  // ---------------------------------------------------------------- data
  App.saveSettings = function (patch) {
    Object.assign(App.settings, patch || {});
    moneyFmtCache = {};
    applyTheme();
    updateBrand();
    updateLockBtn();
    return DB.setKV('settings', App.settings);
  };

  App.saveProduct = function (p) {
    p.updatedAt = Date.now();
    var i = App.products.findIndex(function (x) { return x.id === p.id; });
    if (i >= 0) App.products[i] = p; else App.products.push(p);
    return DB.put('products', p);
  };
  App.deleteProduct = function (id) {
    App.products = App.products.filter(function (p) { return p.id !== id; });
    return DB.delete('products', id);
  };
  App.productById = function (id) {
    return App.products.find(function (p) { return p.id === id; });
  };
  App.sortedProducts = function (list) {
    return (list || App.products).slice().sort(function (a, b) {
      return (a.category || '').localeCompare(b.category || '') || (a.sort || 0) - (b.sort || 0) || a.name.localeCompare(b.name);
    });
  };
  App.categories = function () {
    var seen = {};
    App.products.forEach(function (p) { if (p.category) seen[p.category] = 1; });
    return Object.keys(seen).sort();
  };

  App.saveHeld = function () { return DB.setKV('held', App.held); };

  App.loadSample = function () {
    var now = Date.now();
    var list = window.SAMPLE_PRODUCTS.map(function (s, i) {
      return Object.assign({ id: App.uid() + i, active: true, trackStock: false, stock: 0, lowStock: 0, createdAt: now, updatedAt: now, sort: i }, s);
    });
    App.products = App.products.concat(list);
    return DB.putMany('products', list);
  };

  /** Next token / bill number. Resets every day if the setting says so. */
  App.nextBillNo = function () {
    return DB.getKV('counter', { day: '', n: 0, total: 0 }).then(function (c) {
      var today = App.dateKey();
      if (App.settings.tokenReset === 'daily' && c.day !== today) c.n = 0;
      c.day = today;
      c.n += 1;
      c.total = (c.total || 0) + 1;
      return DB.setKV('counter', c).then(function () { return c; });
    });
  };
  App.peekBillNo = function () {
    return DB.getKV('counter', { day: '', n: 0, total: 0 }).then(function (c) {
      if (App.settings.tokenReset === 'daily' && c.day !== App.dateKey()) return 1;
      return c.n + 1;
    });
  };

  App.adjustStock = function (items, sign) {
    var changed = [];
    items.forEach(function (it) {
      var p = App.productById(it.productId);
      if (p && p.trackStock) {
        p.stock = Pricing.round2((Number(p.stock) || 0) + sign * (Number(it.qty) || 0));
        changed.push(p);
      }
    });
    return changed.length ? DB.putMany('products', changed) : Promise.resolve();
  };

  // ---------------------------------------------------------------- theme / brand
  function applyTheme() {
    var t = App.settings.theme;
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
    else document.documentElement.removeAttribute('data-theme');
  }
  function updateBrand() {
    var n = App.$('#brand-name');
    if (n) n.textContent = App.settings.shopName || 'Fast Food POS';
    document.title = (App.settings.shopName || 'Fast Food') + ' · POS';
  }

  // ---------------------------------------------------------------- router
  var NAV = [
    { id: 'billing',  label: 'Billing',  icon: '🧾' },
    { id: 'orders',   label: 'Orders',   icon: '📋' },
    { id: 'products', label: 'Products', icon: '🍽️', locked: true },
    { id: 'expenses', label: 'Expenses', icon: '💸', locked: true },
    { id: 'reports',  label: 'Reports',  icon: '📊', locked: true },
    { id: 'settings', label: 'Settings', icon: '⚙️', locked: true }
  ];
  App.NAV = NAV;

  function renderNav() {
    var html = NAV.map(function (n) {
      return '<a href="#' + n.id + '" class="nav-item" data-nav="' + n.id + '"><span class="nav-ico" aria-hidden="true">' + n.icon + '</span><span class="nav-label">' + n.label + '</span></a>';
    }).join('');
    App.$('#nav').innerHTML = html;
  }

  function route() {
    var id = (location.hash || '#billing').slice(1).split('?')[0];
    var nav = NAV.find(function (n) { return n.id === id; });
    if (!nav || !App.pages[id]) { location.hash = '#billing'; return; }
    var go = function () {
      if (App.current && App.pages[App.current].leave) App.pages[App.current].leave();
      App.current = id;
      App.$$('.nav-item').forEach(function (a) { a.classList.toggle('active', a.dataset.nav === id); });
      // a fresh element each time, so listeners from the previous screen are dropped
      var old = App.$('#page');
      var page = old.cloneNode(false);
      old.parentNode.replaceChild(page, old);
      page.className = 'page page-' + id;
      document.body.dataset.page = id;
      App.pages[id].render(page);
      page.scrollTop = 0;
    };
    if (nav.locked) {
      App.requirePin('“' + nav.label + '” is for the owner. Enter PIN to open it.').then(function (ok) {
        if (ok) go(); else if (!App.current) { location.hash = '#billing'; } else { location.hash = '#' + App.current; }
      });
    } else go();
  }
  App.go = function (id) { if (location.hash === '#' + id) route(); else location.hash = '#' + id; };
  App.refresh = function () { if (App.current) route(); };

  // ---------------------------------------------------------------- clock
  function tick() {
    var c = App.$('#clock');
    if (c) {
      var d = new Date();
      c.textContent = d.toLocaleDateString(App.settings.locale || 'en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) + ' · ' + App.fmtTime(d);
    }
  }

  // ---------------------------------------------------------------- keyboard
  document.addEventListener('keydown', function (e) {
    var m = App.topModal();
    if (e.key === 'Escape' && m) { e.preventDefault(); m.close(); return; }
    if (!m && App.current && App.pages[App.current].onKey) App.pages[App.current].onKey(e);
  });

  // ---------------------------------------------------------------- first run
  function firstRun() {
    App.modal({
      title: 'Welcome! 👋',
      size: 'md',
      dismissible: false,
      body:
        '<p>This is your shop’s billing software. Everything is saved on this device — no internet needed.</p>' +
        '<form id="welcome-form" class="form-grid">' +
          '<label class="field span-2"><span>Shop name</span><input class="input" name="shopName" placeholder="e.g. Jay Ambe Khaman House" autofocus></label>' +
          '<label class="field span-2"><span>Phone (printed on bill)</span><input class="input" name="phone" inputmode="tel" placeholder="optional"></label>' +
        '</form>' +
        '<p class="muted small">Start with a sample menu (khaman, dhokla, samosa, chai…) and change the prices, or start with an empty menu and add your own items.</p>',
      footer: '<button class="btn" data-empty>Start empty</button><button class="btn btn-primary" data-sample>Load sample menu</button>',
      onOpen: function (el, h) {
        function finish(sample) {
          var f = new FormData(el.querySelector('#welcome-form'));
          var patch = { phone: (f.get('phone') || '').trim() };
          var name = (f.get('shopName') || '').trim();
          if (name) patch.shopName = name;
          Promise.all([App.saveSettings(patch), sample ? App.loadSample() : null, DB.setKV('setupDone', true)]).then(function () {
            h.close();
            App.toast(sample ? 'Sample menu loaded. Edit prices in Products.' : 'Add your first items in Products.', 'ok');
            App.go(sample ? 'billing' : 'products');
          });
        }
        el.querySelector('[data-sample]').addEventListener('click', function () { finish(true); });
        el.querySelector('[data-empty]').addEventListener('click', function () { finish(false); });
      }
    });
  }

  // ---------------------------------------------------------------- boot
  App.boot = function () {
    var setupDone = false;
    renderNav();
    App.$('#lock-btn').addEventListener('click', function () {
      if (App.unlocked) {
        App.unlocked = false; updateLockBtn(); App.toast('Owner screens locked');
        var nav = NAV.find(function (n) { return n.id === App.current; });
        if (nav && nav.locked) App.go('billing');
      } else App.requirePin();
    });

    DB.open().then(function () {
      return Promise.all([DB.getKV('settings', null), DB.getAll('products'), DB.getKV('held', []), DB.getKV('setupDone', false)]);
    }).then(function (r) {
      App.settings = Object.assign({}, DEFAULT_SETTINGS, r[0] || {});
      App.products = r[1] || [];
      App.held = r[2] || [];
      setupDone = r[3];
      applyTheme();
      updateBrand();
      updateLockBtn();
      tick();
      setInterval(tick, 15000);
      return App.restoreCart ? App.restoreCart() : null;
    }).then(function () {
      window.addEventListener('hashchange', route);
      route();
      if (!setupDone && App.products.length === 0) firstRun();
      if (DB.kind() === 'localstorage') App.toast('Using basic browser storage. Back up your data regularly.', 'warn');
    }).catch(function (err) {
      console.error(err);
      App.$('#page').innerHTML = '<div class="empty"><h2>Could not open storage</h2><p>' + App.esc(err && err.message) + '</p></div>';
    });

    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js').catch(function () { /* offline install is optional */ });
    }
  };

  window.App = App;
})();
