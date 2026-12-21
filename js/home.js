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
    return d.length >= 11 ? 'https://wa.me/' + d + '?text=' + encodeURIComponent('Hello, I would like a demo of Yumtrix.') : '';
  }
  function fill(v) {
    var phone = (v && v.phone) || '', name = (v && v.name) || '';
    var each = function (sel, fn) { Array.prototype.forEach.call(document.querySelectorAll(sel), fn); };
    each('[data-contact-name]', function (el) { el.textContent = name || 'Yumtrix'; });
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
      .then(function (j) { if (j && j.ok) { fill(j.vendor); human(j.turnstile); } }).catch(function () { /* contact stays hidden */ });
    // menu button on phones
    var btn = document.getElementById('menu-btn'), nav = document.getElementById('site-nav');
    if (btn && nav) btn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    if (nav) nav.addEventListener('click', function (e) { if (e.target.closest('a')) nav.classList.remove('open'); });
  }
  // ---------------------------------------------------------------- animation on scroll
  document.documentElement.classList.add('js');
  function reveal() {
    var els = document.querySelectorAll('[data-reveal]');
    if (!('IntersectionObserver' in window)) { Array.prototype.forEach.call(els, function (el) { el.classList.add('in'); }); return; }
    var io = new IntersectionObserver(function (list) {
      list.forEach(function (x) { if (x.isIntersecting) { x.target.classList.add('in'); io.unobserve(x.target); } });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    Array.prototype.forEach.call(els, function (el) {
      // cards in a row come in one after another
      var sibs = el.parentNode ? Array.prototype.filter.call(el.parentNode.children, function (c) { return c.hasAttribute('data-reveal'); }) : [];
      var i = sibs.indexOf(el);
      if (i > 0) el.style.transitionDelay = Math.min(i % 3, 2) * 0.09 + 's';
      io.observe(el);
    });
    var top = document.getElementById('top');
    var onScroll = function () { if (top) top.classList.toggle('scrolled', window.scrollY > 8); };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  // ---------------------------------------------------------------- contact form
  /** Cloudflare Turnstile (spam check) above the Send button, when the server has its keys. */
  function human(siteKey) {
    var box = document.getElementById('cf-check');
    if (!siteKey || !box) return;
    window.onYumtrixCheck = function () { window.turnstile.render(box, { sitekey: siteKey, theme: 'light' }); };
    var sc = document.createElement('script');
    sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onYumtrixCheck&render=explicit';
    sc.async = true;
    document.head.appendChild(sc);
  }

  function form() {
    var f = document.getElementById('contact-form'), msg = document.getElementById('form-msg');
    if (!f || !window.fetch) return;
    f.addEventListener('input', function (e) { if (e.target.getAttribute('aria-invalid') === 'true') e.target.removeAttribute('aria-invalid'); });
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var data = {};
      Array.prototype.forEach.call(f.elements, function (el) { if (el.name && el.name !== 'cf-turnstile-response') data[el.name] = el.value.trim(); });
      var tsf = f.querySelector('[name="cf-turnstile-response"]');
      if (tsf) data.turnstile = tsf.value;
      var badName = !data.name, badPhone = digits(data.phone).length < 10;
      f.elements.name.setAttribute('aria-invalid', badName ? 'true' : 'false');
      f.elements.phone.setAttribute('aria-invalid', badPhone ? 'true' : 'false');
      if (badName || badPhone) {
        msg.className = 'form-msg err';
        msg.textContent = 'Please enter your name and a 10-digit mobile number.';
        (badName ? f.elements.name : f.elements.phone).focus();
        return;
      }
      var btn = f.querySelector('button[type=submit]');
      btn.disabled = true;
      msg.className = 'form-msg';
      msg.textContent = 'Sending...';
      fetch('api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || !j.ok) throw new Error(j.error || 'Could not send.'); }); })
        .then(function () {
          f.reset();
          if (window.turnstile && document.querySelector('#cf-check iframe')) window.turnstile.reset('#cf-check');
          Array.prototype.forEach.call(f.querySelectorAll('[aria-invalid]'), function (el) { el.removeAttribute('aria-invalid'); });
          msg.className = 'form-msg ok';
          msg.textContent = 'Thank you. We will call you back soon.';
        })
        .catch(function (err) {
          msg.className = 'form-msg err';
          msg.textContent = err.message + ' You can also call or WhatsApp us.';
        })
        .then(function () { btn.disabled = false; });
    });
  }

  function start() { ready(); reveal(); form(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
