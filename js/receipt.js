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

  function line(label, value, cls) {
    return '<div class="r-row ' + (cls || '') + '"><span>' + label + '</span><span>' + value + '</span></div>';
  }

  /** Receipt HTML for an order. */
  function receiptHtml(o, opts) {
    opts = opts || {};
    var s = App.settings;
    var m = function (n) { return esc(App.money(n)); };
    var h = '<div class="receipt w-' + esc(s.paperWidth) + '">';
    h += '<div class="r-center">';
    h += '<div class="r-shop">' + esc(s.shopName) + '</div>';
    if (s.tagline) h += '<div class="r-small">' + esc(s.tagline) + '</div>';
    if (s.address) h += '<div class="r-small">' + esc(s.address).replace(/\n/g, '<br>') + '</div>';
    if (s.phone) h += '<div class="r-small">Ph: ' + esc(s.phone) + '</div>';
    if (s.gstin) h += '<div class="r-small">GSTIN: ' + esc(s.gstin) + '</div>';
    h += '</div>';

    if (o.status === 'cancelled') h += '<div class="r-center r-cancel">*** CANCELLED ***</div>';
    if (opts.copy) h += '<div class="r-center r-small">(' + esc(opts.copy) + ')</div>';

    if (s.printTokenBig) {
      h += '<div class="r-token"><span>BILL NO.</span><b>' + esc((s.billPrefix || '') + o.billNo) + '</b></div>';
    }
    h += '<div class="r-hr"></div>';
    h += line('Bill No: ' + esc(s.billPrefix || '') + esc(o.billNo), esc(o.orderType || ''));
    h += line(esc(App.fmtDate(o.createdAt)), esc(App.fmtTime(o.createdAt)));
    if (o.customerName || o.customerPhone) h += line('Customer', esc([o.customerName, o.customerPhone].filter(Boolean).join(' · ')));
    h += '<div class="r-hr"></div>';

    h += '<table class="r-items"><thead><tr><th class="l">Item</th><th>Qty</th><th>Amt</th></tr></thead><tbody>';
    o.items.forEach(function (it) {
      h += '<tr><td class="l">' + esc(it.name) +
        '<div class="r-small">@ ' + esc(App.money(it.price, { auto: true })) + '/' + esc(Pricing.perLabel(it)) + '</div></td>' +
        '<td>' + esc(Pricing.formatQty(it.type, it.qty, it.unit)) + '</td>' +
        '<td>' + m(it.amount) + '</td></tr>';
      if (it.note) h += '<tr><td class="l r-small" colspan="3">(' + esc(it.note) + ')</td></tr>';
    });
    h += '</tbody></table>';
    h += '<div class="r-hr"></div>';

    h += line('Subtotal', m(o.subtotal));
    if (o.discount > 0) h += line('Discount' + (o.discountType === 'percent' ? ' (' + Pricing.trimNum(o.discountValue, 2) + '%)' : ''), '-' + m(o.discount));
    if (o.tax > 0) {
      if (o.taxInclusive) h += line(esc(o.taxLabel || 'Tax') + ' ' + Pricing.trimNum(o.taxRate, 2) + '% (incl.)', m(o.tax), 'r-small');
      else h += line(esc(o.taxLabel || 'Tax') + ' ' + Pricing.trimNum(o.taxRate, 2) + '%', m(o.tax));
    }
    if (o.roundOff) h += line('Round off', (o.roundOff > 0 ? '+' : '-') + esc(App.money(Math.abs(o.roundOff))));
    h += '<div class="r-hr"></div>';
    h += line('TOTAL', m(o.total), 'r-total');
    h += '<div class="r-hr"></div>';

    var pm = (o.payment || 'cash').toUpperCase();
    if (o.status === 'due') pm = 'CREDIT (DUE)';
    h += line('Paid by', esc(pm));
    if (o.payment === 'cash' && o.cashReceived > 0) {
      h += line('Cash received', m(o.cashReceived));
      h += line('Change', m(o.change || 0));
    }
    if (o.note) h += '<div class="r-small">Note: ' + esc(o.note) + '</div>';

    if (s.upiId && s.showUpiOnReceipt && (o.payment === 'upi' || o.status === 'due') && o.status !== 'cancelled') {
      var svg = qrSvg(upiLink(o.total, 'Bill ' + o.billNo));
      if (svg) h += '<div class="r-qr">' + svg + '<div class="r-small">Scan to pay ' + m(o.total) + ' · ' + esc(s.upiId) + '</div></div>';
    }

    if (s.footer) h += '<div class="r-center r-foot">' + esc(s.footer) + '</div>';
    h += '</div>';
    return h;
  }

  function setPage(width) {
    var st = document.getElementById('print-page-style');
    if (!st) { st = document.createElement('style'); st.id = 'print-page-style'; document.head.appendChild(st); }
    st.textContent = width === 'a4'
      ? '@page { size: A4; margin: 12mm; }'
      : '@page { size: ' + width + 'mm auto; margin: 2mm; }';
  }

  /** Print any HTML through the hidden print area. */
  function printHtml(html, width) {
    var area = document.getElementById('print-area');
    area.innerHTML = html;
    area.dataset.width = width;
    setPage(width);
    // Let the layout settle before printing.
    setTimeout(function () {
      if (window.desktopApp && App.settings.silentPrint) {
        window.desktopApp.print({ deviceName: App.settings.printerName || '' }).then(function (r) {
          if (r && !r.ok) App.toast('Could not print: ' + (r.error || 'printer not available'), 'warn');
        });
      } else window.print();
    }, 60);
  }

  function printOrder(o, opts) {
    printHtml(receiptHtml(o, opts), App.settings.paperWidth || '80');
  }

  window.Receipt = {
    html: receiptHtml,
    print: printOrder,
    printHtml: printHtml,
    upiLink: upiLink,
    qrSvg: qrSvg
  };
})();
