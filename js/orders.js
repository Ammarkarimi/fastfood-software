/*
 * Orders / bill history: search, view, reprint, mark due bills as paid, cancel.
 */
(function () {
  'use strict';
  var esc = App.esc, $ = App.$;
  var ui = { from: null, to: null, q: '', status: 'all', pay: 'all', preset: 'today', shop: 'all' };
  var root = null, orders = [];
  // Combined billing: the other shop's bills too (theirs), and the names of both shops (pair).
  // Bills of both shops share one number series; the Shop filter shows both shops (every number,
  // full amounts), one shop's part of each bill, or only the bills with items of both shops.
  var theirs = [], pair = null, shown = [], billOf = new Map();

  function render(el) {
    root = el;
    if (ui.preset) range(ui.preset); // "Today" stays today when the app is left open overnight
    el.innerHTML =
      '<div class="page-head"><div><h1>Orders</h1></div>' +
        '<div class="head-actions"><button class="btn" id="o-csv">' + Icons.svg('download') + 'Export CSV</button></div></div>' +
      '<div class="toolbar wrap">' +
        '<div class="chips" id="o-presets">' +
          '<button class="chip" data-preset="today">Today</button>' +
          '<button class="chip" data-preset="yesterday">Yesterday</button>' +
          '<button class="chip" data-preset="7">Last 7 days</button>' +
          '<button class="chip" data-preset="month">This month</button>' +
          '<button class="chip" data-preset="due">All credit bills</button>' +
        '</div>' +
        '<label class="field inline"><span>From</span><input type="date" class="input input-sm" id="o-from" value="' + ui.from + '"></label>' +
        '<label class="field inline"><span>To</span><input type="date" class="input input-sm" id="o-to" value="' + ui.to + '"></label>' +
        '<select class="input input-sm" id="o-status" aria-label="Status">' +
          opt('all', 'All bills', ui.status) + opt('paid', 'Paid', ui.status) + opt('due', 'Credit (due)', ui.status) + opt('cancelled', 'Cancelled', ui.status) +
        '</select>' +
        '<select class="input input-sm" id="o-pay" aria-label="Payment">' +
          opt('all', 'Any payment', ui.pay) + opt('cash', 'Cash', ui.pay) + opt('upi', 'UPI', ui.pay) + opt('card', 'Card', ui.pay) +
        '</select>' +
        '<select class="input input-sm" id="o-shop" aria-label="Shop" hidden></select>' +
        '<label class="search">' + Icons.svg('search') + '<input id="o-q" type="search" placeholder="Bill no., customer or item" value="' + esc(ui.q) + '"></label>' +
      '</div>' +
      '<div id="o-summary" class="kpis small-kpis"></div>' +
      '<div id="o-list"></div>';

    el.addEventListener('click', function (e) {
      var pr = e.target.closest('[data-preset]');
      if (pr) return preset(pr.dataset.preset);
      var row = e.target.closest('[data-oid]');
      if (row) { var o = orders.find(function (x) { return x.id === row.dataset.oid; }); if (o) openOrder(o); return; }
      var xr = e.target.closest('[data-xid]');
      if (xr) { var x = theirs.find(function (k) { return k.id === xr.dataset.xid; }); if (x) openOther(x); }
    });
    $('#o-shop', el).addEventListener('change', function (e) { ui.shop = e.target.value; draw(); });
    $('#o-from', el).addEventListener('change', function (e) { ui.preset = ''; ui.from = e.target.value || App.dateKey(); if (ui.to < ui.from) ui.to = ui.from; load(); });
    $('#o-to', el).addEventListener('change', function (e) { ui.preset = ''; ui.to = e.target.value || App.dateKey(); if (ui.to < ui.from) ui.from = ui.to; load(); });
    $('#o-status', el).addEventListener('change', function (e) { ui.status = e.target.value; draw(); });
    $('#o-pay', el).addEventListener('change', function (e) { ui.pay = e.target.value; draw(); });
    $('#o-q', el).addEventListener('input', function (e) { ui.q = e.target.value; draw(); });
    $('#o-csv', el).addEventListener('click', exportCsv);
    load();
  }

  function opt(v, label, cur) { return '<option value="' + v + '" ' + (v === cur ? 'selected' : '') + '>' + esc(label) + '</option>'; }

  function range(p) {
    var today = App.dateKey();
    if (p === 'today') ui.from = ui.to = today;
    else if (p === 'yesterday') ui.from = ui.to = App.addDays(today, -1);
    else if (p === '7') { ui.from = App.addDays(today, -6); ui.to = today; }
    else if (p === 'month') { ui.from = today.slice(0, 8) + '01'; ui.to = today; }
    else if (p === 'due') { ui.from = '2000-01-01'; ui.to = today; }
  }

  function preset(p) {
    ui.preset = p;
    range(p);
    ui.status = p === 'due' ? 'due' : 'all';
    $('#o-status', root).value = ui.status;
    load();
  }

  function load() {
    $('#o-from', root).value = ui.from;
    $('#o-to', root).value = ui.to;
    var from = App.startOfDay(ui.from), to = App.endOfDay(ui.to);
    var combo = !App.ownerMode && window.Combo && DB.shops;
    var here = combo ? DB.shops.current() : null;
    var other = combo ? Combo.otherShop() : Promise.resolve(null);
    return Promise.all([DB.range('orders', 'createdAt', from, to), other]).then(function (res) {
      orders = res[0].sort(function (a, b) { return b.createdAt - a.createdAt; });
      var shop = res[1];
      if (!shop) { theirs = []; pair = null; return; }
      pair = { here: Combo.mainName(), other: shop.name, otherId: shop.id };
      return shop.db.range('orders', 'createdAt', from, to).then(function (list) {
        theirs = list.map(function (o) { return Object.assign({}, o, { otherShop: shop.name }); });
      }, function () { theirs = []; });
    }).then(function () {
      var sel = root && $('#o-shop', root);
      if (sel) {
        sel.hidden = !pair;
        if (pair) {
          sel.innerHTML = opt('all', 'Both shops', ui.shop) + '<option value="here" ' + (ui.shop === 'here' ? 'selected' : '') + ' class="notranslate">' + esc(pair.here) + '</option>' +
            '<option value="there" ' + (ui.shop === 'there' ? 'selected' : '') + ' class="notranslate">' + esc(pair.other) + '</option>' + opt('combined', 'Combined bills', ui.shop);
        }
      }
      draw();
    });
  }

  /** One entry per bill for the Shop filter (see Combo.bills). */
  function bills() {
    if (!pair) return orders.map(function (o) { return { here: o, there: null, view: o }; });
    return Combo.bills(orders, theirs, ui.shop);
  }

  function filtered(src) {
    var q = ui.q.trim().toLowerCase();
    return (src || orders).filter(function (o) {
      if (ui.status !== 'all' && o.status !== ui.status) return false;
      if (ui.pay !== 'all' && o.payment !== ui.pay) return false;
      if (!q) return true;
      var hay = [o.billNo, o.serial, o.customerName, o.customerPhone, o.note, o.orderType].concat(o.items.map(function (i) { return i.name; })).join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function statusBadge(o) {
    if (o.status === 'cancelled') return '<span class="badge bad">Cancelled</span>';
    if (o.status === 'due') return '<span class="badge warn">Due</span>';
    return '<span class="badge good">Paid</span>';
  }

  function draw() {
    if (!root) return;
    billOf = new Map();
    var views = bills().map(function (b) { billOf.set(b.view, b); return b.view; });
    var list = filtered(views).sort(function (a, b) { return b.createdAt - a.createdAt; });
    shown = list;
    var valid = list.filter(function (o) { return o.status !== 'cancelled'; });
    var all = list;
    var sum = valid.reduce(function (a, o) { return a + o.total; }, 0);
    var due = list.filter(function (o) { return o.status === 'due'; }).reduce(function (a, o) { return a + o.total - (o.advance || 0); }, 0);
    $('#o-summary', root).innerHTML =
      kpi('Bills', valid.length) + kpi('Total', App.money(sum)) + kpi('Credit outstanding', App.money(due), due > 0 ? 'warn' : '');
    var box = $('#o-list', root);
    if (!all.length) { box.innerHTML = '<div class="empty small">No bills for the selected period.</div>'; return; }
    box.innerHTML = '<div class="table-wrap"><table class="table orders-table"><thead><tr>' +
      '<th>Bill No.</th><th>Time</th><th>Items</th><th>Customer</th><th>Payment</th><th class="num">Total</th><th>Status</th></tr></thead><tbody>' +
      all.map(function (o) {
        var items = o.items.map(function (i) { return App.nameCase(i.name) + ' ' + Pricing.lineQty(i); }).join(', ');
        var bl = billOf.get(o) || { here: o };
        var shopTag = !pair ? (o.shopTag ? ' <span class="badge notranslate">' + esc(o.shopTag) + '</span>' : o.combo ? ' <span class="badge">Combined</span>' : '')
          : bl.both ? ' <span class="badge">Combined</span>'
          : ' <span class="badge notranslate">' + esc(bl.here ? pair.here : pair.other) + '</span>';
        var attr = bl.here ? 'data-oid="' + esc(bl.here.id) + '"' : 'data-xid="' + esc(bl.there.id) + '"';
        return '<tr class="clickable ' + (o.status === 'cancelled' ? 'inactive' : '') + '" ' + attr + ' tabindex="0">' +
          '<td><b>' + esc((App.settings.billPrefix || '') + o.billNo) + '</b></td>' +
          '<td class="nowrap">' + esc(ui.from === ui.to ? App.fmtTime(o.createdAt) : App.fmtDateTime(o.createdAt)) + '</td>' +
          '<td class="ellipsis notranslate" title="' + esc(items) + '">' + esc(items) + '</td>' +
          '<td class="notranslate">' + esc(o.customerName || '') + '</td>' +
          '<td>' + esc((o.payment || '').toUpperCase()) + '</td>' +
          '<td class="num"><b>' + esc(App.money(o.total)) + '</b></td>' +
          '<td>' + statusBadge(o) + shopTag + (o.edits ? ' <span class="badge warn" title="' + esc(App.fmtDateTime(o.editedAt)) + '">Edited</span>' : '') + '</td>' +
        '</tr>';
      }).join('') + '</tbody></table></div>';
  }

  function kpi(label, value, cls) {
    return '<div class="kpi ' + (cls || '') + '"><span>' + esc(label) + '</span><b>' + esc(value) + '</b></div>';
  }

  function openOrder(o) {
    App.modal({
      title: 'Bill No. ' + (App.settings.billPrefix || '') + o.billNo + '  (' + App.fmtDateTime(o.createdAt) + ')',
      size: 'md',
      body: (window.Combo ? Combo.noteHtml(o) : '') + '<div class="receipt-preview">' + Receipt.html(o) + '</div>',
      footer: App.ownerMode ? '<span class="spacer"></span><button class="btn btn-primary" data-print>' + Icons.svg('print') + 'Print copy</button>' :
        (o.status !== 'cancelled' ? '<button class="btn btn-danger-ghost" data-cancel>Cancel bill</button>' : '') +
        '<span class="spacer"></span>' +
        (o.status !== 'cancelled' ? '<button class="btn" data-edit>' + Icons.svg('edit') + 'Edit bill</button>' : '') +
        (o.status === 'due' ? '<button class="btn" data-paid>Receive payment</button>' : '') +
        '<button class="btn" data-kot>' + Icons.svg('print') + 'Print KOT</button>' +
        '<button class="btn btn-primary" data-print>' + Icons.svg('print') + 'Print bill</button>',
      onOpen: function (el, h) {
        el.addEventListener('click', function (e) {
          if (e.target.closest('[data-print]')) Receipt.print(o, { copy: 'Duplicate' });
          if (e.target.closest('[data-kot]')) Receipt.printKot(o, { copy: 'Reprint' });
          if (e.target.closest('[data-paid]')) markPaid(o, h);
          if (e.target.closest('[data-cancel]')) cancelOrder(o, h);
          if (e.target.closest('[data-edit]')) editOrder(o, h);
        });
      }
    });
  }

  /** A bill of the other shop (combined billing): view and print only; it is changed in that shop's tab. */
  function openOther(o) {
    App.modal({
      title: 'Bill No. ' + (App.settings.billPrefix || '') + o.billNo + '  (' + App.fmtDateTime(o.createdAt) + ')',
      size: 'md',
      body: '<p class="notice small">' + (o.combo
          ? 'All items of this bill are of ' + esc(o.otherShop) + ', so it is saved in that shop only. It is shown here because it has a bill number of the same series.'
          : 'This bill was made in the ' + esc(o.otherShop) + ' tab. Cancel or change it there.') + '</p>' +
        '<div class="receipt-preview">' + Receipt.html(o) + '</div>',
      footer: '<span class="spacer"></span>' +
        (o.status !== 'cancelled' && o.combo && Combo.active() ? '<button class="btn" data-edit>' + Icons.svg('edit') + 'Edit bill</button>' : '') +
        '<button class="btn" data-kot>' + Icons.svg('print') + 'Print KOT</button>' +
        '<button class="btn btn-primary" data-print>' + Icons.svg('print') + 'Print bill</button>',
      onOpen: function (el, h) {
        el.addEventListener('click', function (e) {
          if (e.target.closest('[data-print]')) Receipt.print(o, { copy: 'Duplicate' });
          if (e.target.closest('[data-kot]')) Receipt.printKot(o, { copy: 'Reprint' });
          if (e.target.closest('[data-edit]')) editOrder(o, h);
        });
      }
    });
  }

  function editOrder(o, h) {
    if (!App.editBill) return;
    App.editBill(o).then(function (ok) { if (ok) h.close(); });
  }

  function markPaid(o, h) {
    App.modal({
      title: 'Receive payment',
      size: 'sm',
      body: '<p>Bill No. ' + esc(o.billNo) + (o.customerName ? ', ' + esc(o.customerName) : '') + '<br>Amount: <b>' + esc(App.money(o.total - (o.advance || 0))) + '</b></p>' +
        '<div class="field-label">Payment mode</div>' +
        '<div class="pay-methods cols-3">' +
          '<button class="pay-m" data-m="cash">Cash</button>' +
          '<button class="pay-m" data-m="upi">UPI</button>' +
          '<button class="pay-m" data-m="card">Card</button>' +
        '</div>',
      onOpen: function (el, h2) {
        el.addEventListener('click', function (e) {
          var m = e.target.closest('[data-m]');
          if (!m) return;
          var paidAt = Date.now();
          var pay = function (x) { x.status = 'paid'; x.payment = m.dataset.m; x.paidAt = paidAt; };
          pay(o);
          DB.put('orders', o).then(function () {
            // combined bill: the other shop's part is paid too
            return o.combo && window.Combo ? Combo.updateOthers(o, pay) : null;
          }).catch(function (err) { App.toast(err.message, 'warn'); }).then(function () {
            h2.close(); h.close(); load(); App.updateStatus();
            App.toast('Payment received for bill ' + o.billNo + ' (' + m.dataset.m.toUpperCase() + ')', 'ok');
          });
        });
      }
    });
  }

  function cancelOrder(o, h) {
    App.requirePin('Enter the owner PIN to cancel a bill.').then(function (ok) {
      if (!ok) return;
      var amt = o.combo && o.combo.full ? o.combo.full.total : o.total;
      App.confirm('Cancel bill ' + o.billNo + ' for ' + App.money(amt) + '? It will be excluded from sales and the stock will be added back.' + (o.combo ? ' This is a combined bill: it is cancelled in both shops.' : '') + (o.advanceId ? ' Its advance order opens again: cancel it there to give the advance back.' : ''), { ok: 'Cancel bill', danger: true, title: 'Cancel bill' }).then(function (yes) {
        if (!yes) return;
        var at = Date.now();
        var cancel = function (x) { x.status = 'cancelled'; x.cancelledAt = at; };
        cancel(o);
        DB.put('orders', o).then(function () { return App.adjustStock(o.items, +1); }).then(function () {
          // combined bill: the other shop's part is cancelled too
          return o.combo && window.Combo ? Combo.updateOthers(o, cancel, +1) : null;
        }).then(function () {
          return o.advanceId && window.Advance ? Advance.reopen(o.advanceId) : null;
        }).catch(function (err) { App.toast(err.message, 'warn'); }).then(function () {
          h.close(); load(); App.updateStatus(); App.toast('Bill ' + o.billNo + ' cancelled');
        });
      });
    });
  }

  // ------------------------------------------------------------------ CSV
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    // Text that Excel would run as a formula (=, +, -, @ ...) is prefixed with ' so it stays text.
    // Real numbers (also negative ones) are left alone.
    if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  App.downloadFile = function (name, content, type) {
    var blob = new Blob([content], { type: type || 'text/plain' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  };
  App.toCsv = function (rows) { return '﻿' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n'); };

  function exportCsv() {
    var list = shown.slice();
    if (!list.length) { App.toast('No bills to export'); return; }
    var rows = [['Date', 'Time', 'Shop', 'Bill / token no.', 'Running no.', 'Status', 'Payment', 'Order type', 'Customer', 'Phone', 'Items', 'Subtotal', 'Discount', 'Tax', 'Round off', 'Total', 'Note', 'Edited', 'Paid in advance']];
    list.slice().reverse().forEach(function (o) {
      var bl = billOf.get(o) || {};
      rows.push([o.day || App.dateKey(o.createdAt), App.fmtTime(o.createdAt), !pair ? o.shopTag || (window.Licence && Licence.state && Licence.state.shopName) || App.settings.shopName : bl.both && ui.shop !== 'here' && ui.shop !== 'there' ? pair.here + ' & ' + pair.other : (bl.here && ui.shop !== 'there' ? pair.here : pair.other), o.billNo, o.serial || '', o.status, o.payment, o.orderType, o.customerName, o.customerPhone,
        o.items.map(function (i) { return App.nameCase(i.name) + ' ' + Pricing.lineQty(i) + ' = ' + i.amount; }).join('; '),
        o.subtotal, o.discount, o.tax, o.roundOff, o.total, o.note, o.edits ? 'edited ' + App.fmtDateTime(o.editedAt) : '', o.advance || '']);
    });
    App.downloadFile('bills_' + ui.from + '_to_' + ui.to + '.csv', App.toCsv(rows), 'text/csv;charset=utf-8');
  }

  App.pages.orders = { render: render, leave: function () { root = null; } };
})();
