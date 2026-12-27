/*
 * Daily expenses (oil, besan, gas, salary...). Reports subtract these to show profit.
 */
(function () {
  'use strict';
  var esc = App.esc, $ = App.$;
  var CATS = ['Raw material', 'Oil & ghee', 'Gas / fuel', 'Packing', 'Salary', 'Rent', 'Electricity', 'Transport', 'Repair', 'Other'];
  var ui = { from: null, to: null };
  var root = null, items = [];

  function render(el) {
    root = el;
    if (!ui.from) { ui.to = App.dateKey(); ui.from = ui.to.slice(0, 8) + '01'; }
    el.innerHTML =
      '<div class="page-head"><div><h1>Expenses</h1></div></div>' +
      '<div class="' + (App.ownerMode ? 'owner-list' : 'split') + '">' +
        (App.ownerMode ? '' :
        '<form id="e-form" class="card form-grid" autocomplete="off">' +
          '<h2 class="span-2">New expense</h2>' +
          '<label class="field"><span>Date</span><input class="input" type="date" name="date" value="' + App.dateKey() + '" required></label>' +
          '<label class="field"><span>Amount (' + esc(App.settings.currency) + ')</span><input class="input input-lg" type="number" inputmode="decimal" min="0" step="any" name="amount" required placeholder="0"></label>' +
          '<label class="field"><span>Type</span><select class="input" name="category">' + CATS.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('') + '</select></label>' +
          '<label class="field"><span>Paid by</span><select class="input" name="method"><option>Cash</option><option>UPI</option><option>Bank</option><option>Card</option></select></label>' +
          '<label class="field span-2"><span>Details</span><input class="input" name="note" placeholder="e.g. Besan 15 kg"></label>' +
          '<div class="span-2"><button class="btn btn-primary">' + Icons.svg('plus') + 'Add expense</button></div>' +
        '</form>') +
        '<div class="card">' +
          '<div class="toolbar wrap">' +
            '<label class="field inline"><span>From</span><input type="date" class="input input-sm" id="e-from" value="' + ui.from + '"></label>' +
            '<label class="field inline"><span>To</span><input type="date" class="input input-sm" id="e-to" value="' + ui.to + '"></label>' +
            '<button class="btn btn-sm" id="e-csv">' + Icons.svg('download') + 'Export CSV</button>' +
          '</div>' +
          '<div id="e-list"></div>' +
        '</div>' +
      '</div>';

    var busy = false;
    if (!App.ownerMode) $('#e-form', el).addEventListener('submit', function (e) {
      e.preventDefault();
      if (busy) return; // Enter pressed twice
      var f = new FormData(e.target);
      var amt = App.num(f.get('amount'));
      if (!(amt > 0)) return;
      busy = true;
      var x = { id: App.uid(), date: f.get('date') || App.dateKey(), amount: Pricing.round2(amt), category: f.get('category'), method: f.get('method'), note: String(f.get('note') || '').trim(), createdAt: Date.now() };
      DB.put('expenses', x).then(function () {
        busy = false;
        App.toast('Expense saved: ' + App.money(x.amount), 'ok');
        e.target.elements.amount.value = ''; e.target.elements.note.value = '';
        e.target.elements.amount.focus();
        if (x.date < ui.from) ui.from = x.date;
        if (x.date > ui.to) ui.to = x.date;
        load();
      }).catch(function (err) { busy = false; App.toast('Could not save the expense: ' + (err && err.message), 'warn'); });
    });
    $('#e-from', el).addEventListener('change', function (e) { ui.from = e.target.value || ui.from; load(); });
    $('#e-to', el).addEventListener('change', function (e) { ui.to = e.target.value || ui.to; load(); });
    $('#e-csv', el).addEventListener('click', function () {
      if (!items.length) return App.toast('Nothing to export');
      var rows = [['Date', 'Type', 'Details', 'Paid by', 'Amount'].concat(items.some(function (x) { return x.shopTag; }) ? ['Shop'] : [])].concat(items.map(function (x) { return [x.date, x.category, x.note, x.method, x.amount].concat(x.shopTag || []); }));
      App.downloadFile('expenses_' + ui.from + '_to_' + ui.to + '.csv', App.toCsv(rows), 'text/csv;charset=utf-8');
    });
    $('#e-list', el).addEventListener('click', function (e) {
      var b = e.target.closest('[data-del]');
      if (!b) return;
      var x = items.find(function (i) { return i.id === b.dataset.del; });
      App.confirm('Delete this expense of ' + App.money(x.amount) + '?', { ok: 'Delete', danger: true }).then(function (ok) {
        if (ok) DB.delete('expenses', x.id).then(load);
      });
    });
    load();
  }

  function load() {
    $('#e-from', root).value = ui.from; $('#e-to', root).value = ui.to;
    DB.range('expenses', 'date', ui.from, ui.to).then(function (list) {
      items = list.sort(function (a, b) { return b.date.localeCompare(a.date) || b.createdAt - a.createdAt; });
      var total = items.reduce(function (a, x) { return a + x.amount; }, 0);
      var byCat = {};
      items.forEach(function (x) { byCat[x.category] = (byCat[x.category] || 0) + x.amount; });
      var box = $('#e-list', root);
      if (!items.length) { box.innerHTML = '<div class="empty small">No expenses in this period.</div>'; return; }
      box.innerHTML =
        '<div class="kpis small-kpis"><div class="kpi"><span>Total spent</span><b>' + esc(App.money(total)) + '</b></div>' +
        Object.keys(byCat).sort(function (a, b) { return byCat[b] - byCat[a]; }).slice(0, 3).map(function (c) {
          return '<div class="kpi"><span>' + esc(c) + '</span><b>' + esc(App.money(byCat[c])) + '</b></div>';
        }).join('') + '</div>' +
        '<div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Type</th><th>Details</th><th>Paid by</th><th class="num">Amount</th><th></th></tr></thead><tbody>' +
        items.map(function (x) {
          return '<tr><td class="nowrap">' + esc(App.fmtDate(App.parseDateKey(x.date))) + '</td><td class="notranslate">' + esc(x.category) + '</td><td class="notranslate">' + esc(x.note || '') + (x.shopTag ? ' <span class="badge">' + esc(x.shopTag) + '</span>' : '') + '</td><td>' + esc(x.method || '') + '</td>' +
            '<td class="num"><b>' + esc(App.money(x.amount)) + '</b></td><td>' + (App.ownerMode ? '' : '<button class="icon-btn" data-del="' + esc(x.id) + '" title="Delete" aria-label="Delete">' + Icons.svg('trash') + '</button>') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    });
  }

  App.expenseTotal = function (from, to) {
    return DB.range('expenses', 'date', from, to).then(function (list) {
      return { list: list, total: Pricing.round2(list.reduce(function (a, x) { return a + x.amount; }, 0)) };
    });
  };

  App.pages.expenses = { render: render, leave: function () { root = null; } };
})();
