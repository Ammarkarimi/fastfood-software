/*
 * Licence check. Each shop gets a licence code from the seller (admin panel, /admin).
 * The app asks the licence server whenever it has internet (at start, every 6 hours and
 * when the connection comes back). If the shop is blocked, or its paid period has ended,
 * billing stops; old bills, reports and backup stay available.
 * Without internet the app keeps working for up to 7 days after the last successful check.
 */
(function () {
  'use strict';
  var esc = App.esc;
  var REMOTE = 'https://fastfood-pos-xi.vercel.app';
  var API = (/^https?:$/.test(location.protocol) ? '' : REMOTE) + '/api/licence';
  var GRACE_DAYS = 7;
  var RECHECK_MS = 6 * 3600e3;
  var GATED = ['billing', 'products', 'expenses'];

  var L = { state: null, GATED: GATED, GRACE_DAYS: GRACE_DAYS };

  function save() { mark(); return DB.setKV('licence', L.state); }
  // this device is set up for billing: the landing page (/) opens the app directly (js/home.js)
  function mark() { try { if (L.state && L.state.code) localStorage.setItem('ffpos:setup', '1'); } catch (e) { /* storage blocked */ } }

  L.load = function () {
    return DB.getKV('licence', null).then(function (s) {
      L.state = s || {};
      mark();
      if (!L.state.deviceId) { L.state.deviceId = App.uid() + App.uid(); return save(); }
    });
  };

  function request(code, st) {
    st = st || L.state;
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 12000) : null;
    return fetch(API, {
      method: 'POST',
      // text/plain keeps this a "simple" request (no CORS preflight from the desktop app)
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({
        code: code,
        deviceId: st.deviceId,
        platform: window.desktopApp ? 'windows' : (App.touch ? 'tablet' : 'browser'),
        shopName: st === L.state ? App.settings.shopName : (st.shopName || '')
      }),
      cache: 'no-store',
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      if (timer) clearTimeout(timer);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  /**
   * Ask the licence server. With a code, that code is being activated: an unknown code
   * does not replace the current licence. Resolves { result } or { offline: true }.
   */
  L.check = function (code) {
    var useCode = code || L.state.code;
    if (!useCode) return Promise.resolve({ result: null });
    var before = L.info().mode;
    return request(useCode).then(function (res) {
      if (!res || !res.ok) throw new Error('Bad response');
      if (code && (res.status === 'invalid' || res.status === 'device')) return { result: res };
      L.state = fromReply(L.state, res, useCode);
      return save().then(function () {
        changed(before);
        if (!code && App.menuCheck) App.menuCheck();
        if (window.Combo) Combo.init();
        return { result: res };
      });
    }).catch(function (e) {
      return { offline: true, error: e };
    });
  };

  /** Another shop's licence on this device (combined billing): its state updated, or null when offline. */
  L.checkOther = function (st) {
    if (!st || !st.code) return Promise.resolve(null);
    return request(st.code, st).then(function (res) {
      if (!res || !res.ok) throw new Error('Bad response');
      return fromReply(st, res, st.code);
    }).catch(function () { return null; });
  };

  /** Licence state from a server reply. */
  function fromReply(old, res, useCode) {
    var now = Date.now();
    return Object.assign({}, old, {
      code: res.code || useCode,
      // the server answers "blocked" + reason "desktop" when the licence does not include the Windows app
      status: res.reason === 'desktop' ? 'desktop' : res.status,
      shopName: res.shopName || '',
      paidUntil: res.paidUntil || '',
      desktop: typeof res.desktop === 'boolean' ? res.desktop : null,
      vendor: res.vendor || old.vendor || null,
      // cloud copy of bills, items and settings, and the owner dashboard (see sync.js)
      backup: !!res.backup,
      sync: !!res.sync,
      ownerRev: Number(res.ownerRev) || 0,
      syncMinutes: Number(res.syncMinutes) || 60,
      // menu set up for this shop in the admin panel (fetched with L.fetchMenu)
      menu: res.menu && Number(res.menu.count) > 0 ? { rev: Number(res.menu.rev) || 0, count: Number(res.menu.count) } : null,
      // combined billing with another shop of the same client (see combo.js)
      together: res.together && res.together.code ? { code: String(res.together.code), main: !!res.together.main, shopName: String(res.together.shopName || '') } : null,
      lastVerifiedAt: now
    });
  }

  /** The menu set up for this shop by the seller: resolves { rev, products }. */
  L.fetchMenu = function () {
    var m = L.state.menu || {};
    return fetch(API.replace(/licence$/, 'menu'), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ code: L.state.code, rev: m.rev || 0 }),
      cache: 'no-store'
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || !j.ok) throw new Error(j.error || 'HTTP ' + r.status);
        return j;
      });
    });
  };

  function normCode(c) {
    var s = String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return s.indexOf('FFP') === 0 ? s.slice(3) : s;
  }

  /** One licence is for one shop: the same code cannot be used again for another shop in this app. */
  function notUsedHere(code) {
    if (!DB.shops) return Promise.resolve();
    return DB.shops.otherCodes().then(function (list) {
      var want = normCode(code);
      var hit = want && list.find(function (x) { return normCode(x.code) === want; });
      if (hit) throw new Error('This licence code is already used by ' + (hit.name || 'another shop') + ' in this app. Each shop needs its own licence code. Please contact ' + (((L.state || {}).vendor || {}).name || 'your software provider') + ' for a new code.');
    });
  }

  L.activate = function (code) {
    return notUsedHere(code).then(function () { return L.check(code); }).then(function (r) {
      if (r.offline) throw new Error('Could not reach the licence server. Check the internet connection and try again.');
      if (!r.result || r.result.status === 'invalid') throw new Error('This licence code is not valid. Check the code and try again.');
      if (r.result.status === 'device') throw new Error('New devices are turned off for this licence. Ask your software provider to allow this device.');
      return r.result;
    });
  };

  /** Current licence situation: mode = none | ok | warn | locked (+ reason). */
  L.info = function (other) {
    var s = other || L.state || {};
    if (!s.code) return { mode: 'none' };
    var today = App.dateKey();
    var daysLeft = s.paidUntil ? Math.round((App.parseDateKey(s.paidUntil) - App.parseDateKey(today)) / 864e5) : null;
    var base = { code: s.code, paidUntil: s.paidUntil, daysLeft: daysLeft, vendor: s.vendor || null, shopName: s.shopName, lastVerifiedAt: s.lastVerifiedAt };
    if (s.status === 'blocked') return Object.assign(base, { mode: 'locked', reason: 'blocked' });
    if (s.status === 'desktop') return Object.assign(base, { mode: 'locked', reason: 'desktop' });
    if (s.status === 'device') return Object.assign(base, { mode: 'locked', reason: 'device' });
    if (s.status === 'invalid') return Object.assign(base, { mode: 'locked', reason: 'invalid' });
    if (s.status === 'expired' || (s.paidUntil && s.paidUntil < today)) return Object.assign(base, { mode: 'locked', reason: 'expired' });
    // a check time in the future (clock moved back, or edited data) does not count as verified
    var since = Date.now() - (Number(s.lastVerifiedAt) || 0);
    if (!s.lastVerifiedAt || since > GRACE_DAYS * 864e5 || since < -864e5) return Object.assign(base, { mode: 'locked', reason: 'unverified' });
    return Object.assign(base, { mode: daysLeft !== null && daysLeft <= 5 ? 'warn' : 'ok' });
  };

  L.locked = function () { var m = L.info().mode; return m === 'locked' || m === 'none'; };

  function fmt(d) { return d ? App.fmtDate(App.parseDateKey(d)) : ''; }

  L.statusText = function () {
    var i = L.info();
    if (i.mode === 'none') return { text: 'Licence: not activated', cls: 'bad' };
    if (i.mode === 'ok') return { text: 'Licence valid till ' + fmt(i.paidUntil), cls: '' };
    if (i.mode === 'warn') return { text: 'Licence ends ' + (i.daysLeft === 0 ? 'today' : 'in ' + i.daysLeft + ' day' + (i.daysLeft === 1 ? '' : 's')) + ' (' + fmt(i.paidUntil) + ')', cls: 'warn' };
    return { text: { blocked: 'Licence blocked', desktop: 'Desktop app not in licence', expired: 'Licence expired', invalid: 'Licence not valid', unverified: 'Licence not verified' }[i.reason], cls: 'bad' };
  };

  function changed(before) {
    var after = L.info().mode;
    App.updateLicenceStatus();
    var wasLocked = before === 'locked' || before === 'none';
    var isLocked = after === 'locked' || after === 'none';
    if (wasLocked !== isLocked && GATED.indexOf(App.current) >= 0 && !App.topModal()) App.refresh();
  }

  function vendorHtml(v) {
    if (!v || (!v.name && !v.phone)) return '<p>Contact the person who gave you this software.</p>';
    var digits = String(v.phone || '').replace(/\D/g, '');
    if (digits.length === 10) digits = '91' + digits;
    return '<div class="vendor-box"><div><span class="muted small">Contact</span><br><b>' + esc(v.name || '') + '</b>' + (v.phone ? '<br>' + esc(v.phone) : '') + '</div>' +
      (v.phone ? '<div class="btn-row"><a class="btn" href="tel:' + esc(v.phone.replace(/[^\d+]/g, '')) + '">Call</a>' +
        '<a class="btn" target="_blank" rel="noopener" href="https://wa.me/' + esc(digits) + '">WhatsApp</a></div>' : '') + '</div>';
  }

  /** Shown instead of Billing / Products / Expenses when there is no valid licence. */
  L.renderLock = function (el) {
    var i = L.info();
    var title, msg;
    if (i.mode === 'none') {
      el.innerHTML =
        '<div class="lock-wrap"><div class="card lock-card">' +
          '<div class="lang-pick">' + I18N.selectHtml('lic-lang') + '</div>' +
          '<h1>Activate Yumtrix</h1>' +
          '<p>Enter the licence code you received to start billing.</p>' +
          '<form id="lic-form" class="lic-form"><input class="input input-lg lic-input" name="code" placeholder="FFP-XXXX-XXXX" autocomplete="off" autocapitalize="characters" spellcheck="false" required>' +
          '<button class="btn btn-primary btn-lg">Activate</button></form>' +
          '<p class="field-error" id="lic-err" hidden></p>' +
          '<p class="muted small">An internet connection is needed for activation. After that the app also works offline.</p>' +
          L.downloadHtml() +
          (!window.desktopApp && /^https?:$/.test(location.protocol) && /\/app$/.test(location.pathname) ? '<p class="small lic-home"><a href="./?home">About Yumtrix</a></p>' : '') +
        '</div></div>';
      el.querySelector('#lic-lang').addEventListener('change', function (e) { I18N.set(e.target.value); });
      var form = el.querySelector('#lic-form');
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var btn = form.querySelector('button'), err = el.querySelector('#lic-err');
        btn.disabled = true; err.hidden = true;
        L.activate(form.elements.code.value).then(function (res) {
          activatedToast(res);
          App.afterActivation(res);
        }).catch(function (e2) {
          err.textContent = e2.message; err.hidden = false; btn.disabled = false;
        });
      });
      return;
    }
    if (i.reason === 'blocked') { title = 'Licence blocked'; msg = 'The licence for this shop has been blocked by the software provider.'; }
    else if (i.reason === 'desktop') { title = 'Desktop app not included'; msg = 'The licence ' + i.code + ' is for the website, tablet and phone only. Ask your software provider to add the Windows desktop app, then press Check again.'; }
    else if (i.reason === 'device') { title = 'Device removed'; msg = 'This device was removed from the licence ' + i.code + '. Ask your software provider to allow it again, then press Check again.'; }
    else if (i.reason === 'expired') { title = 'Licence expired'; msg = 'The paid period ended on ' + fmt(i.paidUntil) + '.'; }
    else if (i.reason === 'invalid') { title = 'Licence not valid'; msg = 'The licence code ' + i.code + ' is no longer valid.'; }
    else { title = 'Licence check needed'; msg = 'The licence could not be checked for more than ' + GRACE_DAYS + ' days. Connect to the internet and press Check again.'; }
    el.innerHTML =
      '<div class="lock-wrap"><div class="card lock-card">' +
        '<h1>' + esc(title) + '</h1>' +
        '<p>' + esc(msg) + '</p>' +
        '<p>Billing is paused. Old bills, reports and backup are still available.</p>' +
        vendorHtml(i.vendor) +
        '<div class="btn-row lock-actions">' +
          '<button class="btn btn-primary" data-lic="check">' + Icons.svg('reprint') + 'Check again</button>' +
          '<button class="btn" data-lic="code">Enter licence code</button>' +
          '<a class="btn" href="#orders">Orders</a>' +
          '<button class="btn" data-lic="backup">' + Icons.svg('download') + 'Backup</button>' +
        '</div>' +
        '<p class="muted small">Licence code ' + esc(i.code) + (i.lastVerifiedAt ? ', last checked ' + esc(App.fmtDateTime(i.lastVerifiedAt)) : '') + '</p>' +
      '</div></div>';
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-lic]');
      if (!b) return;
      if (b.dataset.lic === 'check') {
        b.disabled = true;
        L.check().then(function (r) {
          b.disabled = false;
          if (r.offline) App.toast('Could not reach the licence server.', 'warn');
          else if (L.locked()) App.toast(L.statusText().text, 'warn');
          else { App.toast('Licence active', 'ok'); App.refresh(); }
        });
      } else if (b.dataset.lic === 'code') L.askCode();
      else if (b.dataset.lic === 'backup') { App.settingsTab = 'data'; App.go('settings'); }
    });
  };

  function activatedToast(res) {
    if (res.reason === 'desktop') App.toast('This licence does not include the Windows desktop app yet. Ask your software provider to add it.', 'warn');
    else App.toast('Licence activated' + (res.shopName ? ' for ' + res.shopName : ''), 'ok');
  }

  L.askCode = function () {
    App.prompt('Licence code', { title: 'Enter licence code', placeholder: 'FFP-XXXX-XXXX', ok: 'Activate' }).then(function (v) {
      if (!v) return;
      L.activate(v).then(function (res) {
        activatedToast(res);
        App.refresh();
      }).catch(function (e) { App.toast(e.message, 'warn'); });
    });
  };

  /** Settings > Licence */
  // Windows app download (GitHub release of this project). Not shown inside the desktop app itself.
  var DOWNLOAD = 'https://github.com/Ammarkarimi/fastfood-software/releases/latest/download/';
  L.downloadHtml = function () {
    if (window.desktopApp) return '';
    if (L.state && L.state.desktop === false) {
      return '<p class="muted small download-off">The Windows desktop app is not included in this licence. Ask your software provider if you want it.</p>';
    }
    return '<div class="download-box"><div><b>Windows computer?</b><br><span class="muted small">Install the desktop app. It works without internet after activation, with the same licence code if your licence includes the desktop app.</span></div>' +
      '<div class="btn-row"><a class="btn btn-primary" href="' + DOWNLOAD + 'FastFood-POS-Setup.exe" rel="noopener">' + Icons.svg('download') + 'Download for Windows</a>' +
      '<a class="btn" href="' + DOWNLOAD + 'FastFood-POS-Portable.exe" rel="noopener">No-install version</a></div></div>';
  };

  L.renderSettings = function (box) {
    var i = L.info(), st = L.statusText();
    box.innerHTML = i.mode === 'none' ? '<p>Not activated.</p><div class="btn-row"><button class="btn btn-primary" data-ls="code">Enter licence code</button></div>' + L.downloadHtml() :
      '<table class="kv-table">' +
        '<tr><th>Status</th><td><span class="badge ' + (st.cls || 'good') + '">' + esc(st.text) + '</span></td></tr>' +
        '<tr><th>Licence code</th><td><span class="mono" id="ls-code">' + esc(String(i.code).replace(/^(\w+-)\w+(-)/, '$1••••$2')) + '</span> <button class="btn btn-sm" data-ls="show">Show</button></td></tr>' +
        (i.shopName ? '<tr><th>Licensed to</th><td>' + esc(i.shopName) + '</td></tr>' : '') +
        '<tr><th>Paid until</th><td>' + esc(fmt(i.paidUntil) || '-') + '</td></tr>' +
        (typeof L.state.desktop === 'boolean' ? '<tr><th>Windows desktop app</th><td>' + (L.state.desktop ? 'Included' : 'Not included') + '</td></tr>' : '') +
        '<tr><th>Last checked</th><td>' + esc(i.lastVerifiedAt ? App.fmtDateTime(i.lastVerifiedAt) : 'never') + '</td></tr>' +
        (i.vendor && (i.vendor.name || i.vendor.phone) ? '<tr><th>Provider</th><td>' + esc([i.vendor.name, i.vendor.phone].filter(Boolean).join(', ')) + '</td></tr>' : '') +
      '</table>' +
      '<div class="btn-row"><button class="btn" data-ls="check">' + Icons.svg('reprint') + 'Check now</button><button class="btn" data-ls="code">Change licence code</button></div>' +
      '<p class="muted small">The app checks the licence whenever it is online. Without internet it keeps working for ' + GRACE_DAYS + ' days after the last check.</p>' +
      '<div id="s-sync" class="sync-status" hidden></div>' +
      L.downloadHtml();
    if (window.Sync) Sync.renderStatus(box.querySelector('#s-sync'));
    box.onclick = function (e) {
      var b = e.target.closest('[data-ls]');
      if (!b) return;
      if (b.dataset.ls === 'code') return L.askCode();
      // the full code gives access to the shop's cloud copy: only for the owner
      if (b.dataset.ls === 'show') {
        return App.requirePin('Enter the owner PIN to see the licence code.').then(function (ok) {
          if (ok) { box.querySelector('#ls-code').textContent = i.code; b.remove(); }
        });
      }
      b.disabled = true;
      L.check().then(function (r) {
        App.toast(r.offline ? 'Could not reach the licence server.' : L.statusText().text, r.offline || L.locked() ? 'warn' : 'ok');
        L.renderSettings(box);
      });
    };
  };

  /*
   * The owner dashboard turned on by the seller while this app is open: noticed within about
   * 3 minutes, and the shop's data then goes out by itself. Only shops without it ask, quietly:
   * nothing on the screen is drawn again.
   */
  var WATCH_MS = 3 * 60e3, watchedAt = 0;
  function watchSync() {
    var p = window.Combo && Combo.partner, own = L.state.code && !L.state.sync && !L.locked();
    var other = p && p.lic && p.lic.code && !p.lic.sync && !p.locked;
    if (!(own || other) || document.hidden || navigator.onLine === false || Date.now() - watchedAt < 30e3) return;
    watchedAt = Date.now();
    var code = L.state.code;
    if (own) request(code).then(function (res) {
      if (!res || !res.ok || !res.sync || L.state.code !== code) return;
      L.state = Object.assign({}, L.state, { sync: true, backup: !!res.backup, ownerRev: Number(res.ownerRev) || 0, syncMinutes: Number(res.syncMinutes) || 60 });
      return save().then(function () { if (window.Sync) Sync.touch(); });
    }).catch(function () { /* asked again later */ });
    if (other) L.checkOther(p.lic).then(function (nl) {
      if (!nl || !nl.sync || Combo.partner !== p) return;
      p.lic = nl;
      return p.db.setKV('licence', nl).then(function () { if (window.Sync) return Sync.touchOther(p.db); });
    }).catch(function () { /* asked again later */ });
  }

  L.start = function () {
    setInterval(function () { L.check(); }, RECHECK_MS);
    setInterval(watchSync, WATCH_MS);
    document.addEventListener('visibilitychange', watchSync);
    window.addEventListener('online', function () { L.check(); });
    if (window.Sync) Sync.start();
    return L.check();
  };

  window.Licence = L;
})();
