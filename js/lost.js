/*
 * "Bring back items" (Products): items that are no longer in this shop's list, for example after the
 * list was replaced by an older cloud copy. They are found in
 *  - the list as it was before a restore or before a menu was loaded (kept on this device),
 *  - the lists other devices of this shop have sent to the cloud,
 *  - the bills: every bill holds the name, rate and unit of what was sold.
 */
(function () {
  'use strict';
  var KEY = 'itemsBefore', esc = App.esc;
  var L = {};

  function nameKey(n) { return String(n || '').trim().toLowerCase().replace(/\s+/g, ' '); }

  /** Before the item list is replaced: the list as it is now is kept, with items kept earlier that are not in it. */
  L.keep = function () {
    return DB.getKV(KEY, null).then(function (old) {
      var has = {}, now = App.products || [];
      now.forEach(function (p) { has[p.id] = 1; });
      var list = now.concat(((old && old.products) || []).filter(function (p) { return !has[p.id]; }));
      return list.length ? DB.setKV(KEY, { at: Date.now(), products: list.slice(0, 2000) }) : null;
    });
  };

  /** [{ product, soldAt }], the ones sold last first. */
  L.find = function () {
    return Promise.all([DB.getKV(KEY, null), Sync.itemLists().catch(function () { return []; }), DB.getAll('orders')]).then(function (r) {
      var ids = {}, names = {}, found = {};
      App.products.forEach(function (p) { ids[p.id] = 1; names[nameKey(p.name)] = 1; });
      [(r[0] && r[0].products) || []].concat(r[1]).forEach(function (list) {
        list.map(BackupCheck.product).filter(Boolean).forEach(function (p) {
          var k = nameKey(p.name);
          if (ids[p.id] || names[k]) return;
          if (!found[k] || p.updatedAt > found[k].product.updatedAt) found[k] = { product: p, soldAt: 0 };
        });
      });
      r[2].forEach(function (o) {
        (o.items || []).forEach(function (it) {
          var k = nameKey(it.name);
          if (!k || ids[it.productId] || names[k]) return;
          var f = found[k];
          if (f && f.soldAt >= o.createdAt) return;
          // the full item, when there is one, is better than what the bill says about it
          if (f && !f.bill) { f.soldAt = o.createdAt; return; }
          var p = BackupCheck.product({ id: it.productId || App.uid(), name: it.name, type: it.type, per: it.per, unit: it.unit, price: it.price });
          if (p) found[k] = { product: p, soldAt: o.createdAt, bill: true };
        });
      });
      return Object.keys(found).map(function (k) { return found[k]; }).sort(function (a, b) { return b.soldAt - a.soldAt || a.product.name.localeCompare(b.product.name); });
    });
  };

  function add(list) {
    var now = Date.now();
    list = list.map(function (f, i) {
      return Object.assign({}, f.product, { active: true, updatedAt: now, sort: App.products.length + i, image: f.product.image || App.libraryMatch(f.product.name) });
    });
    return DB.putMany('products', list).then(function () { App.products = App.products.concat(list); });
  }

  /** Shows the missing items; the chosen ones go back into the list. done: after they were added. */
  L.open = function (done) {
    return L.find().then(function (list) {
      if (!list.length) { App.toast('No missing items found.', 'ok'); return; }
      App.modal({
        title: 'Bring back items',
        body: '<p>These items are not in the list now. Tick the ones you want back, then check their rates.</p>' +
          '<label class="check"><input type="checkbox" id="lo-all"> <span><b>All items</b></span></label>' +
          '<div class="table-wrap"><table class="table"><thead><tr><th></th><th>Item</th><th class="num">Rate</th><th>Last sold</th></tr></thead><tbody>' +
          list.map(function (f, i) {
            return '<tr><td><input type="checkbox" data-i="' + i + '" id="lo-' + i + '"></td><td><label for="lo-' + i + '"><b class="notranslate">' + esc(App.nameCase(f.product.name)) + '</b></label></td>' +
              '<td class="num notranslate">' + esc(App.priceTag(f.product)) + '</td><td>' + (f.soldAt ? esc(App.fmtDate(f.soldAt)) : '-') + '</td></tr>';
          }).join('') + '</tbody></table></div>',
        footer: '<button class="btn" data-close>Cancel</button><button class="btn btn-primary" id="lo-ok" disabled>Add to the list</button>',
        onOpen: function (el, h) {
          var ticks = App.$$('[data-i]', el), all = el.querySelector('#lo-all'), ok = el.querySelector('#lo-ok');
          var chosen = function () { return ticks.filter(function (t) { return t.checked; }); };
          el.addEventListener('change', function (e) {
            if (e.target === all) ticks.forEach(function (t) { t.checked = all.checked; });
            all.checked = chosen().length === ticks.length;
            ok.disabled = !chosen().length;
          });
          ok.addEventListener('click', function () {
            var got = chosen().map(function (t) { return list[t.dataset.i]; });
            ok.disabled = true;
            add(got).then(function () {
              h.close();
              App.toast('Items added: ' + got.length, 'ok');
              if (done) done();
            }, function (e) { ok.disabled = false; App.toast(e.message, 'warn'); });
          });
        }
      });
    }).catch(function (e) { App.toast(e.message, 'warn'); });
  };

  window.Lost = L;
})();
