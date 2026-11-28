/*
 * Settings: shop details, billing, tax, UPI, printing, owner PIN, theme, backup / restore.
 * Every change saves instantly.
 */
(function () {
  'use strict';
  var esc = App.esc, $ = App.$;
  var root = null;

  function val(k) { return esc(App.settings[k] == null ? '' : App.settings[k]); }
  function text(k, label, opts) {
    opts = opts || {};
    return '<label class="field ' + (opts.span ? 'span-2' : '') + '"><span>' + label + '</span>' +
      (opts.area ? '<textarea class="input" rows="2" data-k="' + k + '" placeholder="' + esc(opts.ph || '') + '">' + val(k) + '</textarea>'
        : '<input class="input" data-k="' + k + '" value="' + val(k) + '" placeholder="' + esc(opts.ph || '') + '"' + (opts.num ? ' type="number" inputmode="decimal" step="any" data-num="1"' : '') + '>') +
      (opts.help ? '<small class="muted">' + opts.help + '</small>' : '') + '</label>';
  }
  function check(k, label, help) {
    return '<label class="check span-2"><input type="checkbox" data-k="' + k + '" data-bool="1" ' + (App.settings[k] ? 'checked' : '') + '> <span>' + label + (help ? '<small class="muted"> — ' + help + '</small>' : '') + '</span></label>';
  }
  function select(k, label, options, help) {
    return '<label class="field"><span>' + label + '</span><select class="input" data-k="' + k + '">' + options.map(function (o) {
      return '<option value="' + esc(o[0]) + '" ' + (String(App.settings[k]) === String(o[0]) ? 'selected' : '') + '>' + esc(o[1]) + '</option>';
    }).join('') + '</select>' + (help ? '<small class="muted">' + help + '</small>' : '') + '</label>';
  }

  function render(el) {
    root = el;
    var s = App.settings, c = s.currency;
    el.innerHTML =
      '<div class="page-head"><div><h1>Settings</h1><p class="muted">Changes save automatically. <span class="saved" id="s-saved" hidden>✓ Saved</span></p></div></div>' +
      '<div class="settings-grid">' +

      section('🏪 Shop details (printed on the bill)',
        text('shopName', 'Shop name', { span: true }) +
        text('tagline', 'Tagline', { ph: 'e.g. Pure veg · Since 1995' }) +
        text('phone', 'Phone') +
        text('address', 'Address', { area: true, span: true }) +
        text('gstin', 'GSTIN', { ph: 'optional' }) +
        text('footer', 'Message at bottom of bill', { ph: 'Thank you! Visit again' })) +

      section('🧾 Billing',
        text('quickWeights', 'Quick weight buttons (grams)', { span: true, help: 'Shown when you tap a weight item. Example: 50, 100, 250, 500, 1000' }) +
        text('quickAmounts', 'Quick amount buttons (' + esc(c) + ')', { span: true, help: 'For customers who say “give me ' + esc(c) + '50 worth”.' }) +
        select('rounding', 'Round bill total', [[0, 'No rounding'], [0.5, 'Nearest ' + c + '0.50'], [1, 'Nearest ' + c + '1'], [5, 'Nearest ' + c + '5'], [10, 'Nearest ' + c + '10']]) +
        text('currency', 'Currency symbol', { ph: '₹' }) +
        text('orderTypes', 'Order types', { span: true, help: 'Comma separated. Example: Takeaway, Dine-in, Parcel' }) +
        text('defaultOrderType', 'Default order type') +
        select('tokenReset', 'Token number', [['daily', 'Start from 1 every day'], ['never', 'Keep counting']]) +
        check('quickAddCount', 'One tap adds 1 piece', 'piece items are added instantly; turn off to always ask the quantity')) +

      section('🧮 Tax',
        check('taxEnabled', 'Charge tax (GST)') +
        text('taxRate', 'Tax rate (%)', { num: true }) +
        text('taxLabel', 'Tax name', { ph: 'GST' }) +
        select('taxInclusive', 'Menu prices are', [['true', 'Including tax'], ['false', 'Before tax (tax added on top)']])) +

      section('📱 Payments (UPI QR)',
        text('upiId', 'Your UPI ID', { ph: 'e.g. shopname@okaxis', help: 'A scan-to-pay QR with the exact bill amount appears on the payment screen.' }) +
        text('upiName', 'Name shown to customer', { ph: 'Your shop name' }) +
        check('showUpiOnReceipt', 'Print the QR on UPI and pay-later bills') +
        '<div class="span-2" id="s-qr"></div>') +

      section('🖨️ Printing',
        select('paperWidth', 'Paper size', [['58', '58 mm thermal (2 inch)'], ['80', '80 mm thermal (3 inch)'], ['a4', 'A4 / normal printer']]) +
        '<div class="field"><span>&nbsp;</span><button class="btn" id="s-test">Print test bill</button></div>' +
        check('autoPrint', '“Save & Print” is the main button', 'Enter key prints the bill') +
        check('printTokenBig', 'Print a big token number on the bill', 'customers collect their order by token') +
        '<p class="muted small span-2">Tip: in Chrome, set your thermal printer as default and turn off “Headers and footers” in the print dialog once.</p>') +

      section('🔒 Owner PIN',
        '<p class="span-2 muted">With a PIN, staff can only use <b>Billing</b> and <b>Orders</b>. Products, Expenses, Reports, Settings and cancelling bills need the PIN.</p>' +
        '<div class="span-2 btn-row">' + (s.pin
          ? '<button class="btn" id="s-pin">Change PIN</button><button class="btn btn-danger-ghost" id="s-pin-off">Remove PIN</button>'
          : '<button class="btn btn-primary" id="s-pin">Set a PIN</button>') + '</div>') +

      section('🎨 Appearance',
        select('theme', 'Theme', [['auto', 'Same as device'], ['light', 'Light'], ['dark', 'Dark']])) +

      section('💾 Backup & data', '<div class="span-2" id="s-data"></div>') +

      '</div>';

    el.addEventListener('change', onChange);
    $('#s-test', el).addEventListener('click', testPrint);
    $('#s-pin', el).addEventListener('click', setPin);
    var off = $('#s-pin-off', el);
    if (off) off.addEventListener('click', function () {
      App.confirm('Remove the owner PIN? Everyone will be able to open all screens.', { ok: 'Remove PIN', danger: true }).then(function (ok) {
        if (ok) App.saveSettings({ pin: '' }).then(function () { App.toast('PIN removed'); App.refresh(); });
      });
    });
    drawQr();
    drawData();
  }

  function section(title, inner) {
    return '<section class="card"><h2>' + title + '</h2><div class="form-grid">' + inner + '</div></section>';
  }

  function onChange(e) {
    var t = e.target, k = t.dataset && t.dataset.k;
    if (!k) return;
    var v;
    if (t.dataset.bool) v = t.checked;
    else if (t.dataset.num) v = App.num(t.value);
    else v = t.value;
    if (k === 'taxInclusive') v = v === 'true';
    if (k === 'rounding') v = Number(v);
    if (k === 'currency' && !String(v).trim()) v = '₹';
    if (k === 'shopName' && !String(v).trim()) v = 'My Fast Food';
    var patch = {}; patch[k] = typeof v === 'string' ? v.trim() : v;
    App.saveSettings(patch).then(function () {
      var sv = $('#s-saved', root);
      if (sv) { sv.hidden = false; clearTimeout(sv._t); sv._t = setTimeout(function () { sv.hidden = true; }, 1500); }
      if (k === 'upiId' || k === 'upiName') drawQr();
    });
  }

  function drawQr() {
    var box = $('#s-qr', root);
    if (!box) return;
    if (!App.settings.upiId) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="qr-preview"><div class="qr-box sm">' + Receipt.qrSvg(Receipt.upiLink(1, 'Test')) + '</div><p class="muted small">Test QR for ' + esc(App.money(1)) + '. Scan it with your phone to check the UPI ID is right (you don’t need to pay).</p></div>';
  }

  function setPin() {
    App.prompt('Choose a 4–8 digit PIN', { title: 'Owner PIN', type: 'password', inputmode: 'numeric', ok: 'Next' }).then(function (p1) {
      if (p1 === null) return;
      if (!/^\d{4,8}$/.test(p1)) { App.toast('PIN must be 4 to 8 digits', 'warn'); return; }
      App.prompt('Type the same PIN again', { title: 'Confirm PIN', type: 'password', inputmode: 'numeric', ok: 'Save PIN' }).then(function (p2) {
        if (p2 === null) return;
        if (p1 !== p2) { App.toast('PINs did not match. Try again.', 'warn'); return; }
        App.unlocked = true;
        App.saveSettings({ pin: p1 }).then(function () { App.toast('PIN saved. Use 🔒 in the top bar to lock.', 'ok'); App.refresh(); });
      });
    });
  }

  function testPrint() {
    var demo = {
      billNo: 0, createdAt: Date.now(), orderType: 'Takeaway', status: 'paid', payment: 'cash', cashReceived: 100, change: 16,
      items: [
        { name: 'Khaman', type: 'weight', per: 1000, price: 240, qty: 250, amount: 60 },
        { name: 'Samosa', type: 'count', per: 1, unit: 'piece', price: 12, qty: 2, amount: 24 }
      ],
      subtotal: 84, discount: 0, tax: 0, roundOff: 0, total: 84
    };
    Receipt.print(demo, { copy: 'Test print' });
  }

  // ------------------------------------------------------------------ backup / restore
  function drawData() {
    var box = $('#s-data', root);
    Promise.all([DB.getAll('orders'), DB.getAll('expenses')]).then(function (r) {
      var last = App.settings.lastBackupAt;
      var days = last ? Math.floor((Date.now() - last) / 864e5) : null;
      box.innerHTML =
        '<p>All data is stored <b>only in this browser on this device</b>. Download a backup regularly (for example every week) and keep it on a pen drive, Google Drive or WhatsApp to yourself.</p>' +
        '<div class="kpis small-kpis">' +
          '<div class="kpi"><span>Products</span><b>' + App.products.length + '</b></div>' +
          '<div class="kpi"><span>Bills</span><b>' + r[0].length + '</b></div>' +
          '<div class="kpi"><span>Expenses</span><b>' + r[1].length + '</b></div>' +
          '<div class="kpi ' + (days === null || days > 7 ? 'warn' : 'good') + '"><span>Last backup</span><b>' + (last ? (days === 0 ? 'Today' : days + ' day' + (days === 1 ? '' : 's') + ' ago') : 'Never') + '</b></div>' +
        '</div>' +
        '<div class="btn-row">' +
          '<button class="btn btn-primary" id="s-backup">⬇ Download backup</button>' +
          '<label class="btn">⬆ Restore from backup<input type="file" id="s-restore" accept=".json,application/json" hidden></label>' +
          '<button class="btn" id="s-sample">Add sample menu</button>' +
          '<button class="btn btn-danger-ghost" id="s-wipe">Delete all data</button>' +
        '</div>' +
        '<p class="muted small">Storage: ' + esc(DB.kind() === 'indexeddb' ? 'IndexedDB (good for years of bills)' : 'basic browser storage') + '.</p>';
      $('#s-backup', box).addEventListener('click', backup);
      $('#s-restore', box).addEventListener('change', restore);
      $('#s-sample', box).addEventListener('click', function () { App.loadSample().then(function () { App.toast('Sample menu added', 'ok'); drawData(); }); });
      $('#s-wipe', box).addEventListener('click', wipe);
    });
  }

  function backup() {
    Promise.all(DB.STORES.map(function (s) { return DB.getAll(s); })).then(function (res) {
      var dump = { app: 'fastfood-pos', version: 1, exportedAt: new Date().toISOString(), data: {} };
      DB.STORES.forEach(function (s, i) { dump.data[s] = res[i]; });
      App.downloadFile('fastfood-backup-' + App.dateKey() + '.json', JSON.stringify(dump), 'application/json');
      return App.saveSettings({ lastBackupAt: Date.now() });
    }).then(function () { App.toast('Backup downloaded', 'ok'); drawData(); });
  }

  function restore(e) {
    var file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var dump;
      try { dump = JSON.parse(reader.result); } catch (err) { App.toast('That file is not a backup', 'warn'); return; }
      if (!dump || dump.app !== 'fastfood-pos' || !dump.data) { App.toast('That file is not a backup from this software', 'warn'); return; }
      var d = dump.data;
      App.confirm('Replace ALL current data with the backup from ' + (dump.exportedAt ? new Date(dump.exportedAt).toLocaleString() : 'this file') +
        '? (' + (d.products || []).length + ' products, ' + (d.orders || []).length + ' bills)', { ok: 'Restore', danger: true, title: 'Restore backup' }).then(function (ok) {
        if (!ok) return;
        var chain = Promise.resolve();
        DB.STORES.forEach(function (s) {
          chain = chain.then(function () { return DB.clear(s); }).then(function () { return Array.isArray(d[s]) && d[s].length ? DB.putMany(s, d[s]) : null; });
        });
        chain.then(function () { DB.setKV('setupDone', true); App.toast('Backup restored', 'ok'); setTimeout(function () { location.reload(); }, 600); })
          .catch(function (err) { App.toast('Restore failed: ' + (err && err.message), 'warn'); });
      });
    };
    reader.readAsText(file);
  }

  function wipe() {
    App.prompt('This deletes all products, bills, expenses and settings on this device. Type DELETE to confirm.', { title: 'Delete all data', placeholder: 'DELETE', ok: 'Delete everything' }).then(function (v) {
      if (v === null) return;
      if (v.trim().toUpperCase() !== 'DELETE') { App.toast('Not deleted'); return; }
      Promise.all(DB.STORES.map(function (s) { return DB.clear(s); })).then(function () {
        App.toast('All data deleted');
        setTimeout(function () { location.hash = '#billing'; location.reload(); }, 500);
      });
    });
  }

  App.pages.settings = { render: render, leave: function () { root = null; } };
})();
