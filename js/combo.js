/*
 * Combined billing: two shops of one client billed on one screen.
 *
 * Only for licences linked in the admin panel ("Bill together with"), and only when both shops are
 * on this device (Switch shop). Bills are made in the main shop's tab with the items of both shops:
 * one cart, one bill number, one KOT and one customer bill. On saving, the bill is split: the main
 * shop's items are saved in the main shop, the other shop's items in the other shop, so each shop
 * keeps its own orders, reports and owner dashboard. Cancelling or receiving payment for a combined
 * bill changes both parts.
 */
(function () {
  'use strict';
  var esc = App.esc;
  var X = 'x~'; // item ids of the other shop in this screen's cart
  var RECHECK_MS = 6 * 3600e3;

  var C = {
    partner: null, // main tab: { id, db, lic, name, products, locked }
    mainTab: null, // other tab: { id, name } of the main shop's tab
    missing: false, // linked shop not found on this device
    conf: { off: false, header: '' }
  };
  var sig = '';

  function norm(c) {
    var s = String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return s.indexOf('FFP') === 0 ? s.slice(3) : s;
  }
  function together() { return (window.Licence && Licence.state && Licence.state.together) || null; }
  function lockedLic(lic) { var m = Licence.info(lic || {}).mode; return m === 'locked' || m === 'none'; }

  C.isOther = function (id) { return String(id || '').indexOf(X) === 0; };
  C.strip = function (id) { return C.isOther(id) ? String(id).slice(X.length) : id; };

  /** Main tab, combined billing on: bills take the items of both shops. */
  C.active = function () {
    return !!(C.partner && !C.conf.off && !C.partner.locked && window.Licence && !Licence.locked());
  };
  C.mainName = function () { return (Licence.state && Licence.state.shopName) || App.settings.shopName || 'This shop'; };
  C.otherName = function () { return C.partner ? C.partner.name : ''; };
  C.defaultHeader = function () { return C.mainName() + ' & ' + (C.otherName() || (together() || {}).shopName || ''); };
  C.header = function () { return (C.conf.header || '').trim() || C.defaultHeader(); };

  /** The other shop's items, with ids marked for this screen. */
  function markProducts(list) {
    return App.sortedProducts(list || []).map(function (p) { return Object.assign({}, p, { id: X + p.id, otherShop: true }); });
  }
  C.products = function () { return C.active() ? C.partner.products : []; };
  C.product = function (id) {
    if (!C.isOther(id)) return App.productById(id);
    return C.partner ? C.partner.products.find(function (p) { return p.id === id; }) : undefined;
  };

  /** Reads the other shop's items again (they may be changed in its own tab). Resolves true if changed. */
  C.reloadProducts = function () {
    var p = C.partner;
    if (!p) return Promise.resolve(false);
    return p.db.getAll('products').then(function (list) {
      var before = JSON.stringify(p.raw || []), now = JSON.stringify(list || []);
      if (before === now) return false;
      p.raw = list || [];
      p.products = markProducts(p.raw);
      return true;
    }).catch(function () { return false; });
  };

  function reset() { C.partner = null; C.mainTab = null; C.missing = false; }

  function signature() {
    return JSON.stringify([C.active(), C.partner && C.partner.id, C.partner && C.partner.products.length, C.mainTab && C.mainTab.id, C.conf.off]);
  }

  function refreshViews() {
    var s = signature();
    if (s === sig) return;
    sig = s;
    if ((App.current === 'billing' || App.current === 'settings') && !App.topModal()) App.refresh();
  }

  /** Works out the combined billing mode. Called at start and after every licence check. */
  C.init = function () {
    var t = together();
    if (App.ownerMode || !t || !DB.shops || !DB.shops.openOther) { reset(); refreshViews(); return Promise.resolve(); }
    return DB.shops.otherCodes().then(function (list) {
      var hit = list.find(function (x) { return x.code && norm(x.code) === norm(t.code); });
      if (!hit) { reset(); C.missing = true; return; }
      C.missing = false;
      return t.main ? loadPartner(hit) : loadMain(hit);
    }).catch(function (e) { console.error(e); reset(); }).then(refreshViews);
  };

  function loadPartner(hit) {
    var keep = C.partner && C.partner.id === hit.id ? C.partner.db : null;
    return Promise.all([keep ? Promise.resolve(keep) : DB.shops.openOther(hit.id), DB.getKV('combo', null)]).then(function (r) {
      var db = r[0];
      C.conf = Object.assign({ off: false, header: '' }, r[1] || {});
      C.mainTab = null;
      if (!db) { C.partner = null; C.missing = true; return; }
      return Promise.all([db.getKV('licence', null), db.getAll('products')]).then(function (x) {
        var lic = x[0] || {};
        var old = C.partner && C.partner.id === hit.id ? C.partner : null;
        C.partner = {
          id: hit.id, db: db, lic: lic, raw: x[1] || [], products: markProducts(x[1]),
          name: lic.shopName || (together() || {}).shopName || hit.name || 'Other shop',
          locked: lockedLic(lic), lastSyncTry: old ? old.lastSyncTry : 0
        };
        // the other shop's licence is checked from here too, as its own tab may stay closed
        if (Date.now() - (Number(lic.lastVerifiedAt) || 0) > RECHECK_MS && navigator.onLine !== false) {
          return Licence.checkOther(lic).then(function (nl) {
            if (!nl || !C.partner || C.partner.db !== db) return;
            C.partner.lic = nl;
            C.partner.locked = lockedLic(nl);
            if (nl.shopName) C.partner.name = nl.shopName;
            return db.setKV('licence', nl);
          });
        }
      });
    });
  }

  function loadMain(hit) {
    C.partner = null;
    return DB.shops.openOther(hit.id).then(function (db) {
      if (!db) { C.mainTab = null; C.missing = true; return; }
      return Promise.all([db.getKV('combo', null), db.getKV('licence', null)]).then(function (r) {
        C.conf = Object.assign({ off: false, header: '' }, r[0] || {});
        var lic = r[1] || {};
        C.mainTab = C.conf.off || lockedLic(lic) ? null : { id: hit.id, name: lic.shopName || hit.name || 'the main shop' };
      });
    });
  }

  // ---------------------------------------------------------------- saving a bill
  function round2(n) { return Pricing.round2(n); }
  function sum(list, f) { return list.reduce(function (a, x) { return a + (f ? f(x) : x); }, 0); }

  /** Shares of one amount in proportion to the parts' subtotals; the last part takes the rounding rest. */
  function shares(amount, subs) {
    var total = sum(subs), out = [], used = 0;
    subs.forEach(function (s, i) {
      if (i === subs.length - 1) out.push(round2(amount - used));
      else { var v = round2(amount * s / total); out.push(v); used = round2(used + v); }
    });
    return out;
  }

  function stockIn(db, products, items, sign) {
    var changed = [];
    items.forEach(function (it) {
      var p = products.find(function (x) { return x.id === it.productId; });
      if (p && p.trackStock) {
        p.stock = round2((Number(p.stock) || 0) + sign * (Number(it.qty) || 0));
        changed.push(p);
      }
    });
    return changed.length ? db.putMany('products', changed) : Promise.resolve();
  }

  /**
   * Saves a combined bill (order as built by Billing; the other shop's items have marked ids).
   * Resolves the part that prints the whole bill.
   */
  C.saveBill = function (order, keep) {
    var p = C.partner;
    var mainName = C.mainName(), otherName = p.name;
    var mine = [], theirs = [];
    order.items.forEach(function (it) {
      if (C.isOther(it.productId)) theirs.push(Object.assign({}, it, { productId: C.strip(it.productId) }));
      else mine.push(it);
    });
    var s = App.settings;
    var full = Object.assign({}, order, {
      items: order.items.map(function (it) {
        return Object.assign({}, it, { productId: C.strip(it.productId), shopName: C.isOther(it.productId) ? otherName : mainName });
      }),
      head: { shopName: C.header(), tagline: s.tagline || '', address: s.address || '', phone: s.phone || '', gstin: s.gstin || '', footer: s.footer || '', billPrefix: s.billPrefix || '' }
    });
    var groups = [];
    if (mine.length) groups.push({ shop: DB.shops.current(), name: mainName, db: DB, items: mine, main: true });
    if (theirs.length) groups.push({ shop: p.id, name: otherName, db: p.db, items: theirs });
    var subs = groups.map(function (g) { return round2(sum(g.items, function (it) { return Number(it.amount) || 0; })); });
    var disc = shares(order.discount || 0, subs), tax = shares(order.tax || 0, subs);
    // each part's amount before round-off; the bill's round-off goes to the first part only
    var tot = groups.map(function (g, i) { return round2(subs[i] - disc[i] + (order.taxInclusive ? 0 : tax[i])); });
    tot[0] = round2(tot[0] + order.total - sum(tot));
    var shops = groups.map(function (g, i) { return { shop: g.shop, name: g.name, orderId: g.main ? order.id : (keep && keep[g.shop]) || App.uid(), total: tot[i] }; });
    var parts = groups.map(function (g, i) {
      var cash = order.payment === 'cash';
      return Object.assign({}, order, {
        id: shops[i].orderId,
        items: g.items,
        subtotal: subs[i],
        discount: disc[i],
        discountValue: order.discountType === 'percent' ? order.discountValue : disc[i],
        tax: tax[i],
        total: tot[i],
        roundOff: round2(tot[i] - (subs[i] - disc[i] + (order.taxInclusive ? 0 : tax[i]))),
        cashReceived: cash ? tot[i] : 0,
        change: 0,
        combo: { id: order.id, shops: shops, full: full }
      });
    });
    return groups.reduce(function (chain, g, i) {
      return chain.then(function () {
        return g.db.put('orders', parts[i]).then(function () {
          if (g.main) return App.adjustStock(parts[i].items, -1);
          return Sync.markOther(g.db, parts[i].day).then(function () { return stockIn(g.db, p.raw, parts[i].items, -1); });
        });
      });
    }, Promise.resolve()).then(function () {
      // website: the other shop's bills go to the owner dashboard within a minute too
      if (theirs.length) { p.products = markProducts(p.raw); if (!window.desktopApp) p.lastSyncTry = 0; }
      return parts[0];
    });
  };

  /**
   * Applies change(order) to the other parts of a combined bill (the part in this shop is saved
   * by the caller). stockSign: +1 puts the items back in stock (cancelled bill).
   */
  C.updateOthers = function (o, change, stockSign) {
    var list = (o.combo && o.combo.shops) || [];
    return list.reduce(function (chain, part) {
      if (part.orderId === o.id) return chain;
      return chain.then(function () {
        var get = C.partner && C.partner.id === part.shop ? Promise.resolve(C.partner.db) : DB.shops.openOther(part.shop);
        return get.then(function (db) {
          if (!db) throw new Error('The bill of ' + part.name + ' is not on this device.');
          return db.get('orders', part.orderId).then(function (x) {
            if (!x) return;
            change(x);
            return db.put('orders', x).then(function () { return Sync.markOther(db, x.day || App.dateKey(x.createdAt)); }).then(function () {
              if (!stockSign) return;
              var cached = C.partner && C.partner.db === db ? Promise.resolve(C.partner.raw) : db.getAll('products');
              return cached.then(function (prods) { return stockIn(db, prods, x.items, stockSign); });
            });
          });
        });
      });
    }, Promise.resolve()).then(function () {
      if (C.partner && !window.desktopApp) C.partner.lastSyncTry = 0;
    });
  };

  /** The other shop of a combined pair on this device ({ id, name, db }), or null. */
  C.otherShop = function () {
    if (C.partner && C.partner.db) return Promise.resolve({ id: C.partner.id, name: C.partner.name, db: C.partner.db });
    if (!C.mainTab) return Promise.resolve(null);
    var t = C.mainTab;
    return DB.shops.openOther(t.id).then(function (db) { return db ? { id: t.id, name: t.name, db: db } : null; }).catch(function () { return null; });
  };

  /**
   * Bills of both shops (Orders and Reports with the Shop filter). One entry per bill: its part in
   * this shop (here), in the other shop (there), and what is shown for the filter (view):
   * 'here' / 'there' = that shop's part; 'combined' = only bills with items of both shops, whole;
   * 'all' = every bill once, a combined bill whole (all items, full amount).
   */
  C.bills = function (mine, theirs, mode) {
    var map = {}, list = [];
    var slot = function (k) { if (!map[k]) { map[k] = { here: null, there: null }; list.push(map[k]); } return map[k]; };
    mine.forEach(function (o) { slot(o.combo && o.combo.id ? 'c:' + o.combo.id : 'h:' + o.id).here = o; });
    theirs.forEach(function (o) { slot(o.combo && o.combo.id ? 'c:' + o.combo.id : 't:' + o.id).there = o; });
    return list.map(function (b) {
      b.both = !!(b.here && b.there);
      if (mode === 'here') b.view = b.here;
      else if (mode === 'there') b.view = b.there;
      else if (mode === 'combined') b.view = b.both ? C.whole(b.here) : null;
      else b.view = b.both ? C.whole(b.here) : (b.here || b.there);
      return b;
    }).filter(function (b) { return b.view; });
  };

  /** A combined bill as the customer got it: all items and the full amount, status from this part. */
  C.whole = function (part) {
    var f = part.combo && part.combo.full;
    if (!f) return part;
    return Object.assign({}, f, {
      id: part.id, billNo: part.billNo, serial: part.serial, createdAt: part.createdAt, day: part.day,
      status: part.status, payment: part.payment, paidAt: part.paidAt, cancelledAt: part.cancelledAt,
      combo: part.combo, edits: part.edits, editedAt: part.editedAt, editLog: part.editLog || f.editLog
    });
  };

  /** Item id of the other shop as used in this screen's cart. */
  C.mark = function (id) { return C.isOther(id) ? id : X + id; };

  /**
   * Before a saved bill is edited: removes its parts (in this shop and, for a combined bill, in
   * the other shop) and puts their items back in stock. The edited bill is then saved again.
   */
  C.removeParts = function (o) {
    var here = DB.shops.current();
    var list = o.combo && o.combo.shops ? o.combo.shops : [{ shop: here, orderId: o.id, name: '' }];
    return list.reduce(function (chain, part) {
      return chain.then(function () {
        if (part.shop === here) {
          return DB.get('orders', part.orderId).then(function (x) {
            if (!x) return;
            return App.adjustStock(x.items, +1).then(function () { return DB.delete('orders', x.id); });
          });
        }
        var get = C.partner && C.partner.id === part.shop ? Promise.resolve(C.partner.db) : DB.shops.openOther(part.shop);
        return get.then(function (db) {
          if (!db) throw new Error('The bill of ' + part.name + ' is not on this device.');
          return db.get('orders', part.orderId).then(function (x) {
            if (!x) return;
            var cached = C.partner && C.partner.db === db ? Promise.resolve(C.partner.raw) : db.getAll('products');
            return cached.then(function (prods) { return stockIn(db, prods, x.items, +1); })
              .then(function () { return db.delete('orders', x.id); })
              .then(function () { return Sync.markOther(db, x.day || App.dateKey(x.createdAt)); });
          });
        });
      });
    }, Promise.resolve());
  };

  /** One line for the bill window in Orders: what this shop's part of a combined bill is. */
  C.noteHtml = function (o) {
    if (!o.combo || !o.combo.shops) return '';
    var full = o.combo.full || {};
    var others = o.combo.shops.filter(function (x) { return x.orderId !== o.id; }).map(function (x) { return x.name; });
    return '<p class="notice small combo-note">Combined bill' + (others.length ? ' with ' + esc(others.join(', ')) : '') + '. Amount for this shop: <b>' +
      esc(App.money(o.total)) + '</b>' + (full.total != null ? ' of ' + esc(App.money(full.total)) : '') + '. Cancelling or receiving payment changes both shops.</p>';
  };

  // ---------------------------------------------------------------- screens
  /** Billing in the other shop's tab: bills are made in the main shop's tab. */
  C.renderNotice = function (el) {
    var t = together() || {};
    el.innerHTML = '<div class="lock-wrap"><div class="card lock-card">' +
      '<h1>Combined billing</h1>' +
      '<p>Bills for <b>' + esc(C.mainTab.name) + '</b> and <b>' + esc((Licence.state && Licence.state.shopName) || App.settings.shopName || t.shopName || 'this shop') + '</b> are made together in the ' + esc(C.mainTab.name) + ' tab, with the items of both shops on one screen.</p>' +
      '<p class="muted small">Orders and Reports here show this shop\'s part of every bill. Items of this shop are changed in Products here.</p>' +
      '<div class="btn-row lock-actions"><button class="btn btn-primary btn-lg" id="combo-go">Open combined billing</button><a class="btn" href="#orders">Orders</a></div>' +
    '</div></div>';
    el.querySelector('#combo-go').addEventListener('click', function () { DB.shops.switchTo(C.mainTab.id); });
  };

  /** Settings > Shop details: combined billing switch and the name printed on combined bills. */
  C.renderSettings = function (box) {
    if (!box) return;
    var t = together();
    if (!t) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    var head = '<h3 class="combo-title">Combined billing</h3>';
    if (C.missing) {
      box.innerHTML = head + '<p class="muted small">This licence is billed together with <b>' + esc(t.shopName || t.code) + '</b>, but that shop is not on this ' +
        (window.desktopApp ? 'computer' : 'device') + '. Add it with Switch shop, Add another shop, and enter its licence code.</p>';
      return;
    }
    if (!t.main) {
      box.innerHTML = head + '<p class="muted small">Bills for this shop are made together with <b>' + esc(t.shopName || '') + '</b>, in that shop\'s tab. The settings for combined bills are there.</p>';
      return;
    }
    var p = C.partner;
    box.innerHTML = head +
      '<label class="check"><input type="checkbox" id="combo-on" ' + (C.conf.off ? '' : 'checked') + '> <span>Bill the items of <b>' + esc(p ? p.name : t.shopName) + '</b> on this screen too' +
        '<small class="muted"> (one bill and one KOT; each shop keeps its own reports)</small></span></label>' +
      '<label class="field"><span>Name printed on combined bills</span><input class="input" id="combo-head" maxlength="80" value="' + esc(C.conf.header || '') + '" placeholder="' + esc(C.defaultHeader()) + '">' +
        '<small class="muted">Address, phone, footer, tax and paper size are taken from this shop\'s settings.</small></label>' +
      (p && p.locked ? '<p class="field-warn small">The licence of ' + esc(p.name) + ' is not active, so its items are not shown in billing.</p>' : '');
    function save() {
      C.conf = { off: !box.querySelector('#combo-on').checked, header: box.querySelector('#combo-head').value.trim().slice(0, 80) };
      return DB.setKV('combo', C.conf).then(function () {
        var sv = document.getElementById('s-saved');
        if (sv) { sv.hidden = false; clearTimeout(sv._t); sv._t = setTimeout(function () { sv.hidden = true; }, 1500); }
        sig = signature();
      });
    }
    box.querySelector('#combo-on').addEventListener('change', function (e) { e.stopPropagation(); save(); });
    box.querySelector('#combo-head').addEventListener('change', function (e) { e.stopPropagation(); save(); });
  };

  sig = signature();
  window.Combo = C;
})();
