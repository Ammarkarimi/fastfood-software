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
  }

  // ---------------------------------------------------------------- motion
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  function clamp(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

  /** Headline words slide up one after another. */
  function splitTitle() {
    var h = document.querySelector('.split');
    if (!h) return;
    var nodes = Array.prototype.slice.call(h.childNodes), i = 0;
    h.textContent = '';
    var word = function (content) {
      var w = document.createElement('span'), s = document.createElement('span');
      w.className = 'w'; s.style.transitionDelay = (0.08 * i++) + 's';
      if (typeof content === 'string') s.textContent = content; else s.appendChild(content);
      w.appendChild(s); h.appendChild(w); h.appendChild(document.createTextNode(' '));
    };
    nodes.forEach(function (n) {
      if (n.nodeType === 3) n.textContent.split(/\s+/).filter(Boolean).forEach(word);
      else word(n);
    });
    requestAnimationFrame(function () { requestAnimationFrame(function () { h.classList.add('go'); }); });
  }

  /** Slow drifting specks in the hero, like sesame and spice in warm light. */
  function specks() {
    var c = document.getElementById('specks'), hero = document.getElementById('hero');
    if (!c || !c.getContext || still) return;
    var x = c.getContext('2d'), dpr = Math.min(window.devicePixelRatio || 1, 2), W, H, dots = [];
    var cols = ['251,191,36', '249,115,22', '255,237,213', '163,230,53'];
    function size() {
      W = c.offsetWidth; H = c.offsetHeight; c.width = W * dpr; c.height = H * dpr; x.setTransform(dpr, 0, 0, dpr, 0, 0);
      var n = Math.round(Math.min(110, W * H / 14000));
      dots = [];
      for (var k = 0; k < n; k++) dots.push({ x: Math.random() * W, y: Math.random() * H, r: Math.random() * 1.4 + .3, v: Math.random() * .25 + .05, s: Math.random() * 6.28, c: cols[k % 4], a: Math.random() * .5 + .2 });
    }
    size(); window.addEventListener('resize', size);
    var t = 0;
    (function frame() {
      requestAnimationFrame(frame);
      if (hero.getBoundingClientRect().bottom < 0 || document.hidden) return;
      t += .01; x.clearRect(0, 0, W, H);
      dots.forEach(function (d) {
        d.y -= d.v; if (d.y < -4) { d.y = H + 4; d.x = Math.random() * W; }
        var a = d.a * (.6 + .4 * Math.sin(t * 2 + d.s));
        x.beginPath(); x.arc(d.x + Math.sin(t + d.s) * 6, d.y, d.r, 0, 6.283);
        x.fillStyle = 'rgba(' + d.c + ',' + a.toFixed(3) + ')'; x.fill();
      });
    })();
  }

  /** Everything tied to the scroll position: the header, the lit words, the steps line. */
  function scrollFx() {
    var top = document.getElementById('top'), steps = document.querySelector('.steps'), lit = document.getElementById('lit');
    var words = [];
    if (lit) {
      lit.innerHTML = lit.textContent.trim().split(/\s+/).map(function (w) { return '<span>' + w.replace(/</g, '&lt;') + '</span>'; }).join(' ');
      words = Array.prototype.slice.call(lit.children);
    }
    var busy = false;
    function update() {
      busy = false;
      var vh = window.innerHeight, r;
      if (top) top.classList.toggle('scrolled', window.scrollY > 8);
      if (still) { words.forEach(function (w) { w.classList.add('on'); }); return; }
      if (steps) { r = steps.getBoundingClientRect(); steps.style.setProperty('--p', clamp((vh * .85 - r.top) / (vh * .5)).toFixed(3)); }
      if (words.length) {
        r = lit.getBoundingClientRect();
        var on = Math.round(clamp((vh * .8 - r.top) / (r.height + vh * .3)) * words.length);
        words.forEach(function (w, i) { w.classList.toggle('on', i < on); });
      }
    }
    var ask = function () { if (!busy) { busy = true; requestAnimationFrame(update); } };
    window.addEventListener('scroll', ask, { passive: true });
    window.addEventListener('resize', ask);
    update();
  }

  /** The dabeli: each part drops into place as you scroll, then it is billed. */
  function buildDabeli() {
    var sec = document.querySelector('[data-build]');
    if (!sec) return;
    var layers = Array.prototype.slice.call(sec.querySelectorAll('.dab .L')), steps = sec.querySelectorAll('.build-steps li');
    var shadow = sec.querySelector('.dab-shadow'), n = layers.length, len = 0.78 / n;
    var back = function (t) { var c = 1.6; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
    function draw(p) {
      var landed = 0;
      layers.forEach(function (g, i) {
        var t = clamp((p - (0.04 + i * len)) / len), drop = i === n - 1 ? 70 : 230;
        g.style.transform = 'translateY(' + (-(1 - back(t)) * drop).toFixed(1) + 'px)';
        g.style.opacity = clamp(t * 2.5).toFixed(2);
        if (t >= 1) landed = i + 1;
      });
      Array.prototype.forEach.call(steps, function (li, i) { li.classList.toggle('on', i < landed); li.classList.toggle('now', i === Math.max(0, landed - 1) && landed > 0); });
      if (shadow) shadow.style.opacity = (0.15 + 0.3 * clamp(p * 1.3)).toFixed(2);
      sec.classList.toggle('done', p > 0.86);
    }
    if (still) return draw(1);
    var busy = false;
    function update() {
      busy = false;
      var r = sec.getBoundingClientRect();
      draw(clamp(-r.top / (r.height - window.innerHeight)));
    }
    window.addEventListener('scroll', function () { if (!busy) { busy = true; requestAnimationFrame(update); } }, { passive: true });
    window.addEventListener('resize', update);
    update();
  }

  /** Khaman pieces drift at different speeds as the page scrolls. */
  function khamanDrift() {
    var hero = document.getElementById('hero');
    if (!hero || still) return;
    var busy = false;
    window.addEventListener('scroll', function () {
      if (busy) return; busy = true;
      requestAnimationFrame(function () { busy = false; if (window.scrollY < window.innerHeight * 1.5) hero.style.setProperty('--sy', Math.round(window.scrollY)); });
    }, { passive: true });
  }

  /** Feature cards: a soft light follows the pointer. */
  function spotlight() {
    Array.prototype.forEach.call(document.querySelectorAll('.bx'), function (c) {
      c.addEventListener('pointermove', function (e) {
        var r = c.getBoundingClientRect();
        c.style.setProperty('--mx', (e.clientX - r.left) + 'px'); c.style.setProperty('--my', (e.clientY - r.top) + 'px');
      });
    });
  }

  /** Feature pictures: counting shop sales, tapping item tiles, a QR pattern. */
  function featureViz() {
    var fmt = function (n) { return Math.round(n).toLocaleString('en-IN'); };
    var ticks = Array.prototype.slice.call(document.querySelectorAll('[data-tick]'));
    var dash = document.querySelector('.bx-dash'), started = false;
    function count() {
      if (started || !dash || !dash.classList.contains('in')) return;
      started = true;
      var t0 = performance.now();
      (function step(t) {
        var k = Math.min(1, (t - t0) / 1400), e = 1 - Math.pow(1 - k, 3);
        ticks.forEach(function (el) { el.textContent = fmt(+el.dataset.tick * e); });
        if (k < 1) requestAnimationFrame(step); else live();
      })(t0);
    }
    function live() { // a new bill now and then
      if (still) return;
      setInterval(function () {
        if (document.hidden) return;
        var i = 1 + Math.floor(Math.random() * (ticks.length - 1)), add = [30, 60, 90, 120, 45][Math.floor(Math.random() * 5)];
        ticks[i].dataset.tick = +ticks[i].dataset.tick + add; ticks[0].dataset.tick = +ticks[0].dataset.tick + add;
        [ticks[0], ticks[i]].forEach(function (el) { el.textContent = fmt(el.dataset.tick); });
      }, 2600);
    }
    if (ticks.length) {
      if (still) ticks.forEach(function (el) { el.textContent = fmt(el.dataset.tick); });
      else { ticks.forEach(function (el) { el.textContent = '0'; }); setInterval(count, 300); }
    }
    var tiles = document.querySelectorAll('.tiles > span'), sum = document.getElementById('tap-total');
    if (tiles.length && sum && !still) {
      var price = [60, 120, 30, 12, 10, 140], order = [2, 0, 3, 2, 4, 1, 5], k = 0, total = 0;
      setInterval(function () {
        if (document.hidden || !tiles[0].closest('.bx').classList.contains('in')) return;
        if (k === order.length) { k = 0; total = 0; sum.textContent = '0.00'; return; }
        var i = order[k++], el = tiles[i];
        el.classList.add('tap'); setTimeout(function () { el.classList.remove('tap'); }, 260);
        total += price[i]; sum.textContent = total.toFixed(2);
      }, 900);
    } else if (sum) sum.textContent = '384.00';
    var qr = document.getElementById('fake-qr');
    if (qr) {
      var R = 17, cells = '', rnd = 7;
      var finder = function (x, y) {
        return [[0, 0], [R - 7, 0], [0, R - 7]].some(function (o) {
          var a = x - o[0], b = y - o[1];
          if (a < 0 || b < 0 || a > 6 || b > 6) return false;
          return a === 0 || b === 0 || a === 6 || b === 6 || (a > 1 && a < 5 && b > 1 && b < 5);
        });
      };
      var inFinder = function (x, y) { return (x < 8 && y < 8) || (x > R - 9 && y < 8) || (x < 8 && y > R - 9); };
      for (var y = 0; y < R; y++) for (var x = 0; x < R; x++) {
        rnd = (rnd * 1103515245 + 12345) % 2147483648;
        var on = inFinder(x, y) ? finder(x, y) : rnd % 100 < 46;
        cells += on ? '<i></i>' : '<span></span>';
      }
      qr.innerHTML = cells;
    }
  }

  /** The weighing demo: grams to rupees, or rupees to grams. */
  function calc() {
    var box = document.getElementById('calc');
    if (!box) return;
    var g = document.getElementById('calc-g'), gv = document.getElementById('calc-gv'), amt = document.getElementById('calc-amt');
    var av = document.getElementById('calc-av'), total = document.getElementById('calc-total'), rate = 240;
    function show(v) {
      var t = v.toFixed(2);
      if (total.textContent !== t) { total.textContent = t; total.classList.remove('bump'); void total.offsetWidth; total.classList.add('bump'); }
    }
    function byWeight() { amt.value = ''; av.innerHTML = '&nbsp;'; gv.textContent = g.value + ' g'; show(rate * g.value / 1000); }
    function byAmount() {
      var a = parseFloat(amt.value);
      if (!(a > 0)) return byWeight();
      var grams = Math.round(a / rate * 1000);
      av.textContent = grams + ' g'; gv.textContent = grams + ' g';
      g.value = Math.max(50, Math.min(1000, Math.round(grams / 50) * 50));
      show(a);
    }
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-rate]');
      if (!b) return;
      rate = +b.dataset.rate;
      Array.prototype.forEach.call(box.querySelectorAll('[data-rate]'), function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      if (amt.value) byAmount(); else byWeight();
    });
    g.addEventListener('input', byWeight);
    amt.addEventListener('input', byAmount);
    byWeight();
  }

  // ---------------------------------------------------------------- contact form
  /** Cloudflare Turnstile (spam check) above the Send button, when the server has its keys. */
  function human(siteKey) {
    var box = document.getElementById('cf-check');
    if (!siteKey || !box) return;
    window.onYumtrixCheck = function () { window.turnstile.render(box, { sitekey: siteKey, theme: 'dark' }); };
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

  function start() { ready(); splitTitle(); reveal(); scrollFx(); specks(); buildDabeli(); khamanDrift(); spotlight(); featureViz(); calc(); form(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
