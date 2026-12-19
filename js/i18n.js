/*
 * Screen language: English, Hindi or Gujarati.
 *
 * The screens are written in English. When Hindi or Gujarati is chosen, whatever the app shows is
 * translated as it appears on screen, from the word list in lang-text.js: exact phrases, and
 * phrases with numbers or names in them ("Bill {n} saved."). Item names, shop names, customer
 * names and other things the shop typed are never changed: they sit inside elements marked
 * "notranslate". Bills and KOTs have their own language setting (see receipt.js).
 *
 * The screen language belongs to this device (all shops on it). Changing it reloads the page.
 */
(function () {
  'use strict';
  var KEY = 'ffpos-lang';
  var LANGS = [
    { id: 'en', name: 'English', locale: 'en-IN' },
    { id: 'hi', name: 'हिन्दी', locale: 'hi-IN' },
    { id: 'gu', name: 'ગુજરાતી', locale: 'gu-IN' }
  ];
  var IDX = { hi: 0, gu: 1 };

  var lang = 'en';
  try { lang = localStorage.getItem(KEY) || 'en'; } catch (e) { /* storage blocked */ }
  if (!LANGS.some(function (l) { return l.id === lang; })) lang = 'en';

  var I = { LANGS: LANGS, missing: null };
  I.lang = function () { return lang; };
  I.locale = function (l) { var x = LANGS.find(function (k) { return k.id === (l || lang); }); return x ? x.locale : 'en-IN'; };
  I.set = function (l) {
    if (!LANGS.some(function (k) { return k.id === l; }) || l === lang) return;
    try { localStorage.setItem(KEY, l); } catch (e) { /* storage blocked */ }
    location.reload();
  };

  // ---------------------------------------------------------------- word list
  var exact = null, templates = null;
  function norm(s) { return String(s).replace(/\s+/g, ' ').trim(); }
  function reEsc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function build() {
    if (exact) return;
    exact = { hi: Object.create(null), gu: Object.create(null) };
    templates = [];
    var src = window.LANG_TEXT || {};
    Object.keys(src).forEach(function (en) {
      var tr = src[en];
      if (!Array.isArray(tr)) return;
      var key = norm(en);
      if (/\{#?\w+\}/.test(key)) {
        var names = [];
        // {name}: any text; {#n}: a number
        var re = '^' + key.split(/(\{#?\w+\})/).map(function (part) {
          var m = /^\{(#?)(\w+)\}$/.exec(part);
          if (!m) return reEsc(part);
          names.push(m[2]);
          return m[1] ? '(-?[\\d.,]+)' : '(.+?)';
        }).join('') + '$';
        templates.push({ re: new RegExp(re), names: names, tr: tr, len: key.length });
      } else {
        if (tr[0]) exact.hi[key] = tr[0];
        if (tr[1]) exact.gu[key] = tr[1];
      }
    });
    // the most specific template first
    templates.sort(function (a, b) { return b.len - a.len; });
  }

  /**
   * Translation of one phrase, or null. Values inside a template ({n}, {name}) are kept as they are,
   * except when a value is itself a phrase in the list (a payment mode, "250 g").
   */
  function tr(text, l, inner) {
    if (l === 'en') return null;
    build();
    var key = norm(text);
    if (!key || !/[A-Za-z]/.test(key)) return null;
    var i = IDX[l];
    if (exact[l][key] != null) return exact[l][key];
    for (var t = 0; t < templates.length; t++) {
      var tp = templates[t];
      var out = tp.tr[i];
      if (!out) continue;
      var m = tp.re.exec(key);
      if (!m) continue;
      var vals = {};
      tp.names.forEach(function (n, k) { vals[n] = m[k + 1]; });
      var res = out.replace(/\{#?(\w+)\}/g, function (all, n) {
        if (!(n in vals)) return all;
        var v = vals[n];
        if (exact[l][v] != null) return exact[l][v];
        // one level down: "@ ₹20/100 g" -> the "100 g" part
        var w = inner ? null : tr(v, l, true);
        return w != null ? w : v;
      });
      // a pattern that changed nothing ("/ {u}" with a unit not in the list) is no translation
      if (res !== key) return res;
    }
    return null;
  }
  I.t = function (text, l) { var r = tr(text, l || lang); return r == null ? text : r; };

  function note(text) {
    if (!I.missing) return;
    var k = norm(text);
    // item codes such as "KH" and fixed names such as "UPI" stay as they are
    if (k && /[A-Za-z]{2,}/.test(k) && !/^[A-Z0-9 -]{1,6}$/.test(k)) I.missing[k] = (I.missing[k] || 0) + 1;
  }

  // ---------------------------------------------------------------- the page
  // bills and KOTs on screen are already in the bill language (receipt.js)
  var SKIP = 'script,style,textarea,.notranslate,[translate="no"],.mono,#print-area,.receipt';
  var ATTRS = ['placeholder', 'title', 'aria-label'];
  // a sentence is rebuilt as text and bold names only, so only those may be inside it
  var INLINE = /^(B|STRONG)$/;

  function skipped(el) { return !!(el && el.closest && el.closest(SKIP)); }

  // text this file wrote: never translated again (a translation can still hold Latin letters, "250 ml")
  var done = new WeakMap();

  function textNode(n, l) {
    var v = n.nodeValue;
    if (!v || !/[A-Za-z]/.test(v) || done.get(n) === v) return;
    var r = tr(v, l);
    if (r == null) { note(v); return; }
    var lead = /^\s*/.exec(v)[0], trail = /\s*$/.exec(v)[0];
    var nv = lead + r + trail;
    done.set(n, nv);
    if (nv !== v) n.nodeValue = nv;
  }

  /**
   * A sentence split by bold names ("Bills for <b>X</b> and <b>Y</b> are ..."): translated as a
   * whole when it matches a template; the names stay bold.
   */
  function sentence(el, l) {
    var kids = el.childNodes;
    if (kids.length < 2) return false;
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (k.nodeType === 1 && (!INLINE.test(k.tagName) || k.children.length || k.className)) return false;
    }
    var full = norm(el.textContent);
    if (!/[A-Za-z]/.test(full) || full.length > 600) return false;
    var r = tr(full, l);
    if (r == null || r === full) return false;
    var bold = [];
    for (var j = 0; j < kids.length; j++) if (kids[j].nodeType === 1 && /^(B|STRONG)$/.test(kids[j].tagName)) bold.push(norm(kids[j].textContent));
    while (el.firstChild) el.removeChild(el.firstChild);
    function text(t) { var n = document.createTextNode(t); done.set(n, t); return n; }
    if (!bold.length) { el.appendChild(text(r)); return true; }
    var re = new RegExp('(' + bold.filter(Boolean).map(reEsc).join('|') + ')');
    r.split(re).forEach(function (part) {
      if (!part) return;
      if (bold.indexOf(part) >= 0) { var b = document.createElement('b'); b.appendChild(text(part)); el.appendChild(b); }
      else el.appendChild(text(part));
    });
    return true;
  }

  function attrs(el, l) {
    var mine = done.get(el) || {};
    for (var a = 0; a < ATTRS.length; a++) {
      var v = el.getAttribute(ATTRS[a]);
      if (!v || !/[A-Za-z]/.test(v) || mine[ATTRS[a]] === v) continue;
      var r = tr(v, l);
      if (r == null) { note(v); continue; }
      mine[ATTRS[a]] = r;
      done.set(el, mine);
      if (r !== v) el.setAttribute(ATTRS[a], r);
    }
  }

  /** Translates everything under root into language l. */
  function walk(root, l) {
    if (!root) return;
    if (root.nodeType === 3) { if (!skipped(root.parentElement)) textNode(root, l); return; }
    if (root.nodeType !== 1 || skipped(root)) return;
    var stack = [root];
    while (stack.length) {
      var el = stack.pop();
      if (el.nodeType !== 1) continue;
      if (el !== root && el.matches(SKIP)) continue;
      if (el.hasAttribute('placeholder') || el.hasAttribute('title') || el.hasAttribute('aria-label')) attrs(el, l);
      if (el.children.length && sentence(el, l)) continue;
      for (var c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) textNode(c, l);
        else if (c.nodeType === 1) stack.push(c);
      }
    }
  }
  I.translate = function (root, l) { var x = l || lang; if (x !== 'en') walk(root, x); return root; };

  /** A bill or KOT as HTML in language l (item names, shop name and notes stay as typed). */
  I.html = function (html, l) {
    if (!l || l === 'en') return html;
    var box = document.createElement('div');
    box.innerHTML = html;
    var stack = [box];
    while (stack.length) {
      var el = stack.pop();
      if (el !== box && el.matches('.notranslate')) continue;
      if (el.children.length && el !== box && sentence(el, l)) continue;
      for (var c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) textNode(c, l);
        else if (c.nodeType === 1) stack.push(c);
      }
    }
    return box.innerHTML;
  };

  function start() {
    if (lang === 'en') return;
    document.documentElement.lang = lang;
    walk(document.body, lang);
    new MutationObserver(function (list) {
      for (var i = 0; i < list.length; i++) {
        var m = list[i];
        if (m.type === 'childList') {
          for (var j = 0; j < m.addedNodes.length; j++) {
            var n = m.addedNodes[j];
            if (n.nodeType === 3) { if (n.parentElement && !skipped(n.parentElement)) textNode(n, lang); }
            else walk(n, lang);
          }
        } else if (m.type === 'characterData') {
          if (m.target.parentElement && !skipped(m.target.parentElement)) textNode(m.target, lang);
        } else if (m.type === 'attributes') {
          if (!skipped(m.target)) attrs(m.target, lang);
        }
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    var t = document.title;
    if (t) document.title = I.t(t);
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);

  /** The language choice as a select, for Settings and the first screens. */
  I.selectHtml = function (id) {
    return '<select class="input notranslate" id="' + id + '" aria-label="Language">' + LANGS.map(function (x) {
      return '<option value="' + x.id + '"' + (x.id === lang ? ' selected' : '') + '>' + x.name + '</option>';
    }).join('') + '</select>';
  };

  window.I18N = I;
})();
