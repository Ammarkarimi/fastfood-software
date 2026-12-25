/*
 * Owner dashboard: notifications on this phone for advance orders (24 hours, 12 hours and 1 hour before).
 * The card on the first page turns them on and off; owner-sw.js shows the messages.
 */
(function () {
  'use strict';
  var FLAG = 'ffp-owner-push';      // the owner (mobile number) this phone gets messages for
  var ua = navigator.userAgent;
  var ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  var can = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  var touch = matchMedia('(pointer: coarse)').matches;
  var P = {}, reg = null, sub = null, owner = '', key = '', state = '', busy = false, told = false;

  function flag(v) {
    try {
      if (v === undefined) return localStorage.getItem(FLAG) || '';
      if (v) localStorage.setItem(FLAG, v); else localStorage.removeItem(FLAG);
    } catch (e) { /* private mode */ }
    return '';
  }
  function set(s) { state = s; draw(); }

  /** After the first page is loaded. r: the server's overview reply. fresh: read from the server just now. */
  P.start = function (r, fresh) {
    owner = String(r.owner.phone || ''); key = r.pushKey || '';
    // once per visit, and not when the page is shown from the copy on this device
    if (state === 'on' && fresh && !told) { told = true; subscribe().catch(function (e) { console.error(e); }); }
    if (state || !key) return;
    if (!can) { set(ios ? (installed ? 'old' : 'home') : 'none'); return; }
    navigator.serviceWorker.register('/owner-sw.js', { scope: '/owner' }).then(function (x) {
      reg = x;
      return reg.pushManager.getSubscription();
    }).then(function (s) {
      sub = s;
      if (Notification.permission === 'denied') return set('denied');
      if (Notification.permission !== 'granted' || flag() !== owner) return set('off');
      set('on');
      // told to the server again: it may have been turned off there, or the browser may have changed its address
      if (!fresh) return;
      told = true;
      return subscribe();
    }).catch(function (e) { console.error(e); if (!state) set('none'); });
  };

  function bytes(s) {
    return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), function (c) { return c.charCodeAt(0); });
  }
  function sameKey(s) {
    var k = s.options && s.options.applicationServerKey;
    return !k || new Uint8Array(k).join() === bytes(key).join();
  }
  function subscribe() {
    return navigator.serviceWorker.ready.then(function () {
      if (sub && !sameKey(sub)) return sub.unsubscribe().then(function () { sub = null; });
    }).then(function () {
      return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
    }).then(function (s) {
      sub = s;
      return DB.api('push-on', { sub: s.toJSON(), lang: I18N.lang() });
    });
  }

  function run(job) {
    if (busy) return;
    busy = true; draw();
    job().catch(function (e) { App.toast(e.message, 'warn'); }).then(function () { busy = false; draw(); });
  }
  function turnOn() {
    // asked first, right on the tap: the iPhone refuses it later
    var ask = Notification.requestPermission();
    run(function () {
      return ask.then(function (p) {
        if (p === 'denied') { state = 'denied'; return; }
        if (p !== 'granted') return;
        return subscribe().then(function () {
          flag(owner); state = 'on';
          App.toast('Phone notifications are on.', 'ok');
        }, function (e) { throw new Error(e.status ? e.message : 'Could not turn on notifications. Check the internet and try again.'); });
      });
    });
  }
  /** Turns this phone off (also on logout). */
  P.off = function () {
    if (!sub || flag() !== owner) return Promise.resolve();
    var s = sub;
    return DB.api('push-off', { endpoint: s.endpoint }).catch(function () { /* the browser stops it anyway */ }).then(function () { return s.unsubscribe(); })
      .catch(function () {}).then(function () { sub = null; flag(''); state = 'off'; });
  };

  /** After a logout: looked at again at the next login (another owner, or a changed password). */
  P.reset = function () { state = ''; told = false; };

  // ---------------------------------------------------------------- the card
  function html() {
    if (!state) return '';
    var on = state === 'on', dis = busy ? ' disabled' : '';
    var text = {
      on: 'Messages come 24 hours, 12 hours and 1 hour before each advance order, even when Yumtrix is closed.',
      off: touch ? 'Get a message on this phone 24 hours, 12 hours and 1 hour before each advance order, even when Yumtrix is closed.'
        : 'Get a message on this computer 24 hours, 12 hours and 1 hour before each advance order. The browser must be running.',
      denied: 'Notifications are blocked for Yumtrix. Allow them in the site settings of the browser or in the phone settings, then open this page again.',
      home: 'On an iPhone, first add Yumtrix to the Home Screen: tap Share, then Add to Home Screen. Then open it from the new icon, log in and turn on notifications here.',
      old: 'Notifications need iOS 16.4 or newer. Update the iPhone, then open this page again.',
      none: 'This browser cannot get notifications. Open this page in Chrome.'
    }[state];
    return '<div class="ov-head"><h2>Phone notifications</h2><span class="badge ' + (on ? 'good' : 'plain') + '">' + (on ? 'On' : 'Off') + '</span></div>' +
      '<p class="muted small">' + text + '</p>' +
      (on ? '<div class="btn-row"><button class="btn" data-push="test"' + dis + '>Send test message</button><button class="btn" data-push="off"' + dis + '>Turn off</button></div>'
        : state === 'off' ? '<button class="btn btn-primary" data-push="on"' + dis + '>' + (touch ? 'Turn on for this phone' : 'Turn on for this computer') + '</button>' : '');
  }
  P.card = function () { return '<section class="card push-card" id="push-card"' + (state ? '' : ' hidden') + '>' + html() + '</section>'; };
  function draw() {
    var el = document.getElementById('push-card');
    if (el) { el.hidden = !state; el.innerHTML = html(); }
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-push]');
    if (!b) return;
    if (b.dataset.push === 'on') turnOn();
    else if (b.dataset.push === 'off') run(P.off);
    else run(function () { return DB.api('push-test', { endpoint: sub ? sub.endpoint : '' }).then(function () { App.toast('Test message sent. It comes in a few seconds.', 'ok'); }); });
  });

  window.OwnerPush = P;
})();
