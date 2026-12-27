/*
 * Receipts and printing. Works with 58 mm / 80 mm thermal printers and normal A4 printers.
 */
(function () {
  'use strict';
  var esc = function (s) { return App.esc(s); };

  function upiLink(amount, note) {
    var s = App.settings;
    if (!s.upiId) return '';
    var params = ['pa=' + encodeURIComponent(s.upiId.trim()).replace(/%40/g, '@')];
    params.push('pn=' + encodeURIComponent((s.upiName || s.shopName || '').trim()));
    if (amount > 0) params.push('am=' + Pricing.round2(amount).toFixed(2));
    params.push('cu=INR');
    if (note) params.push('tn=' + encodeURIComponent(note));
    return 'upi://pay?' + params.join('&');
  }

  function qrSvg(text) {
    if (!text || typeof qrcode !== 'function') return '';
    try {
      qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
      var qr = qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    } catch (e) { return ''; }
  }

  /** Text the shop typed: printed as it is, in any bill language. */
  function u(s) { return '<span class="notranslate">' + s + '</span>'; }

  function line(label, value, cls) {
    return '<div class="r-row ' + (cls || '') + '"><span>' + label + '</span><span>' + value + '</span></div>';
  }

  /**
   * A part of a combined bill (combo.js) prints the whole bill, as the customer got it,
   * with the part's current status and payment.
   */
  function whole(o) {
    if (!o || !o.combo || !o.combo.full) return o;
    return Object.assign({}, o.combo.full, { status: o.status, payment: o.payment, paidAt: o.paidAt, cancelledAt: o.cancelledAt });
  }
  /** Shop name, address and bill number prefix: of the combined bill, or of this shop. */
  function headOf(o) { return o.head || App.settings; }

  /** Receipt HTML for an order. */
  function receiptRaw(o, opts) {
    opts = opts || {};
    o = whole(o);
    var s = App.settings, hd = headOf(o);
    var pre = hd.billPrefix || '';
    var m = function (n) { return esc(App.money(n)); };
    var h = '<div class="receipt w-' + esc(s.paperWidth) + '">';
    h += '<div class="r-center">';
    h += '<div class="r-shop notranslate">' + esc(hd.shopName) + '</div>';
    if (hd.tagline) h += '<div class="r-small notranslate">' + esc(hd.tagline) + '</div>';
    if (hd.address) h += '<div class="r-small notranslate">' + esc(hd.address).replace(/\n/g, '<br>') + '</div>';
    if (hd.phone) h += '<div class="r-small">Ph: ' + u(esc(hd.phone)) + '</div>';
    if (hd.gstin) h += '<div class="r-small">GSTIN: ' + u(esc(hd.gstin)) + '</div>';
    h += '</div>';

    if (o.status === 'cancelled') h += '<div class="r-center r-cancel">*** CANCELLED ***</div>';
    if (opts.copy) h += '<div class="r-center r-small">(' + esc(opts.copy) + ')</div>';

    if (s.printTokenBig) {
      h += '<div class="r-token"><span>TOKEN / BILL NO.</span><b>' + u(esc(pre + o.billNo)) + '</b></div>';
    }
    h += '<div class="r-hr"></div>';
    h += line('Bill No: ' + u(esc(pre) + esc(o.billNo)), esc(o.orderType || ''));
    h += line(esc(App.fmtDate(o.createdAt)), esc(App.fmtTime(o.createdAt)));
    if (o.customerName || o.customerPhone) h += line('Customer', u(esc([o.customerName, o.customerPhone].filter(Boolean).join(' · '))));
    h += '<div class="r-hr"></div>';

    h += '<table class="r-items"><thead><tr><th class="l">Item</th><th>Qty</th><th>Amt</th></tr></thead><tbody>';
    o.items.forEach(function (it) {
      h += '<tr><td class="l">' + u(esc(App.nameCase(it.name))) +
        '<div class="r-small">@ ' + esc(App.money(it.price, { auto: true })) + '/' + esc(Pricing.perLabel(it)) + '</div></td>' +
        '<td>' + esc(Pricing.lineQty(it)) + '</td>' +
        '<td>' + m(it.amount) + '</td></tr>';
      if (it.note) h += '<tr><td class="l r-small notranslate" colspan="3">(' + esc(it.note) + ')</td></tr>';
    });
    h += '</tbody></table>';
    h += '<div class="r-hr"></div>';

    h += line('Subtotal', m(o.subtotal));
    if (o.discount > 0) h += line('Discount' + (o.discountType === 'percent' ? ' (' + Pricing.trimNum(o.discountValue, 2) + '%)' : ''), '-' + m(o.discount));
    if (o.tax > 0) {
      if (o.taxInclusive) h += line(u(esc(o.taxLabel || 'Tax')) + ' ' + Pricing.trimNum(o.taxRate, 2) + '% (incl.)', m(o.tax), 'r-small');
      else h += line(u(esc(o.taxLabel || 'Tax')) + ' ' + Pricing.trimNum(o.taxRate, 2) + '%', m(o.tax));
    }
    if (o.roundOff) h += line('Round off', (o.roundOff > 0 ? '+' : '-') + esc(App.money(Math.abs(o.roundOff))));
    h += '<div class="r-hr"></div>';
    h += line('TOTAL', m(o.total), 'r-total');
    h += '<div class="r-hr"></div>';

    var pm = (o.payment || 'cash').toUpperCase();
    if (o.status === 'due') pm = 'CREDIT (DUE)';
    var adv = o.advance || 0, bal = Pricing.round2(o.total - adv);
    if (adv > 0) {
      h += line('Advance paid', '-' + m(adv));
      h += line(o.status === 'due' ? 'Balance due' : 'Balance paid', m(bal), 'r-bold');
    }
    if (!adv || bal > 0) h += line('Paid by', esc(pm));
    if (o.payment === 'cash' && o.cashReceived > 0) {
      h += line('Cash received', m(o.cashReceived));
      h += line('Change', m(o.change || 0));
    }
    if (o.note) h += '<div class="r-small">Note: ' + u(esc(o.note)) + '</div>';

    if (s.upiId && s.showUpiOnReceipt && (o.payment === 'upi' || o.status === 'due') && o.status !== 'cancelled' && bal > 0) {
      var svg = qrSvg(upiLink(bal, 'Bill ' + o.billNo));
      if (svg) h += '<div class="r-qr">' + svg + '<div class="r-small">Scan to pay ' + m(bal) + ' · ' + u(esc(s.upiId)) + '</div></div>';
    }

    if (hd.footer) h += '<div class="r-center r-foot notranslate">' + esc(hd.footer) + '</div>';
    h += '</div>';
    return h;
  }

  function deliverBox(at) {
    return '<div class="r-token r-deliver"><span>ADVANCE ORDER, DELIVER ON</span><b>' + u(esc(App.fmtDate(at)) + '<br>' + esc(App.fmtTime(at))) + '</b></div>';
  }

  /** Slip for the customer of an advance order: what was ordered, for when, and what is still to pay. */
  function advanceRaw(e) {
    var s = App.settings, shop = e.shopName || s.shopName;
    var m = function (n) { return esc(App.money(n)); };
    if (window.Combo && Combo.active() && shop.indexOf(' & ') > 0) shop = Combo.header();
    var h = '<div class="receipt w-' + esc(s.paperWidth) + '"><div class="r-center"><div class="r-shop notranslate">' + esc(shop) + '</div>';
    if (s.address) h += '<div class="r-small notranslate">' + esc(s.address).replace(/\n/g, '<br>') + '</div>';
    if (s.phone) h += '<div class="r-small">Ph: ' + u(esc(s.phone)) + '</div>';
    h += '</div>' + deliverBox(e.dueAt);
    h += line('Customer', u(esc([e.customerName, e.customerPhone].filter(Boolean).join(' · '))));
    h += line('Order taken', u(esc(App.fmtDateTime(e.createdAt)))) + '<div class="r-hr"></div>';
    h += '<table class="r-items"><thead><tr><th class="l">Item</th><th>Qty</th><th>Amt</th></tr></thead><tbody>' + e.items.map(function (it) {
      return '<tr><td class="l">' + u(esc(App.nameCase(it.name))) + '</td><td>' + esc(Pricing.lineQty(it)) + '</td><td>' + m(it.amount) + '</td></tr>' +
        (it.note ? '<tr><td class="l r-small notranslate" colspan="3">(' + esc(it.note) + ')</td></tr>' : '');
    }).join('') + '</tbody></table><div class="r-hr"></div>';
    h += line('TOTAL', m(e.total), 'r-total') + '<div class="r-hr"></div>';
    h += line('Advance paid', m(e.advance || 0)) + line('Balance at delivery', m(Pricing.round2(e.total - (e.advance || 0))), 'r-bold');
    if (e.note) h += '<div class="r-small">Note: ' + u(esc(e.note)) + '</div>';
    return h + '<div class="r-center r-small">This is not a bill.</div></div>';
  }

  /** Kitchen order ticket (KOT): what to make and how much. No prices. */
  function kotRaw(o, opts) {
    opts = opts || {};
    o = whole(o);
    var s = App.settings, pre = headOf(o).billPrefix || '';
    var h = '<div class="receipt kot w-' + esc(s.paperWidth) + '">';
    h += '<div class="r-center k-title">KOT</div>';
    if (o.status === 'cancelled') h += '<div class="r-center r-cancel">*** CANCELLED ***</div>';
    if (opts.copy) h += '<div class="r-center r-small">(' + esc(opts.copy) + ')</div>';
    // an advance order has no bill number yet: the time it must be ready
    h += o.deliverAt ? deliverBox(o.deliverAt) : '<div class="r-token"><span>TOKEN / BILL NO.</span><b>' + u(esc(pre + o.billNo)) + '</b></div>';
    h += line(esc(o.orderType || ''), esc(App.fmtDate(o.createdAt)) + ' ' + esc(App.fmtTime(o.createdAt)));
    if (o.customerName) h += line('Customer', u(esc(o.customerName)));
    h += '<div class="r-hr"></div>';
    h += '<table class="r-items k-items"><thead><tr><th class="l">Item</th><th>Qty</th></tr></thead><tbody>';
    // combined bill: the items of each shop under its name, for each shop's kitchen
    var groups = [], byShop = {};
    o.items.forEach(function (it) {
      var k = it.shopName || '';
      if (!byShop[k]) { byShop[k] = []; groups.push(k); }
      byShop[k].push(it);
    });
    var items = [];
    groups.forEach(function (k) { items = items.concat(byShop[k]); });
    var lastShop = null;
    items.forEach(function (it) {
      if (groups.length > 1 && s.kotShopNames !== false && it.shopName !== lastShop) {
        lastShop = it.shopName;
        h += '<tr><td class="l k-shop notranslate" colspan="2">' + esc(lastShop || '') + '</td></tr>';
      }
      h += '<tr><td class="l">' + u(esc(App.nameCase(it.name))) + (it.note ? '<div class="k-note notranslate">(' + esc(it.note) + ')</div>' : '') + '</td>' +
        '<td>' + esc(Pricing.lineQty(it)) + '</td></tr>';
    });
    h += '</tbody></table>';
    h += '<div class="r-hr"></div>';
    h += line('Items', String(o.items.length));
    if (o.note) h += '<div class="k-note">Note: ' + u(esc(o.note)) + '</div>';
    h += '</div>';
    return h;
  }

  /** Bills and KOTs in the language chosen for them in Settings (dates too). */
  function inBillLang(build) {
    return function (o, opts) {
      var l = App.settings.billLang || 'en';
      App.dateLang = l;
      try {
        var h = build(o, opts);
        return window.I18N ? I18N.html(h, l) : h;
      } finally { App.dateLang = null; }
    };
  }
  var receiptHtml = inBillLang(receiptRaw);
  var kotHtml = inBillLang(kotRaw);
  var advanceHtml = inBillLang(advanceRaw);

  function setPage(width) {
    var st = document.getElementById('print-page-style');
    if (!st) { st = document.createElement('style'); st.id = 'print-page-style'; document.head.appendChild(st); }
    st.textContent = width === 'a4'
      ? '@page { size: A4; margin: 12mm; }'
      : '@page { size: ' + width + 'mm auto; margin: 0; }';
  }

  function show(html, width) {
    var area = document.getElementById('print-area');
    area.innerHTML = html;
    area.dataset.width = width;
    setPage(width);
  }

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /** The desktop app prints straight to the printer unless the owner switched it off. */
  function direct() { return !!(window.desktopApp && App.settings.directPrint !== false); }

  function printProblem(r) {
    if (r.code === 'virtual') return 'Not printed: the default printer is "' + r.error + '", which saves a file. Select the receipt printer in Settings, Printing.';
    if (r.code === 'no-printer') return 'Not printed: no printer found. Connect the receipt printer and select it in Settings, Printing.';
    return 'Could not print: ' + (r.error || 'printer not available');
  }

  var queue = Promise.resolve();

  /**
   * Print one or more tickets (KOT, bill) one after the other.
   * Desktop app: each ticket is its own print job, sent straight to the printer, so the printer cuts
   * between them. Browser: it can only open its print dialog, so all tickets go in one dialog, one page each.
   */
  function printDocs(docs, width) {
    docs = docs.filter(Boolean);
    width = width || App.settings.paperWidth || '80';
    if (!docs.length) return Promise.resolve();
    var job = queue.then(function () {
      if (!direct()) {
        show(docs.join('<div class="page-break"></div>'), width);
        return wait(60).then(function () { window.print(); });
      }
      var problem = '';
      return docs.reduce(function (p, html) {
        return p.then(function () {
          if (problem) return;
          show(html, width);
          // let the layout settle before printing
          return wait(60).then(function () {
            return window.desktopApp.print({ deviceName: App.settings.printerName || '' });
          }).then(function (r) { if (r && !r.ok) problem = printProblem(r); });
        });
      }, Promise.resolve()).then(function () { if (problem) App.toast(problem, 'warn'); });
    }).catch(function (e) { App.toast('Could not print: ' + (e && e.message || e), 'warn'); });
    queue = job;
    return job;
  }

  function printHtml(html, width) { return printDocs([html], width); }
  function printOrder(o, opts) { return printDocs([receiptHtml(o, opts)]); }
  /** Print KOT button: the same number of copies as for a saved bill, all exactly the same. */
  function printKot(o, opts) { return printDocs(kotDocs(o, opts)); }

  /** KOTs printed for each saved bill (Settings > Printing), 2 by default: customer and kitchen. */
  function kotCopies() { return Math.max(1, Math.min(3, Math.round(Number(App.settings.kotCopies) || 2))); }

  function kotDocs(o, opts) {
    var docs = [], k = kotHtml(o, opts);
    for (var i = 0; i < kotCopies(); i++) docs.push(k);
    return docs;
  }

  /**
   * After a bill is saved (or an edited bill is saved again): the KOT copies, then the customer bill.
   * All show the same token / bill number.
   */
  function printSaved(o, what) {
    var opts = what.edited ? { copy: 'Edited' } : {};
    var docs = what.kot ? kotDocs(o, opts) : [];
    if (what.bill) docs.push(receiptHtml(o, opts));
    return printDocs(docs);
  }

  window.Receipt = {
    html: receiptHtml,
    kotHtml: kotHtml,
    print: printOrder,
    printKot: printKot,
    printSaved: printSaved,
    advanceHtml: advanceHtml,
    printAdvance: function (e) { return printDocs([advanceHtml(e)]); },
    printHtml: printHtml,
    upiLink: upiLink,
    qrSvg: qrSvg
  };
})();
