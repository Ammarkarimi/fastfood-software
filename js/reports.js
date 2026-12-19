/*
 * Reports: sales, bills, average bill, profit after expenses, payment split,
 * item-wise quantities (kg / pieces) and revenue, sales by hour / day, day-end print.
 */
(function () {
  'use strict';
  var esc = App.esc, $ = App.$;
  var ui = { from: null, to: null, preset: 'today' };
  var root = null, data = null, ro = null;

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
        '<div class="head-actions"><button class="btn" id="r-csv">' + Icons.svg('download') + 'Item sales CSV</button><button class="btn btn-primary" id="r-print">' + Icons.svg('print') + 'Print summary</button></div></div>' +
      '<div class="toolbar wrap">' +
        '<div class="chips" id="r-presets">' +
          ['today:Today', 'yesterday:Yesterday', '7:Last 7 days', '30:Last 30 days', 'month:This month', 'lastmonth:Last month'].map(function (x) {
            var p = x.split(':');
            return '<button class="chip ' + (ui.preset === p[0] ? 'on' : '') + '" data-preset="' + p[0] + '">' + p[1] + '</button>';
          }).join('') +
        '</div>' +
        '<label class="field inline"><span>From</span><input type="date" class="input input-sm" id="r-from" value="' + ui.from + '"></label>' +
        '<label class="field inline"><span>To</span><input type="date" class="input input-sm" id="r-to" value="' + ui.to + '"></label>' +
      '</div>' +
      '<div id="r-body" class="report-body"></div>';

    $('#r-presets', el).addEventListener('click', function (e) {
      var b = e.target.closest('[data-preset]');
      if (!b) return;
      preset(b.dataset.preset);
    });
    $('#r-from', el).addEventListener('change', function (e) { ui.from = e.target.value || ui.from; if (ui.to < ui.from) ui.to = ui.from; ui.preset = ''; load(); });
    $('#r-to', el).addEventListener('change', function (e) { ui.to = e.target.value || ui.to; if (ui.to < ui.from) ui.from = ui.to; ui.preset = ''; load(); });
    $('#r-print', el).addEventListener('click', printSummary);
    $('#r-csv', el).addEventListener('click', exportItems);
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
      items: {}, cats: {}, types: {}, expenses: expenses.total, expenseList: expenses.list
    };
    valid.forEach(function (o) {
      r.sales += o.total; r.discount += o.discount || 0; r.tax += o.tax || 0;
      if (o.status === 'due') { r.due += o.total; r.dueCount++; }
      var pm = o.status === 'due' ? 'due' : (o.payment || 'cash');
      if (!r.pay[pm]) r.pay[pm] = { n: 0, v: 0 };
      r.pay[pm].n++; r.pay[pm].v += o.total;
      var ot = o.orderType || 'Other';
      r.types[ot] = (r.types[ot] || 0) + o.total;
      o.items.forEach(function (it) {
        var key = it.productId + '|' + it.type + '|' + (it.unit || '');
        var x = r.items[key] || (r.items[key] = { name: it.name, type: it.type, unit: it.unit, qty: 0, amount: 0, bills: 0 });
        x.qty += it.qty; x.amount += it.amount; x.bills++;
        var p = App.productById(it.productId);
        var c = (p && p.category) || 'Other';
        r.cats[c] = (r.cats[c] || 0) + it.amount;
      });
    });
    r.sales = Pricing.round2(r.sales);
    r.profit = Pricing.round2(r.sales - r.expenses);
    r.avg = r.bills ? Pricing.round2(r.sales / r.bills) : 0;
    r.itemList = Object.keys(r.items).map(function (k) { return r.items[k]; }).sort(function (a, b) { return b.amount - a.amount; });
    r.itemTotal = r.itemList.reduce(function (a, x) { return a + x.amount; }, 0);
    return r;
  }

  function load() {
    $('#r-from', root).value = ui.from; $('#r-to', root).value = ui.to;
    var body = $('#r-body', root);
    body.classList.add('loading');
    Promise.all([
      DB.range('orders', 'createdAt', App.startOfDay(ui.from), App.endOfDay(ui.to)),
      App.expenseTotal(ui.from, ui.to)
    ]).then(function (res) {
      data = crunch(res[0], res[1]);
      draw();
      body.classList.remove('loading');
    });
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
    if (!r.bills && !r.expenses) {
      body.innerHTML = '<div class="empty small">No sales for ' + esc(rangeLabel()) + '.</div>';
      return;
    }
    var pays = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['due', 'Credit (due)']].map(function (x) {
      return { label: x[1], value: r.pay[x[0]] ? r.pay[x[0]].v : 0, sub: plural(r.pay[x[0]] ? r.pay[x[0]].n : 0, 'bill') };
    }).filter(function (x) { return x.value > 0; });
    var cats = Object.keys(r.cats).map(function (c) { return { label: c, value: r.cats[c] }; }).sort(function (a, b) { return b.value - a.value; });
    var types = Object.keys(r.types).map(function (c) { return { label: c, value: r.types[c] }; }).sort(function (a, b) { return b.value - a.value; });
    var m = function (v) { return App.money(v); };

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
        '<section class="card span-2"><h2>Item-wise sales</h2>' + itemTable(r) + '</section>' +
      '</div>';
    drawChart();
    if (ro) ro.disconnect();
    if (window.ResizeObserver) {
      var lastW = 0;
      ro = new ResizeObserver(function (en) {
        var w = Math.round(en[0].contentRect.width);
        if (w !== lastW) { lastW = w; drawChart(); }
      });
      ro.observe($('#r-chart', root));
    }
  }

  function itemTable(r) {
    if (!r.itemList.length) return '<p class="muted small">No items sold.</p>';
    return '<div class="table-wrap"><table class="table"><thead><tr><th>#</th><th>Item</th><th class="num">Quantity sold</th><th class="num">Bills</th><th class="num">Sales</th><th class="num">Share</th></tr></thead><tbody>' +
      r.itemList.map(function (x, i) {
        var pct = r.itemTotal ? x.amount / r.itemTotal * 100 : 0;
        return '<tr><td class="muted">' + (i + 1) + '</td><td><b class="notranslate">' + esc(x.name) + '</b></td>' +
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
    h += '<div class="r-hr"></div>';
    h += row('Expenses', m(r.expenses));
    h += row('<b>Profit</b>', '<b>' + m(r.profit) + '</b>');
    h += '<div class="r-hr"></div>';
    h += '<table class="r-items"><thead><tr><th class="l">Item</th><th>Qty</th><th>Amt</th></tr></thead><tbody>';
    r.itemList.forEach(function (x) {
      h += '<tr><td class="l">' + esc(x.name) + '</td><td>' + esc(Pricing.formatQty(x.type, Pricing.round2(x.qty), x.unit)) + '</td><td>' + m(x.amount) + '</td></tr>';
    });
    h += '</tbody></table></div>';
    Receipt.printHtml(h, s.paperWidth || '80');
  }

  function exportItems() {
    if (!data || !data.itemList.length) return App.toast('Nothing to export');
    var rows = [['Item', 'Quantity', 'Unit', 'Bills', 'Sales']];
    data.itemList.forEach(function (x) {
      var q = Pricing.round2(x.qty);
      rows.push([x.name, x.type === 'weight' ? Pricing.round2(q / 1000) : x.type === 'volume' ? Pricing.round2(q / 1000) : q,
        x.type === 'weight' ? 'kg' : x.type === 'volume' ? 'L' : (x.unit || 'piece'), x.bills, Pricing.round2(x.amount)]);
    });
    App.downloadFile('item_sales_' + ui.from + '_to_' + ui.to + '.csv', App.toCsv(rows), 'text/csv;charset=utf-8');
  }

  App.pages.reports = { render: render, leave: function () { root = null; if (ro) { ro.disconnect(); ro = null; } } };
})();
