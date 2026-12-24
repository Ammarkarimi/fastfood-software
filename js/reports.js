/*
 * Reports: sales, bills, average bill, profit after expenses, payment split,
 * item-wise quantities (kg / pieces) and revenue, sales by hour / day, day-end print.
 */
(function () {
  'use strict';
  var esc = App.esc, $ = App.$;
  var ui = { from: null, to: null, preset: 'today', tab: 'summary', shop: 'all' };
  var TABS = [['summary', 'Summary'], ['gst', 'GST'], ['items', 'Item-wise'], ['sales', 'Sales (bill-wise)'], ['daily', 'Daily sales'], ['full', 'Full report']];
  var root = null, data = null, ro = null;
  // Combined billing: the other shop (name, db, settings, products) and the Shop filter
  // (both shops / this shop / the other shop / only combined bills), as in Orders.
  var other = null, raw = null, advances = [];

  /** "9am" in English; in Hindi or Gujarati the hour as that language writes it. */
  function hourName(h) {
    if (window.I18N && I18N.lang() !== 'en') return new Date(2000, 0, 1, h % 24).toLocaleTimeString(App.locale(), { hour: 'numeric' });
    return (h % 12 || 12) + (h % 24 < 12 ? 'am' : 'pm');
  }

  function render(el) {
    root = el;
    if (ui.preset) range(ui.preset); // presets follow the current date
    el.innerHTML =
      '<div class="page-head"><div><h1>Reports</h1></div>' +
        '<div class="head-actions"><button class="btn" id="r-csv">' + Icons.svg('download') + 'Download CSV</button><button class="btn btn-primary" id="r-print">' + Icons.svg('print') + 'Print report</button></div></div>' +
      '<div class="tabs report-tabs" id="r-tabs" role="tablist">' + TABS.map(function (t) {
        return '<button class="tab ' + (ui.tab === t[0] ? 'on' : '') + '" role="tab" data-tab="' + t[0] + '">' + t[1] + '</button>';
      }).join('') + '</div>' +
      '<div class="toolbar wrap">' +
        '<div class="chips" id="r-presets">' +
          ['today:Today', 'yesterday:Yesterday', '7:Last 7 days', '30:Last 30 days', 'month:This month', 'lastmonth:Last month'].map(function (x) {
            var p = x.split(':');
            return '<button class="chip ' + (ui.preset === p[0] ? 'on' : '') + '" data-preset="' + p[0] + '">' + p[1] + '</button>';
          }).join('') +
        '</div>' +
        '<label class="field inline"><span>From</span><input type="date" class="input input-sm" id="r-from" value="' + ui.from + '"></label>' +
        '<label class="field inline"><span>To</span><input type="date" class="input input-sm" id="r-to" value="' + ui.to + '"></label>' +
        '<select class="input input-sm" id="r-shop" aria-label="Shop" hidden></select>' +
      '</div>' +
      '<div id="r-body" class="report-body"></div>';

    $('#r-presets', el).addEventListener('click', function (e) {
      var b = e.target.closest('[data-preset]');
      if (!b) return;
      preset(b.dataset.preset);
    });
    $('#r-from', el).addEventListener('change', function (e) { ui.from = e.target.value || ui.from; if (ui.to < ui.from) ui.to = ui.from; ui.preset = ''; load(); });
    $('#r-to', el).addEventListener('change', function (e) { ui.to = e.target.value || ui.to; if (ui.to < ui.from) ui.from = ui.to; ui.preset = ''; load(); });
    $('#r-shop', el).addEventListener('change', function (e) { ui.shop = e.target.value; compute(); });
    $('#r-print', el).addEventListener('click', printReport);
    $('#r-csv', el).addEventListener('click', exportCsv);
    $('#r-tabs', el).addEventListener('click', function (e) {
      var b = e.target.closest('[data-tab]');
      if (b) tab(b.dataset.tab);
    });
    $('#r-body', el).addEventListener('click', function (e) {
      var b = e.target.closest('[data-goto-tab]');
      if (b) return tab(b.dataset.gotoTab);
      if (e.target.closest('[data-gst-settings]')) { App.settingsTab = 'tax'; App.go('settings'); }
      if (e.target.closest('[data-tally]')) tallyDialog();
    });
    load();
  }

  function range(p) {
    var t = App.dateKey();
    if (p === 'today') ui.from = ui.to = t;
    else if (p === 'yesterday') ui.from = ui.to = App.addDays(t, -1);
    else if (p === '7') { ui.from = App.addDays(t, -6); ui.to = t; }
    else if (p === '30') { ui.from = App.addDays(t, -29); ui.to = t; }
    else if (p === 'month') { ui.from = t.slice(0, 8) + '01'; ui.to = t; }
    else if (p === 'lastmonth') {
      var first = App.parseDateKey(t.slice(0, 8) + '01');
      first.setDate(0); // last day of previous month
      ui.to = App.dateKey(first); ui.from = ui.to.slice(0, 8) + '01';
    }
  }

  function tab(t) {
    ui.tab = t;
    Array.prototype.forEach.call(root.querySelectorAll('#r-tabs [data-tab]'), function (b) { b.classList.toggle('on', b.dataset.tab === t); });
    if (data) draw();
  }

  function preset(p) {
    ui.preset = p;
    range(p);
    Array.prototype.forEach.call(root.querySelectorAll('[data-preset]'), function (b) { b.classList.toggle('on', b.dataset.preset === p); });
    load();
  }

  // ------------------------------------------------------------------ crunch numbers
  function crunch(orders, expenses) {
    var valid = orders.filter(function (o) { return o.status !== 'cancelled'; });
    var r = {
      orders: valid, cancelled: orders.length - valid.length,
      sales: 0, bills: valid.length, discount: 0, tax: 0, due: 0, dueCount: 0,
      pay: { cash: { n: 0, v: 0 }, upi: { n: 0, v: 0 }, card: { n: 0, v: 0 }, due: { n: 0, v: 0 } },
      adv: Advance.money(advances, ui.from, ui.to),
      items: {}, cats: {}, types: {}, expenses: expenses.total, expenseList: expenses.list,
      taxable: 0, roundOff: 0, days: {}, rates: {},
      all: orders.slice().sort(function (a, b) { return a.createdAt - b.createdAt; })
    };
    orders.forEach(function (o) {
      var d = o.day || App.dateKey(o.createdAt);
      var x = r.days[d] || (r.days[d] = { day: d, bills: 0, cancelled: 0, sales: 0, discount: 0, tax: 0, taxable: 0, roundOff: 0, cash: 0, upi: 0, card: 0, due: 0, advance: 0, first: null, last: null });
      if (o.status === 'cancelled') { x.cancelled++; return; }
      var tx = taxSplit(o);
      x.bills++; x.sales += o.total; x.discount += o.discount || 0; x.tax += tx.tax; x.taxable += tx.taxable; x.roundOff += o.roundOff || 0;
      var pm = o.status === 'due' ? 'due' : (o.payment || 'cash');
      x[pm] = (x[pm] || 0) + o.total - (o.advance || 0); x.advance += o.advance || 0;
      if (x.first === null || o.serial < x.first) x.first = o.serial;
      if (x.last === null || o.serial > x.last) x.last = o.serial;
      {
        var rk = Pricing.trimNum(o.taxRate || 0, 2);
        var rr = r.rates[rk] || (r.rates[rk] = { rate: Number(o.taxRate) || 0, bills: 0, taxable: 0, cgst: 0, sgst: 0, tax: 0, total: 0 });
        rr.bills++; rr.taxable += tx.taxable; rr.cgst += tx.cgst; rr.sgst += tx.sgst; rr.tax += tx.tax; rr.total += o.total;
      }
    });
    valid.forEach(function (o) {
      var tx = taxSplit(o);
      r.taxable += tx.taxable; r.roundOff += o.roundOff || 0;
      r.sales += o.total; r.discount += o.discount || 0; r.tax += o.tax || 0;
      if (o.status === 'due') { r.due += o.total - (o.advance || 0); r.dueCount++; }
      var pm = o.status === 'due' ? 'due' : (o.payment || 'cash');
      if (!r.pay[pm]) r.pay[pm] = { n: 0, v: 0 };
      r.pay[pm].n++; r.pay[pm].v += o.total - (o.advance || 0);
      if (o.advance) { // taken earlier with an advance order, counted on its own
        if (!r.pay.advance) r.pay.advance = { n: 0, v: 0 };
        r.pay.advance.n++; r.pay.advance.v += o.advance;
      }
      var ot = o.orderType || 'Other';
      r.types[ot] = (r.types[ot] || 0) + o.total;
      o.items.forEach(function (it) {
        var key = it.productId + '|' + it.type + '|' + (it.unit || '');
        var x = r.items[key] || (r.items[key] = { name: it.name, type: it.type, unit: it.unit, qty: 0, amount: 0, bills: 0 });
        x.qty += it.qty; x.amount += it.amount; x.bills++;
        var p = productOf(it.productId);
        var c = (p && p.category) || 'Other';
        r.cats[c] = (r.cats[c] || 0) + it.amount;
      });
    });
    r.sales = Pricing.round2(r.sales); r.tax = Pricing.round2(r.tax); r.taxable = Pricing.round2(r.taxable);
    r.cgst = Pricing.round2(r.tax / 2); r.sgst = Pricing.round2(r.tax - r.cgst);
    r.dayList = Object.keys(r.days).sort().map(function (k) { return r.days[k]; });
    r.rateList = Object.keys(r.rates).map(function (k) { return r.rates[k]; }).sort(function (a, b) { return a.rate - b.rate; });
    r.profit = Pricing.round2(r.sales - r.expenses);
    r.avg = r.bills ? Pricing.round2(r.sales / r.bills) : 0;
    r.itemList = Object.keys(r.items).map(function (k) { return r.items[k]; }).sort(function (a, b) { return b.amount - a.amount; });
    r.itemTotal = r.itemList.reduce(function (a, x) { return a + x.amount; }, 0);
    return r;
  }

  /** Taxable value and the tax of one bill, the tax split half CGST and half SGST. */
  function taxSplit(o) {
    var tax = Pricing.round2(o.tax || 0);
    var taxable = Pricing.round2(o.total - (o.roundOff || 0) - tax);
    var cgst = Pricing.round2(tax / 2);
    return { taxable: taxable, tax: tax, cgst: cgst, sgst: Pricing.round2(tax - cgst) };
  }

  function billNo(o) { return (App.settings.billPrefix || '') + o.billNo; }
  function dayName(d) { return App.fmtDate(App.parseDateKey(d)); }
  function payName(o) {
    if (o.advance && o.status !== 'cancelled') return payName(Object.assign({}, o, { advance: 0 })) + ' + advance';
    if (o.status === 'cancelled') return 'Cancelled';
    if (o.status === 'due') return 'Credit (due)';
    return { cash: 'Cash', upi: 'UPI', card: 'Card' }[o.payment] || 'Cash';
  }

  function load() {
    $('#r-from', root).value = ui.from; $('#r-to', root).value = ui.to;
    var body = $('#r-body', root);
    body.classList.add('loading');
    var from = App.startOfDay(ui.from), to = App.endOfDay(ui.to);
    var combo = !App.ownerMode && window.Combo && DB.shops;
    Promise.all([
      DB.range('orders', 'createdAt', from, to),
      App.expenseTotal(ui.from, ui.to),
      combo ? Combo.otherShop() : null,
      App.ownerMode ? DB.getKV('advance', []) : Advance.load()
    ]).then(function (res) {
      var shop = res[2];
      advances = res[3] || [];
      raw = { mine: res[0], myExp: res[1], theirs: [], theirExp: { list: [], total: 0 } };
      if (!shop) { other = null; return; }
      return Promise.all([
        shop.db.range('orders', 'createdAt', from, to),
        shop.db.range('expenses', 'date', ui.from, ui.to).catch(function () { return []; }),
        other && other.id === shop.id ? other.settings : shop.db.getKV('settings', null).catch(function () { return null; }),
        other && other.id === shop.id ? other.products : shop.db.getAll('products').catch(function () { return []; })
      ]).then(function (x) {
        raw.theirs = x[0];
        raw.theirExp = { list: x[1], total: Pricing.round2(x[1].reduce(function (a, e) { return a + e.amount; }, 0)) };
        var byId = {};
        (x[3] || []).forEach(function (p) { byId[p.id] = p; });
        other = { id: shop.id, name: shop.name, here: Combo.mainName(), settings: x[2] || {}, products: x[3] || [], byId: byId };
      }, function () { other = null; });
    }).then(function () {
      var sel = root && $('#r-shop', root);
      if (sel) {
        sel.hidden = !other;
        if (other) {
          if (['all', 'here', 'there', 'combined'].indexOf(ui.shop) < 0) ui.shop = 'all';
          var o = function (v, label, cls) { return '<option value="' + v + '"' + (ui.shop === v ? ' selected' : '') + (cls ? ' class="notranslate"' : '') + '>' + esc(label) + '</option>'; };
          sel.innerHTML = o('all', 'Both shops') + o('here', other.here, 1) + o('there', other.name, 1) + o('combined', 'Combined bills');
        }
      }
      compute();
      body.classList.remove('loading');
    });
  }

  /** The bills and expenses for the Shop filter, then the numbers. */
  function compute() {
    if (!raw || !root) return;
    var mode = other ? ui.shop : 'here';
    var list = mode === 'here' ? raw.mine : !other ? raw.mine
      : Combo.bills(raw.mine, raw.theirs, mode).map(function (b) { return b.view; });
    var exp = mode === 'here' ? raw.myExp : mode === 'there' ? raw.theirExp : mode === 'combined' ? { list: [], total: 0 }
      : { list: raw.myExp.list.concat(raw.theirExp.list), total: Pricing.round2(raw.myExp.total + raw.theirExp.total) };
    data = crunch(list, exp);
    draw();
  }

  function productOf(id) {
    return App.productById(id) || (other && other.byId[id]) || (other && window.Combo && Combo.product && Combo.product(Combo.mark(id))) || null;
  }

  /** The settings (name, GSTIN, tax) of the shop the report is for. */
  function shopSettings() { return other && ui.shop === 'there' ? Object.assign({}, App.settings, other.settings) : App.settings; }
  function shopTitle() {
    if (!other || ui.shop === 'here') return App.settings.shopName;
    if (ui.shop === 'there') return other.settings.shopName || other.name;
    return other.here + ' & ' + other.name + (ui.shop === 'combined' ? ' (combined bills)' : '');
  }

  function rangeLabel() {
    return ui.from === ui.to ? App.fmtDate(App.parseDateKey(ui.from)) : App.fmtDate(App.parseDateKey(ui.from)) + ' – ' + App.fmtDate(App.parseDateKey(ui.to));
  }

  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }

  function tile(label, value, sub, cls) {
    return '<div class="kpi ' + (cls || '') + '"><span>' + esc(label) + '</span><b>' + esc(value) + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>';
  }

  function meterRows(rows, total, fmt) {
    if (!rows.length) return '<p class="muted small">No data.</p>';
    var max = Math.max.apply(null, rows.map(function (r) { return r.value; })) || 1;
    return '<div class="meters">' + rows.map(function (r) {
      var pct = total ? Math.round(r.value / total * 100) : 0;
      return '<div class="meter-row" tabindex="0" title="' + esc(r.label + ': ' + fmt(r.value) + ' (' + pct + '%)') + '">' +
        '<span class="meter-label">' + esc(r.label) + (r.sub ? '<small>' + esc(r.sub) + '</small>' : '') + '</span>' +
        '<span class="meter-track"><span class="meter-fill" style="width:' + (r.value > 0 ? Math.max(2, r.value / max * 100) : 0) + '%"></span></span>' +
        '<span class="meter-val">' + esc(fmt(r.value)) + ' <small>' + pct + '%</small></span>' +
      '</div>';
    }).join('') + '</div>';
  }

  function draw() {
    var r = data, body = $('#r-body', root);
    if (ro) { ro.disconnect(); ro = null; }
    if (ui.tab === 'gst') { body.innerHTML = gstView(r); return; }
    if (!r.bills && !(ui.tab === 'summary' && (r.expenses || r.adv.taken.n || r.adv.back.n)) && !((ui.tab === 'sales' || ui.tab === 'full') && r.all.length)) {
      body.innerHTML = '<div class="empty small">No sales for ' + esc(rangeLabel()) + '.</div>';
      return;
    }
    if (ui.tab === 'items') { body.innerHTML = itemsView(r); return; }
    if (ui.tab === 'sales') { body.innerHTML = salesView(r); return; }
    if (ui.tab === 'daily') { body.innerHTML = dailyView(r); return; }
    if (ui.tab === 'full') { body.innerHTML = fullView(r); return; }
    var pays = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['due', 'Credit (due)'], ['advance', 'Paid in advance']].map(function (x) {
      return { label: x[1], value: r.pay[x[0]] ? r.pay[x[0]].v : 0, sub: plural(r.pay[x[0]] ? r.pay[x[0]].n : 0, 'bill') };
    }).filter(function (x) { return x.value > 0; });
    var cats = Object.keys(r.cats).map(function (c) { return { label: c === 'Other' ? c : App.nameCase(c), value: r.cats[c] }; }).sort(function (a, b) { return b.value - a.value; });
    var types = Object.keys(r.types).map(function (c) { return { label: c, value: r.types[c] }; }).sort(function (a, b) { return b.value - a.value; });
    var m = function (v) { return App.money(v); };
    var top = { itemList: r.itemList.slice(0, 8), itemTotal: r.itemTotal };

    body.innerHTML =
      '<div class="hero card">' +
        '<div><span class="muted">Net sales, ' + esc(rangeLabel()) + '</span><div class="hero-num">' + esc(App.money(r.sales)) + '</div></div>' +
        '<div class="kpis">' +
          tile('Bills', r.bills, r.cancelled ? r.cancelled + ' cancelled' : '') +
          tile('Average bill', App.money(r.avg)) +
          tile('Expenses', App.money(r.expenses)) +
          tile('Profit after expenses', App.money(r.profit), '', r.profit < 0 ? 'bad' : 'good') +
          (r.due > 0 ? tile('Credit outstanding', App.money(r.due), plural(r.dueCount, 'bill'), 'warn') : '') +
          (r.discount > 0 ? tile('Discounts given', App.money(r.discount)) : '') +
          (r.tax > 0 ? tile((App.settings.taxLabel || 'Tax') + ' collected', App.money(r.tax)) : '') +
        '</div>' +
      '</div>' +
      '<div class="report-grid">' +
        '<section class="card span-2"><h2 id="r-chart-title"></h2><div class="chart" id="r-chart"></div>' +
          '<details class="table-view"><summary>View as table</summary><div id="r-chart-table"></div></details></section>' +
        '<section class="card"><h2>Payments</h2>' + meterRows(pays, r.sales, m) + '</section>' +
        '<section class="card"><h2>By category</h2>' + meterRows(cats, r.itemTotal, m) +
          (types.length > 1 ? '<h3>By order type</h3>' + meterRows(types, r.sales, m) : '') + '</section>' +
        advanceCard(r) +
        '<section class="card span-2"><div class="card-head"><h2>Top items</h2>' +
          (r.itemList.length > 8 ? '<button class="btn btn-sm" data-goto-tab="items">All ' + r.itemList.length + ' items</button>' : '') + '</div>' + itemTable(top) + '</section>' +
      '</div>';
    drawChart();
    if (window.ResizeObserver) {
      var lastW = 0;
      ro = new ResizeObserver(function (en) {
        var w = Math.round(en[0].contentRect.width);
        if (w !== lastW) { lastW = w; drawChart(); }
      });
      ro.observe($('#r-chart', root));
    }
  }

  /** Money taken and given back for advance orders in the period: it is not a sale, but it is in the cash box. */
  function advanceRows(r) {
    var t = r.adv.taken, b = r.adv.back;
    if (!t.n && !b.n) return [];
    var by = function (x) { return [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card']].filter(function (k) { return x[k[0]]; }).map(function (k) { return k[1] + ' ' + App.money(x[k[0]]); }).join(', '); };
    var cash = Pricing.round2(r.pay.cash.v + t.cash - b.cash);
    return [['Advance taken', t.total, by(t)]].concat(b.n ? [['Advance given back', b.total, by(b)]] : []).concat([['Cash from bills and advances', cash, '']]);
  }
  function advanceCard(r) {
    var rows = advanceRows(r);
    if (!rows.length || (other && ui.shop !== 'all')) return '';
    return '<section class="card span-2"><h2>Advance orders</h2><table class="kv-table">' + rows.map(function (x) {
      return '<tr><th>' + x[0] + '</th><td><b>' + esc(App.money(x[1])) + '</b>' + (x[2] && x[2].indexOf(',') > 0 ? ' <span class="muted small">(' + esc(x[2]) + ')</span>' : x[2] ? ' <span class="muted small">' + esc(x[2].split(' ')[0]) + '</span>' : '') + '</td></tr>';
    }).join('') + '</table><p class="muted small">An advance is counted as a sale only on the day the order is delivered and billed.</p></section>';
  }

  function num(v) { return '<td class="num">' + esc(App.money(v)) + '</td>'; }

  function itemsView(r) {
    return '<section class="card"><h2>Item-wise sales, ' + esc(rangeLabel()) + '</h2>' +
      '<p class="muted small">' + plural(r.itemList.length, 'item') + ' sold in ' + plural(r.bills, 'bill') + '. Item amounts are before the bill discount.</p>' +
      itemTable(r) + '</section>';
  }

  function salesView(r) {
    var rows = r.all.map(function (o) {
      var x = o.status === 'cancelled';
      return '<tr class="' + (x ? 'is-cancelled' : '') + '"><td><b class="notranslate">' + esc(billNo(o)) + '</b>' + (o.edits ? ' <span class="badge warn">Edited</span>' : '') + '</td>' +
        '<td>' + esc(App.fmtDateTime(o.createdAt)) + '</td>' +
        '<td>' + esc(o.orderType || '') + '</td>' +
        '<td class="notranslate">' + esc(o.customerName || '') + '</td>' +
        '<td class="num">' + o.items.length + '</td>' +
        '<td>' + esc(payName(o)) + '</td>' +
        num(o.discount || 0) + num(o.tax || 0) +
        '<td class="num"><b>' + esc(App.money(o.total)) + '</b></td></tr>';
    }).join('');
    return '<section class="card"><h2>Bill-wise sales, ' + esc(rangeLabel()) + '</h2>' +
      '<p class="muted small">' + plural(r.bills, 'bill') + (r.cancelled ? ', ' + r.cancelled + ' cancelled (not counted)' : '') + '. Total ' + esc(App.money(r.sales)) + '.</p>' +
      '<div class="table-wrap"><table class="table"><thead><tr><th>Bill / token no.</th><th>Date and time</th><th>Type</th><th>Customer</th><th class="num">Items</th><th>Payment</th><th class="num">Discount</th><th class="num">' + esc(App.settings.taxLabel || 'Tax') + '</th><th class="num">Total</th></tr></thead><tbody>' +
      rows + '</tbody><tfoot><tr><td colspan="6"><b>Total</b></td>' + num(r.discount) + num(r.tax) + '<td class="num"><b>' + esc(App.money(r.sales)) + '</b></td></tr></tfoot></table></div></section>';
  }

  /**
   * Full report: every bill with its items, cancelled bills, and for an edited bill each earlier
   * version (items and total before the edit, and when it was changed). The other reports show the
   * bills as they are now; changes are shown only here.
   */
  function itemText(it) { return App.nameCase(it.name) + ' ' + (it.qty != null && typeof it.qty === 'string' ? it.qty : Pricing.lineQty(it)) + ' ' + App.money(it.amount); }
  function editedCount(r) { return r.all.filter(function (o) { return o.edits; }).length; }
  function history(o) {
    var log = o.editLog || [];
    var whole = o.combo && o.combo.shops && o.combo.shops.length > 1;
    var out = log.map(function (v, i) {
      return { at: v.at, n: i + 1, items: (v.items || []).map(itemText).join(', '), total: v.total, pay: payName(v), whole: whole };
    });
    return { list: out, lost: Math.max(0, (o.edits || 0) - log.length) };
  }
  function fullView(r) {
    var edited = editedCount(r);
    var rows = r.all.slice().reverse().map(function (o) {
      var x = o.status === 'cancelled', h = history(o);
      var status = (x ? '<span class="badge bad">Cancelled</span>' : o.status === 'due' ? '<span class="badge warn">Due</span>' : '<span class="badge good">Paid</span>') +
        (o.edits ? ' <span class="badge warn">Edited</span>' : '');
      var html = '<tr class="' + (x ? 'is-cancelled' : '') + '"><td><b class="notranslate">' + esc(billNo(o)) + '</b></td>' +
        '<td class="nowrap">' + esc(App.fmtDateTime(o.createdAt)) + '</td>' +
        '<td class="notranslate full-items">' + o.items.map(function (it) { return '<div>' + esc(itemText(it)) + '</div>'; }).join('') + '</td>' +
        '<td>' + esc(payName(Object.assign({}, o, { status: x ? (o.payment === 'due' ? 'due' : 'paid') : o.status }))) + '</td><td>' + status + '</td>' +
        '<td class="num"><b>' + esc(App.money(o.total)) + '</b></td></tr>';
      var notes = [];
      var nt = function (t) { return '<span class="notranslate">' + esc(t) + '</span>'; };
      if (x && o.cancelledAt) notes.push('<div><span>Cancelled at</span> ' + nt(App.fmtDateTime(o.cancelledAt)) + '</div>');
      h.list.forEach(function (v) {
        notes.push('<div><b>Before edit ' + v.n + '</b>' + (v.whole ? ' <span>(whole combined bill)</span>' : '') +
          ' &middot; <span>Changed at</span> ' + nt(App.fmtDateTime(v.at)) + ' &middot; ' + nt(v.items) +
          ' &middot; <span>Total</span> ' + nt(App.money(v.total)) + ' &middot; <span>' + esc(v.pay) + '</span></div>');
      });
      if (h.lost) notes.push('<div><span>' + (h.lost === 1 ? 'Edited once before this record was kept.' : 'Edited ' + h.lost + ' times before this record was kept.') + '</span> <span>Last change at</span> ' + nt(App.fmtDateTime(o.editedAt)) + '</div>');
      if (notes.length) html += '<tr class="full-note"><td></td><td colspan="5">' + notes.join('') + '</td></tr>';
      return html;
    }).join('');
    return '<section class="card"><h2>Full report, ' + esc(rangeLabel()) + '</h2>' +
      '<p class="muted small">' + plural(r.all.length, 'bill') + ', ' + r.cancelled + ' cancelled, ' + edited + ' edited. Total sales ' + esc(App.money(r.sales)) + ' (cancelled bills not counted). Each edited bill shows what it was before the change.</p>' +
      '<div class="table-wrap"><table class="table full-table"><thead><tr><th>Bill / token no.</th><th>Date and time</th><th>Items</th><th>Payment</th><th>Status</th><th class="num">Total</th></tr></thead><tbody>' +
      rows + '</tbody><tfoot><tr><td colspan="5"><b>Total sales</b></td><td class="num"><b>' + esc(App.money(r.sales)) + '</b></td></tr></tfoot></table></div></section>';
  }

  function dailyView(r) {
    var t = { bills: 0, cancelled: 0, discount: 0, tax: 0, cash: 0, upi: 0, card: 0, due: 0, advance: 0, sales: 0 };
    var adv = !!(r.pay.advance && r.pay.advance.v); // the column only when a bill had an advance
    var rows = r.dayList.map(function (x) {
      Object.keys(t).forEach(function (k) { t[k] += x[k] || 0; });
      return '<tr><td><b>' + esc(dayName(x.day)) + '</b></td><td class="num">' + x.bills + (x.cancelled ? ' <small class="muted">(+' + x.cancelled + ' cancelled)</small>' : '') + '</td>' +
        '<td class="num muted">' + (x.first === null ? '-' : x.first + ' - ' + x.last) + '</td>' +
        num(x.cash) + num(x.upi) + num(x.card) + num(x.due) + (adv ? num(x.advance) : '') + num(x.discount) + num(x.tax) +
        '<td class="num"><b>' + esc(App.money(x.sales)) + '</b></td></tr>';
    }).join('');
    return '<section class="card"><h2>Daily sales, ' + esc(rangeLabel()) + '</h2>' +
      '<div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th class="num">Bills</th><th class="num">Running no.</th><th class="num">Cash</th><th class="num">UPI</th><th class="num">Card</th><th class="num">Credit (due)</th>' + (adv ? '<th class="num">Paid in advance</th>' : '') + '<th class="num">Discount</th><th class="num">' + esc(App.settings.taxLabel || 'Tax') + '</th><th class="num">Total sales</th></tr></thead><tbody>' +
      rows + '</tbody><tfoot><tr><td><b>Total</b></td><td class="num"><b>' + t.bills + '</b></td><td></td>' + num(t.cash) + num(t.upi) + num(t.card) + num(t.due) + (adv ? num(t.advance) : '') + num(t.discount) + num(t.tax) +
      '<td class="num"><b>' + esc(App.money(t.sales)) + '</b></td></tr></tfoot></table></div></section>';
  }

  function gstView(r) {
    var s = shopSettings(), lbl = s.taxLabel || 'GST';
    var edit = App.ownerMode || (other && ui.shop === 'there') ? '' : '<button class="btn btn-sm" data-gst-settings>' + Icons.svg('settings') + 'Edit GST settings</button>';
    var info = '<div class="gst-info"><span><span class="muted">GSTIN</span> <b class="notranslate">' + esc(s.gstin || 'Not set') + '</b></span>' +
      '<span><span class="muted">Now</span> <b>' + (s.taxEnabled ? esc(lbl) + ' ' + Pricing.trimNum(s.taxRate, 2) + '%, ' + (s.taxInclusive ? 'included in item rates' : 'added to the bill') : 'Tax is off') + '</b></span></div>';
    var tallyBtn = r.bills ? '<button class="btn btn-sm" data-tally>' + Icons.svg('download') + 'Export to Tally</button>' : '';
    var head = '<section class="card"><div class="card-head"><h2>' + esc(lbl) + ' report, ' + esc(rangeLabel()) + '</h2><div class="btn-row">' + tallyBtn + edit + '</div></div>' + info;
    if (!r.bills) return head + '<div class="empty small">No sales for ' + esc(rangeLabel()) + '.</div></section>';
    var html = head +
      '<div class="kpis gst-kpis">' +
        tile('Bills', r.bills) +
        tile('Taxable value', App.money(r.taxable)) +
        tile('CGST', App.money(r.cgst)) +
        tile('SGST', App.money(r.sgst)) +
        tile('Total ' + lbl, App.money(r.tax)) +
        tile('Invoice total', App.money(r.sales), r.roundOff ? 'Round off ' + App.money(Pricing.round2(r.roundOff)) : '') +
      '</div>' +
      (r.tax ? '' : '<p class="muted small">No ' + esc(lbl) + ' was charged on the bills in this period. Turn on tax in the GST settings to charge it on new bills.</p>') +
      '</section>';
    if (r.rateList.some(function (x) { return x.rate > 0; })) {
      html += '<section class="card"><h2>By tax rate</h2><div class="table-wrap"><table class="table"><thead><tr><th>Tax rate</th><th class="num">Bills</th><th class="num">Taxable value</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">Total tax</th><th class="num">Invoice total</th></tr></thead><tbody>' +
        r.rateList.map(function (x) {
          return '<tr><td><b>' + Pricing.trimNum(x.rate, 2) + '%</b> <small class="muted">' + (x.rate ? '(' + Pricing.trimNum(x.rate / 2, 2) + '% + ' + Pricing.trimNum(x.rate / 2, 2) + '%)' : '(no tax)') + '</small></td><td class="num">' + x.bills + '</td>' +
            num(x.taxable) + num(x.cgst) + num(x.sgst) + num(x.tax) + num(x.total) + '</tr>';
        }).join('') + '</tbody></table></div></section>';
    }
    html += '<section class="card"><h2>Day-wise</h2><div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th class="num">Bills</th><th class="num">Taxable value</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">Total tax</th><th class="num">Invoice total</th></tr></thead><tbody>' +
      r.dayList.filter(function (x) { return x.bills; }).map(function (x) {
        var c = Pricing.round2(x.tax / 2);
        return '<tr><td><b>' + esc(dayName(x.day)) + '</b></td><td class="num">' + x.bills + '</td>' + num(x.taxable) + num(c) + num(Pricing.round2(x.tax - c)) + num(x.tax) + num(x.sales) + '</tr>';
      }).join('') +
      '</tbody><tfoot><tr><td><b>Total</b></td><td class="num"><b>' + r.bills + '</b></td>' + num(r.taxable) + num(r.cgst) + num(r.sgst) + num(r.tax) + num(r.sales) + '</tr></tfoot></table></div></section>';
    html += '<section class="card"><h2>Bill-wise</h2><div class="table-wrap"><table class="table"><thead><tr><th>Bill / token no.</th><th>Date</th><th class="num">Tax rate</th><th class="num">Taxable value</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">Invoice total</th></tr></thead><tbody>' +
      r.orders.slice().sort(function (a, b) { return a.createdAt - b.createdAt; }).map(function (o) {
        var tx = taxSplit(o);
        return '<tr><td><b class="notranslate">' + esc(billNo(o)) + '</b></td><td>' + esc(App.fmtDateTime(o.createdAt)) + '</td>' +
          '<td class="num">' + Pricing.trimNum(o.taxRate || 0, 2) + '%</td>' + num(tx.taxable) + num(tx.cgst) + num(tx.sgst) + num(o.total) + '</tr>';
      }).join('') + '</tbody></table></div></section>';
    return html;
  }

  function itemTable(r) {
    if (!r.itemList.length) return '<p class="muted small">No items sold.</p>';
    return '<div class="table-wrap"><table class="table"><thead><tr><th>#</th><th>Item</th><th class="num">Quantity sold</th><th class="num">Bills</th><th class="num">Sales</th><th class="num">Share</th></tr></thead><tbody>' +
      r.itemList.map(function (x, i) {
        var pct = r.itemTotal ? x.amount / r.itemTotal * 100 : 0;
        return '<tr><td class="muted">' + (i + 1) + '</td><td><b class="notranslate">' + esc(App.nameCase(x.name)) + '</b></td>' +
          '<td class="num">' + esc(Pricing.formatQty(x.type, Pricing.round2(x.qty), x.unit)) + '</td>' +
          '<td class="num">' + x.bills + '</td>' +
          '<td class="num"><b>' + esc(App.money(x.amount)) + '</b></td>' +
          '<td class="num"><span class="share"><span class="meter-track sm"><span class="meter-fill" style="width:' + pct.toFixed(1) + '%"></span></span>' + pct.toFixed(0) + '%</span></td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  // ------------------------------------------------------------------ column chart
  function series() {
    var r = data, out = [];
    if (ui.from === ui.to) {
      var hours = {};
      r.orders.forEach(function (o) { var h = new Date(o.createdAt).getHours(); hours[h] = hours[h] || { v: 0, n: 0 }; hours[h].v += o.total; hours[h].n++; });
      var hs = Object.keys(hours).map(Number);
      var lo = hs.length ? Math.min.apply(null, hs) : 9, hi = hs.length ? Math.max.apply(null, hs) : 21;
      lo = Math.min(lo, 9); hi = Math.max(hi, 21);
      for (var h = lo; h <= hi; h++) {
        var lbl = hourName(h);
        out.push({ label: lbl, full: lbl + ' – ' + hourName(h + 1), value: hours[h] ? Pricing.round2(hours[h].v) : 0, n: hours[h] ? hours[h].n : 0 });
      }
      return { title: 'Sales by hour', rows: out };
    }
    var days = {};
    r.orders.forEach(function (o) { var d = o.day || App.dateKey(o.createdAt); days[d] = days[d] || { v: 0, n: 0 }; days[d].v += o.total; days[d].n++; });
    var span = Math.round((App.startOfDay(ui.to) - App.startOfDay(ui.from)) / 864e5) + 1;
    if (span > 92) {
      var months = {};
      Object.keys(days).forEach(function (d) { var k = d.slice(0, 7); months[k] = months[k] || { v: 0, n: 0 }; months[k].v += days[d].v; months[k].n += days[d].n; });
      var k = ui.from.slice(0, 7);
      while (k <= ui.to.slice(0, 7)) {
        var dt = App.parseDateKey(k + '-01');
        var lab = dt.toLocaleDateString(App.locale(), { month: 'short', year: '2-digit' });
        out.push({ label: lab, full: lab, value: months[k] ? Pricing.round2(months[k].v) : 0, n: months[k] ? months[k].n : 0 });
        dt.setMonth(dt.getMonth() + 1); k = App.dateKey(dt).slice(0, 7);
      }
      return { title: 'Sales by month', rows: out };
    }
    for (var d = ui.from; d <= ui.to; d = App.addDays(d, 1)) {
      var dd = App.parseDateKey(d);
      out.push({
        label: dd.toLocaleDateString(App.locale(), span > 14 ? { day: 'numeric' } : { weekday: 'short', day: 'numeric' }),
        full: dd.toLocaleDateString(App.locale(), { weekday: 'short', day: 'numeric', month: 'short' }),
        value: days[d] ? Pricing.round2(days[d].v) : 0, n: days[d] ? days[d].n : 0
      });
    }
    return { title: 'Sales by day', rows: out };
  }

  /** A clean axis: 3–6 ticks on round steps (50, 100, 250, 500...) reaching just above the biggest value. */
  function niceAxis(v) {
    if (!(v > 0)) return { max: 100, ticks: 4 };
    var best = null;
    [4, 5, 3, 6].forEach(function (n) {
      var raw = v / n, p = Math.pow(10, Math.floor(Math.log10(raw)));
      var step = [1, 2, 2.5, 5, 10].map(function (m) { return m * p; }).find(function (s) { return s >= raw; });
      if (step < 1) step = 1;
      if (!best || step * n < best.max) best = { max: step * n, ticks: n };
    });
    return best;
  }
  function tickLabel(v) {
    var c = App.settings.currency;
    if (v >= 1e7) return c + Pricing.trimNum(v / 1e7, 1) + 'Cr';
    if (v >= 1e5) return c + Pricing.trimNum(v / 1e5, 1) + 'L';
    if (v >= 1e4) return c + Pricing.trimNum(v / 1e3, 1) + 'K';
    return c + new Intl.NumberFormat(App.settings.locale || 'en-IN').format(v);
  }

  function drawChart() {
    var box = $('#r-chart', root);
    if (!box || !data) return;
    var s = series();
    $('#r-chart-title', root).textContent = s.title;
    var rows = s.rows;
    var W = Math.max(280, box.clientWidth), H = 220;
    var padL = 56, padR = 8, padT = 22, padB = 28;
    var iw = W - padL - padR, ih = H - padT - padB;
    var axis = niceAxis(Math.max.apply(null, rows.map(function (r) { return r.value; }).concat([0])));
    var max = axis.max;
    var band = iw / rows.length;
    var bw = Math.max(3, Math.min(24, band - 2, band * 0.7));
    var y = function (v) { return padT + ih - (v / max) * ih; };
    var svg = '<svg class="col-chart" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="' + esc(s.title) + '">';
    for (var t = 0; t <= axis.ticks; t++) {
      var v = max * t / axis.ticks, yy = Math.round(y(v)) + 0.5;
      svg += '<line class="grid" x1="' + padL + '" x2="' + (W - padR) + '" y1="' + yy + '" y2="' + yy + '"/>';
      svg += '<text class="tick" x="' + (padL - 8) + '" y="' + (yy + 4) + '" text-anchor="end">' + esc(tickLabel(v)) + '</text>';
    }
    var every = Math.ceil(rows.length / Math.max(1, Math.floor(iw / 44)));
    var maxIdx = -1, maxV = 0;
    rows.forEach(function (r, i) { if (r.value > maxV) { maxV = r.value; maxIdx = i; } });
    rows.forEach(function (r, i) {
      var cx = padL + band * i + band / 2;
      if (i % every === 0) svg += '<text class="tick" x="' + cx + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(r.label) + '</text>';
      if (r.value > 0) {
        var x0 = cx - bw / 2, y0 = y(r.value), base = padT + ih, rad = Math.min(4, bw / 2, base - y0);
        svg += '<path class="bar" data-i="' + i + '" d="M' + x0 + ',' + base + 'V' + (y0 + rad) + 'Q' + x0 + ',' + y0 + ' ' + (x0 + rad) + ',' + y0 +
          'H' + (x0 + bw - rad) + 'Q' + (x0 + bw) + ',' + y0 + ' ' + (x0 + bw) + ',' + (y0 + rad) + 'V' + base + 'Z"/>';
        if (i === maxIdx) svg += '<text class="cap" x="' + cx + '" y="' + (y0 - 6) + '" text-anchor="' + (i === 0 ? 'start' : i === rows.length - 1 ? 'end' : 'middle') + '">' + esc(tickLabel(Math.round(r.value))) + '</text>';
      }
      svg += '<rect class="hit" data-i="' + i + '" x="' + (padL + band * i) + '" y="' + padT + '" width="' + band + '" height="' + ih + '" tabindex="0" aria-label="' + esc(r.full + ': ' + App.money(r.value) + ', ' + plural(r.n, 'bill')) + '"/>';
    });
    svg += '<line class="axis" x1="' + padL + '" x2="' + (W - padR) + '" y1="' + (padT + ih + 0.5) + '" y2="' + (padT + ih + 0.5) + '"/>';
    svg += '</svg>';
    box.innerHTML = '<div class="chart-inner">' + svg + '<div class="chart-tip" hidden></div></div>';
    var inner = box.firstChild;
    var tip = inner.querySelector('.chart-tip');
    function show(e) {
      var hit = e.target.closest('.hit');
      if (!hit) return;
      var i = +hit.dataset.i, r = rows[i];
      box.querySelectorAll('.bar.on').forEach(function (b) { b.classList.remove('on'); });
      var bar = box.querySelector('.bar[data-i="' + i + '"]');
      if (bar) bar.classList.add('on');
      tip.innerHTML = '';
      var b = document.createElement('b'); b.textContent = App.money(r.value);
      var sp = document.createElement('span'); sp.textContent = r.full + ' · ' + r.n + ' bill' + (r.n === 1 ? '' : 's');
      tip.appendChild(b); tip.appendChild(sp);
      tip.hidden = false;
      var cx = padL + band * i + band / 2;
      var left = Math.min(Math.max(cx - tip.offsetWidth / 2, 0), W - tip.offsetWidth);
      tip.style.left = left + 'px';
      tip.style.top = Math.max(0, y(r.value) - tip.offsetHeight - 10) + 'px';
    }
    function hide() { tip.hidden = true; box.querySelectorAll('.bar.on').forEach(function (b) { b.classList.remove('on'); }); }
    inner.addEventListener('pointermove', show);
    inner.addEventListener('focusin', show);
    inner.addEventListener('pointerleave', hide);
    inner.addEventListener('focusout', hide);

    $('#r-chart-table', root).innerHTML = '<table class="table compact"><thead><tr><th>' + (s.title === 'Sales by hour' ? 'Hour' : s.title === 'Sales by month' ? 'Month' : 'Day') + '</th><th class="num">Bills</th><th class="num">Sales</th></tr></thead><tbody>' +
      rows.filter(function (r) { return r.n > 0; }).map(function (r) { return '<tr><td>' + esc(r.full) + '</td><td class="num">' + r.n + '</td><td class="num">' + esc(App.money(r.value)) + '</td></tr>'; }).join('') +
      '</tbody></table>';
  }

  // ------------------------------------------------------------------ print / export
  function printSummary() {
    if (!data) return;
    var r = data, s = App.settings, m = function (v) { return esc(App.money(v)); };
    var row = function (a, b, cls) { return '<div class="r-row ' + (cls || '') + '"><span>' + a + '</span><span>' + b + '</span></div>'; };
    var h = '<div class="receipt w-' + esc(s.paperWidth) + '">';
    h += '<div class="r-center"><div class="r-shop">' + esc(s.shopName) + '</div><div><b>SALES SUMMARY</b></div><div class="r-small">' + esc(rangeLabel()) + '</div><div class="r-small">Printed ' + esc(App.fmtDateTime(Date.now())) + '</div></div>';
    h += '<div class="r-hr"></div>';
    h += row('Bills', r.bills) + (r.cancelled ? row('Cancelled', r.cancelled) : '');
    h += row('Discounts', m(r.discount)) + (r.tax ? row(esc(s.taxLabel || 'Tax'), m(r.tax)) : '');
    h += row('TOTAL SALES', m(r.sales), 'r-total');
    h += '<div class="r-hr"></div>';
    Object.keys(r.pay).forEach(function (k) { if (r.pay[k].n) h += row(esc(k.toUpperCase()) + ' (' + r.pay[k].n + ')', m(r.pay[k].v)); });
    if (!(other && ui.shop !== 'all')) advanceRows(r).forEach(function (x, i) { h += (i ? '' : '<div class="r-hr"></div>') + row(x[0], m(x[1])); });
    h += '<div class="r-hr"></div>';
    h += row('Expenses', m(r.expenses));
    h += row('<b>Profit</b>', '<b>' + m(r.profit) + '</b>');
    h += '<div class="r-hr"></div>';
    h += '<table class="r-items"><thead><tr><th class="l">Item</th><th>Qty</th><th>Amt</th></tr></thead><tbody>';
    r.itemList.forEach(function (x) {
      h += '<tr><td class="l">' + esc(App.nameCase(x.name)) + '</td><td>' + esc(Pricing.formatQty(x.type, Pricing.round2(x.qty), x.unit)) + '</td><td>' + m(x.amount) + '</td></tr>';
    });
    h += '</tbody></table></div>';
    Receipt.printHtml(h, s.paperWidth || '80');
  }

  function exportItems() {
    if (!data || !data.itemList.length) return App.toast('Nothing to export');
    var rows = [['Item', 'Quantity', 'Unit', 'Bills', 'Sales']];
    data.itemList.forEach(function (x) {
      var q = Pricing.round2(x.qty);
      rows.push([App.nameCase(x.name), x.type === 'weight' ? Pricing.round2(q / 1000) : x.type === 'volume' ? Pricing.round2(q / 1000) : q,
        x.type === 'weight' ? 'kg' : x.type === 'volume' ? 'L' : (x.unit || 'piece'), x.bills, Pricing.round2(x.amount)]);
    });
    App.downloadFile('item_sales_' + ui.from + '_to_' + ui.to + '.csv', App.toCsv(rows), 'text/csv;charset=utf-8');
  }

  function printReport() {
    if (!data) return;
    if (ui.tab === 'gst') return printGst();
    if (ui.tab === 'daily') return printDaily();
    if (ui.tab === 'full') return printFull();
    printSummary();
  }

  function printHead(title) {
    var s = shopSettings();
    return '<div class="receipt w-' + esc(App.settings.paperWidth) + '">' +
      '<div class="r-center"><div class="r-shop">' + esc(shopTitle()) + '</div>' + (s.gstin ? '<div class="r-small">GSTIN: ' + esc(s.gstin) + '</div>' : '') +
      '<div><b>' + title + '</b></div><div class="r-small">' + esc(rangeLabel()) + '</div><div class="r-small">Printed ' + esc(App.fmtDateTime(Date.now())) + '</div></div><div class="r-hr"></div>';
  }
  function pRow(a, b, cls) { return '<div class="r-row ' + (cls || '') + '"><span>' + a + '</span><span>' + b + '</span></div>'; }

  function printGst() {
    var r = data, m = function (v) { return esc(App.money(v)); }, lbl = esc(App.settings.taxLabel || 'GST');
    var h = printHead(lbl + ' REPORT');
    h += pRow('Bills', r.bills) + pRow('Taxable value', m(r.taxable)) + pRow('CGST', m(r.cgst)) + pRow('SGST', m(r.sgst)) + pRow('Total ' + lbl, m(r.tax));
    if (r.roundOff) h += pRow('Round off', m(Pricing.round2(r.roundOff)));
    h += pRow('INVOICE TOTAL', m(r.sales), 'r-total');
    r.rateList.forEach(function (x) {
      if (!x.rate) return;
      h += '<div class="r-hr"></div><div><b>' + Pricing.trimNum(x.rate, 2) + '%</b> (' + x.bills + ')</div>' +
        pRow('Taxable', m(x.taxable)) + pRow('CGST ' + Pricing.trimNum(x.rate / 2, 2) + '%', m(x.cgst)) + pRow('SGST ' + Pricing.trimNum(x.rate / 2, 2) + '%', m(x.sgst));
    });
    if (r.dayList.length > 1) {
      h += '<div class="r-hr"></div><table class="r-items"><thead><tr><th class="l">Date</th><th>Taxable</th><th>' + lbl + '</th></tr></thead><tbody>';
      r.dayList.forEach(function (x) { if (x.bills) h += '<tr><td class="l">' + esc(dayName(x.day)) + '</td><td>' + m(x.taxable) + '</td><td>' + m(x.tax) + '</td></tr>'; });
      h += '</tbody></table>';
    }
    Receipt.printHtml(h + '</div>', App.settings.paperWidth || '80');
  }

  function printDaily() {
    var r = data, m = function (v) { return esc(App.money(v)); };
    var h = printHead('DAILY SALES');
    r.dayList.forEach(function (x) {
      h += '<div><b>' + esc(dayName(x.day)) + '</b></div>' + pRow('Bills' + (x.first === null ? '' : ' (' + x.first + ' - ' + x.last + ')'), x.bills + (x.cancelled ? ' +' + x.cancelled + ' cancelled' : ''));
      ['cash', 'upi', 'card', 'due', 'advance'].forEach(function (k) { if (x[k]) h += pRow(k === 'due' ? 'CREDIT' : k.toUpperCase(), m(x[k])); });
      h += pRow('<b>Total</b>', '<b>' + m(x.sales) + '</b>') + '<div class="r-hr"></div>';
    });
    h += pRow('TOTAL SALES', m(r.sales), 'r-total');
    Receipt.printHtml(h + '</div>', App.settings.paperWidth || '80');
  }

  function printFull() {
    var r = data, m = function (v) { return esc(App.money(v)); };
    var h = printHead('FULL REPORT');
    h += pRow('Bills', r.all.length) + pRow('Cancelled', r.cancelled) + pRow('Edited', editedCount(r)) + '<div class="r-hr"></div>';
    r.all.forEach(function (o) {
      var x = o.status === 'cancelled', hs = history(o);
      h += pRow('<b>No. ' + esc(billNo(o)) + '</b>', esc(App.fmtDateTime(o.createdAt)));
      o.items.forEach(function (it) { h += pRow(esc(App.nameCase(it.name) + ' ' + Pricing.lineQty(it)), m(it.amount)); });
      h += pRow('<b>Total</b>' + (x ? ' (CANCELLED)' : ' (' + esc(payName(o).toUpperCase()) + ')'), '<b>' + m(o.total) + '</b>');
      if (x && o.cancelledAt) h += '<div class="r-small">Cancelled ' + esc(App.fmtDateTime(o.cancelledAt)) + '</div>';
      hs.list.forEach(function (v) {
        h += '<div class="r-small">Before edit ' + v.n + (v.whole ? ' (whole bill)' : '') + ', changed ' + esc(App.fmtDateTime(v.at)) + ': ' + esc(v.items) + '. Total ' + m(v.total) + '</div>';
      });
      if (hs.lost) h += '<div class="r-small">Edited ' + hs.lost + 'x earlier, last ' + esc(App.fmtDateTime(o.editedAt)) + '</div>';
      h += '<div class="r-hr"></div>';
    });
    h += pRow('TOTAL SALES', m(r.sales), 'r-total');
    Receipt.printHtml(h + '</div>', App.settings.paperWidth || '80');
  }

  function exportCsv() {
    if (!data) return;
    var r = data, n = Pricing.round2, name = ui.tab + '_' + ui.from + '_to_' + ui.to + '.csv', rows;
    if (ui.tab === 'items') return exportItems();
    if (ui.tab === 'gst') {
      rows = [['Bill / token no.', 'Date', 'Time', 'GSTIN', 'Tax rate %', 'Taxable value', 'CGST', 'SGST', 'Total tax', 'Round off', 'Invoice total']];
      r.orders.slice().sort(function (a, b) { return a.createdAt - b.createdAt; }).forEach(function (o) {
        var tx = taxSplit(o), d = new Date(o.createdAt);
        rows.push([billNo(o), App.dateKey(d), d.toTimeString().slice(0, 5), shopSettings().gstin || '', o.taxRate || 0, tx.taxable, tx.cgst, tx.sgst, tx.tax, n(o.roundOff || 0), o.total]);
      });
      rows.push(['Total', '', '', '', '', r.taxable, r.cgst, r.sgst, r.tax, n(r.roundOff), r.sales]);
      name = 'gst_' + ui.from + '_to_' + ui.to + '.csv';
    } else if (ui.tab === 'sales') {
      rows = [['Bill / token no.', 'Running no.', 'Date', 'Time', 'Order type', 'Customer', 'Phone', 'Items', 'Subtotal', 'Discount', 'Tax', 'Round off', 'Total', 'Payment', 'Status', 'Edited', 'Paid in advance']];
      r.all.forEach(function (o) {
        var d = new Date(o.createdAt);
        rows.push([billNo(o), o.serial || '', App.dateKey(d), d.toTimeString().slice(0, 5), o.orderType || '', o.customerName || '', o.customerPhone || '', o.items.length,
          n(o.subtotal || 0), n(o.discount || 0), n(o.tax || 0), n(o.roundOff || 0), o.total, o.payment || '', o.status || '', o.edits ? 'Yes' : '', o.advance || '']);
      });
      name = 'sales_bill_wise_' + ui.from + '_to_' + ui.to + '.csv';
    } else if (ui.tab === 'full') {
      rows = [['Bill / token no.', 'Running no.', 'Date', 'Time', 'Status', 'Payment', 'Items', 'Discount', 'Tax', 'Total', 'Cancelled at', 'Times edited', 'Last edited', 'Before the edits']];
      r.all.forEach(function (o) {
        var d = new Date(o.createdAt), hs = history(o);
        rows.push([billNo(o), o.serial || '', App.dateKey(d), d.toTimeString().slice(0, 5), o.status || '', o.payment || '', o.items.map(itemText).join('; '),
          n(o.discount || 0), n(o.tax || 0), o.total, o.cancelledAt ? App.fmtDateTime(o.cancelledAt) : '', o.edits || '', o.editedAt ? App.fmtDateTime(o.editedAt) : '',
          hs.list.map(function (v) { return 'Edit ' + v.n + ' at ' + App.fmtDateTime(v.at) + ': ' + v.items + ' = ' + v.total + (v.whole ? ' (whole combined bill)' : ''); }).join(' | ')]);
      });
      name = 'full_report_' + ui.from + '_to_' + ui.to + '.csv';
    } else if (ui.tab === 'daily') {
      rows = [['Date', 'Bills', 'Cancelled', 'First running no.', 'Last running no.', 'Cash', 'UPI', 'Card', 'Credit (due)', 'Discount', 'Tax', 'Total sales', 'Paid in advance']];
      r.dayList.forEach(function (x) {
        rows.push([x.day, x.bills, x.cancelled, x.first === null ? '' : x.first, x.last === null ? '' : x.last, n(x.cash), n(x.upi), n(x.card), n(x.due), n(x.discount), n(x.tax), n(x.sales), n(x.advance)]);
      });
      name = 'daily_sales_' + ui.from + '_to_' + ui.to + '.csv';
    } else {
      rows = [['Report', 'Value'], ['From', ui.from], ['To', ui.to], ['Bills', r.bills], ['Cancelled bills', r.cancelled], ['Net sales', r.sales], ['Average bill', r.avg],
        ['Discounts', n(r.discount)], ['Tax', r.tax], ['Credit outstanding', n(r.due)], ['Expenses', n(r.expenses)], ['Profit after expenses', r.profit]];
      Object.keys(r.pay).forEach(function (k) { if (r.pay[k].n) rows.push(['Payment ' + k + ' (' + r.pay[k].n + ' bills)', n(r.pay[k].v)]); });
      if (!(other && ui.shop !== 'all')) advanceRows(r).forEach(function (x) { rows.push([x[0], x[1]]); });
      name = 'summary_' + ui.from + '_to_' + ui.to + '.csv';
    }
    if (rows.length < 2) return App.toast('Nothing to export');
    App.downloadFile(name, App.toCsv(rows), 'text/csv;charset=utf-8');
  }

  // ---------------------------------------------------------------- Tally export
  /*
   * TallyPrime / Tally.ERP 9 XML: Sales vouchers for the period, either one voucher a day (all bills of the
   * day added up, the usual way for counter sales) or one voucher per bill. The ledgers are in the file too,
   * so a new company gets them; Tally keeps ledgers that already exist.
   */
  var TALLY_KEY = 'ffpos-tally';
  var TALLY_DEF = { company: '', mode: 'day', cash: 'Cash', upi: 'UPI Collection', card: 'Card Collection', due: 'Credit Customers',
    sales: 'Sales', cgst: 'Output CGST', sgst: 'Output SGST', round: 'Round Off', vtype: 'Sales' };
  function tallyConf() {
    var c = {};
    try { c = JSON.parse(localStorage.getItem(TALLY_KEY) || '{}') || {}; } catch (e) { c = {}; }
    return Object.assign({}, TALLY_DEF, c);
  }
  function xe(v) { return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function salesLedger(c, rate) { return c.sales + (rate ? ' ' + Pricing.trimNum(rate, 2) + '%' : ' Exempt'); }

  /** Ledger amounts in paise for one or more bills: { name: paise } with debits negative, as Tally wants them. */
  function tallyLines(c, bills) {
    var L = {}, add = function (name, paise) { if (paise) L[name] = (L[name] || 0) + paise; };
    var cent = function (v) { return Math.round((Number(v) || 0) * 100); };
    bills.forEach(function (o) {
      var tx = taxSplit(o), total = cent(o.total);
      var pay = o.status === 'due' ? c.due : o.payment === 'upi' ? c.upi : o.payment === 'card' ? c.card : c.cash;
      // money taken in advance goes to the ledger of the way it was paid, so the voucher balances
      var ad = cent(o.advance);
      add(pay, ad - total); // debit: money in
      add(o.advanceBy === 'upi' ? c.upi : o.advanceBy === 'card' ? c.card : c.cash, -ad);
      var cg = cent(tx.cgst), sg = cent(tx.sgst), ro = cent(o.roundOff || 0);
      add(c.cgst, cg); add(c.sgst, sg); add(c.round, ro);
      add(salesLedger(c, Number(o.taxRate) || 0), total - cg - sg - ro); // credit: the rest, so the voucher balances
    });
    return L;
  }

  function tallyVoucher(c, date, no, narration, bills) {
    var L = tallyLines(c, bills), keys = Object.keys(L).filter(function (k) { return L[k]; });
    keys.sort(function (a, b) { return L[a] - L[b]; }); // debits first
    return '<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="' + xe(c.vtype) + '" ACTION="Create" OBJVIEW="Accounting Voucher View">' +
      '<DATE>' + date.replace(/-/g, '') + '</DATE><EFFECTIVEDATE>' + date.replace(/-/g, '') + '</EFFECTIVEDATE>' +
      '<VOUCHERTYPENAME>' + xe(c.vtype) + '</VOUCHERTYPENAME><VOUCHERNUMBER>' + xe(no) + '</VOUCHERNUMBER>' +
      '<NARRATION>' + xe(narration) + '</NARRATION><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>' +
      keys.map(function (k) {
        var v = L[k];
        return '<ALLLEDGERENTRIES.LIST><LEDGERNAME>' + xe(k) + '</LEDGERNAME><ISDEEMEDPOSITIVE>' + (v < 0 ? 'Yes' : 'No') + '</ISDEEMEDPOSITIVE>' +
          '<AMOUNT>' + (v / 100).toFixed(2) + '</AMOUNT></ALLLEDGERENTRIES.LIST>';
      }).join('') + '</VOUCHER></TALLYMESSAGE>';
  }

  function tallyLedger(name, parent, extra) {
    return '<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="' + xe(name) + '"><NAME.LIST><NAME>' + xe(name) + '</NAME></NAME.LIST>' +
      '<PARENT>' + xe(parent) + '</PARENT>' + (extra || '') + '</LEDGER></TALLYMESSAGE>';
  }

  function tallyXml(c, r) {
    var bills = r.orders.slice().sort(function (a, b) { return a.createdAt - b.createdAt; });
    var rates = {};
    bills.forEach(function (o) { rates[Number(o.taxRate) || 0] = 1; });
    var gst = function (head) { return '<TAXTYPE>GST</TAXTYPE><GSTDUTYHEAD>' + head + '</GSTDUTYHEAD>'; };
    var masters = [tallyLedger(c.upi, 'Bank Accounts'), tallyLedger(c.card, 'Bank Accounts'), tallyLedger(c.due, 'Sundry Debtors', '<ISBILLWISEON>No</ISBILLWISEON>'),
      tallyLedger(c.cgst, 'Duties & Taxes', gst('Central Tax')), tallyLedger(c.sgst, 'Duties & Taxes', gst('State Tax')),
      tallyLedger(c.round, 'Indirect Expenses')].concat(Object.keys(rates).map(function (k) { return tallyLedger(salesLedger(c, Number(k)), 'Sales Accounts'); }));
    if (c.cash !== 'Cash') masters.push(tallyLedger(c.cash, 'Cash-in-Hand'));
    var shop = shopTitle(), vouchers = [];
    if (c.mode === 'bill') {
      bills.forEach(function (o) {
        vouchers.push(tallyVoucher(c, o.day || App.dateKey(o.createdAt), billNo(o), shop + ', bill ' + billNo(o), [o]));
      });
    } else {
      var byDay = {};
      bills.forEach(function (o) { var d = o.day || App.dateKey(o.createdAt); (byDay[d] = byDay[d] || []).push(o); });
      Object.keys(byDay).sort().forEach(function (d) {
        var list = byDay[d], nos = list.map(billNo);
        vouchers.push(tallyVoucher(c, d, 'YT-' + d.replace(/-/g, ''), shop + ', counter sales of ' + list.length + ' bills, ' + nos[0] + ' to ' + nos[nos.length - 1], list));
      });
    }
    return '<?xml version="1.0" encoding="UTF-8"?>\r\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>' +
      '<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME>' + (c.company ? '<STATICVARIABLES><SVCURRENTCOMPANY>' + xe(c.company) + '</SVCURRENTCOMPANY></STATICVARIABLES>' : '') + '</REQUESTDESC>' +
      '<REQUESTDATA>' + masters.join('') + vouchers.join('') + '</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\r\n';
  }

  function tallyDialog() {
    if (!data || !data.bills) return App.toast('Nothing to export');
    var c = tallyConf(), r = data;
    var f = function (k, label) { return '<label class="field"><span>' + label + '</span><input class="input" data-k="' + k + '" value="' + esc(c[k]) + '" maxlength="60"></label>'; };
    App.modal({
      title: 'Export to Tally',
      body: '<p class="muted small">Sales vouchers for ' + esc(rangeLabel()) + ' (' + plural(r.bills, 'bill') + '), for TallyPrime or Tally.ERP 9. Cancelled bills are left out.</p>' +
        '<div class="form-grid">' +
          '<label class="field span-2"><span>Vouchers</span><select class="input" data-k="mode"><option value="day">One voucher a day (all bills of the day added up)</option><option value="bill">One voucher per bill</option></select></label>' +
          '<label class="field span-2"><span>Company name in Tally (leave empty for the company that is open)</span><input class="input" data-k="company" value="' + esc(c.company) + '" maxlength="80"></label>' +
          f('cash', 'Cash ledger') + f('upi', 'UPI ledger') + f('card', 'Card ledger') + f('due', 'Credit bills ledger') +
          f('sales', 'Sales ledger (the tax rate is added, e.g. Sales 5%)') + f('round', 'Round off ledger') + f('cgst', 'CGST ledger') + f('sgst', 'SGST ledger') +
          f('vtype', 'Voucher type') +
        '</div>' +
        '<p class="muted small">In TallyPrime: Gateway of Tally &gt; Import &gt; Transactions, choose the downloaded file. In Tally.ERP 9: Gateway of Tally &gt; Import of Data &gt; Vouchers. Ledgers that are missing are made in the right groups.</p>',
      footer: '<button class="btn" data-close>Cancel</button><button class="btn btn-primary" id="t-go">' + Icons.svg('download') + 'Download Tally file</button>',
      onOpen: function (m, h) {
        m.querySelector('[data-k="mode"]').value = c.mode;
        m.querySelector('#t-go').addEventListener('click', function () {
          Array.prototype.forEach.call(m.querySelectorAll('[data-k]'), function (el) { c[el.dataset.k] = el.value.trim() || (el.dataset.k === 'company' ? '' : TALLY_DEF[el.dataset.k]); });
          try { localStorage.setItem(TALLY_KEY, JSON.stringify(c)); } catch (e) { /* not saved */ }
          App.downloadFile('tally_sales_' + ui.from + '_to_' + ui.to + '.xml', tallyXml(c, r), 'application/xml');
          App.toast('Tally file downloaded');
          h.close();
        });
      }
    });
  }
  App.tallyXml = function (c, r) { return tallyXml(Object.assign({}, TALLY_DEF, c), r); }; // for tests

  App.pages.reports = { render: render, leave: function () { root = null; if (ro) { ro.disconnect(); ro = null; } } };
})();
