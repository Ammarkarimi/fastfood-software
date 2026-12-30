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
    // only a licence counts: a device that merely opened /app once still sees this page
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
    each('[data-contact-phone]', function (el) { el.textContent = digits(phone).length === 10 ? digits(phone).replace(/(.{5})/, '$1 ') : phone; });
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
    if (window.fetch) fetch('api/licence', { headers: { Accept: 'application/json' } }).then(function (r) { return r.json(); })
      .then(function (j) { if (j && j.ok) { fill(j.vendor); human(j.turnstile); } }).catch(function () { /* contact stays hidden */ });
    // menu button on phones
    var btn = document.getElementById('menu-btn'), nav = document.getElementById('site-nav');
    if (btn && nav) btn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    function shut() { nav.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); }
    if (btn && nav) document.addEventListener('click', function (e) { if (e.target !== btn && (e.target.closest('#site-nav a') || !nav.contains(e.target))) shut(); });
    if (btn && nav) document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && nav.classList.contains('open')) { shut(); btn.focus(); } });
  }
  html.classList.add('js');

  // ---------------------------------------------------------------- the page's moving parts
  function page() {
    var $ = function (i) { return document.getElementById(i); }, all = function (s, f) { Array.prototype.forEach.call(document.querySelectorAll(s), f); };
    var calm = !!window.matchMedia && matchMedia('(prefers-reduced-motion:reduce)').matches, INK = '#241a33';
    var ITEMS = { Gathiya: ['img/site/food-gathiya.webp', 400, 250], Jalebi: ['img/site/food-jalebi.webp', 560, 500], Khaman: ['img/site/food-khaman.webp', 240, 350], Fafda: ['img/site/food-fafda.webp', 400, 200], Samosa: ['img/site/food-samosa.webp', 300, 650] };
    function at(cx, cy, r, a) { a = (a - 90) * Math.PI / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }
    function dial(cx, cy, r, k) {
      var s = '';
      for (var g = 0; g < 1000; g += 10) {
        var a = g * 0.36, l = g % 100 === 0 ? 0.13 : g % 50 === 0 ? 0.09 : 0.05, p = at(cx, cy, r, a), q = at(cx, cy, r * (1 - l), a);
        s += '<path d="M' + p + 'L' + q + '" stroke="' + INK + '" stroke-width="' + (g % 50 ? 1.5 : 4) * k + '"/>';
        if (g % 100 === 0) { var t = at(cx, cy, r * 0.735, a); s += '<text x="' + t[0] + '" y="' + t[1] + '" dy=".34em" text-anchor="middle" font-size="' + r * 0.15 + '" font-weight="750" style="font-stretch:78%" fill="' + INK + '">' + g + '</text>'; }
      }
      return s;
    }
    function rs(n) { return '\u20b9' + n.toFixed(2); }

    // ---- the scale
    var X = 280, Y = 440, R = 178, svg = $('svg'), cur = 'Gathiya', g = 0, v = 0, t = 250, grab = false, bill = [], due = 0;
    svg.innerHTML = '<ellipse cx="280" cy="690" rx="236" ry="8" fill="#241a33" opacity=".22"/><path d="M96 300Q100 236 160 236H400Q460 236 464 300L500 650Q502 682 470 682H90Q58 682 60 650Z" fill="#ffab66"/><path d="M62 628L58 660Q60 688 90 688H470Q502 688 502 660L498 628Z" fill="#241a33"/>' +
      '<g id="pan"><rect x="256" y="200" width="48" height="50" fill="#e98d43"/><path d="M92 158Q120 212 280 212T468 158Z" fill="#dfe7e6"/><path d="M92 158Q120 212 280 212T468 158Q430 188 280 188T92 158Z" fill="#b7c4c3"/><rect x="82" y="152" width="396" height="9" rx="4.5" fill="#f4f8f7"/></g>' +
      '<circle cx="280" cy="440" r="198" fill="#241a33"/><circle cx="280" cy="440" r="186" fill="#ffffff"/>' + dial(X, Y, R, 1) +
      '<text x="280" y="528" text-anchor="middle" font-size="23" font-weight="650" fill="#241a33" id="tg"></text><g id="needle"><path d="M275 484L277.8 274H282.2L285 484Z" fill="#d9480f"/></g><circle cx="280" cy="440" r="15" fill="#d9480f"/><circle cx="280" cy="440" r="5" fill="#fff"/>' +
      '<text x="92" y="667" font-size="24" font-weight="600" fill="#ffdcb8" id="tn"></text><text x="468" y="670" text-anchor="end" font-size="38" font-weight="800" style="font-stretch:80%" fill="#fff" id="ta"></text>';
    $('items').innerHTML = Object.keys(ITEMS).map(function (n) { return '<button type="button">' + n + '</button>'; }).join('');
    function amount() { return t * ITEMS[cur][1] / 1000; }
    function put(n) {
      cur = n; t = ITEMS[n][2]; $('food').src = ITEMS[n][0]; $('food').alt = n + ' on the scale'; label();
      all('#items button', function (b) { b.setAttribute('aria-pressed', b.textContent === n); });
      if (!calm && $('food').animate) $('food').animate([{ transform: 'translate(-50%,-190px)' }, { transform: 'translate(-50%,8px)', offset: 0.7 }, { transform: 'translate(-50%,0)' }], { duration: 420, easing: 'cubic-bezier(.5,0,.8,.6)' });
    }
    function label() { wake(); svg.setAttribute('aria-valuenow', t); svg.setAttribute('aria-valuetext', cur + ', ' + t + ' grams, ' + rs(amount())); }
    // the paper comes out under the scale, newest line on top as it leaves the printer
    function print() {
      bill.unshift([cur, t, amount()]); bill = bill.slice(0, 6); due = bill.reduce(function (a, x) { return a + x[2]; }, 0);
      $('slip-l').innerHTML = bill.map(function (x) { return '<div><span>' + x[0] + ' ' + x[1] + ' g</span><span>' + x[2].toFixed(2) + '</span></div>'; }).join('');
      $('slip-t').textContent = rs(due);
      if (!calm && $('slip').animate) $('slip').animate([{ transform: 'translateY(' + (bill.length > 1 ? '-34px' : '-100%') + ')' }, { transform: 'none' }], { duration: bill.length > 1 ? 260 : 600, easing: 'steps(9)' });
    }
    $('items').onclick = function (e) { if (e.target.tagName === 'BUTTON') put(e.target.textContent); };
    $('add').onclick = print;
    var from = 0;
    function turn(e) {
      var b = svg.getBoundingClientRect(), k = b.width / 560;
      t = Math.min(990, Math.max(10, Math.round(((Math.atan2(e.clientY - b.top - Y * k, e.clientX - b.left - X * k) * 180 / Math.PI + 450) % 360) / 3.6) * 10)); label();
    }
    svg.onpointerdown = function (e) { grab = true; from = t; svg.setPointerCapture(e.pointerId); if (e.pointerType === 'mouse') turn(e); };
    svg.onpointermove = function (e) { if (grab) turn(e); };
    svg.onpointerup = function (e) { if (grab) turn(e); grab = false; };
    // on a phone, a swipe up or down scrolls the page: the needle goes back to where it was
    svg.onpointercancel = function () { grab = false; t = from; label(); };
    svg.onkeydown = function (e) { if (/^Arrow/.test(e.key)) { t = Math.min(990, Math.max(10, t + (/Up|Right/.test(e.key) ? 10 : -10))); label(); e.preventDefault(); } };

    // ---- the big dial
    var wheel = $('wheel'), w = 0, wt = 250;
    wheel.innerHTML = '<circle cx="450" cy="450" r="448" fill="#241a33"/><circle cx="450" cy="450" r="424" fill="#ffffff"/><g>' + dial(450, 450, 408, 2.2) + '</g><path d="M450 443L866 448V452L450 457Z" fill="#d9480f" id="wn"/><circle cx="450" cy="450" r="26" fill="#d9480f"/>';
    all('.ask button', function (b) { b.onclick = function () { all('.ask button', function (x) { x.setAttribute('aria-pressed', x === b); }); wt = +b.dataset.g; wake(); }; });
    var turnG = wheel.querySelector('g'), nums = Array.prototype.slice.call(turnG.querySelectorAll('text')), phone = matchMedia('(max-width:820px)');
    if (phone.addEventListener) phone.addEventListener('change', wake);
    var running = false;
    /** Draws only while something is moving, so a phone's battery is not used for a still page. */
    function wake() { if (!running) { running = true; requestAnimationFrame(frame); } }
    function frame() {
      v = calm ? 0 : (v + (t - g) * 0.035) * 0.86; g = calm ? t : g + v;
      var s = Math.abs(t - g) < 0.6 && Math.abs(v) < 0.2 ? t : Math.max(0, Math.round(g / 10) * 10), r = ITEMS[cur][1];
      $('needle').setAttribute('transform', 'rotate(' + g * 0.36 + ' 280 440)'); $('pan').setAttribute('transform', 'translate(0 ' + g * 0.012 + ')');
      $('tg').textContent = s + ' g'; $('tn').textContent = cur + ' at ' + r + ' a kilo'; $('ta').textContent = rs(s * r / 1000);
      w = calm ? wt : w + (wt - w) * 0.09;
      // on a phone the needle points up, as only the upper half shows
      var d = (phone.matches ? 0 : 90) - w * 0.36; turnG.setAttribute('transform', 'rotate(' + d + ' 450 450)');
      nums.forEach(function (n) { n.setAttribute('transform', 'rotate(' + -d + ' ' + n.getAttribute('x') + ' ' + n.getAttribute('y') + ')'); }); $('wn').setAttribute('transform', phone.matches ? 'rotate(-90 450 450)' : '');
      if (Math.abs(t - g) < 0.05 && Math.abs(v) < 0.05 && Math.abs(wt - w) < 0.05) { running = false; return; }
      requestAnimationFrame(frame);
    }

    // ---- three papers, once when they come into view and on the button
    function feed() { var p = $('papers'); p.classList.remove('go'); void p.offsetWidth; p.classList.add('go'); }
    $('again').onclick = feed;
    function seen(el, f, part) { if (!window.IntersectionObserver) return f(); var o = new IntersectionObserver(function (l) { if (l[0].isIntersecting) { o.disconnect(); f(); } }, { threshold: part }); o.observe(el); }
    seen($('papers'), feed, 0.25);

    // ---- iron weights
    all('.wt i', function (el) {
      var n = el.dataset.w, big = n.length > 5 ? 34 : n.length > 4 ? 42 : 50;
      el.innerHTML = '<svg viewBox="0 0 200 190" role="img" aria-label="' + n + '"><path d="M72 46V26Q72 4 100 4T128 26V46Z" fill="#241a33"/><path d="M86 46V28Q86 18 100 18T114 28V46Z" fill="#ffffff"/><path d="M34 44H166L198 178Q200 190 188 190H12Q0 190 2 178Z" fill="#241a33"/><path d="M34 44H166L170 60H30Z" fill="#5b4a73"/><path d="M36 76H164L182 172H18Z" fill="none" stroke="#5b4a73" stroke-width="4"/><text x="100" y="141" text-anchor="middle" font-size="' + big + '" font-weight="800" fill="#ffffff" style="font-stretch:80%">' + n + '</text></svg>';
    });

    // ---- the owner's phone
    function owner() {
      var sum = 30725, t0 = performance.now(), dur = calm ? 1 : 900;
      (function step(now) {
        var p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3);
        $('all').textContent = '\u20b9' + Math.round(sum * e).toLocaleString('en-IN');
        all('.mini', function (m) { m.querySelector('g').setAttribute('transform', 'rotate(' + (-120 + 240 * e * m.dataset.v / m.dataset.m) + ' 60 60)'); });
        if (p < 1) requestAnimationFrame(step);
      })(t0);
    }
    all('.mini', function (m) {
      var s = '<circle cx="60" cy="60" r="58" fill="#241a33"/><circle cx="60" cy="60" r="50" fill="#ffffff"/>';
      for (var a = -120; a <= 120; a += 24) s += '<path d="M' + at(60, 60, 46, a) + 'L' + at(60, 60, 36, a) + '" stroke="#241a33" stroke-width="3"/>';
      m.innerHTML = s + '<g><path d="M57.5 70L59 20H61L62.5 70Z" fill="#d9480f"/></g><circle cx="60" cy="60" r="6" fill="#d9480f"/>';
    });
    $('ref').onclick = owner; seen($('shops'), owner, 0.4);

    // ---- ruler in the footer
    var s = ''; for (var i = 0; i < 260; i++) s += '<path d="M' + (i * 12 + 6) + ' 0V' + (i % 10 === 0 ? 34 : i % 5 === 0 ? 24 : 14) + '" stroke="#241a33" stroke-width="' + (i % 10 ? 2 : 4) + '"/>' + (i % 10 === 0 ? '<text x="' + (i * 12 + 14) + '" y="50" font-size="20" font-weight="750" fill="#241a33">' + i / 10 + '</text>' : '');
    $('rule').innerHTML = s;

    put('Gathiya');
    setTimeout(print, calm ? 0 : 1300);
  }

  // ---------------------------------------------------------------- contact form
  /** Cloudflare Turnstile (spam check) above the Send button, when the server has its keys. */
  function human(siteKey) {
    var box = document.getElementById('cf-check');
    if (!siteKey || !box) return;
    window.onYumtrixCheck = function () { window.turnstile.render(box, { sitekey: siteKey, theme: 'light', size: innerWidth < 345 ? 'compact' : 'flexible' }); };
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

  function start() { ready(); form(); page(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
