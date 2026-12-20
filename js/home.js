/*
 * Landing page (/). A device that is already set up for billing (any shop with a licence on this
 * device) goes straight to the app at /app, also offline; everyone else sees the page.
 * /?home shows the page on a set-up device too. The seller's contact comes from the admin panel.
 */
(function () {
  'use strict';
  var html = document.documentElement;
  var stay = /[?&]home(=|&|$)/.test(location.search);

  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function openApp() { location.replace('app' + (location.hash || '#billing')); }

  /** Calls back true when this device has a shop set up for billing. */
  function setUp(cb) {
    if (ls('ffpos:setup') === '1') return cb(true);
    var shops = [];
    try { shops = JSON.parse(ls('ffpos-shops') || '[]') || []; } catch (e) { shops = []; }
    if (shops.length || ls('ffpos-shop')) return cb(true);
    try { if (/"code"\s*:\s*"[^"]+"/.test(ls('ffpos:kv') || '')) return cb(true); } catch (e) { /* ignore */ }
    if (!window.indexedDB) return cb(false);
    var done = false, finish = function (v) { if (!done) { done = true; cb(v); } };
    setTimeout(function () { finish(false); }, 1500);
    try {
      var req = indexedDB.open('fastfood-pos');
      req.onupgradeneeded = function () { req.transaction.abort(); }; // no app data here: do not create it
      req.onerror = req.onblocked = function () { finish(false); };
      req.onsuccess = function () {
        var db = req.result;
        try {
          var g = db.transaction('kv').objectStore('kv').get('licence');
          g.onsuccess = function () { db.close(); finish(!!(g.result && g.result.value && g.result.value.code)); };
          g.onerror = function () { db.close(); finish(false); };
        } catch (e) { db.close(); finish(false); }
      };
    } catch (e) { finish(false); }
  }

  if (!stay) {
    html.classList.add('checking');
    setUp(function (yes) {
      if (yes) return openApp();
      html.classList.remove('checking');
    });
  }

  // ---------------------------------------------------------------- contact
  function digits(p) { return String(p || '').replace(/\D/g, ''); }
  function whatsapp(p) {
    var d = digits(p);
    if (d.length === 10) d = '91' + d;
    if (d.length === 11 && d[0] === '0') d = '91' + d.slice(1);
    return d.length >= 11 ? 'https://wa.me/' + d + '?text=' + encodeURIComponent('Hello, I would like a demo of FastFood POS.') : '';
  }
  function fill(v) {
    var phone = (v && v.phone) || '', name = (v && v.name) || '';
    var each = function (sel, fn) { Array.prototype.forEach.call(document.querySelectorAll(sel), fn); };
    each('[data-contact-name]', function (el) { el.textContent = name || 'FastFood POS'; });
    each('[data-contact-phone]', function (el) { el.textContent = phone; });
    each('[data-call]', function (el) { if (phone) { el.href = 'tel:' + digits(phone); el.hidden = false; } else el.hidden = true; });
    var wa = whatsapp(phone);
    each('[data-wa]', function (el) { if (wa) { el.href = wa; el.hidden = false; } else el.hidden = true; });
    each('[data-if-phone]', function (el) { el.hidden = !phone; });
    each('[data-if-no-phone]', function (el) { el.hidden = !!phone; });
  }

  function ready() {
    var y = document.getElementById('year');
    if (y) y.textContent = new Date().getFullYear();
    fill(null);
    if (!window.fetch) return;
    fetch('api/licence', { headers: { Accept: 'application/json' } }).then(function (r) { return r.json(); })
      .then(function (j) { if (j && j.ok) fill(j.vendor); }).catch(function () { /* contact stays hidden */ });
    // menu button on phones
    var btn = document.getElementById('menu-btn'), nav = document.getElementById('site-nav');
    if (btn && nav) btn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    if (nav) nav.addEventListener('click', function (e) { if (e.target.closest('a')) nav.classList.remove('open'); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready); else ready();
})();
