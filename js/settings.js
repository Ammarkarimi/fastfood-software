/*
 * Settings: shop details, billing, tax, UPI, printing, owner PIN, theme, backup / restore.
 * Every change saves instantly.
 */
(function () {
  'use strict';
  var esc = App.esc, $ = App.$;
  var root = null;
  var ui = { tab: 'shop' };
  var SECTIONS = [['licence', 'Licence'], ['shop', 'Shop details'], ['billing', 'Billing'], ['tax', 'Tax'], ['payments', 'UPI payments'], ['printing', 'Printing'],
    ['security', 'Owner PIN'], ['appearance', 'Appearance'], ['data', 'Backup and data']];

  function val(k) { return esc(App.settings[k] == null ? '' : App.settings[k]); }
  function text(k, label, opts) {
    opts = opts || {};
    return '<label class="field ' + (opts.span ? 'span-2' : '') + '"><span>' + label + '</span>' +
      (opts.area ? '<textarea class="input" rows="2" data-k="' + k + '" placeholder="' + esc(opts.ph || '') + '">' + val(k) + '</textarea>'
        : '<input class="input" data-k="' + k + '" value="' + val(k) + '" placeholder="' + esc(opts.ph || '') + '"' + (opts.num ? ' type="number" inputmode="decimal" step="any" data-num="1"' : '') + '>') +
      (opts.help ? '<small class="muted">' + opts.help + '</small>' : '') + '</label>';
  }
  function check(k, label, help) {
    return '<label class="check span-2"><input type="checkbox" data-k="' + k + '" data-bool="1" ' + (App.settings[k] ? 'checked' : '') + '> <span>' + label + (help ? '<small class="muted"> (' + help + ')</small>' : '') + '</span></label>';
  }
  function select(k, label, options, help) {
    return '<label class="field"><span>' + label + '</span><select class="input" data-k="' + k + '">' + options.map(function (o) {
      return '<option value="' + esc(o[0]) + '" ' + (String(App.settings[k]) === String(o[0]) ? 'selected' : '') + '>' + esc(o[1]) + '</option>';
    }).join('') + '</select>' + (help ? '<small class="muted">' + help + '</small>' : '') + '</label>';
  }

  /** Language names are shown in their own script, in every screen language. */
  function langSelect(attr, value) {
    return '<select class="input notranslate" ' + attr + '>' + I18N.LANGS.map(function (x) {
      return '<option value="' + x.id + '"' + (x.id === value ? ' selected' : '') + '>' + x.name + '</option>';
    }).join('') + '</select>';
  }

  function render(el) {
    root = el;
    var s = App.settings, c = s.currency;
    var desk = !!window.desktopApp;
    if (App.settingsTab) { ui.tab = App.settingsTab; App.settingsTab = null; }
    el.innerHTML =
      '<div class="page-head"><div><h1>Settings</h1></div><span class="saved" id="s-saved" hidden>Saved</span></div>' +
      '<div class="settings-layout">' +
      '<nav class="settings-tabs" id="s-tabs">' + SECTIONS.map(function (x) {
        return '<button class="settings-tab ' + (x[0] === ui.tab ? 'on' : '') + '" data-tab="' + x[0] + '">' + x[1] + '</button>';
      }).join('') + '</nav>' +
      '<div class="settings-panels">' +

      section('licence', 'Licence', '', '<div class="span-2" id="s-lic"></div>') +

      section('shop', 'Shop details', 'Printed at the top of every bill.',
        text('shopName', 'Shop name', { span: true }) +
        text('tagline', 'Second line', { ph: 'Optional, e.g. Pure veg' }) +
        text('phone', 'Phone') +
        text('address', 'Address', { area: true, span: true }) +
        text('gstin', 'GSTIN') +
        text('footer', 'Message at the end of the bill') +
        '<div class="span-2 combo-box" id="s-combo" hidden></div>') +

      section('billing', 'Billing', '',
        text('quickWeights', 'Weight buttons (grams)', { span: true, help: 'Shown in the quantity window for items sold by weight. Separate with commas.' }) +
        text('quickAmounts', 'Amount buttons (' + esc(c) + ')', { span: true, help: 'For a customer who asks for a fixed amount, e.g. ' + esc(c) + '50 of khaman.' }) +
        select('rounding', 'Round off net amount', [[0, 'No rounding'], [0.5, 'To nearest ' + c + '0.50'], [1, 'To nearest ' + c + '1'], [5, 'To nearest ' + c + '5'], [10, 'To nearest ' + c + '10']]) +
        text('currency', 'Currency symbol') +
        text('orderTypes', 'Order types', { span: true, help: 'Separate with commas.' }) +
        text('defaultOrderType', 'Default order type') +
        select('tokenReset', 'Bill numbers', [['daily', 'Start from 1 every day'], ['never', 'Continue without reset']]) +
        text('billPrefix', 'Bill number prefix', { ph: 'Optional, e.g. A-' }) +
        check('quickAddCount', 'Add count items with a single click', 'when off, the quantity window opens for every item') +
        check('showPhotos', 'Show item photos on the billing screen', 'helps staff who find pictures easier than names')) +

      section('tax', 'Tax', '',
        check('taxEnabled', 'Apply tax on bills') +
        text('taxRate', 'Tax rate (%)', { num: true }) +
        text('taxLabel', 'Tax name') +
        select('taxInclusive', 'Item rates are', [['true', 'Inclusive of tax'], ['false', 'Exclusive of tax (tax added to the bill)']])) +

      section('payments', 'UPI payments', 'A QR code with the bill amount is shown when UPI is selected.',
        text('upiId', 'UPI ID', { ph: 'e.g. shopname@okaxis' }) +
        text('upiName', 'Payee name') +
        check('showUpiOnReceipt', 'Print the QR code on UPI and credit bills') +
        '<div class="span-2" id="s-qr"></div>') +

      section('printing', 'Printing', '',
        select('paperWidth', 'Paper size', [['58', '58 mm thermal'], ['80', '80 mm thermal'], ['a4', 'A4']]) +
        '<label class="field"><span>Language on bills and KOT</span>' + langSelect('data-k="billLang"', s.billLang || 'en') + '</label>' +
        '<div class="field"><span>&nbsp;</span><div class="btn-row"><button class="btn" id="s-test">' + Icons.svg('print') + 'Print test bill</button>' +
          '<button class="btn" id="s-test-kot">' + Icons.svg('print') + 'Print test KOT</button></div></div>' +
        (desk ? '<label class="field"><span>Receipt printer</span><select class="input" data-k="printerName" id="s-printer"><option value="">System default printer</option></select>' +
            '<small class="field-warn" id="s-printer-hint" hidden></small></label>' +
          check('directPrint', 'Print straight to the printer, without the print dialog', 'recommended') : '') +
        check('printKot', 'Print a KOT (kitchen order ticket) when a bill is saved', 'item names and quantities, no prices') +
        select('kotCopies', 'KOT copies for each bill', [[1, '1 KOT'], [2, '2 KOTs (customer and kitchen)'], [3, '3 KOTs']], 'Every KOT and the bill show the same token / bill number.') +
        (window.Combo && (Combo.partner || Combo.mainTab) ? check('kotShopNames', 'Print the shop names on the KOT', 'when off, the KOT of a combined bill shows only the items') : '') +
        check('printTokenBig', 'Print the bill number in large type') +
        (desk ? '' : webDirectPrint())) +

      section('security', 'Owner PIN', 'With a PIN set, Products, Expenses, Reports, Settings and bill cancellation need the PIN. Billing and Orders stay open.',
        '<div class="span-2 btn-row">' + (App.hasPin()
          ? '<button class="btn" id="s-pin">Change PIN</button><button class="btn btn-danger-ghost" id="s-pin-off">Remove PIN</button>'
          : '<button class="btn btn-primary" id="s-pin">Set PIN</button>') + '</div>' +
        (App.hasPin() ? '<label class="check span-2"><input type="checkbox" id="s-open-lock" ' + (App.openLockOn() ? 'checked' : '') + '> <span>Ask for the PIN when Yumtrix opens<small class="muted"> (one PIN for every shop on this device, asked once until Yumtrix is closed)</small></span></label>' : '')) +

      section('appearance', 'Appearance', '',
        '<div class="field span-2" role="radiogroup" aria-labelledby="s-case-t"><span id="s-case-t">Item names</span><div class="case-opts">' +
          [['', 'As typed', 'sev Khamani'], ['camel', 'Camel Case', 'Sev Khamani'], ['upper', 'ALL CAPITAL', 'SEV KHAMANI'], ['first', 'First letter capital', 'Sev khamani']].map(function (x) {
            return '<label class="case-opt"><input type="radio" name="itemCase" data-k="itemCase" value="' + x[0] + '"' + ((App.settings.itemCase || '') === x[0] ? ' checked' : '') + '><span class="case-card"><b>' + x[1] + '</b><span class="notranslate">' + x[2] + '</span></span></label>';
          }).join('') + '</div><small class="muted">How item names are shown on the billing screen, bills, KOT and reports. For names typed in English.</small></div>' +
        '<label class="field"><span class="notranslate">Language / भाषा / ભાષા</span>' + langSelect('id="s-lang"', I18N.lang()) +
          '<small class="muted">Screen language on this computer or tablet. Item names are not translated.</small></label>' +
        select('theme', 'Theme', [['auto', 'Follow Windows setting'], ['light', 'Light'], ['dark', 'Dark']])) +

      section('data', 'Backup and data', '', '<div class="span-2" id="s-data"></div>') +

      '</div></div>';

    $('#s-tabs', el).addEventListener('click', function (e) {
      var b = e.target.closest('[data-tab]');
      if (!b) return;
      ui.tab = b.dataset.tab;
      el.querySelectorAll('.settings-tab').forEach(function (t) { t.classList.toggle('on', t.dataset.tab === ui.tab); });
      el.querySelectorAll('.settings-panel').forEach(function (pn) { pn.hidden = pn.dataset.panel !== ui.tab; });
    });
    if (desk) fillPrinters(); else bindWebPrint(el);
    if (window.Licence) Licence.renderSettings($('#s-lic', el));
    if (window.Combo) Combo.renderSettings($('#s-combo', el));
    el.addEventListener('change', onChange);
    $('#s-test', el).addEventListener('click', testPrint);
    $('#s-test-kot', el).addEventListener('click', function () { Receipt.printKot(demoBill(), { copy: 'Test print' }); });
    $('#s-pin', el).addEventListener('click', setPin);
    var ol = $('#s-open-lock', el);
    if (ol) ol.addEventListener('change', function () {
      App.setOpenLock(ol.checked);
      App.toast(ol.checked ? 'The PIN is now asked when Yumtrix opens.' : 'Yumtrix now opens without a PIN.', 'ok');
    });
    var off = $('#s-pin-off', el);
    if (off) off.addEventListener('click', function () {
      App.confirm('Remove the owner PIN? Everyone will be able to open all screens.', { ok: 'Remove PIN', danger: true }).then(function (ok) {
        if (ok) App.clearPin().then(function () { App.toast('PIN removed'); App.refresh(); });
      });
    });
    drawQr();
    drawData();
  }

  /** Website on Windows: a launcher that opens the billing in Chrome or Edge with silent printing. */
  function browserName() { return /Edg\//.test(navigator.userAgent) ? 'Microsoft Edge' : 'Google Chrome'; }
  function webDirectPrint() {
    var win = /Windows/i.test(navigator.userAgent);
    var b = browserName();
    return '<div class="span-2 direct-web">' +
      '<h3>Print without the print window</h3>' +
      (win
        ? '<p class="muted small">Normally ' + b + ' shows its print window for every bill. Open the billing with the direct-print launcher and the KOTs and the bill go straight to the printer when you press Save or Save and print.</p>' +
          '<ol class="steps small">' +
            '<li>In Windows Settings &gt; Printers, set the 80 mm receipt printer as the <b>default printer</b>.</li>' +
            '<li>Print one test bill from the print window and choose the receipt printer. ' + b + ' remembers it. The bill already has the right margins for 58 mm and 80 mm rolls.</li>' +
            '<li>Download the launcher and open it (if ' + b + ' asks, choose Keep). It closes ' + b + ' once, puts a <b>Billing - direct print</b> icon on the desktop and opens the billing.</li>' +
            '<li>From now on, open the billing from that desktop icon. Your bills and items stay as they are.</li>' +
          '</ol>' +
          '<div class="btn-row"><button class="btn btn-primary" id="s-web-launcher">' + Icons.svg('download') + 'Download direct-print launcher</button>' +
            '<button class="btn" id="s-web-manual">Make the icon myself</button></div>'
        : '<p class="muted small">A web browser shows its print window for every bill. Select the receipt printer in it once; the browser remembers it. To print without the print window, use the billing on a Windows computer with the direct-print launcher, or the Windows desktop app.</p>') +
      '</div>';
  }

  function appUrl() { return location.origin + location.pathname.replace(/index\.html$/, ''); }

  function launcherBat() {
    var edge = /Edg\//.test(navigator.userAgent);
    var exe = edge ? 'msedge.exe' : 'chrome.exe', name = browserName();
    var paths = edge
      ? ['%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe', '%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe', '%LocalAppData%\\Microsoft\\Edge\\Application\\msedge.exe']
      : ['%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe', '%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe', '%LocalAppData%\\Google\\Chrome\\Application\\chrome.exe'];
    var url = appUrl().replace(/[%"&|<>^]/g, '');
    return [
      '@echo off',
      'setlocal',
      'title Billing - direct print',
      'set "URL=' + url + '"',
      'set "EXE="',
      'for %%P in (' + paths.map(function (x) { return '"' + x + '"'; }).join(' ') + ') do if not defined EXE if exist %%P set "EXE=%%~P"',
      'if not defined EXE goto notfound',
      'tasklist /fi "imagename eq ' + exe + '" 2>nul | find /i "' + exe + '" >nul',
      'if errorlevel 1 goto start',
      'echo.',
      'echo ' + name + ' is open. It must close once so that bills print without the print window.',
      'echo Finish any work in ' + name + ', then press a key here to close it.',
      'pause >nul',
      'taskkill /im ' + exe + ' /f >nul 2>&1',
      'timeout /t 2 /nobreak >nul',
      ':start',
      'powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath(\'Desktop\')+\'\\Billing - direct print.lnk\'); $s.TargetPath=$env:EXE; $s.Arguments=\'--kiosk-printing --app=\'+$env:URL; $s.IconLocation=$env:EXE+\',0\'; $s.Save()"',
      'start "" "%EXE%" --kiosk-printing --app="%URL%"',
      'exit /b 0',
      ':notfound',
      'echo ' + name + ' was not found on this computer. Install it, or open the billing in it once, then run this file again.',
      'pause',
      ''
    ].join('\r\n');
  }

  function bindWebPrint(el) {
    var dl = $('#s-web-launcher', el);
    if (dl) dl.addEventListener('click', function () {
      App.downloadFile('Billing direct print.bat', launcherBat(), 'application/octet-stream');
      App.toast('Launcher downloaded. Open it from the Downloads folder.');
    });
    var man = $('#s-web-manual', el);
    if (man) man.addEventListener('click', function () {
      var edge = /Edg\//.test(navigator.userAgent);
      var exe = edge ? '"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"' : '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"';
      var target = exe + ' --kiosk-printing --app=' + appUrl();
      App.modal({
        title: 'Make the direct-print icon',
        body: '<ol class="steps small">' +
          '<li>Right-click the desktop, choose New &gt; Shortcut.</li>' +
          '<li>Paste this as the location, then name it Billing - direct print:<textarea class="input mono" rows="3" readonly id="s-web-target"></textarea></li>' +
          '<li>Close every ' + browserName() + ' window (also in the taskbar corner), then open the billing from the new icon.</li>' +
          '</ol><p class="muted small">If ' + browserName() + ' is installed in another folder, change the path in quotes.</p>',
        footer: '<button class="btn" data-close>Close</button><button class="btn btn-primary" id="s-web-copy">Copy</button>',
        onOpen: function (m) {
          var t = m.querySelector('#s-web-target');
          t.value = target;
          m.querySelector('#s-web-copy').addEventListener('click', function () {
            if (navigator.clipboard) navigator.clipboard.writeText(t.value).then(function () { App.toast('Copied'); }, function () { t.select(); });
            else { t.select(); document.execCommand('copy'); App.toast('Copied'); }
          });
        }
      });
    });
  }

  function section(id, title, intro, inner) {
    return '<section class="card settings-panel" data-panel="' + id + '" ' + (id === ui.tab ? '' : 'hidden') + '><h2>' + title + '</h2>' +
      (intro ? '<p class="muted panel-intro">' + intro + '</p>' : '') + '<div class="form-grid">' + inner + '</div></section>';
  }

  var printers = [];
  var SAVES_FILE = /pdf|xps|onenote|fax|document writer/i;

  function fillPrinters() {
    window.desktopApp.getPrinters().then(function (list) {
      printers = list || [];
      var sel = $('#s-printer', root);
      if (!sel) return;
      sel.innerHTML = '<option value="">System default printer</option>' + printers.map(function (p) {
        return '<option value="' + esc(p.name) + '">' + esc(p.displayName || p.name) + (p.isDefault ? ' (default)' : '') + '</option>';
      }).join('');
      sel.value = App.settings.printerName || '';
      printerHint();
    }).catch(function () { /* printer list is optional */ });
  }

  /** Warn when bills would go to "Microsoft Print to PDF" or a missing printer. */
  function printerHint() {
    var hint = $('#s-printer-hint', root);
    if (!hint) return;
    var msg = '';
    var name = App.settings.printerName || '';
    var def = printers.find(function (p) { return p.isDefault; });
    if (!printers.length) msg = 'No printer found on this computer. Connect the receipt printer and install its driver.';
    else if (name && !printers.some(function (p) { return p.name === name; })) msg = 'This printer is not connected.';
    else if (!name && (!def || SAVES_FILE.test(def.name))) msg = 'The system default printer ' + (def ? '(' + (def.displayName || def.name) + ') saves a file' : 'is not set') + '. Select the receipt printer here.';
    else if (name && SAVES_FILE.test(name)) msg = 'This printer saves a file and asks for a file name for every bill.';
    hint.textContent = msg;
    hint.hidden = !msg;
  }

  function onChange(e) {
    var t = e.target, k = t.dataset && t.dataset.k;
    if (t.id === 's-lang') { I18N.set(t.value); return; }
    if (!k) return;
    var v;
    if (t.dataset.bool) v = t.checked;
    else if (t.dataset.num) v = App.num(t.value);
    else v = t.value;
    if (k === 'taxInclusive') v = v === 'true';
    if (k === 'rounding') v = Number(v);
    if (k === 'kotCopies') v = Number(v);
    if (k === 'currency' && !String(v).trim()) v = '₹';
    if (k === 'shopName' && !String(v).trim()) v = 'My Shop';
    var patch = {}; patch[k] = typeof v === 'string' ? v.trim() : v;
    App.saveSettings(patch).then(function () {
      var sv = $('#s-saved', root);
      if (sv) { sv.hidden = false; clearTimeout(sv._t); sv._t = setTimeout(function () { sv.hidden = true; }, 1500); }
      if (k === 'upiId' || k === 'upiName') drawQr();
      if (k === 'printerName') printerHint();
    });
  }

  function drawQr() {
    var box = $('#s-qr', root);
    if (!box) return;
    if (!App.settings.upiId) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="qr-preview"><div class="qr-box sm">' + Receipt.qrSvg(Receipt.upiLink(1, 'Test')) + '</div><p class="muted small">Test QR for ' + esc(App.money(1)) + '. Scan it with a UPI app to check that the payee name and UPI ID are correct. There is no need to complete the payment.</p></div>';
  }

  function setPin() {
    App.prompt('New PIN (4 to 8 digits)', { title: 'Owner PIN', type: 'password', inputmode: 'numeric', ok: 'Next' }).then(function (p1) {
      if (p1 === null) return;
      if (!/^\d{4,8}$/.test(p1)) { App.toast('PIN must be 4 to 8 digits', 'warn'); return; }
      App.prompt('Enter the PIN again', { title: 'Confirm PIN', type: 'password', inputmode: 'numeric', ok: 'Save PIN' }).then(function (p2) {
        if (p2 === null) return;
        if (p1 !== p2) { App.toast('The PINs do not match.', 'warn'); return; }
        App.unlocked = true;
        App.setPin(p1).then(function () { App.toast('PIN saved. Use "Lock owner screens" at the bottom of the menu to lock.', 'ok'); App.refresh(); });
      });
    });
  }

  function demoBill() {
    return {
      billNo: 0, createdAt: Date.now(), orderType: 'Takeaway', status: 'paid', payment: 'cash', cashReceived: 500, change: 296,
      items: [
        { name: 'Khaman', type: 'weight', per: 1000, price: 240, qty: 250, amount: 60 },
        { name: 'Fafda', type: 'weight', per: 1000, price: 400, qty: 300, amount: 120, packs: 3 },
        { name: 'Samosa', type: 'count', per: 1, unit: 'piece', price: 12, qty: 2, amount: 24, note: 'Extra chutney' }
      ],
      subtotal: 204, discount: 0, tax: 0, roundOff: 0, total: 204
    };
  }
  function testPrint() { Receipt.print(demoBill(), { copy: 'Test print' }); }

  // ------------------------------------------------------------------ backup / restore
  function drawData() {
    var box = $('#s-data', root);
    Promise.all([DB.getAll('orders'), DB.getAll('expenses')]).then(function (r) {
      var last = App.settings.lastBackupAt;
      var days = last ? Math.floor((Date.now() - last) / 864e5) : null;
      box.innerHTML =
        '<p>' + (window.desktopApp ? 'All data is stored on this computer.' : 'All data is stored in this browser on this computer.') + ' Create a backup at least once a week and keep a copy on a pen drive or cloud storage.</p>' +
        (window.Sync && Sync.enabled() ? '<p class="muted small">A cloud copy is also kept automatically (see Licence). On a new device, use Restore from cloud.</p>' : '') +
        '<div class="kpis small-kpis">' +
          '<div class="kpi"><span>Products</span><b>' + App.products.length + '</b></div>' +
          '<div class="kpi"><span>Bills</span><b>' + r[0].length + '</b></div>' +
          '<div class="kpi"><span>Expenses</span><b>' + r[1].length + '</b></div>' +
          '<div class="kpi ' + (days === null || days > 7 ? 'warn' : 'good') + '"><span>Last backup</span><b>' + (last ? (days === 0 ? 'Today' : days + ' day' + (days === 1 ? '' : 's') + ' ago') : 'Never') + '</b></div>' +
        '</div>' +
        '<div class="btn-row">' +
          '<button class="btn btn-primary" id="s-backup">' + Icons.svg('download') + 'Create backup</button>' +
          '<label class="btn">' + Icons.svg('upload') + 'Restore backup<input type="file" id="s-restore" accept=".json,application/json" hidden></label>' +
          (window.Sync && Sync.enabled() ? '<button class="btn" id="s-cloud">' + Icons.svg('download') + 'Restore from cloud</button>' : '') +
          (App.shopMenu() ? '<button class="btn" id="s-shopmenu">Load shop menu (' + App.shopMenu().count + ' items)</button>' : '') +
          '<button class="btn" id="s-sample">Add sample menu</button>' +
          '<button class="btn btn-danger-ghost" id="s-wipe-bills">Delete all bills</button>' +
        '</div>' +
        '<p class="muted small">Storage: ' + esc(DB.kind() === 'indexeddb' ? 'IndexedDB' : 'localStorage (limited)') + '</p>' +
        (window.Copy ? Copy.html() : '') +
        '<div class="setup-del"><h2>Delete the setup</h2>' +
          '<p class="muted small">Removes all shops, bills, items and settings from this device only. Use it when you stop using Yumtrix on this device. The cloud copy and your other devices stay as they are.</p>' +
          '<button class="btn btn-danger-ghost" id="s-setup-del">Delete the setup</button></div>';
      if (window.Copy) Copy.draw($('#s-copy', box));
      $('#s-backup', box).addEventListener('click', backup);
      $('#s-restore', box).addEventListener('change', restore);
      if ($('#s-cloud', box)) $('#s-cloud', box).addEventListener('click', Sync.askRestore);
      if ($('#s-shopmenu', box)) $('#s-shopmenu', box).addEventListener('click', function () { App.askLoadShopMenu().then(function (ok) { if (ok) drawData(); }); });
      $('#s-sample', box).addEventListener('click', function () { App.loadSample().then(function () { App.toast('Sample menu added', 'ok'); drawData(); }); });
      $('#s-setup-del', box).addEventListener('click', deleteSetup);
      $('#s-wipe-bills', box).addEventListener('click', wipeBills);
    });
  }

  function backup() {
    Promise.all(DB.STORES.map(function (s) { return DB.getAll(s); })).then(function (res) {
      var dump = { app: 'fastfood-pos', version: 1, exportedAt: new Date().toISOString(), data: {} };
      DB.STORES.forEach(function (s, i) { dump.data[s] = res[i]; });
      App.downloadFile('fastfood-backup-' + App.dateKey() + '.json', JSON.stringify(dump), 'application/json');
      return App.saveSettings({ lastBackupAt: Date.now() });
    }).then(function () { App.toast('Backup created', 'ok'); drawData(); });
  }

  function restore(e) {
    var file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var dump;
      try { dump = JSON.parse(reader.result); } catch (err) { App.toast('The selected file is not a backup file.', 'warn'); return; }
      if (!dump || dump.app !== 'fastfood-pos' || !dump.data) { App.toast('The selected file is not a Yumtrix backup.', 'warn'); return; }
      var d = BackupCheck.clean(dump.data, App.DEFAULT_SETTINGS);
      var when = new Date(dump.exportedAt);
      App.confirm('Replace all current data with the backup from ' + (isNaN(when) ? 'this file' : when.toLocaleString()) +
        '? (' + d.products.length + ' products, ' + d.orders.length + ' bills, ' + d.expenses.length + ' expenses' +
        (d.skipped ? '; ' + d.skipped + ' damaged records will be skipped' : '') + ')', { ok: 'Restore', danger: true, title: 'Restore backup' }).then(function (ok) {
        if (!ok) return;
        // The licence of this device is kept. A device without one takes only the code from the
        // backup and must confirm it online, so a backup cannot carry an "already verified" state.
        DB.getKV('licence', null).then(function (lic) {
          lic = lic || {};
          if (!lic.code && d.licenceCode) lic = { deviceId: lic.deviceId, code: d.licenceCode };
          var chain = Promise.resolve();
          DB.STORES.forEach(function (s) {
            var rows = s === 'kv' ? d.kv : d[s];
            chain = chain.then(function () { return DB.clear(s); }).then(function () { return rows.length ? DB.putMany(s, rows) : null; });
          });
          return chain.then(function () { return Promise.all([DB.setKV('licence', lic), DB.setKV('setupDone', true)]); });
        }).then(function () { App.toast('Backup restored', 'ok'); setTimeout(function () { location.reload(); }, 600); })
          .catch(function (err) { App.toast('Restore failed: ' + (err && err.message), 'warn'); });
      });
    };
    reader.readAsText(file);
  }

  /**
   * Empties this device: every shop, its bills, items, settings, licence and PIN. Only after each
   * shop's bills are found in the cloud copy, and DELETE is typed. The cloud copy is not touched.
   */
  function deleteSetup() {
    var shops = DB.shops.list(), found = null, busy = false;
    App.modal({
      title: 'Delete the setup',
      size: 'sm',
      body: '<p>These shops will be removed from this device:</p>' +
        '<table class="kv-table setup-shops">' + shops.map(function (x, i) {
          var name = x.current ? (App.settings.shopName || x.name) : x.name;
          return '<tr><th' + (name ? ' class="notranslate"' : '') + '>' + esc(name || 'New shop (not set up yet)') + '</th><td data-shop="' + i + '"></td></tr>';
        }).join('') + '</table><div data-more></div>',
      footer: '<button class="btn" data-close>Cancel</button><button class="btn" data-again hidden></button><button class="btn btn-danger" data-del disabled>Delete the setup</button>',
      onOpen: function (el, h) {
        var more = $('[data-more]', el), del = $('[data-del]', el), again = $('[data-again]', el);

        function label(r) {
          if (r.state === 'empty') return ['good', 'No bills on this device'];
          if (r.state === 'saved') return ['good', 'Saved in the cloud'];
          if (r.others) return ['bad', (r.bills + r.others) + ' entries not in the cloud yet'];
          if (r.bills) return ['bad', r.bills + (r.bills === 1 ? ' bill' : ' bills') + ' not in the cloud yet'];
          return ['bad', 'Could not check the cloud'];
        }
        function look(resend) {
          found = null; del.disabled = true; again.hidden = true;
          more.innerHTML = '<p class="muted small">Saving to the cloud and checking. Please wait.</p>';
          App.$$('[data-shop]', el).forEach(function (td) { td.innerHTML = '<span class="muted small">Checking...</span>'; });
          // one shop after the other
          return shops.reduce(function (chain, x, i) {
            return chain.then(function (list) {
              return Sync.checkSaved(x, resend).then(function (r) {
                var l = label(r);
                $('[data-shop="' + i + '"]', el).innerHTML = '<span class="badge ' + l[0] + '">' + esc(l[1]) + '</span>';
                return list.concat(r);
              });
            });
          }, Promise.resolve([])).then(function (list) { if (!h.closed) draw(list); });
        }
        function draw(list) {
          var bad = list.filter(function (r) { return !r.ok; });
          var held = list.reduce(function (a, r) { return a + r.held; }, 0);
          if (bad.length) {
            var is = function (s) { return bad.some(function (r) { return r.state === s; }); };
            more.innerHTML = '<p class="field-error">' + (is('licence') ? 'The licence of a shop is not active, so its bills cannot be sent. Ask your software provider.'
              : is('off') ? 'The cloud copy is off for a shop. Ask your software provider to turn it on, or create a backup and use Delete all bills in that shop first.'
              : is('missing') ? 'Some bills are not in the cloud copy. Press Send to the cloud. If you do not need them, use Delete all bills in that shop first.'
              : 'Connect to the internet and try again. Nothing is deleted until every bill is saved in the cloud.') + '</p>';
            again.textContent = is('missing') ? 'Send to the cloud' : 'Try again';
            again.hidden = false;
            again.onclick = function () { look(is('missing')); };
            return;
          }
          found = list;
          more.innerHTML = (held ? '<p class="field-error">' + (held === 1 ? '1 held bill is' : held + ' held bills are') + ' not kept in the cloud and will be lost.</p>' : '') +
            '<p class="muted small">To use Yumtrix here again, you will need the licence code of each shop.</p>' +
            '<form><label class="field"><span>Type DELETE to confirm</span><input class="input" autocomplete="off" autocapitalize="characters" spellcheck="false"></label></form>';
          var input = $('input', more);
          input.addEventListener('input', function () { del.disabled = !typed(); });
          $('form', more).addEventListener('submit', function (e) { e.preventDefault(); if (typed()) remove(); });
          input.focus();
        }
        function typed() { var i = $('input', more); return !!i && i.value.trim().toUpperCase() === 'DELETE'; }
        function remove() {
          if (busy || !found) return;
          busy = true; del.disabled = true;
          var list = found;
          // a bill made meanwhile, e.g. in another tab: check again first
          Promise.all(shops.map(function (x, i) { return Sync.sameAs(x, list[i].sig); })).then(function (same) {
            if (same.indexOf(false) >= 0) { busy = false; App.toast('Something changed in the meantime. Checking again.', 'warn'); return look(false); }
            Sync.stopped = true; // an emptied shop must never be sent over its cloud copy
            return DB.shops.removeAll().then(function () { DB.shops.leaving = true; location.hash = ''; location.reload(); }, function (e) { Sync.stopped = false; throw e; });
          }).catch(function (e) {
            busy = false; del.disabled = !typed();
            App.toast('Could not delete: ' + ((e && e.message) || e), 'warn');
          });
        }
        del.addEventListener('click', remove);
        look(false);
      }
    });
  }

  /** Bills and expenses only (e.g. test bills before a shop starts); items and settings stay. */
  function wipeBills() {
    App.prompt('All bills, held bills, advance orders and expenses of this shop on this ' + (window.desktopApp ? 'computer' : 'device') + ' will be deleted. Items and settings stay, and bill numbers start again from 1. Type DELETE to confirm.', { title: 'Delete all bills', placeholder: 'DELETE', ok: 'Delete all bills' }).then(function (v) {
      if (v === null) return;
      if (v.trim().toUpperCase() !== 'DELETE') { App.toast('Nothing was deleted'); return; }
      Promise.all([DB.clear('orders'), DB.clear('expenses'), DB.setKV('counter', { day: '', n: 0, total: 0 }),
        DB.setKV('cart', null), DB.setKV('held', []), DB.setKV('advance', []), DB.setKV('lastOrderId', ''), DB.setKV('lastComboBill', null)]).then(function () {
        App.toast('All bills deleted', 'ok');
        setTimeout(function () { location.hash = '#billing'; location.reload(); }, 500);
      });
    });
  }

  App.pages.settings = { render: render, leave: function () { root = null; } };
})();
