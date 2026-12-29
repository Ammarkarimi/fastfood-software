/*
 * App core: state, settings, helpers, router, modals, toasts.
 * Pages register themselves in App.pages and are rendered into #page.
 */
(function () {
  'use strict';

  var DEFAULT_SETTINGS = {
    shopName: 'My Shop',
    tagline: '',
    address: '',
    phone: '',
    gstin: '',
    footer: 'Thank you. Visit again.',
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
    billLang: 'en',
    kotCopies: 2,                // KOTs printed for each saved bill (1 to 3)              // language on bills and KOTs: 'en' | 'hi' | 'gu'
    kotShopNames: true,          // combined bills: each shop's name above its items on the KOT
    printTokenBig: true,
    tokenReset: 'daily',         // 'daily' | 'never'
    billPrefix: '',
    quickWeights: '50, 100, 200, 250, 500, 750, 1000, 2000',
    quickAmounts: '10, 20, 30, 50, 100, 200, 500',
    quickAddCount: true,         // tap a piece item = add 1 instantly
    showPhotos: true,            // item photos on the billing screen
    defaultOrderType: 'Takeaway',
    orderTypes: 'Takeaway, Dine-in, Parcel, Delivery',
    itemCase: '',                // how item names are shown: '' as typed | 'camel' | 'upper' | 'first'
    theme: 'auto',               // 'auto' | 'light' | 'dark'
    pin: '',                     // legacy plain PIN (converted to pinHash at start-up)
    pinHash: '',                 // owner PIN, salted PBKDF2 hash (empty = no lock)
    directPrint: true,           // desktop app: print straight to the printer, no print dialog
    printKot: true,              // print a kitchen order ticket when a bill is saved
    printerName: '',             // desktop app: '' = system default printer
    lastBackupAt: 0
  };

  var App = {
    // touch screen (tablet): do not pop up the on-screen keyboard unless the user taps a field
    touch: !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches),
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
  /** An item or category name in the chosen style (Settings, Appearance). Only for showing: the saved name stays as typed. */
  App.nameCase = function (name, style) {
    var s = String(name == null ? '' : name);
    style = style == null ? App.settings.itemCase : style;
    if (style === 'upper') return s.toUpperCase();
    if (style !== 'camel' && style !== 'first') return s;
    s = s.toLowerCase();
    // a letter after another letter, a number or an apostrophe is inside a word: "100g", "Haldiram's"
    return style === 'camel' ? s.replace(/(^|[^\p{L}\p{M}\p{N}'\u2019])(\p{L})/gu, function (m, before, c) { return before + c.toUpperCase(); })
      : s.replace(/^([^\p{L}\p{N}]*)(\p{L})/u, function (m, before, c) { return before + c.toUpperCase(); });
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
  /** Focus a field, except on touch screens where it would cover the screen with the keyboard. */
  App.autoFocus = function (el) {
    if (!el || App.touch) return;
    el.focus();
    if (el.select) el.select();
  };
  // ---------------------------------------------------------------- item photos
  // product.image is 'lib:<id>' (built-in photo, see photo-library.js) or a JPEG/PNG/WebP data URL.
  var LIB = {};
  (window.PHOTO_LIBRARY || []).forEach(function (x) { LIB[x.id] = x; });
  var DATA_IMG = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/;
  App.photoSrc = function (image) {
    var s = String(image || '');
    if (s.indexOf('lib:') === 0) return LIB[s.slice(4)] ? LIB[s.slice(4)].file : '';
    return s.length < 600000 && DATA_IMG.test(s) ? s : '';
  };
  /** Photo of a product, or its initials on its colour when it has none. */
  App.photoHtml = function (p, cls) {
    var src = App.photoSrc(p && p.image);
    var words = String((p && p.name) || '').replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean); // 'Thepla (4 pcs)' -> T4, not T(
    var ini = ((words[0] || '?')[0] + (words[1] ? words[1][0] : '')).toUpperCase();
    return '<span class="ph ' + (cls || '') + '" style="--tile:' + App.safeColor(p && p.color) + '">' +
      (src ? '<img src="' + App.esc(src) + '" alt="" loading="lazy" decoding="async">' : '<b aria-hidden="true">' + App.esc(ini) + '</b>') + '</span>';
  };
  /** Built-in photo for an item name ('Samosa' -> 'lib:samosa'), or ''. */
  App.libraryMatch = function (name) {
    var n = String(name || '').trim().toLowerCase();
    var hit = (window.PHOTO_LIBRARY || []).find(function (x) { return x.match.indexOf(n) >= 0; });
    return hit ? 'lib:' + hit.id : '';
  };
  /** Give items without a photo the built-in photo that matches their name. Returns how many changed. */
  App.matchLibraryPhotos = function () {
    var changed = App.products.filter(function (p) {
      if (App.photoSrc(p.image)) return false;
      var m = App.libraryMatch(p.name);
      if (m) { p.image = m; return true; }
      return false;
    });
    return (changed.length ? DB.putMany('products', changed) : Promise.resolve()).then(function () { return changed.length; });
  };
  /** Read a photo file, crop it to a square and shrink it to 400 x 400 JPEG. */
  App.imageFromFile = function (file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type || '')) return reject(new Error('Please choose a photo (JPG or PNG).'));
      if (file.size > 30 * 1024 * 1024) return reject(new Error('This photo is too large.'));
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('This photo could not be read.')); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('This photo could not be read.')); };
        img.onload = function () {
          var size = 400, c = document.createElement('canvas');
          c.width = c.height = size;
          var s = Math.min(img.naturalWidth, img.naturalHeight);
          var g = c.getContext('2d');
          g.fillStyle = '#ffffff'; g.fillRect(0, 0, size, size);
          g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
          resolve(c.toDataURL('image/jpeg', 0.82));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  };
  /** Choose one of the built-in photos. Resolves 'lib:<id>' or null. */
  App.pickLibraryPhoto = function (suggest) {
    return new Promise(function (resolve) {
      var done = false;
      App.modal({
        title: 'Photo library',
        size: 'lg',
        body: '<div class="lib-grid">' + (window.PHOTO_LIBRARY || []).map(function (x) {
          return '<button type="button" class="lib-item ' + ('lib:' + x.id === suggest ? 'on' : '') + '" data-lib="' + App.esc(x.id) + '">' +
            '<img src="' + App.esc(x.file) + '" alt="" loading="lazy"><span>' + App.esc(x.name) + '</span></button>';
        }).join('') + '</div>',
        onOpen: function (el, h) {
          el.addEventListener('click', function (e) {
            var b = e.target.closest('[data-lib]');
            if (!b) return;
            done = true; h.close(); resolve('lib:' + b.dataset.lib);
          });
        },
        onClose: function () { if (!done) resolve(null); }
      });
    });
  };

  /** Only #rrggbb colours reach a style attribute (backup files can contain anything). */
  App.safeColor = function (c) { return /^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : '#c9a227'; };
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
    return (v < 0 ? '-' : '') + (s.currency || '') + moneyFmtCache[key].format(Math.abs(v));
  };
  App.priceTag = function (p) {
    if (Pricing.asksPrice(p)) return 'price asked at billing';
    return App.money(p.price, { auto: true }) + ' / ' + Pricing.perLabel(p);
  };

  // dates -------------------------------------------------------------------
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  App.dateKey = function (d) { d = d ? new Date(d) : new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  App.parseDateKey = function (k) { var p = k.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); };
  App.startOfDay = function (k) { return App.parseDateKey(k).getTime(); };
  App.endOfDay = function (k) { var d = App.parseDateKey(k); d.setDate(d.getDate() + 1); return d.getTime() - 1; };
  App.addDays = function (k, n) { var d = App.parseDateKey(k); d.setDate(d.getDate() + n); return App.dateKey(d); };
  /** Locale for dates: the bill language while a bill is drawn, else the screen language. */
  function dateLocale() {
    if (App.dateLang) return App.dateLang !== 'en' && window.I18N ? I18N.locale(App.dateLang) : (App.settings.locale || 'en-IN');
    if (window.I18N && I18N.lang() !== 'en') return I18N.locale();
    return App.settings.locale || 'en-IN';
  }
  App.locale = dateLocale;
  App.fmtDate = function (t) {
    return new Date(t).toLocaleDateString(dateLocale(), { day: '2-digit', month: 'short', year: 'numeric' });
  };
  App.fmtTime = function (t) {
    return new Date(t).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });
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
    while (wrap.children.length > 3) wrap.removeChild(wrap.firstChild);
    setTimeout(function () { el.classList.add('out'); }, 2600);
    setTimeout(function () { el.remove(); }, 3000);
  };

  // ---------------------------------------------------------------- modals
  var modalStack = [];
  /**
   * App.modal({ title, body (html), wide, onOpen(el), onClose(), footer (html) })
   * sticky: stays until a button in it closes it (no X, Esc or click beside it)
   * Returns { el, close }.
   */
  App.modal = function (opts) {
    var root = document.createElement('div');
    root.className = 'modal-backdrop';
    root.innerHTML =
      '<div class="modal ' + (opts.size ? 'modal-' + opts.size : '') + '" role="dialog" aria-modal="true" aria-label="' + App.esc(opts.title || '') + '">' +
        (opts.title !== false ? '<div class="modal-head"><h2>' + (opts.titleHtml || App.esc(opts.title || '')) + '</h2>' +
          (opts.sticky ? '' : '<button class="icon-btn modal-x" data-close aria-label="Close" title="Close (Esc)">' + Icons.svg('close') + '</button>') + '</div>' : '') +
        '<div class="modal-body">' + (opts.body || '') + '</div>' +
        (opts.footer ? '<div class="modal-foot">' + opts.footer + '</div>' : '') +
      '</div>';
    document.body.appendChild(root);
    var handle = {
      el: root.querySelector('.modal'),
      closed: false,
      sticky: !!opts.sticky,
      close: function (result) {
        if (handle.closed) return;
        handle.closed = true;
        root.classList.add('out');
        setTimeout(function () { root.remove(); }, 150);
        modalStack.splice(modalStack.indexOf(handle), 1);
        if (opts.onClose) opts.onClose(result);
      }
    };
    root.addEventListener('mousedown', function (e) { if (e.target === root && opts.dismissible !== false && !opts.sticky) handle.close(); });
    root.addEventListener('click', function (e) { if (e.target.closest('[data-close]')) handle.close(); });
    modalStack.push(handle);
    if (opts.onOpen) opts.onOpen(handle.el, handle);
    requestAnimationFrame(function () {
      root.classList.add('in');
      var f = handle.el.querySelector('[autofocus]');
      if (f && !(App.touch && f.hasAttribute('data-nokbd'))) { f.focus(); if (f.select) f.select(); }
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
        footer: '<button class="btn" data-close>' + App.esc(opts.cancel || 'Cancel') + '</button>' +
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
  // ---------------------------------------------------------------- owner PIN
  // The PIN is stored as a salted hash, so it is not readable in settings or backup files.
  var PIN_ITER = 100000;
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join(''); }
  function canHash() { return !!(window.crypto && window.crypto.subtle && window.TextEncoder); }
  function pbkdf2(pin, saltHex) {
    var enc = new TextEncoder();
    var salt = new Uint8Array(saltHex.match(/../g).map(function (h) { return parseInt(h, 16); }));
    return crypto.subtle.importKey('raw', enc.encode(String(pin)), 'PBKDF2', false, ['deriveBits']).then(function (key) {
      return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: PIN_ITER }, key, 256);
    }).then(hex);
  }
  /*
   * Opening lock: the PIN is asked when the app opens, once, until it is closed. It belongs to the
   * device, so it is kept beside the shop list and one PIN then counts for every shop on the device.
   */
  var OPEN_KEY = 'ffpos:openlock', RESET_KEY = 'ffpos:pinreset', SESSION_KEY = 'ffpos-open';
  var booted = false, opened = false; // the owner dashboard shares this file and never has this lock
  function openLock() {
    if (!booted) return null;
    try { var v = JSON.parse(localStorage.getItem(OPEN_KEY) || 'null'); return v && (v.pinHash || v.pin) ? v : null; } catch (e) { return null; }
  }
  App.openLockOn = function () { return !!openLock(); };
  App.setOpenLock = function (on) {
    try {
      if (on && App.hasPin()) {
        localStorage.setItem(OPEN_KEY, JSON.stringify({ pinHash: App.settings.pinHash, pin: App.settings.pin }));
        opened = true;
      } else localStorage.removeItem(OPEN_KEY);
    } catch (e) { /* storage blocked */ }
  };
  App.hasPin = function () { return !!(App.settings.pinHash || App.settings.pin); };
  /** Save a new owner PIN (hashed when the browser allows it). */
  App.setPin = function (pin) {
    var relock = function () { if (openLock()) App.setOpenLock(true); };
    if (!canHash()) return App.saveSettings({ pin: String(pin), pinHash: '' }).then(relock);
    var salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    return pbkdf2(pin, salt).then(function (h) { return App.saveSettings({ pinHash: 'pbkdf2$' + PIN_ITER + '$' + salt + '$' + h, pin: '' }); }).then(relock);
  };
  App.clearPin = function () {
    App.unlocked = false;
    var lock = openLock();
    if (lock) { // the other shops on this device drop this PIN too, when they are opened next
      try { localStorage.setItem(RESET_KEY, lock.pinHash || ''); } catch (e) { /* storage blocked */ }
      App.setOpenLock(false);
    }
    return App.saveSettings({ pin: '', pinHash: '' });
  };
  /** At start: with the opening lock on, this shop uses the same PIN; a PIN removed in another shop goes here too. */
  function sharePin() {
    var lock = openLock(), reset = '';
    try { reset = localStorage.getItem(RESET_KEY) || ''; } catch (e) { /* storage blocked */ }
    if (lock && (lock.pinHash !== App.settings.pinHash || lock.pin !== App.settings.pin)) return App.saveSettings({ pinHash: lock.pinHash || '', pin: lock.pin || '' });
    if (!lock && reset && App.settings.pinHash === reset) return App.saveSettings({ pinHash: '', pin: '' });
    return Promise.resolve();
  }
  function checkPin(input) {
    var ph = App.settings.pinHash;
    if (ph && canHash()) {
      var parts = ph.split('$');
      if (parts.length === 4 && parts[0] === 'pbkdf2') return pbkdf2(input, parts[2]).then(function (h) { return h === parts[3]; });
      return Promise.resolve(false);
    }
    return Promise.resolve(!!App.settings.pin && String(input) === String(App.settings.pin));
  }
  // too many wrong PINs: wait before the next try (kept across reloads)
  var PIN_MAX_TRIES = 5, PIN_WAIT_MS = 60000;
  function pinLock(v) {
    try {
      if (v === undefined) return JSON.parse(localStorage.getItem('ffpos:pinlock') || '{"n":0,"until":0}');
      localStorage.setItem('ffpos:pinlock', JSON.stringify(v));
    } catch (e) { /* storage blocked */ }
    return v || { n: 0, until: 0 };
  }

  /** One try at a PIN or code. verify() -> promise of true or false; shows the error in err. */
  function guarded(verify, err, wrong) {
    var say = function (t) { err.textContent = t; err.hidden = false; return false; };
    var lock = pinLock();
    if (lock.until > Date.now()) return Promise.resolve(say('Too many wrong PINs. Try again in ' + Math.ceil((lock.until - Date.now()) / 1000) + ' seconds.'));
    return verify().then(function (ok) {
      if (ok) { pinLock({ n: 0, until: 0 }); return true; }
      var n = (lock.n || 0) + 1, wait = n >= PIN_MAX_TRIES;
      pinLock({ n: wait ? 0 : n, until: wait ? Date.now() + PIN_WAIT_MS : 0 });
      return say(wait ? 'Too many wrong PINs. Try again in ' + (PIN_WAIT_MS / 1000) + ' seconds.' : wrong);
    });
  }

  /** The licence code of any shop on this device opens the app when the PIN is forgotten. */
  function checkCode(input) {
    var norm = function (c) { return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }, v = norm(input);
    return Promise.all([DB.getKV('licence', null), DB.shops.otherCodes()]).then(function (r) {
      return !!v && [r[0] && r[0].code].concat(r[1].map(function (x) { return x.code; })).some(function (c) { return norm(c) === v; });
    });
  }

  // reloading the page or switching shops is not "opening": the page that closes leaves a note for the next one
  function wasOpen() {
    try {
      var v = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
      sessionStorage.removeItem(SESSION_KEY);
      return v && Date.now() - v.t < 30000 && Date.now() >= v.t ? v : null;
    } catch (e) { return null; }
  }
  window.addEventListener('pagehide', function () {
    if (!opened || !openLock()) return;
    try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ t: Date.now(), all: App.unlocked })); } catch (e) { /* storage blocked */ }
  });

  /** Resolves when the app may open: no opening lock, a page change of an open app, or the right PIN. */
  function askOpen() {
    var before = wasOpen();
    if (!openLock()) return Promise.resolve();
    if (before) { opened = true; App.unlocked = !!before.all; return Promise.resolve(); }
    return new Promise(function (resolve) {
      var app = App.$('.app'), el = document.createElement('div'), forgot = false, busy = false;
      el.className = 'open-lock';
      el.innerHTML = '<form class="card open-card"><img src="icons/icon.svg" width="56" height="56" alt="">' +
        '<h1 class="notranslate">' + App.esc(App.settings.shopName || 'Yumtrix') + '</h1>' +
        '<p class="muted" data-msg></p>' +
        '<input class="input input-lg" autocomplete="off">' +
        '<p class="field-error" hidden></p>' +
        '<button class="btn btn-primary btn-lg" type="submit">Open</button>' +
        '<button class="link-btn" type="button" data-forgot></button></form>';
      var input = el.querySelector('input'), err = el.querySelector('.field-error');
      function draw() {
        el.querySelector('[data-msg]').textContent = forgot ? 'Enter the licence code of this shop. The PIN is then removed and you can set a new one.' : 'Enter the PIN to open';
        el.querySelector('[data-forgot]').textContent = forgot ? 'Back to PIN' : 'Forgot PIN?';
        input.type = forgot ? 'text' : 'password';
        input.inputMode = forgot ? 'text' : 'numeric';
        input.maxLength = forgot ? 24 : 8;
        input.classList.toggle('pin-input', !forgot);
        input.setAttribute('aria-label', forgot ? 'Licence code' : 'PIN');
        input.value = ''; err.hidden = true; input.focus();
      }
      // shortcuts of the app do nothing while it is locked
      function keys(e) { if (/^F\d+$/.test(e.key) && e.key !== 'F5' && e.key !== 'F11' || ((e.ctrlKey || e.altKey) && /^\d$/.test(e.key))) { e.preventDefault(); e.stopImmediatePropagation(); } }
      window.addEventListener('keydown', keys, true);
      app.inert = true; app.style.visibility = 'hidden';
      document.body.appendChild(el);
      draw();
      el.querySelector('[data-forgot]').addEventListener('click', function () { forgot = !forgot; draw(); });
      el.querySelector('form').addEventListener('submit', function (e) {
        e.preventDefault();
        if (busy || !input.value) return;
        busy = true;
        var v = input.value, byCode = forgot;
        guarded(function () { return byCode ? checkCode(v) : checkPin(v); }, err, byCode ? 'Wrong licence code, try again.' : 'Wrong PIN, try again.').then(function (ok) {
          busy = false;
          if (!ok) { input.value = ''; input.focus(); return; }
          return (byCode ? App.clearPin() : Promise.resolve()).then(function () {
            opened = true;
            App.unlocked = !byCode;
            window.removeEventListener('keydown', keys, true);
            app.inert = false; app.style.visibility = '';
            el.remove(); updateLockBtn();
            if (byCode) App.toast('PIN removed. Set a new one in Settings, Owner PIN.', 'warn');
            resolve();
          });
        }).catch(function (x) { busy = false; err.textContent = String(x && x.message || x); err.hidden = false; });
      });
    });
  }

  App.requirePin = function (reason) {
    if (!App.hasPin() || App.unlocked) return Promise.resolve(true);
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
          var input = el.querySelector('input'), err = el.querySelector('.field-error'), busy = false;
          function check(e) {
            if (e) e.preventDefault();
            if (busy || done) return;
            busy = true;
            guarded(function () { return checkPin(input.value); }, err, 'Wrong PIN, try again.').then(function (ok) {
              busy = false;
              if (ok) { App.unlocked = true; done = true; h.close(); updateLockBtn(); resolve(true); return; }
              input.value = ''; input.focus();
            });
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
    b.hidden = !App.hasPin();
    b.innerHTML = Icons.svg(App.unlocked ? 'unlock' : 'lock') + '<span>' + (App.unlocked ? 'Lock owner screens' : 'Owner screens locked') + '</span>';
    b.title = App.unlocked ? 'Lock Products, Reports and Settings' : 'Enter the owner PIN to unlock';
  }
  App.updateLockBtn = updateLockBtn;

  // ---------------------------------------------------------------- data
  /** quiet: not a change made by the user here (first setup, or taken from the cloud copy). */
  App.saveSettings = function (patch, quiet) {
    if (!quiet && window.Sync) Sync.changed(Object.keys(patch || {}).filter(function (k) { return patch[k] !== App.settings[k]; }));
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
    if (window.Sync) Sync.deleted(App.products.filter(function (p) { return p.id === id; }), App.products.filter(function (p) { return p.id !== id; }));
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

  /** first: loaded while setting up a device. Marked as older than any item the shop has on another device. */
  App.loadSample = function (first) {
    var now = Date.now();
    var list = window.SAMPLE_PRODUCTS.map(function (s, i) {
      return Object.assign({ id: App.uid() + i, active: true, trackStock: false, stock: 0, lowStock: 0, createdAt: now, updatedAt: first ? 1 : now, sort: i, image: App.libraryMatch(s.name) }, s);
    });
    App.products = App.products.concat(list);
    return DB.putMany('products', list);
  };

  // ---------------------------------------------------------------- menu from the seller
  /** Menu set up for this shop in the admin panel: { rev, count } or null. */
  App.shopMenu = function () {
    var m = window.Licence && Licence.state && Licence.state.menu;
    return m && m.count > 0 ? m : null;
  };
  /** Replaces the items on this device with the shop's menu. Resolves the number of items. */
  App.loadShopMenu = function (first) {
    return Licence.fetchMenu().then(function (res) {
      var now = Date.now();
      var list = (res.products || []).filter(function (p) { return p && p.id && p.name; }).map(function (p) {
        return Object.assign({}, p, { image: p.image || App.libraryMatch(p.name), updatedAt: first ? 1 : now });
      });
      if (!list.length) throw new Error('No menu has been set up for this shop.');
      if (window.Sync && !first) Sync.deleted(App.products.filter(function (p) { return !list.some(function (n) { return n.id === p.id; }); }), list);
      return Lost.keep().then(function () { return DB.clear('products'); }).then(function () { return DB.putMany('products', list); }).then(function () {
        App.products = list;
        return DB.setKV('menuRev', res.rev || 0);
      }).then(function () {
        App.refresh();
        return list.length;
      });
    });
  };
  App.askLoadShopMenu = function () {
    var m = App.shopMenu();
    if (!m) return Promise.resolve(false);
    return App.confirm('Load the menu set up for this shop (' + m.count + ' items)? The items on this screen are replaced by this menu. Bills already made are not changed.', { ok: 'Load menu', title: 'Shop menu' }).then(function (ok) {
      if (!ok) return false;
      return App.requirePin('Enter the owner PIN to change the menu.').then(function (pinOk) {
        if (!pinOk) return false;
        return App.loadShopMenu().then(function (n) { App.toast('Menu loaded: ' + n + ' items', 'ok'); return true; },
          function (err) { App.toast('Could not load the menu: ' + err.message, 'warn'); return false; });
      });
    });
  };
  /** After a licence check: a new menu from the seller is offered once. */
  App.menuCheck = function () {
    var m = App.shopMenu();
    if (!m || !setupDone) return;
    Promise.all([DB.getKV('menuRev', 0), DB.getKV('menuAsked', 0)]).then(function (r) {
      if (m.rev <= r[0] || m.rev <= r[1] || App.topModal()) return;
      return DB.setKV('menuAsked', m.rev).then(App.askLoadShopMenu);
    });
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
  /** A bill that could not be saved gives its number back, if no other bill took the next one. */
  App.releaseBillNo = function (taken) {
    return DB.getKV('counter', null).then(function (c) {
      if (!c || c.n !== taken.n || c.total !== taken.total) return;
      c.n -= 1;
      c.total -= 1;
      return DB.setKV('counter', c);
    }).catch(function () { /* keep the error of the bill itself */ });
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
        p.stockAt = Date.now();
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
    var name = App.settings.shopName || 'Yumtrix';
    var n = App.$('#brand-name');
    if (n) n.textContent = name;
    var mark = App.$('#brand-mark');
    if (mark) {
      var words = name.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean);
      mark.textContent = ((words[0] || 'F')[0] + (words[1] ? words[1][0] : (words[0] || 'FF')[1] || '')).toUpperCase();
    }
    document.title = name + ' - Yumtrix';
    if (DB.shops) { DB.shops.setName(App.settings.shopName); updateShopBtn(); }
  }

  // ---------------------------------------------------------------- several shops on one device
  function updateShopBtn() {
    var b = App.$('#shop-btn');
    if (!b || !DB.shops) return;
    var shops = DB.shops.list();
    b.innerHTML = Icons.svg('overview') + '<span>' + (shops.length > 1 ? 'Add or remove shop' : 'Add another shop') + '</span>';
    b.title = shops.length > 1 ? 'Add or remove a shop' : 'Add another shop';
    renderShopTabs(shops);
  }

  /** One tab per shop at the top of the sidebar; one click opens that shop. */
  function renderShopTabs(shops) {
    var box = App.$('#shop-tabs');
    if (!box) return;
    box.hidden = shops.length < 2;
    if (box.hidden) { box.innerHTML = ''; return; }
    var view = App.comboView();
    box.innerHTML = '<div class="shop-tabs-label">Shops</div>' + shops.map(function (x) {
      var name = (x.current ? (App.settings.shopName || x.name) : x.name) || 'New shop';
      var on = view !== null ? x.id === view : x.current;
      return '<button type="button" role="tab" class="shop-tab' + (on ? ' active' : '') + '" data-shop="' + App.esc(x.id) + '"' +
        ' aria-selected="' + (on ? 'true' : 'false') + '" title="' + App.esc(name) + '">' +
        '<span class="shop-tab-mark notranslate">' + App.esc(initials(name)) + '</span><span class="shop-tab-name notranslate">' + App.esc(name) + '</span></button>';
    }).join('');
  }
  function onShopTab(e) {
    var t = e.target.closest('[data-shop]');
    if (!t || t.classList.contains('active')) return;
    App.requirePin('Enter the owner PIN to switch to another shop.').then(function (ok) {
      if (!ok) return;
      var id = t.dataset.shop, view = App.comboView();
      App.comboView(null);
      // Combined billing: the partner shop's tab shows the same billing screen, which runs in the main tab.
      if (window.Combo && Combo.active() && Combo.partner.id === id) {
        App.comboView(id);
        updateShopBtn();
        if (App.current !== 'billing') App.go('billing');
      } else if (view !== null && id === DB.shops.current()) updateShopBtn();
      else DB.shops.switchTo(id);
    });
  }

  /** Partner shop shown on the main tab's combined billing screen (kept for this browser tab only). */
  App.comboView = function (id) {
    try {
      // stored with a mark in front: the first shop on a device has the id '' (empty)
      if (id === undefined) { var v = sessionStorage.getItem('ffpos-combo-view'); return v ? v.slice(1) : null; }
      if (id === null) sessionStorage.removeItem('ffpos-combo-view'); else sessionStorage.setItem('ffpos-combo-view', '#' + id);
    } catch (e) { return null; }
  };

  /** Shop switcher: every shop has its own licence, items, bills, reports and PIN. */
  App.openShops = function () {
    var shops = DB.shops.list();
    App.modal({
      title: 'Shops on this ' + (window.desktopApp ? 'computer' : 'device'),
      size: 'md',
      body: '<div class="shop-list">' + shops.map(function (x) {
          var name = x.current ? (App.settings.shopName || x.name) : x.name;
          return '<div class="shop-row' + (x.current ? ' current' : '') + '">' +
            '<span class="ph shop-ph" style="--tile:#3a78a8"><b>' + App.esc(initials(name || 'New shop')) + '</b></span>' +
            '<span class="shop-row-name"><b' + (name ? ' class="notranslate"' : '') + '>' + App.esc(name || 'New shop (not set up yet)') + '</b></span>' +
            (x.current ? '<span class="badge good">In use</span>' :
              '<button class="btn btn-primary" data-open="' + App.esc(x.id) + '">Open</button>' +
              '<button class="icon-btn" data-remove="' + App.esc(x.id) + '" title="Remove from this device" aria-label="Remove ' + App.esc(name) + ' from this device">' + Icons.svg('trash') + '</button>') +
          '</div>';
        }).join('') + '</div>' +
        '<p class="muted small">Each shop has its own licence code, items, rates, bills, reports and owner PIN. Bills of one shop never mix with another. ' +
        'Switching opens the other shop at once; the cart of this shop is kept.</p>',
      footer: '<button class="btn" data-add>' + Icons.svg('plus') + 'Add another shop</button><span class="spacer"></span><button class="btn" data-close>Close</button>',
      onOpen: function (el, h) {
        el.addEventListener('click', function (e) {
          var open = e.target.closest('[data-open]'), rem = e.target.closest('[data-remove]');
          if (open) {
            App.requirePin('Enter the owner PIN to switch to another shop.').then(function (ok) {
              if (ok) DB.shops.switchTo(open.dataset.open);
            });
          } else if (rem) {
            var x = shops.find(function (s) { return s.id === rem.dataset.remove; });
            App.requirePin('Enter the owner PIN to remove a shop.').then(function (ok) {
              if (!ok) return;
              App.confirm('Remove ' + (x.name || 'this shop') + ' from this ' + (window.desktopApp ? 'computer' : 'device') + '? All its bills, items and settings on this device are deleted. Take a backup in that shop first if you need its data.', { ok: 'Remove', danger: true, title: 'Remove shop' }).then(function (yes) {
                if (!yes) return;
                DB.shops.remove(x.id).then(function () { h.close(); updateShopBtn(); App.toast('Removed ' + (x.name || 'shop')); App.openShops(); }, function (err) { App.toast(err.message, 'warn'); });
              });
            });
          } else if (e.target.closest('[data-add]')) {
            App.requirePin('Enter the owner PIN to add a shop.').then(function (ok) {
              if (!ok) return;
              App.confirm('Add another shop on this ' + (window.desktopApp ? 'computer' : 'device') + '? It opens empty: enter that shop\'s licence code, then set up its items. You can come back to this shop any time with Switch shop.', { ok: 'Add shop', title: 'Add another shop' }).then(function (yes) {
                if (!yes) return;
                try { DB.shops.switchTo(DB.shops.add('')); } catch (err) { App.toast(err.message, 'warn'); }
              });
            });
          }
        });
      }
    });
  };
  function initials(name) {
    var words = String(name).replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean);
    return ((words[0] || 'S')[0] + (words[1] ? words[1][0] : (words[0] || '')[1] || '')).toUpperCase();
  }

  /** Status bar: today's bills and sales. */
  App.updateStatus = function () {
    var k = App.dateKey();
    return DB.range('orders', 'createdAt', App.startOfDay(k), App.endOfDay(k)).then(function (list) {
      var ok = list.filter(function (o) { return o.status !== 'cancelled'; });
      var sum = ok.reduce(function (a, o) { return a + o.total; }, 0);
      var el = App.$('#sb-today');
      if (el) el.textContent = 'Today: ' + ok.length + ' bill' + (ok.length === 1 ? '' : 's') + ', ' + App.money(sum);
    });
  };

  // ---------------------------------------------------------------- router
  var NAV = [
    { id: 'billing',  label: 'Billing',  key: 'Ctrl+1' },
    { id: 'orders',   label: 'Orders',   key: 'Ctrl+2' },
    { id: 'advance',  label: 'Advance orders', key: 'Ctrl+7' },
    { id: 'products', label: 'Products', key: 'Ctrl+3', locked: true },
    { id: 'expenses', label: 'Expenses', key: 'Ctrl+4', locked: true },
    { id: 'reports',  label: 'Reports',  key: 'Ctrl+5', locked: true },
    { id: 'settings', label: 'Settings', key: 'Ctrl+6', locked: true }
  ];
  App.NAV = NAV;

  function renderNav() {
    var html = NAV.map(function (n) {
      return '<a href="#' + n.id + '" class="nav-item" data-nav="' + n.id + '" title="' + n.label + ' (' + n.key + ')">' + Icons.svg(n.id) + '<span class="nav-label">' + n.label + '</span></a>';
    }).join('');
    App.$('#nav').innerHTML = html;
  }

  function route() {
    if (DB.shops && DB.shops.leaving) return; // the owner dashboard has no DB.shops
    var home = App.homePage || 'billing';
    var id = (location.hash || '#' + home).slice(1).split('?')[0];
    var nav = NAV.find(function (n) { return n.id === id; });
    if (!nav || !App.pages[id]) { location.hash = '#' + home; return; }
    // leaving the combined billing screen while the partner shop's tab is selected: open that shop
    var view = App.comboView();
    if (view !== null && id !== 'billing' && id !== 'advance' && DB.shops.list().some(function (x) { return x.id === view; })) { App.comboView(null); DB.shops.switchTo(view, '#' + id); return; }
    var go = function () {
      if (App.current && App.pages[App.current].leave) App.pages[App.current].leave();
      App.current = id;
      App.$$('.nav-item').forEach(function (a) { a.classList.toggle('active', a.dataset.nav === id); });
      // a fresh element each time, so listeners from the previous screen are dropped
      var old = App.$('#page');
      var page = old.cloneNode(false);
      old.parentNode.replaceChild(page, old);
      var locked = window.Licence && Licence.GATED.indexOf(id) >= 0 && Licence.locked();
      page.className = 'page page-' + (locked ? 'locked' : id);
      document.body.dataset.page = id;
      var keys = App.$('#sb-keys');
      if (keys) keys.textContent = App.pages[id].keys || '';
      if (locked) Licence.renderLock(page); else App.pages[id].render(page);
      page.scrollTop = 0;
    };
    if (nav.locked) {
      App.requirePin('Enter the owner PIN to open ' + nav.label + '.').then(function (ok) {
        if (ok) go(); else if (!App.current) { location.hash = '#billing'; } else { location.hash = '#' + App.current; }
      });
    } else go();
  }
  App.go = function (id) { if (location.hash === '#' + id) route(); else location.hash = '#' + id; };
  /** For other screens built from these pages (owner dashboard): fill App.NAV first. */
  App.startRouter = function () { renderNav(); window.addEventListener('hashchange', route); route(); };
  App.applyLook = function () { moneyFmtCache = {}; applyTheme(); updateBrand(); };
  App.refresh = function () { if (App.current) route(); };

  // ---------------------------------------------------------------- clock
  function tick() {
    var c = App.$('#clock');
    if (c) {
      var d = new Date();
      c.textContent = d.toLocaleDateString(App.locale(), { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }) + '  ' + App.fmtTime(d);
    }
  }

  // ---------------------------------------------------------------- keyboard
  document.addEventListener('keydown', function (e) {
    var m = App.topModal();
    if (e.key === 'Escape' && m) { e.preventDefault(); if (!m.sticky) m.close(); return; }
    var to = !m && (e.ctrlKey || e.metaKey) && !e.altKey && /^[1-9]$/.test(e.key) && NAV.find(function (n) { return n.key === 'Ctrl+' + e.key; });
    if (to) { e.preventDefault(); App.go(to.id); return; }
    // no page shortcuts (F2 pay, F4 hold ...) while the page is replaced by the licence screen
    var gated = window.Licence && Licence.GATED.indexOf(App.current) >= 0 && Licence.locked();
    if (!m && !gated && App.current && App.pages[App.current].onKey) App.pages[App.current].onKey(e);
  });

  // ---------------------------------------------------------------- first run
  function firstRun(prefill) {
    prefill = prefill || {};
    var shopMenu = App.shopMenu();
    App.modal({
      title: 'Shop setup',
      size: 'md',
      dismissible: false,
      body:
        '<form id="welcome-form" class="form-grid">' +
          '<label class="field span-2"><span>Shop name</span><input class="input" name="shopName" placeholder="Shop name as printed on the bill" value="' + App.esc(prefill.shopName || '') + '" autofocus></label>' +
          '<label class="field"><span>Phone</span><input class="input" name="phone" inputmode="tel" value="' + App.esc(prefill.phone || '') + '"></label>' +
          '<label class="field"><span>GSTIN</span><input class="input" name="gstin"></label>' +
          '<label class="field span-2"><span>Address</span><input class="input" name="address"></label>' +
          '<fieldset class="field span-2 radio-group"><legend>Menu</legend>' +
            (shopMenu ? '<label class="check"><input type="radio" name="menu" value="shop" checked> <span>Use the menu set up for this shop (' + shopMenu.count + ' items)</span></label>' : '') +
            '<label class="check"><input type="radio" name="menu" value="sample"' + (shopMenu ? '' : ' checked') + '> <span>Start with a sample farsan menu (prices can be changed)</span></label>' +
            '<label class="check"><input type="radio" name="menu" value="empty"> <span>Start with an empty menu</span></label>' +
          '</fieldset>' +
        '</form>' +
        '<p class="muted small">You can change all of this later in Settings.</p>',
      footer: '<button class="btn btn-primary" data-ok>Continue</button>',
      onOpen: function (el, h) {
        var form = el.querySelector('#welcome-form');
        var started = false;
        function finish(e) {
          if (e) e.preventDefault();
          if (started) return; // load the sample menu only once
          started = true;
          var f = new FormData(form);
          var choice = f.get('menu'), sample = choice === 'sample';
          var patch = { phone: (f.get('phone') || '').trim(), gstin: (f.get('gstin') || '').trim(), address: (f.get('address') || '').trim() };
          var name = (f.get('shopName') || '').trim();
          if (name) patch.shopName = name;
          setupDone = true;
          var menu = choice === 'shop' ? App.loadShopMenu(true).then(function (n) {
            return DB.setKV('menuAsked', shopMenu.rev).then(function () { return n; });
          }, function (err) { return { error: err }; }) : null;
          Promise.all([App.saveSettings(patch, true), sample ? App.loadSample(true) : null, DB.setKV('setupDone', true), menu]).then(function (r) {
            h.close();
            var got = r[3];
            if (choice === 'shop' && typeof got === 'number') { App.toast('Menu loaded: ' + got + ' items', 'ok'); App.go('billing'); return; }
            if (choice === 'shop') App.toast('Could not load the shop menu (' + got.error.message + '). Load it later in Settings, Backup and data.', 'warn');
            else App.toast(sample ? 'Sample menu added. Prices can be changed in Products.' : 'Add your items in Products.', 'ok');
            App.go(sample ? 'billing' : 'products');
          });
        }
        el.querySelector('[data-ok]').addEventListener('click', finish);
        form.addEventListener('submit', finish);
      }
    });
  }

  // ---------------------------------------------------------------- boot
  /** Status bar: licence state. */
  App.updateLicenceStatus = function () {
    var el = App.$('#sb-licence');
    if (!el || !window.Licence) return;
    var st = Licence.statusText();
    el.textContent = st.text;
    el.className = 'sb-licence ' + (st.cls || '');
  };

  var setupDone = false;
  /** After a licence code is accepted: shop setup on a new install, otherwise reload the screen. */
  /** Shop setup finished on this device (first-run window, a restore, or items already there). */
  App.isSetUp = function () { return setupDone || App.products.length > 0; };

  App.afterActivation = function (res) {
    App.updateLicenceStatus();
    App.refresh();
    if (window.Copy && (setupDone || App.products.length)) Copy.start();
    if (setupDone || App.products.length) return;
    // a new or replaced device: the shop's cloud copy first, if there is one
    var offer = window.Sync && Sync.offerRestore ? Sync.offerRestore() : Promise.resolve(false);
    offer.catch(function () { return false; }).then(function (restored) {
      if (!restored && window.Copy) Copy.start();
      if (!restored && !setupDone && App.products.length === 0) firstRun(res || {});
    });
  };

  App.boot = function () {
    booted = true;
    renderNav();
    var shopBtn = App.$('#shop-btn');
    if (shopBtn) { updateShopBtn(); shopBtn.addEventListener('click', App.openShops); }
    var shopTabs = App.$('#shop-tabs');
    if (shopTabs) shopTabs.addEventListener('click', onShopTab);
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
      // earlier defaults
      if (App.settings.footer === 'Thank you! Visit again \ud83d\ude4f') App.settings.footer = DEFAULT_SETTINGS.footer;
      if (App.settings.tagline === 'Fresh & Hot') App.settings.tagline = '';
      // PIN saved by an older version in plain text: store it hashed
      if (App.settings.pin && !App.settings.pinHash && window.crypto && crypto.subtle) App.setPin(App.settings.pin);
      setupDone = !!r[3];
      applyTheme();
      return sharePin().then(askOpen).then(function () { return r; });
    }).then(function (r) {
      App.products = r[1] || [];
      App.held = r[2] || [];
      // items without a photo get the built-in photos once per photo set (2: shop menu photos);
      // items that already have a photo, including the owner's own, are left as they are
      var PHOTO_SET = 2;
      DB.getKV('photosMatched', false).then(function (done) {
        if ((done === true ? 1 : Number(done) || 0) >= PHOTO_SET) return;
        return App.matchLibraryPhotos().then(function (n) {
          DB.setKV('photosMatched', PHOTO_SET);
          if (n && App.current === 'billing') App.refresh();
        });
      });
      updateBrand();
      updateLockBtn();
      App.updateStatus();
      var sto = App.$('#sb-storage');
      if (sto) sto.textContent = window.desktopApp ? 'Data saved on this computer' : 'Data saved in this browser';
      tick();
      setInterval(tick, 15000);
      return Promise.all([App.restoreCart ? App.restoreCart() : null, window.Licence ? Licence.load() : null]);
    }).then(function () {
      window.addEventListener('hashchange', route);
      route();
      var licMode = window.Licence ? Licence.info().mode : 'ok';
      if (licMode !== 'none' && !setupDone && App.products.length === 0) firstRun();
      App.updateLicenceStatus();
      var combo = window.Combo ? Combo.init() : null;
      Promise.resolve(combo).then(function () { if (window.Advance) Advance.start(); });
      if (window.Licence) Licence.start();
      if (window.Copy) Copy.start();
      if (DB.kind() === 'localstorage') App.toast('Limited browser storage in use. Take a backup regularly.', 'warn');
    }).catch(function (err) {
      console.error(err);
      App.$('#page').innerHTML = '<div class="empty"><h2>Could not open storage</h2><p>' + App.esc(err && err.message) + '</p></div>';
    });

    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && !window.desktopApp) App.watchUpdates();
  };

  /**
   * The website opens from the copy saved on the device (sw.js), so it starts at once even on a
   * weak connection. A new version is downloaded in the background (checked at start, every 30
   * minutes and when the internet comes back) and the page switches to it when nobody is in the
   * middle of something: Billing screen, empty cart, no window open, not typing.
   */
  App.watchUpdates = function () {
    var sw = navigator.serviceWorker, had = !!sw.controller, waiting = false;
    sw.register('sw.js').then(function (reg) {
      var check = function () { reg.update().catch(function () { /* offline */ }); };
      setInterval(check, 30 * 60000);
      window.addEventListener('online', check);
    }).catch(function () { /* offline install is optional */ });
    sw.addEventListener('controllerchange', function () {
      if (!had) { had = true; return; } // first install: this page is already the newest
      if (waiting) return;
      waiting = true;
      var idle = function () {
        var a = document.activeElement;
        return App.current === 'billing' && document.querySelector('.cart-empty') && !document.querySelector('.modal-backdrop') &&
          !(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.value);
      };
      var tryReload = function () { if (idle()) location.reload(); else setTimeout(tryReload, 20000); };
      setTimeout(tryReload, 3000);
    });
  };

  window.App = App;
})();
