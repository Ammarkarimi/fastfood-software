/*
 * Billing (point of sale) screen.
 *  - tap an item: weight items ask "how many grams?" (or "how many ₹?"), piece items add 1
 *  - the price is worked out automatically from the per-kg / per-100 g / per-piece price
 *  - discount, tax, round-off, hold bills, cash change, UPI QR, receipt printing
 */
(function () {
  'use strict';
  var esc = App.esc, $ = App.$, $$ = App.$$;

  var cart = emptyCart();
  var ui = { cat: 'All', q: '', lastOrder: null, shop: 'all' };

  // combined billing (combo.js): the other shop's items are in this screen too, with marked ids
  function combo() { return !!(window.Combo && Combo.active()); }
  function prod(id) { return window.Combo ? Combo.product(id) : App.productById(id); }
  function shopLabel(id) { return Combo.isOther(id) ? Combo.otherName() : Combo.mainName(); }
  var root = null;

  function emptyCart() {
    return {
      items: [], discountType: 'flat', discountValue: 0,
      customerName: '', customerPhone: '', note: '',
      orderType: App.settings.defaultOrderType || 'Takeaway', heldId: null,
      advance: null, // an advance order being delivered or changed (advance.js): { id, amount, by, dueAt, billed }
      edit: null // a saved bill being changed (Orders > Edit bill): its number, time and payment
    };
  }

  // saved on every change, so an open bill survives the app being closed
  function persist() { DB.setKV('cart', cart); }

  function totals() {
    var s = App.settings;
    return Pricing.calcTotals(cart.items, {
      discountType: cart.discountType, discountValue: cart.discountValue,
      taxEnabled: s.taxEnabled, taxRate: s.taxRate, taxInclusive: s.taxInclusive,
      rounding: s.rounding
    });
  }

  /** Money already taken with an advance order: { used on this bill, back to the customer, left to pay }. */
  function advanceOf(t) {
    var a = cart.advance ? Number(cart.advance.amount) || 0 : 0, used = Math.min(a, t.total);
    return { used: used, back: Pricing.round2(a - used), left: Pricing.round2(t.total - used) };
  }

  function qtyInCart(pid) {
    return cart.items.reduce(function (a, it) { return a + (it.productId === pid ? it.qty : 0); }, 0);
  }

  // ------------------------------------------------------------------ cart ops
  function makeLine(p, qty, amount, byAmount, note, packs) {
    return {
      lineId: App.uid(), productId: p.id, name: p.name, type: p.type,
      per: Pricing.baseOf(p), unit: p.unit || 'piece', price: Number(p.price) || 0,
      qty: qty, amount: amount != null ? Pricing.round2(amount) : Pricing.amountFor(p, qty),
      byAmount: !!byAmount, note: note || '', packs: Pricing.isMeasured(p.type) ? (packs || 1) : 1
    };
  }

  /**
   * qty and amount are for the whole line; packs = number of packets of qty / packs each.
   * The same item again: single packets add up (250 g + 100 g = 350 g); packets of the same size
   * add packets (100 g x 2 + 100 g = 100 g x 3); packets of another size get their own line.
   */
  function addToCart(p, qty, amount, byAmount, note, packs) {
    if (!(qty > 0)) return;
    packs = Pricing.isMeasured(p.type) && packs > 1 ? packs : 1;
    var each = qty / packs;
    var ex = cart.items.find(function (it) {
      if (it.productId !== p.id || (it.note || '') !== (note || '') || it.price !== Number(p.price)) return false;
      var ip = Pricing.packsOf(it);
      if (ip === 1 && packs === 1) return true;
      return Math.abs(it.qty / ip - each) < 0.01 && !!it.byAmount === !!byAmount;
    });
    if (ex && (Pricing.packsOf(ex) > 1 || packs > 1)) {
      ex.packs = Pricing.packsOf(ex) + packs;
      ex.qty = Pricing.round2(ex.qty + qty);
      ex.amount = Pricing.round2(ex.amount + (amount != null ? amount : Pricing.amountFor(p, qty)));
      flashLine(ex.lineId);
    } else if (ex) {
      ex.qty = Pricing.round2(ex.qty + qty);
      if (ex.byAmount || byAmount) {
        ex.amount = Pricing.round2(ex.amount + (amount != null ? amount : Pricing.amountFor(p, qty)));
        ex.byAmount = true;
      } else ex.amount = Pricing.amountFor(ex, ex.qty);
      flashLine(ex.lineId);
    } else {
      var line = makeLine(p, qty, amount, byAmount, note, packs);
      cart.items.push(line);
      flashLine(line.lineId);
    }
    stockWarning(p);
    changed();
  }

  function stockWarning(p) {
    if (!p.trackStock) return;
    var left = (Number(p.stock) || 0) - qtyInCart(p.id);
    if (left < 0) App.toast(App.nameCase(p.name) + ': only ' + Pricing.formatQty(p.type, Math.max(0, p.stock), p.unit) + ' in stock', 'warn');
  }

  var flashId = null;
  function flashLine(id) { flashId = id; }

  /** All items of an advance order removed: the next bill is another customer's, so it does not keep the advance. */
  function leaveAdvance() {
    if (!cart.advance || cart.edit || cart.items.length) return;
    cart = emptyCart();
    App.toast('The advance order is off this bill. It is still in Advance orders.');
  }

  function changed() {
    leaveAdvance();
    persist();
    renderCart();
    renderGridBadges();
  }

  function clearCart() {
    cart = emptyCart();
    changed();
  }

  // ------------------------------------------------------------------ render
  function render(el) {
    root = el;
    if (window.Combo && Combo.mainTab) return Combo.renderNotice(el);
    if (combo()) {
      Combo.reloadProducts().then(function (changed) { if (changed && root === el) { renderCats(); renderGrid(); renderCart(); } });
    }
    el.innerHTML =
      '<div class="billing">' +
        '<section class="menu">' +
          '<div class="menu-top">' +
            '<label class="search">' + Icons.svg('search') + '<input id="b-search" type="search" placeholder="Search item name or code" autocomplete="off" value="' + esc(ui.q) + '"><kbd>F9</kbd></label>' +
            '<button class="btn" id="b-held" title="Held bills (F8)">' + Icons.svg('pause') + 'Held bills <span class="count" id="b-held-n">' + App.held.length + '</span></button>' +
            '<button class="btn" id="b-last" title="Print the last saved bill again">' + Icons.svg('reprint') + 'Reprint last</button>' +
          '</div>' +
          (combo() ? '<div class="tabs shop-tabs-row" id="b-shops" role="tablist"></div>' : '') +
          '<div class="tabs" id="b-cats" role="tablist"></div>' +
          '<div class="grid" id="b-grid"></div>' +
        '</section>' +
        '<aside class="cart" id="b-cart" aria-label="Current bill"></aside>' +
        '<button class="cart-fab" id="b-fab"></button>' +
      '</div>';

    $('#b-search', el).addEventListener('input', function (e) { ui.q = e.target.value; renderGrid(); });
    $('#b-search', el).addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        var first = $('#b-grid .tile[data-id]', el);
        if (first) pick(first.dataset.id);
      } else if (e.key === 'Escape') { e.target.value = ''; ui.q = ''; renderGrid(); e.target.blur(); }
    });
    $('#b-held', el).addEventListener('click', openHeld);
    $('#b-last', el).addEventListener('click', reprintLast);
    $('#b-fab', el).addEventListener('click', function () { $('.billing', el).classList.add('show-cart'); });

    $('#b-grid', el).addEventListener('click', function (e) {
      var t = e.target.closest('.tile');
      if (!t) return;
      if (t.dataset.custom) return customItem();
      if (t.dataset.addProduct) return App.go('products');
      pick(t.dataset.id);
    });
    if (combo()) $('#b-shops', el).addEventListener('click', function (e) {
      var c = e.target.closest('[data-shop]');
      if (!c) return;
      ui.shop = c.dataset.shop;
      renderCats(); renderGrid();
    });
    $('#b-cats', el).addEventListener('click', function (e) {
      var c = e.target.closest('[data-cat]');
      if (!c) return;
      ui.cat = c.dataset.cat;
      renderCats(); renderGrid();
    });

    renderCats();
    renderGrid();
    renderCart();
  }

  /** Items of the shop(s) shown: this shop, and in combined billing the other shop too. */
  function shownProducts() {
    if (!combo()) return App.sortedProducts();
    if (ui.shop === 'main') return App.sortedProducts();
    if (ui.shop === 'other') return Combo.products();
    return App.sortedProducts().concat(Combo.products());
  }

  function visibleProducts() {
    var q = ui.q.trim().toLowerCase();
    // a search looks in both shops
    var list = combo() && q ? App.sortedProducts().concat(Combo.products()) : shownProducts();
    return list.filter(function (p) {
      if (p.active === false) return false;
      if (q) return (p.name + ' ' + (p.category || '') + ' ' + (p.code || '')).toLowerCase().indexOf(q) >= 0;
      return ui.cat === 'All' || p.category === ui.cat;
    });
  }

  function categories() {
    var seen = {};
    shownProducts().forEach(function (p) { if (p.category && p.active !== false) seen[p.category] = 1; });
    return Object.keys(seen).sort();
  }

  function renderCats() {
    var sb = $('#b-shops', root);
    if (sb) {
      sb.innerHTML = [['all', 'Both shops'], ['main', Combo.mainName()], ['other', Combo.otherName()]].map(function (x) {
        return '<button class="tab ' + (x[0] === ui.shop ? 'on' : '') + (x[0] === 'all' ? '' : ' notranslate') + '" role="tab" data-shop="' + x[0] + '">' + esc(x[1]) + '</button>';
      }).join('');
    }
    var cats = combo() ? categories() : App.categories();
    if (ui.cat !== 'All' && cats.indexOf(ui.cat) < 0) ui.cat = 'All';
    $('#b-cats', root).innerHTML = ['All'].concat(cats).map(function (c) {
      return '<button class="tab ' + (c === ui.cat ? 'on' : '') + (c === 'All' ? '' : ' notranslate') + '" role="tab" data-cat="' + esc(c) + '">' + esc(c === 'All' ? c : App.nameCase(c)) + '</button>';
    }).join('');
  }

  function tileHtml(p) {
    var badge = '';
    if (p.trackStock) {
      var st = Number(p.stock) || 0;
      if (st <= 0) badge = '<span class="stock-badge out">Out of stock</span>';
      else if (p.lowStock && st <= p.lowStock) badge = '<span class="stock-badge low">' + esc(Pricing.formatQty(p.type, st, p.unit)) + ' left</span>';
    }
    var photos = App.settings.showPhotos !== false;
    return '<button class="tile' + (photos ? ' with-photo' : '') + '" data-id="' + esc(p.id) + '" style="--tile:' + App.safeColor(p.color) + '">' +
      (photos ? App.photoHtml(p, 'tile-ph') : '') +
      (p.code ? '<span class="tile-code">' + esc(p.code) + '</span>' : '') +
      '<span class="tile-name notranslate">' + esc(App.nameCase(p.name)) + '</span>' +
      (combo() && ui.shop === 'all' ? '<span class="tile-shop notranslate">' + esc(shopLabel(p.id)) + '</span>' : '') +
      '<span class="tile-foot">' + (Pricing.asksPrice(p) ? '<span class="tile-unit">Enter price</span>'
        : '<span class="tile-price">' + esc(App.money(p.price, { auto: true })) + '</span><span class="tile-unit">/ ' + esc(Pricing.perLabel(p)) + '</span>') + '</span>' +
      '<span class="tile-count" data-count hidden></span>' + badge +
    '</button>';
  }

  function renderGrid() {
    var list = visibleProducts();
    var html = list.map(tileHtml).join('');
    if (!App.products.length && !combo()) {
      html = '<button class="tile tile-add" data-add-product="1"><span class="tile-name">No items in the menu</span><span class="tile-foot"><span class="tile-unit">Open Products to add items</span></span></button>';
    } else if (!list.length) {
      html = '<div class="empty small">No item found for "' + esc(ui.q || ui.cat) + '".</div>';
    }
    var photos = App.settings.showPhotos !== false;
    html += '<button class="tile tile-custom' + (photos ? ' with-photo' : '') + '" data-custom="1">' +
      (photos ? '<span class="ph tile-ph ph-plus">' + Icons.svg('plus') + '</span>' : '') +
      '<span class="tile-name">Other item</span><span class="tile-foot"><span class="tile-unit">Enter name and price</span></span></button>';
    var grid = $('#b-grid', root);
    grid.classList.toggle('photos', photos);
    grid.innerHTML = html;
    renderGridBadges();
  }

  function renderGridBadges() {
    if (!root) return;
    $$('#b-grid .tile[data-id]', root).forEach(function (t) {
      var p = prod(t.dataset.id);
      var q = qtyInCart(t.dataset.id);
      var b = t.querySelector('[data-count]');
      t.classList.toggle('in-cart', q > 0);
      if (q > 0 && p) { b.hidden = false; b.textContent = p.type === 'count' ? Pricing.trimNum(q, 2) : Pricing.formatQty(p.type, q, p.unit); }
      else b.hidden = true;
    });
  }

  function renderCart() {
    if (!root) return;
    var t = totals();
    var el = $('#b-cart', root);
    var n = cart.items.length;
    var types = App.list(App.settings.orderTypes);
    if (types.indexOf(cart.orderType) < 0 && cart.orderType) types.unshift(cart.orderType);

    var lines = cart.items.map(function (it) {
      var qtyCtl;
      if (it.type === 'count') {
        qtyCtl = '<span class="stepper"><button data-dec aria-label="One less">' + Icons.svg('minus') + '</button><span>' + esc(Pricing.trimNum(it.qty, 2)) + '</span><button data-inc aria-label="One more">' + Icons.svg('plus') + '</button></span>';
      } else {
        // weight / volume: size of one packet, and the number of packets below it
        var packs = Pricing.packsOf(it);
        qtyCtl = '<span class="qty-stack">' +
          '<button class="qty-chip" data-edit title="Change quantity">' + esc(Pricing.formatQty(it.type, it.qty / packs, it.unit)) + '</button>' +
          '<span class="stepper stepper-packs" title="Number of packets"><button data-dec aria-label="One packet less">' + Icons.svg('minus') + '</button>' +
            '<span>&times;' + packs + '</span><button data-inc aria-label="One packet more">' + Icons.svg('plus') + '</button></span>' +
        '</span>';
      }
      return '<div class="line ' + (it.lineId === flashId ? 'flash' : '') + '" data-line="' + esc(it.lineId) + '">' +
        '<button class="line-main" data-edit title="Change quantity">' +
          (App.settings.showPhotos !== false ? App.photoHtml(prod(it.productId) || { name: it.name }, 'line-ph') : '') +
          '<span class="line-text"><span class="line-name notranslate">' + esc(App.nameCase(it.name)) + '</span>' +
          '<span class="line-meta">' + (combo() ? '<span class="line-shop notranslate">' + esc(shopLabel(it.productId)) + '</span> ' : '') + '@ ' + esc(App.money(it.price, { auto: true })) + ' / ' + esc(Pricing.perLabel(it)) +
            (it.note ? ', ' + esc(it.note) : '') + '</span></span>' +
        '</button>' +
        qtyCtl +
        '<span class="line-amt">' + esc(App.money(it.amount)) + '</span>' +
        '<button class="icon-btn line-x" data-remove title="Remove" aria-label="Remove ' + esc(it.name) + '">' + Icons.svg('close') + '</button>' +
      '</div>';
    }).join('');
    flashId = null;

    var sumRows = '<div class="sum-row"><span>Subtotal</span><span>' + esc(App.money(t.subtotal)) + '</span></div>';
    if (t.discount > 0) sumRows += '<div class="sum-row disc"><span>Discount' + (cart.discountType === 'percent' ? ' (' + Pricing.trimNum(cart.discountValue, 2) + '%)' : '') + ' <button class="link" data-discount>change</button></span><span>-' + esc(App.money(t.discount)) + '</span></div>';
    if (t.tax > 0) sumRows += '<div class="sum-row muted"><span>' + esc(App.settings.taxLabel || 'Tax') + ' ' + Pricing.trimNum(App.settings.taxRate, 2) + '%' + (App.settings.taxInclusive ? ' (included)' : '') + '</span><span>' + esc(App.money(t.tax)) + '</span></div>';
    if (t.roundOff) sumRows += '<div class="sum-row muted"><span>Round off</span><span>' + (t.roundOff > 0 ? '+' : '-') + esc(App.money(Math.abs(t.roundOff))) + '</span></div>';
    var av = advanceOf(t);

    el.innerHTML =
      '<div class="cart-head">' +
        '<div class="cart-title"><span class="muted small">Bill No.</span> <b id="b-token">' + esc(cart.edit ? editNo() : (ui.nextNo || '')) + '</b>' +
          (cart.edit ? ' <span class="tag tag-edit">Editing</span> <button class="link small" data-cancel-edit>Cancel edit</button>' : '') +
          (cart.heldId ? ' <span class="tag">Resumed</span>' : '') +
          (cart.advance && !cart.edit ? ' <span class="tag tag-edit">Advance order</span>' : '') + '</div>' +
        '<select class="input input-sm" id="b-otype" aria-label="Order type">' + types.map(function (x) {
          return '<option ' + (x === cart.orderType ? 'selected' : '') + '>' + esc(x) + '</option>';
        }).join('') + '</select>' +
        '<button class="icon-btn cart-close" id="b-close" aria-label="Back to menu">' + Icons.svg('close') + '</button>' +
      '</div>' +
      '<div class="cart-cols"><span>Item</span><span>Qty</span><span class="num">Amount</span><span></span></div>' +
      '<div class="cart-lines" id="b-lines">' + (n ? lines : '<div class="cart-empty"><p>No items on this bill.</p><p class="muted small">Select an item from the menu. For items sold by weight, a window opens to enter the grams or the amount.</p></div>') + '</div>' +
      '<div class="cart-sum">' + sumRows +
        '<div class="sum-row total"><span>Net amount</span><span>' + esc(App.money(t.total)) + '</span></div>' +
        (av.used ? '<div class="sum-row disc"><span>Advance paid</span><span>-' + esc(App.money(av.used)) + '</span></div>' : '') +
      '</div>' +
      '<div class="cart-actions">' +
        '<button class="btn" data-clear ' + (n ? '' : 'disabled') + ' title="Remove all items">Clear</button>' +
        (cart.edit ? '' : '<button class="btn" data-hold ' + (n ? '' : 'disabled') + ' title="Put this bill on hold">Hold <kbd>F4</kbd></button>') +
        '<button class="btn" data-discount ' + (n ? '' : 'disabled') + ' title="Give a discount">Discount <kbd>F6</kbd></button>' +
        (cart.edit ? '' : '<button class="btn btn-advance" data-advance ' + (n ? '' : 'disabled') + ' title="Take this order for a later date and time">' + Icons.svg('advance') + (cart.advance ? 'Save changes to advance order' : 'Save as advance order') + '</button>') +
        '<button class="btn btn-pay" data-pay ' + (n ? '' : 'disabled') + ' title="Take payment"><span>Pay</span><b>' + esc(App.money(av.left)) + '</b><kbd>F2</kbd></button>' +
      '</div>';

    App.peekBillNo().then(function (no) {
      ui.nextNo = (App.settings.billPrefix || '') + no;
      var tk = $('#b-token', root);
      if (tk && !cart.edit) tk.textContent = ui.nextNo;
    });

    $('#b-otype', el).addEventListener('change', function (e) { cart.orderType = e.target.value; persist(); });
    $('#b-close', el).addEventListener('click', function () { $('.billing', root).classList.remove('show-cart'); });
    el.onclick = function (e) {
      var lineEl = e.target.closest('[data-line]');
      var it = lineEl && cart.items.find(function (x) { return x.lineId === lineEl.dataset.line; });
      if (e.target.closest('[data-remove]') && it) { cart.items.splice(cart.items.indexOf(it), 1); changed(); return; }
      if (e.target.closest('[data-inc]') && it && Pricing.isMeasured(it.type)) { Pricing.setPacks(it, Pricing.packsOf(it) + 1); flashLine(it.lineId); changed(); return; }
      if (e.target.closest('[data-dec]') && it && Pricing.isMeasured(it.type)) {
        if (Pricing.packsOf(it) <= 1) cart.items.splice(cart.items.indexOf(it), 1);
        else Pricing.setPacks(it, Pricing.packsOf(it) - 1);
        changed(); return;
      }
      if (e.target.closest('[data-inc]') && it) { it.qty = Pricing.round2(it.qty + 1); it.amount = Pricing.amountFor(it, it.qty); it.byAmount = false; changed(); return; }
      if (e.target.closest('[data-dec]') && it) {
        it.qty = Pricing.round2(it.qty - 1);
        if (it.qty <= 0) cart.items.splice(cart.items.indexOf(it), 1);
        else { it.amount = Pricing.amountFor(it, it.qty); it.byAmount = false; }
        changed(); return;
      }
      if (e.target.closest('[data-edit]') && it) { editLine(it); return; }
      if (e.target.closest('[data-clear]')) {
        App.confirm('Remove all items from this bill?', { ok: 'Clear bill', danger: true }).then(function (ok) { if (ok) clearCart(); });
        return;
      }
      if (e.target.closest('[data-cancel-edit]')) {
        App.confirm('Stop editing bill ' + editNo() + '? The bill stays as it was saved.', { ok: 'Cancel edit', title: 'Edit bill' }).then(function (ok) { if (ok) clearCart(); });
        return;
      }
      if (e.target.closest('[data-hold]')) return holdCart();
      if (e.target.closest('[data-discount]')) return openDiscount();
      if (e.target.closest('[data-advance]')) return saveAdvance();
      if (e.target.closest('[data-pay]')) return openPay();
    };

    var fab = $('#b-fab', root);
    var count = cart.items.length;
    fab.hidden = count === 0;
    fab.innerHTML = '<span>View bill (' + count + ' item' + (count === 1 ? '' : 's') + ')</span><b>' + esc(App.money(t.total)) + '</b>';
    $('#b-held-n', root).textContent = App.held.length;

    var linesEl = $('#b-lines', el);
    var fl = linesEl.querySelector('.flash');
    if (fl) fl.scrollIntoView({ block: 'nearest' });
  }

  // ------------------------------------------------------------------ picking items
  function pick(id) {
    var p = prod(id);
    if (!p) return;
    if (Pricing.asksPrice(p)) priceModal(p);
    else if (p.type === 'count' && App.settings.quickAddCount) {
      addToCart(p, 1);
    } else qtyModal(p);
  }

  function editLine(it) {
    var p = prod(it.productId) || { id: it.productId, name: it.name, type: it.type, per: it.per, unit: it.unit, price: it.price };
    if (Pricing.asksPrice(p)) { priceModal(p, it); return; }
    // keep the price the line was added with
    p = Object.assign({}, p, { price: it.price, per: it.per, unit: it.unit, type: it.type });
    qtyModal(p, it);
  }

  /** Item without a fixed price: asks the price of one, and how many. */
  function priceModal(p, line) {
    var st = { price: line ? line.price : 0, qty: line ? line.qty : 1 };
    var cur = esc(App.settings.currency);
    App.modal({
      title: line ? 'Change price' : 'Add item',
      size: 'sm',
      body: '<form id="ap" class="qm" autocomplete="off">' +
        '<div class="qm-head" style="--tile:' + App.safeColor(p.color) + '">' +
          (App.settings.showPhotos !== false ? App.photoHtml(p, 'qm-ph') : '') +
          '<div class="qm-name notranslate">' + esc(App.nameCase(p.name)) + '</div></div>' +
        '<label class="field"><span>Price (' + cur + ')</span><div class="qm-input"><span class="cur">' + cur + '</span>' +
          '<input id="ap-price" class="input input-xl" type="number" inputmode="decimal" min="0" step="any" placeholder="0" value="' + (line ? esc(line.price) : '') + '" autofocus></div></label>' +
        '<div class="chips ap-chips">' + App.numList(App.settings.quickAmounts).map(function (a) {
          return '<button type="button" class="chip chip-lg" data-a="' + a + '">' + esc(App.money(a, { auto: true })) + '</button>';
        }).join('') + '</div>' +
        '<div class="qm-packs"><span class="qm-packs-label">Quantity</span>' +
          '<span class="stepper stepper-lg"><button type="button" data-n="-1" aria-label="One less">' + Icons.svg('minus') + '</button><span id="ap-n"></span><button type="button" data-n="1" aria-label="One more">' + Icons.svg('plus') + '</button></span></div>' +
        '<div class="qm-result" id="ap-result"></div>' +
        '<details class="qm-note" ' + (line && line.note ? 'open' : '') + '><summary>Note for this item</summary><input id="ap-note" class="input" maxlength="60" value="' + esc(line ? line.note : '') + '"></details>' +
      '</form>',
      footer: '<button class="btn" data-close>Cancel</button><button class="btn btn-primary" form="ap" id="ap-ok">' + (line ? 'Update' : 'Add to bill') + '</button>',
      onOpen: function (el, h) {
        var input = $('#ap-price', el);
        function draw() {
          var ok = st.price > 0;
          $('#ap-n', el).textContent = Pricing.trimNum(st.qty, 2);
          $$('[data-a]', el).forEach(function (b) { b.classList.toggle('on', Number(b.dataset.a) === st.price); });
          $('#ap-result', el).innerHTML = ok
            ? '<span class="qm-r-qty">' + esc(Pricing.formatQty(p.type, st.qty, p.unit)) + '</span><span class="qm-r-eq">=</span><span class="qm-r-amt">' + esc(App.money(st.price * st.qty)) + '</span>'
            : '<span class="muted">Enter the price</span>';
          $('#ap-ok', el).disabled = !ok;
        }
        input.addEventListener('input', function () { st.price = Pricing.round2(Math.max(0, App.num(input.value))); draw(); });
        $$('[data-a]', el).forEach(function (b) {
          b.addEventListener('click', function () { st.price = Number(b.dataset.a); input.value = st.price; draw(); });
        });
        $$('[data-n]', el).forEach(function (b) {
          b.addEventListener('click', function () { st.qty = Math.max(1, Math.min(999, st.qty + Number(b.dataset.n))); draw(); });
        });
        $('#ap', el).addEventListener('submit', function (e) {
          e.preventDefault();
          if (h.closed || !(st.price > 0)) return;
          var note = $('#ap-note', el).value.trim(), q = Object.assign({}, p, { price: st.price });
          if (line) {
            line.price = st.price; line.qty = st.qty; line.amount = Pricing.amountFor(q, st.qty); line.byAmount = false; line.note = note;
            flashLine(line.lineId);
            changed();
          } else addToCart(q, st.qty, null, false, note);
          h.close();
          var s = $('#b-search', root);
          if (s && ui.q) { s.value = ''; ui.q = ''; renderGrid(); }
        });
        draw();
        if (App.touch) setTimeout(function () { input.focus(); }, 30); // the price has to be typed, so open the keypad
      }
    });
  }

  /**
   * The "how much?" popup.
   * Weight / volume: pick grams (chips, typing in g or kg, ± buttons) or type the ₹ amount the customer wants.
   * Piece items: quantity with big ± buttons.
   */
  function qtyModal(p, line) {
    var measured = Pricing.isMeasured(p.type);
    var small = p.type === 'weight' ? 'g' : 'ml';
    var big = p.type === 'weight' ? 'kg' : 'L';
    var linePacks = line ? Pricing.packsOf(line) : 1;
    var st = {
      mode: line && line.byAmount ? 'amount' : 'qty',
      qty: line ? Pricing.round2(line.qty / linePacks) : (measured ? 0 : 1), // one packet
      amount: line && line.byAmount ? Pricing.round2(line.amount / linePacks) : 0,
      packs: linePacks,
      bigUnit: false,
      note: line ? line.note : ''
    };
    if (measured && line && !line.byAmount && line.qty >= 1000) st.bigUnit = true;
    var quick = measured ? App.numList(App.settings.quickWeights) : [1, 2, 3, 4, 5, 6, 10, 12];
    var amounts = App.numList(App.settings.quickAmounts);

    var body =
      '<div class="qm">' +
        '<div class="qm-head" style="--tile:' + App.safeColor(p.color) + '">' +
          (App.settings.showPhotos !== false ? App.photoHtml(prod(p.id) || p, 'qm-ph') : '') +
          '<div><div class="qm-name notranslate">' + esc(App.nameCase(p.name)) + '</div><div class="muted">Rate ' + esc(App.priceTag(p)) +
            (measured && Pricing.baseOf(p) !== 100 ? ' (' + esc(App.money(Pricing.amountFor(p, 100))) + ' per 100 ' + small + ')' : '') + '</div></div>' +
        '</div>' +
        (measured ?
          '<div class="seg" role="tablist">' +
            '<button class="seg-btn" data-mode="qty" role="tab">By ' + (p.type === 'weight' ? 'weight' : 'volume') + '</button>' +
            '<button class="seg-btn" data-mode="amount" role="tab">By amount (' + esc(App.settings.currency) + ')</button>' +
          '</div>' : '') +

        '<div class="qm-pane" data-pane="qty">' +
          (measured ?
            '<div class="qm-input-row">' +
              '<button class="step-btn" data-step="-1" aria-label="Less">' + Icons.svg('minus') + '</button>' +
              '<div class="qm-input"><input id="qm-qty" class="input input-xl" type="number" inputmode="decimal" min="0" step="any" placeholder="0" autocomplete="off">' +
                '<div class="unit-toggle"><button data-unit="small">' + small + '</button><button data-unit="big">' + big + '</button></div></div>' +
              '<button class="step-btn" data-step="1" aria-label="More">' + Icons.svg('plus') + '</button>' +
            '</div>' +
            '<div class="chips" id="qm-chips">' + quick.map(function (g) {
              return '<button class="chip chip-lg" data-q="' + g + '">' + esc(Pricing.formatQty(p.type, g)) + '</button>';
            }).join('') + '</div>'
          :
            '<div class="qm-input-row">' +
              '<button class="step-btn" data-step="-1" aria-label="Less">' + Icons.svg('minus') + '</button>' +
              '<div class="qm-input"><input id="qm-qty" class="input input-xl" type="number" inputmode="decimal" min="0" step="any" autocomplete="off"><div class="unit-label">' + esc(Pricing.perLabel(p)) + '</div></div>' +
              '<button class="step-btn" data-step="1" aria-label="More">' + Icons.svg('plus') + '</button>' +
            '</div>' +
            '<div class="chips">' + quick.map(function (q) { return '<button class="chip chip-lg" data-q="' + q + '">' + q + '</button>'; }).join('') + '</div>'
          ) +
        '</div>' +

        (measured ?
        '<div class="qm-pane" data-pane="amount" hidden>' +
          '<div class="qm-input-row">' +
            '<div class="qm-input"><span class="cur">' + esc(App.settings.currency) + '</span><input id="qm-amt" class="input input-xl" type="number" inputmode="decimal" min="0" step="any" placeholder="0" autocomplete="off"></div>' +
          '</div>' +
          '<div class="chips">' + amounts.map(function (a) { return '<button class="chip chip-lg" data-a="' + a + '">' + esc(App.money(a, { auto: true })) + '</button>'; }).join('') + '</div>' +
        '</div>' : '') +

        (measured ?
        '<div class="qm-packs">' +
          '<span class="qm-packs-label">Packets</span>' +
          '<span class="stepper stepper-lg"><button data-pk="-1" aria-label="One packet less">' + Icons.svg('minus') + '</button><span id="qm-pk"></span><button data-pk="1" aria-label="One packet more">' + Icons.svg('plus') + '</button></span>' +
          '<span class="muted small">of the same size, e.g. 3 packets of 100 g</span>' +
        '</div>' : '') +

        '<div class="qm-result" id="qm-result"></div>' +
        '<details class="qm-note" ' + (st.note ? 'open' : '') + '><summary>Note for this item</summary><input id="qm-note" class="input" maxlength="60" value="' + esc(st.note) + '"></details>' +
      '</div>';

    App.modal({
      title: line ? 'Change quantity' : 'Add item',
      size: 'md',
      body: body,
      footer: '<button class="btn" data-close>Cancel <kbd>Esc</kbd></button><button class="btn btn-primary" id="qm-ok">' + (line ? 'Update' : 'Add to bill') + ' <kbd>Enter</kbd></button>',
      onOpen: function (el, h) {
        var qIn = $('#qm-qty', el), aIn = $('#qm-amt', el);

        function qtyFromInput() {
          var v = App.num(qIn.value);
          return measured && st.bigUnit ? Pricing.round2(v * 1000) : v;
        }
        function setQtyInput() {
          if (!st.qty) { qIn.value = ''; return; }
          qIn.value = measured && st.bigUnit ? Pricing.trimNum(st.qty / 1000, 3) : Pricing.trimNum(st.qty, 2);
        }
        /** One packet ({ qty, amount, byAmount }) and the whole line (eachQty, packs, qty, amount). */
        function current() {
          var c;
          if (st.mode === 'amount') {
            var a = Pricing.round2(st.amount);
            c = { qty: Pricing.qtyForAmount(p, a), amount: a, byAmount: true };
          } else c = { qty: st.qty, amount: Pricing.amountFor(p, st.qty), byAmount: false };
          var n = measured ? st.packs : 1;
          return { eachQty: c.qty, packs: n, qty: Pricing.round2(c.qty * n), amount: Pricing.round2(c.amount * n), byAmount: c.byAmount };
        }
        function update() {
          $$('.seg-btn', el).forEach(function (b) { b.classList.toggle('on', b.dataset.mode === st.mode); });
          $$('.qm-pane', el).forEach(function (pn) { pn.hidden = pn.dataset.pane !== st.mode; });
          $$('[data-unit]', el).forEach(function (b) { b.classList.toggle('on', (b.dataset.unit === 'big') === st.bigUnit); });
          $$('[data-q]', el).forEach(function (b) { b.classList.toggle('on', st.mode === 'qty' && Number(b.dataset.q) === st.qty); });
          $$('[data-a]', el).forEach(function (b) { b.classList.toggle('on', st.mode === 'amount' && Number(b.dataset.a) === st.amount); });
          var c = current();
          var ok = c.qty > 0 && c.amount > 0;
          var pk = $('#qm-pk', el);
          if (pk) pk.textContent = st.packs;
          $('#qm-result', el).innerHTML = ok
            ? '<span class="qm-r-qty">' + esc(Pricing.formatQty(p.type, c.eachQty, p.unit)) + (c.packs > 1 ? ' &times; ' + c.packs : '') + '</span><span class="qm-r-eq">=</span><span class="qm-r-amt">' + esc(App.money(c.amount)) + '</span>'
            : '<span class="muted">' + (st.mode === 'amount' ? 'Enter the amount' : (measured ? 'Enter or select the ' + (p.type === 'weight' ? 'weight' : 'volume') : 'Enter the quantity')) + '</span>';
          $('#qm-ok', el).disabled = !ok;
        }

        $$('.seg-btn', el).forEach(function (b) {
          b.addEventListener('click', function () {
            st.mode = b.dataset.mode;
            update();
            var f = st.mode === 'amount' ? aIn : qIn;
            setTimeout(function () { App.autoFocus(f); }, 0);
          });
        });
        $$('[data-unit]', el).forEach(function (b) {
          b.addEventListener('click', function () { st.bigUnit = b.dataset.unit === 'big'; setQtyInput(); update(); App.autoFocus(qIn); });
        });
        $$('[data-q]', el).forEach(function (b) {
          b.addEventListener('click', function () {
            st.mode = 'qty'; st.qty = Number(b.dataset.q);
            if (measured) st.bigUnit = st.qty >= 1000;
            setQtyInput(); update();
          });
          b.addEventListener('dblclick', function () { submit(); });
        });
        $$('[data-a]', el).forEach(function (b) {
          b.addEventListener('click', function () { st.mode = 'amount'; st.amount = Number(b.dataset.a); aIn.value = st.amount; update(); });
          b.addEventListener('dblclick', function () { submit(); });
        });
        $$('[data-step]', el).forEach(function (b) {
          b.addEventListener('click', function () {
            var dir = Number(b.dataset.step);
            var step = measured ? (st.qty < 100 && dir < 0 ? 10 : 50) : 1;
            if (measured && st.qty < 100 && dir > 0) step = st.qty < 50 ? 10 : 50;
            st.qty = Math.max(0, Pricing.round2(st.qty + dir * step));
            st.mode = 'qty';
            setQtyInput(); update();
          });
        });
        $$('[data-pk]', el).forEach(function (b) {
          b.addEventListener('click', function () { st.packs = Math.max(1, Math.min(999, st.packs + Number(b.dataset.pk))); update(); });
        });
        qIn.addEventListener('input', function () { st.qty = Math.max(0, qtyFromInput()); update(); });
        if (aIn) aIn.addEventListener('input', function () { st.amount = Math.max(0, App.num(aIn.value)); update(); });
        $('#qm-note', el).addEventListener('input', function (e) { st.note = e.target.value.trim(); });

        function submit() {
          if (h.closed) return; // Enter pressed twice
          var c = current();
          if (!(c.qty > 0 && c.amount > 0)) return;
          if (line) {
            line.qty = c.qty; line.amount = c.amount; line.byAmount = c.byAmount; line.note = st.note; line.packs = c.packs;
            flashLine(line.lineId);
            changed();
          } else {
            addToCart(p, c.qty, c.amount, c.byAmount, st.note, c.packs);
          }
          h.close();
          var s = $('#b-search', root);
          if (s && ui.q) { s.value = ''; ui.q = ''; renderGrid(); }
        }
        $('#qm-ok', el).addEventListener('click', submit);
        el.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); submit(); }
        });

        setQtyInput();
        if (aIn && st.amount) aIn.value = st.amount;
        update();
        setTimeout(function () { App.autoFocus(st.mode === 'amount' ? aIn : qIn); }, 30);
      }
    });
  }

  function customItem() {
    App.modal({
      title: 'Other item',
      size: 'sm',
      body: '<form id="ci" class="form-grid">' +
        '<label class="field span-2"><span>Item name</span><input class="input" name="name" placeholder="Item name" required autofocus></label>' +
        '<label class="field"><span>Price (' + esc(App.settings.currency) + ')</span><input class="input" name="price" type="number" inputmode="decimal" min="0" step="any" required></label>' +
        '<label class="field"><span>Quantity</span><input class="input" name="qty" type="number" inputmode="decimal" min="0" step="any" value="1" required></label>' +
      '</form>',
      footer: '<button class="btn" data-close>Cancel</button><button class="btn btn-primary" form="ci">Add to bill</button>',
      onOpen: function (el, h) {
        $('#ci', el).addEventListener('submit', function (e) {
          e.preventDefault();
          if (h.closed) return;
          var f = new FormData(e.target);
          var price = App.num(f.get('price')), qty = App.num(f.get('qty'), 1);
          var name = String(f.get('name') || '').trim();
          if (!name || !(price > 0) || !(qty > 0)) return;
          addToCart({ id: 'custom:' + name.toLowerCase(), name: name, type: 'count', unit: 'piece', price: price }, qty);
          h.close();
        });
      }
    });
  }

  // ------------------------------------------------------------------ discount
  function openDiscount() {
    if (!cart.items.length) return;
    var t = totals();
    App.modal({
      title: 'Discount',
      size: 'sm',
      body:
        '<div class="seg"><button class="seg-btn" data-dt="flat">' + esc(App.settings.currency) + ' Amount</button><button class="seg-btn" data-dt="percent">% Percent</button></div>' +
        '<input id="d-v" class="input input-xl" type="number" inputmode="decimal" min="0" step="any" value="' + (cart.discountValue || '') + '" placeholder="0" autofocus data-nokbd>' +
        '<div class="chips" id="d-chips"></div>' +
        '<p class="muted small">Bill subtotal: ' + esc(App.money(t.subtotal)) + '</p>',
      footer: '<button class="btn" data-remove-d>Remove</button><button class="btn btn-primary" data-ok>Apply</button>',
      onOpen: function (el, h) {
        var type = cart.discountType || 'flat';
        var input = $('#d-v', el);
        function draw() {
          $$('[data-dt]', el).forEach(function (b) { b.classList.toggle('on', b.dataset.dt === type); });
          var vals = type === 'percent' ? [5, 10, 15, 20, 25, 50] : [5, 10, 20, 50, 100];
          $('#d-chips', el).innerHTML = vals.map(function (v) {
            return '<button class="chip" data-dv="' + v + '">' + (type === 'percent' ? v + '%' : esc(App.money(v, { auto: true }))) + '</button>';
          }).join('');
        }
        function apply() {
          cart.discountType = type;
          cart.discountValue = Math.max(0, App.num(input.value));
          if (type === 'percent') cart.discountValue = Math.min(100, cart.discountValue);
          h.close(); changed();
        }
        el.addEventListener('click', function (e) {
          var b = e.target.closest('[data-dt]');
          if (b) { type = b.dataset.dt; draw(); App.autoFocus(input); }
          var c = e.target.closest('[data-dv]');
          if (c) { input.value = c.dataset.dv; apply(); }
        });
        $('[data-ok]', el).addEventListener('click', apply);
        $('[data-remove-d]', el).addEventListener('click', function () { cart.discountValue = 0; h.close(); changed(); });
        input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); apply(); } });
        draw();
      }
    });
  }

  // ------------------------------------------------------------------ hold / resume
  function holdCart() {
    if (!cart.items.length || cart.edit) return;
    App.prompt('Reference for this bill (table, customer name)', {
      title: 'Hold bill',
      value: cart.customerName || '',
      placeholder: 'e.g. Table 2',
      ok: 'Hold'
    }).then(function (label) {
      if (label === null) return;
      var t = totals();
      var entry = {
        id: cart.heldId || App.uid(),
        label: label.trim() || ('Bill ' + (App.held.length + 1)),
        createdAt: Date.now(), total: t.total, cart: JSON.parse(JSON.stringify(cart))
      };
      App.held = App.held.filter(function (x) { return x.id !== entry.id; });
      App.held.push(entry);
      App.saveHeld();
      clearCart();
      App.toast('Bill put on hold: ' + entry.label);
    });
  }

  function openHeld() {
    if (!App.held.length) { App.toast('There are no bills on hold.'); return; }
    var m = App.modal({
      title: 'Held bills',
      size: 'md',
      body: '<div class="held-list" id="held-list"></div>',
      onOpen: function (el, h) {
        function draw() {
          if (!App.held.length) { h.close(); return; }
          $('#held-list', el).innerHTML = App.held.slice().reverse().map(function (x) {
            var items = x.cart.items.map(function (i) { return App.nameCase(i.name); }).join(', ');
            return '<div class="held-row" data-id="' + esc(x.id) + '">' +
              '<div class="held-info notranslate"><b>' + esc(x.label) + '</b><span class="muted small">' + esc(App.fmtTime(x.createdAt)) + ' · ' + esc(items) + '</span></div>' +
              '<b class="held-total">' + esc(App.money(x.total)) + '</b>' +
              '<button class="btn btn-primary btn-sm" data-resume>Resume</button>' +
              '<button class="icon-btn" data-del title="Delete" aria-label="Delete">' + Icons.svg('trash') + '</button>' +
            '</div>';
          }).join('');
        }
        el.addEventListener('click', function (e) {
          var row = e.target.closest('[data-id]');
          if (!row) return;
          var x = App.held.find(function (k) { return k.id === row.dataset.id; });
          if (!x) return;
          if (e.target.closest('[data-resume]')) {
            if (cart.items.length && cart.heldId !== x.id) {
              // park the current bill so nothing is lost
              var t = totals();
              App.held.push({ id: cart.heldId || App.uid(), label: cart.customerName || 'Parked ' + App.fmtTime(Date.now()), createdAt: Date.now(), total: t.total, cart: JSON.parse(JSON.stringify(cart)) });
              App.toast('The open bill was put on hold.');
            }
            App.held = App.held.filter(function (k) { return k.id !== x.id; });
            cart = x.cart; cart.heldId = x.id;
            App.saveHeld(); changed(); h.close();
          } else if (e.target.closest('[data-del]')) {
            App.confirm('Delete the held bill "' + x.label + '"?', { ok: 'Delete', danger: true }).then(function (ok) {
              if (!ok) return;
              App.held = App.held.filter(function (k) { return k.id !== x.id; });
              App.saveHeld(); draw(); renderCart();
            });
          }
        });
        draw();
      }
    });
    return m;
  }

  /** "Save as advance order": the items go to the Advance orders list instead of a bill. */
  function saveAdvance() {
    if (!cart.items.length || cart.edit) return;
    Advance.openForm({
      cart: cart, total: totals().total, id: cart.advance && cart.advance.id,
      done: function () {
        clearCart();
        if (root) { $('.billing', root).classList.remove('show-cart'); renderGrid(); }
      }
    });
  }

  /** Advance orders > Deliver and bill (payNow) or Change: the order comes to this screen. */
  App.billAdvance = function (e, by, payNow) {
    if (cart.edit) { App.toast('Save or cancel the bill being edited first.', 'warn'); App.go('billing'); return; }
    if (cart.items.length && !(cart.advance && cart.advance.id === e.id)) {
      // the bill on the screen is kept on hold
      App.held.push({ id: cart.heldId || App.uid(), label: cart.customerName || 'Parked ' + App.fmtTime(Date.now()), createdAt: Date.now(), total: totals().total, cart: JSON.parse(JSON.stringify(cart)) });
      App.saveHeld();
      App.toast('The open bill was put on hold.');
    }
    cart = emptyCart();
    cart.items = e.items.map(function (it) { return Object.assign({}, it, { lineId: App.uid() }); });
    ['discountType', 'discountValue', 'customerName', 'customerPhone', 'note', 'orderType'].forEach(function (k) { if (e[k]) cart[k] = e[k]; });
    cart.advance = { id: e.id, amount: e.advance || 0, by: by, dueAt: e.dueAt };
    persist();
    App.go('billing');
    if (root) changed();
    if (!payNow) return;
    var tries = 0;
    (function pay() { // the billing screen opens a moment later
      if (root) openPay(); else if (++tries < 40) setTimeout(pay, 50);
    })();
  };

  // ------------------------------------------------------------------ payment
  var PAY_METHODS = [
    { id: 'cash', label: 'Cash' },
    { id: 'upi',  label: 'UPI' },
    { id: 'card', label: 'Card' },
    { id: 'due',  label: 'Credit (pay later)' }
  ];

  function openPay() {
    if (!cart.items.length) return;
    var t = totals(), av = advanceOf(t), due = av.left; // due: what is still to pay
    var s = App.settings;
    var st = { method: cart.edit ? (cart.edit.status === 'due' ? 'due' : cart.edit.payment || 'cash') : 'cash', received: 0 };
    var types = App.list(s.orderTypes);

    App.modal({
      title: 'Payment',
      size: 'md',
      body:
        '<div class="pay-total"><span>' + (av.used ? 'Balance to take' : 'Net amount') + '</span><b>' + esc(App.money(due)) + '</b></div>' +
        (av.used ? '<p class="muted small pay-adv">Net amount ' + esc(App.money(t.total)) + ', advance paid ' + esc(App.money(av.used)) + '</p>' : '') +
        (av.back ? '<p class="notice small">The bill is less than the advance. Give back to the customer: <b>' + esc(App.money(av.back)) + '</b></p>' : '') +
        '<div class="field-label">Payment mode</div>' +
        '<div class="pay-methods" role="radiogroup">' + PAY_METHODS.map(function (m) {
          return '<button class="pay-m" role="radio" data-m="' + m.id + '">' + m.label + '</button>';
        }).join('') + '</div>' +
        '<div class="pay-pane" data-p="cash">' +
          '<label class="field"><span>Cash received</span><input id="p-recv" class="input input-xl" type="number" inputmode="decimal" min="0" step="any" placeholder="' + esc(Pricing.trimNum(due, 2)) + '"></label>' +
          '<div class="chips">' + Pricing.cashSuggestions(due).map(function (v, i) {
            return '<button class="chip" data-recv="' + v + '">' + (i === 0 ? 'Exact ' : '') + esc(App.money(v, { auto: true })) + '</button>';
          }).join('') + '</div>' +
          '<div class="change" id="p-change"></div>' +
        '</div>' +
        '<div class="pay-pane" data-p="upi" hidden><div id="p-qr" class="pay-qr"></div></div>' +
        '<div class="pay-pane" data-p="card" hidden><p class="muted">Take ' + esc(App.money(due)) + ' on the card machine, then save the bill.</p></div>' +
        '<div class="pay-pane" data-p="due" hidden><p class="muted">The bill is saved as due. Record the payment later in Orders. Customer name is required.</p></div>' +
        '<div class="pay-more">' +
          '<div class="form-grid cols-4">' +
            '<label class="field"><span>Customer name</span><input id="p-name" class="input" value="' + esc(cart.customerName) + '" autocomplete="off"></label>' +
            '<label class="field"><span>Phone</span><input id="p-phone" class="input" inputmode="tel" value="' + esc(cart.customerPhone) + '" autocomplete="off"></label>' +
            '<label class="field"><span>Order type</span><select id="p-type" class="input">' + types.map(function (x) { return '<option ' + (x === cart.orderType ? 'selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select></label>' +
            '<label class="field"><span>Note</span><input id="p-note" class="input" value="' + esc(cart.note) + '" autocomplete="off"></label>' +
          '</div>' +
        '</div>' +
        '<p class="field-error" id="p-err" hidden></p>',
      // "Save bill" prints the KOT (when switched on); "Save and print bill" also prints the customer bill
      footer: (s.printKot ? '<span class="muted small foot-note">KOT prints automatically</span>' : '') +
        '<button class="btn" data-close>Cancel</button><button class="btn" id="p-save">Save bill</button><button class="btn btn-primary" id="p-print">Save and print bill <kbd>Enter</kbd></button>',
      onOpen: function (el, h) {
        var recv = $('#p-recv', el);
        function draw() {
          $$('.pay-m', el).forEach(function (b) { b.classList.toggle('on', b.dataset.m === st.method); });
          $$('.pay-pane', el).forEach(function (pn) { pn.hidden = pn.dataset.p !== st.method; });
          $$('[data-recv]', el).forEach(function (b) { b.classList.toggle('on', Number(b.dataset.recv) === st.received); });
          var ch = $('#p-change', el);
          if (st.received > 0) {
            var diff = Pricing.round2(st.received - due);
            ch.className = 'change ' + (diff < 0 ? 'short' : '');
            ch.innerHTML = diff >= 0
              ? '<span>Change to return</span><b>' + esc(App.money(diff)) + '</b>'
              : '<span>Balance due</span><b>' + esc(App.money(-diff)) + '</b>';
          } else ch.innerHTML = '';
          if (st.method === 'upi') {
            var q = $('#p-qr', el);
            if (!s.upiId) q.innerHTML = '<p class="muted">UPI ID is not set. Enter it in Settings, UPI payments, to show a QR code for the bill amount.</p>';
            else if (!q.dataset.done) {
              q.dataset.done = '1';
              q.innerHTML = '<div class="qr-box">' + Receipt.qrSvg(Receipt.upiLink(due, 'Bill')) + '</div><p>Scan with any UPI app to pay <b>' + esc(App.money(due)) + '</b><br><span class="muted small">' + esc(s.upiId) + '</span></p>';
            }
          }
        }
        el.addEventListener('click', function (e) {
          var m = e.target.closest('[data-m]');
          if (m) { st.method = m.dataset.m; draw(); if (st.method === 'cash') App.autoFocus(recv); if (st.method === 'due') $('#p-name', el).focus(); }
          var r = e.target.closest('[data-recv]');
          if (r) { st.received = Number(r.dataset.recv); recv.value = st.received; draw(); }
        });
        recv.addEventListener('input', function () { st.received = Math.max(0, App.num(recv.value)); draw(); });

        var saving = false;
        function finish(print) {
          if (saving) return; // double click or Enter pressed twice: save only one bill
          var err = $('#p-err', el);
          var name = $('#p-name', el).value.trim();
          if (st.method === 'due' && !name) {
            err.textContent = 'Customer name is required for a credit bill.'; err.hidden = false;
            $('#p-name', el).focus(); return;
          }
          if (st.method === 'cash' && st.received > 0 && st.received < due) {
            err.textContent = 'Cash received is less than the net amount. Balance: ' + App.money(due - st.received) + '.'; err.hidden = false; return;
          }
          cart.customerName = name;
          cart.customerPhone = $('#p-phone', el).value.trim();
          cart.orderType = $('#p-type', el).value;
          cart.note = $('#p-note', el).value.trim();
          $('#p-save', el).disabled = $('#p-print', el).disabled = true;
          saving = true;
          var editing = !!cart.edit;
          saveOrder(st, t).then(function (order) {
            h.close();
            var msg = 'Bill ' + (App.settings.billPrefix || '') + order.billNo + (editing ? ' updated.' : ' saved.');
            if (order.payment === 'cash' && order.change > 0) msg += ' Change: ' + App.money(order.change);
            App.toast(msg, 'ok');
            Receipt.printSaved(order, { bill: print, kot: !!App.settings.printKot, edited: editing });
          }).catch(function (e2) {
            console.error(e2);
            err.textContent = 'Could not save the bill: ' + (e2 && e2.message); err.hidden = false;
            $('#p-save', el).disabled = $('#p-print', el).disabled = false;
            saving = false;
          });
        }
        $('#p-save', el).addEventListener('click', function () { finish(false); });
        $('#p-print', el).addEventListener('click', function () { finish(true); });
        el.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'SUMMARY') { e.preventDefault(); finish(true); }
        });
        draw();
        setTimeout(function () { App.autoFocus(recv); }, 30);
      }
    });
  }

  function saveOrder(st, t) {
    var s = App.settings;
    var others = cart.items.some(function (it) { return window.Combo && Combo.isOther(it.productId); });
    if (others && !combo()) return Promise.reject(new Error('this bill has items of the other shop, but combined billing is off. Remove those items or turn combined billing on in Settings, Shop details.'));
    var ed = cart.edit, adv = cart.advance, av = advanceOf(t);
    var ready = adv && !ed ? Advance.checkOpen(adv.id) : Promise.resolve(); // never billed twice
    var number = ed ? Promise.resolve({ n: ed.billNo, total: ed.serial }) : ready.then(App.nextBillNo);
    return number.then(function (counter) {
      var now = Date.now();
      var cash = st.method === 'cash';
      var received = cash ? (st.received > 0 ? st.received : av.left) : 0;
      var order = {
        id: ed ? ed.id : App.uid(),
        billNo: counter.n,
        serial: counter.total,
        createdAt: ed ? ed.createdAt : now,
        day: ed ? ed.day : App.dateKey(now),
        items: cart.items.map(function (it) {
          return { productId: it.productId, name: it.name, type: it.type, per: it.per, unit: it.unit, price: it.price, qty: it.qty, amount: it.amount, note: it.note || '', packs: Pricing.packsOf(it) };
        }),
        subtotal: t.subtotal,
        discountType: cart.discountType, discountValue: cart.discountValue, discount: t.discount,
        taxRate: s.taxEnabled ? s.taxRate : 0, taxInclusive: !!s.taxInclusive, taxLabel: s.taxLabel, tax: t.tax,
        roundOff: t.roundOff,
        total: t.total,
        payment: st.method === 'due' ? 'due' : st.method,
        status: st.method === 'due' ? 'due' : 'paid',
        cashReceived: cash ? Pricing.round2(received) : 0,
        change: cash ? Pricing.round2(received - av.left) : 0,
        customerName: cart.customerName, customerPhone: cart.customerPhone,
        orderType: cart.orderType, note: cart.note
      };
      if (adv) order.advanceId = adv.id;
      if (av.used) { order.advance = av.used; order.advanceBy = adv.by; }
      if (ed) {
        order.editedAt = now;
        order.edits = (ed.edits || 0) + 1;
        // the bill as it was before this edit, for the Full report (last 20 edits)
        order.editLog = (ed.log || []).concat(ed.before ? [Object.assign({ at: now }, ed.before)] : []).slice(-20);
        if (order.status === 'paid' && ed.status === 'paid' && ed.paidAt) order.paidAt = ed.paidAt;
      }
      Sync.made();
      var save = function () {
        return others
          ? Combo.saveBill(order, ed && ed.keep)
          : DB.put('orders', order).then(function () { return App.adjustStock(order.items, -1); }).then(function () { return order; });
      };
      // an edited bill: its old parts (both shops for a combined bill) go first, with their stock
      var saved = ed ? Combo.removeParts(ed.old).then(save) : save().catch(function (err) {
        // not saved: give the number back so no bill number is skipped (only if no part of it was saved)
        return DB.get('orders', order.id).catch(function () { return null; }).then(function (x) {
          return x ? null : App.releaseBillNo(counter);
        }).then(function () { throw err; });
      });
      return saved.then(function (o2) {
        if (!adv || (ed && !av.back)) return o2;
        return Advance.billed(adv.id, order, av.back).then(function () { return o2; }, function (e) { console.error(e); return o2; });
      }).then(function (o2) {
        order = o2;
        ui.lastOrder = order;
        // a combined bill with only the other shop's items is not in this shop's orders
        if (!order.combo || order.combo.id === order.id) DB.setKV('lastOrderId', order.id);
        else { DB.setKV('lastOrderId', ''); DB.setKV('lastComboBill', order); }
        clearCart();
        if (root) { $('.billing', root).classList.remove('show-cart'); renderGrid(); }
        App.updateStatus();
        return order;
      });
    });
  }

  function editNo() { return cart.edit ? (App.settings.billPrefix || '') + cart.edit.billNo : ''; }

  /**
   * Orders > Edit bill: the saved bill comes back to this screen with its items. Saving it keeps the
   * bill number, date and time; the KOT is printed again marked "Edited".
   */
  App.editBill = function (o) {
    if (!o || o.status === 'cancelled') return Promise.resolve(false);
    var here = DB.shops.current();
    var full = o.combo && o.combo.full ? o.combo.full : o;
    if (!o.combo && window.Combo && Combo.mainTab) {
      App.toast('Bills are made and edited in the ' + Combo.mainTab.name + ' tab while combined billing is on.', 'warn');
      return Promise.resolve(false);
    }
    if (o.combo) {
      var mainHere = window.Combo && Combo.active() && o.combo.shops.every(function (x) { return x.shop === here || (Combo.partner && x.shop === Combo.partner.id); });
      if (!mainHere) {
        var mainPart = o.combo.shops[0] || {};
        App.toast('This is a combined bill. Edit it in the ' + (mainPart.name || 'other shop') + ' tab, where combined bills are made.', 'warn');
        return Promise.resolve(false);
      }
    }
    return App.requirePin('Enter the owner PIN to edit a bill.').then(function (ok) {
      if (!ok) return false;
      if (cart.edit && cart.edit.id !== o.id) {
        return App.confirm('Bill ' + editNo() + ' is being edited. Stop that edit and edit this bill?', { ok: 'Edit this bill', title: 'Edit bill' })
          .then(function (yes) { return yes ? start() : false; });
      }
      return start();
    });
    function start() {
      if (cart.items.length && !cart.edit) {
        // the bill on the screen is kept on hold
        var t = totals();
        App.held.push({ id: cart.heldId || App.uid(), label: cart.customerName || 'Parked ' + App.fmtTime(Date.now()), createdAt: Date.now(), total: t.total, cart: JSON.parse(JSON.stringify(cart)) });
        App.saveHeld();
        App.toast('The open bill was put on hold.');
      }
      var otherName = o.combo ? (o.combo.shops.find(function (x) { return x.shop !== here; }) || {}).name : null;
      cart = emptyCart();
      cart.items = full.items.map(function (it) {
        var line = Object.assign({}, it, { lineId: App.uid(), byAmount: false });
        if (o.combo && otherName && it.shopName === otherName) line.productId = Combo.mark(it.productId);
        delete line.shopName;
        return line;
      });
      cart.discountType = full.discountType || 'flat';
      cart.discountValue = full.discountValue || 0;
      cart.customerName = full.customerName || '';
      cart.customerPhone = full.customerPhone || '';
      cart.note = full.note || '';
      cart.orderType = full.orderType || cart.orderType;
      if (full.advanceId) cart.advance = { id: full.advanceId, amount: full.advance || 0, by: full.advanceBy, billed: true };
      cart.edit = {
        id: o.combo ? o.combo.id : o.id,
        billNo: o.billNo, serial: o.serial, createdAt: o.createdAt, day: o.day || App.dateKey(o.createdAt),
        payment: o.payment, status: o.status, paidAt: o.paidAt, edits: o.edits || 0,
        log: full.editLog || o.editLog || [],
        before: {
          items: full.items.map(function (it) { return { name: it.name, qty: Pricing.lineQty(it), amount: it.amount }; }),
          discount: full.discount || 0, total: full.total, payment: o.payment, status: o.status
        },
        old: { id: o.id, combo: o.combo ? { shops: o.combo.shops } : null },
        // each shop's part keeps its id, so the bill stays the same bill everywhere
        keep: o.combo ? o.combo.shops.reduce(function (m, x) { m[x.shop] = x.orderId; return m; }, {}) : {}
      };
      persist();
      App.go('billing');
      if (root) changed();
      return true;
    }
  };

  function reprintLast() {
    var p = ui.lastOrder ? Promise.resolve(ui.lastOrder)
      : DB.getKV('lastOrderId', null).then(function (id) { return id ? DB.get('orders', id) : DB.getKV('lastComboBill', null); });
    p.then(function (o) {
      if (!o) { App.toast('No saved bill to reprint.'); return; }
      ui.lastOrder = o;
      Receipt.print(o, { copy: 'Reprint' });
    });
  }

  // ------------------------------------------------------------------ keyboard
  function onKey(e) {
    var inField = /INPUT|SELECT|TEXTAREA/.test(document.activeElement && document.activeElement.tagName);
    if (e.key === 'F2' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); openPay(); return; }
    if (e.key === 'F4') { e.preventDefault(); holdCart(); return; }
    if (e.key === 'F6') { e.preventDefault(); openDiscount(); return; }
    if (e.key === 'F8') { e.preventDefault(); openHeld(); return; }
    if (e.key === 'F9') { e.preventDefault(); var sb = $('#b-search', root); if (sb) { sb.focus(); sb.select(); } return; }
    if (!inField && (e.key === '/' || (e.key.length === 1 && /[a-z]/i.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey))) {
      var s = $('#b-search', root);
      if (s) { s.focus(); if (e.key === '/') e.preventDefault(); }
    }
  }

  App.pages.billing = {
    keys: 'F9 Search   F2 Pay   F4 Hold   F6 Discount   F8 Held bills   Esc Close',
    render: render,
    onKey: onKey,
    leave: function () { root = null; }
  };

  // restore an unfinished bill after a refresh
  App.restoreCart = function () {
    return DB.getKV('cart', null).then(function (c) {
      if (c && c.items) { cart = Object.assign(emptyCart(), c); if (cart.advance && !cart.edit && !cart.items.length) { cart = emptyCart(); persist(); } if (root) changed(); }
    });
  };
})();
