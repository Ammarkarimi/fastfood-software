/*
 * Products / menu management: add, edit, prices per kg / per 100 g / per piece, stock.
 */
(function () {
  'use strict';
  var esc = App.esc, $ = App.$, $$ = App.$$;
  var ui = { q: '', cat: 'All' };
  var root = null;

  var EMOJIS = ['🟨', '🧽', '⬜', '🥨', '🌀', '🍃', '🍥', '〰️', '🥣', '🌶️', '🥟', '🟤', '🍔', '🥯', '🍽️', '🥛', '☕', '🫗', '🟩', '🍟',
    '🍕', '🌯', '🌮', '🥪', '🍞', '🧁', '🍩', '🍪', '🍰', '🍦', '🍨', '🥤', '🧃', '🍋', '🥭', '🍌', '🥜', '🍿', '🧀', '🥔', '🍳', '🍜', '🍛', '🍚', '🫓', '🥗'];
  var COLORS = ['#f2c14e', '#f4a259', '#e76f51', '#d62828', '#bc6c25', '#c08552', '#e9c46a', '#8cb369', '#2a9d8f', '#90be6d', '#cfe8ef', '#a5a6f6', '#f7a1c4', '#e9e4d4'];

  function render(el) {
    root = el;
    el.innerHTML =
      '<div class="page-head">' +
        '<div><h1>Products</h1><p class="muted">Set a price per kg, per 100 g or per piece. The billing screen works out the price for any quantity.</p></div>' +
        '<div class="head-actions">' +
          '<button class="btn" id="p-bulk">📈 Change prices</button>' +
          '<button class="btn btn-primary" id="p-add">＋ Add item</button>' +
        '</div>' +
      '</div>' +
      '<div class="toolbar">' +
        '<label class="search"><span aria-hidden="true">🔍</span><input id="p-q" type="search" placeholder="Search products" value="' + esc(ui.q) + '"></label>' +
        '<select id="p-cat" class="input input-sm" aria-label="Category"></select>' +
      '</div>' +
      '<div id="p-list"></div>';
    $('#p-add', el).addEventListener('click', function () { openForm(null); });
    $('#p-bulk', el).addEventListener('click', bulkPrice);
    $('#p-q', el).addEventListener('input', function (e) { ui.q = e.target.value; drawList(); });
    $('#p-cat', el).addEventListener('change', function (e) { ui.cat = e.target.value; drawList(); });
    $('#p-list', el).addEventListener('click', onListClick);
    $('#p-list', el).addEventListener('change', onListChange);
    drawList();
  }

  function drawCats() {
    var cats = App.categories();
    if (ui.cat !== 'All' && cats.indexOf(ui.cat) < 0) ui.cat = 'All';
    $('#p-cat', root).innerHTML = ['All'].concat(cats).map(function (c) {
      return '<option value="' + esc(c) + '" ' + (c === ui.cat ? 'selected' : '') + '>' + (c === 'All' ? 'All categories' : esc(c)) + '</option>';
    }).join('');
  }

  function stockText(p) {
    if (!p.trackStock) return '<span class="muted small">not tracked</span>';
    var st = Number(p.stock) || 0;
    var cls = st <= 0 ? 'bad' : (p.lowStock && st <= p.lowStock ? 'warn' : 'good');
    return '<span class="stock ' + cls + '">' + esc(Pricing.formatQty(p.type, Math.max(0, st), p.unit)) + '</span>';
  }

  function drawList() {
    if (!root) return;
    drawCats();
    var q = ui.q.trim().toLowerCase();
    var list = App.sortedProducts().filter(function (p) {
      if (ui.cat !== 'All' && p.category !== ui.cat) return false;
      return !q || (p.name + ' ' + (p.category || '') + ' ' + (p.code || '')).toLowerCase().indexOf(q) >= 0;
    });
    var box = $('#p-list', root);
    if (!App.products.length) {
      box.innerHTML = '<div class="empty"><div class="big-emoji">🍽️</div><h2>No items yet</h2><p>Add the things you sell — for example “Khaman, ₹240 per kg” or “Samosa, ₹15 per piece”.</p>' +
        '<p><button class="btn btn-primary" data-act="add">＋ Add item</button> <button class="btn" data-act="sample">Load sample menu</button></p></div>';
      return;
    }
    if (!list.length) { box.innerHTML = '<div class="empty small">No product matches.</div>'; return; }
    var cur = esc(App.settings.currency);
    box.innerHTML = '<div class="table-wrap"><table class="table products-table"><thead><tr>' +
      '<th></th><th>Item</th><th>Sold</th><th class="num">Price</th><th>Stock</th><th>On menu</th><th></th></tr></thead><tbody>' +
      list.map(function (p) {
        return '<tr data-id="' + esc(p.id) + '" class="' + (p.active === false ? 'inactive' : '') + '">' +
          '<td><span class="dot-emoji" style="--tile:' + esc(p.color || '#f2c14e') + '">' + esc(p.emoji || '🍽️') + '</span></td>' +
          '<td><b>' + esc(p.name) + '</b><div class="muted small">' + esc(p.category || 'No category') + (p.code ? ' · ' + esc(p.code) : '') + '</div></td>' +
          '<td>' + (p.type === 'weight' ? '⚖️ Weight' : p.type === 'volume' ? '🥤 Volume' : '🔢 ' + esc(Pricing.perLabel(p))) + '</td>' +
          '<td class="num"><label class="price-edit"><span>' + cur + '</span><input class="input input-sm" type="number" inputmode="decimal" min="0" step="any" data-price value="' + esc(p.price) + '" aria-label="Price of ' + esc(p.name) + '"></label><div class="muted small">per ' + esc(Pricing.perLabel(p)) + '</div></td>' +
          '<td>' + stockText(p) + (p.trackStock ? ' <button class="link small" data-act="stock">＋ add</button>' : '') + '</td>' +
          '<td><label class="switch"><input type="checkbox" data-active ' + (p.active === false ? '' : 'checked') + '><span></span></label></td>' +
          '<td class="row-actions"><button class="icon-btn" data-act="edit" title="Edit">✎</button><button class="icon-btn" data-act="dup" title="Duplicate">⧉</button><button class="icon-btn" data-act="del" title="Delete">🗑</button></td>' +
        '</tr>';
      }).join('') + '</tbody></table></div>' +
      '<p class="muted small">' + App.products.length + ' items · Tip: change a price right in the list, it saves instantly.</p>';
  }

  function rowProduct(e) {
    var tr = e.target.closest('tr[data-id]');
    return tr && App.productById(tr.dataset.id);
  }

  function onListClick(e) {
    var act = e.target.closest('[data-act]');
    if (!act) return;
    var a = act.dataset.act;
    if (a === 'add') return openForm(null);
    if (a === 'sample') return App.loadSample().then(function () { App.toast('Sample menu loaded', 'ok'); drawList(); });
    var p = rowProduct(e);
    if (!p) return;
    if (a === 'edit') openForm(p);
    else if (a === 'dup') {
      var c = Object.assign({}, p, { id: App.uid(), name: p.name + ' (copy)', createdAt: Date.now() });
      App.saveProduct(c).then(function () { drawList(); openForm(c); });
    } else if (a === 'del') {
      App.confirm('Delete “' + p.name + '”? Old bills keep their details.', { ok: 'Delete', danger: true }).then(function (ok) {
        if (ok) App.deleteProduct(p.id).then(function () { App.toast('Deleted ' + p.name); drawList(); });
      });
    } else if (a === 'stock') addStock(p);
  }

  function onListChange(e) {
    var p = rowProduct(e);
    if (!p) return;
    if (e.target.matches('[data-price]')) {
      var v = App.num(e.target.value, -1);
      if (v < 0) { e.target.value = p.price; return; }
      p.price = Pricing.round2(v);
      App.saveProduct(p).then(function () { App.toast(p.name + ': ' + App.priceTag(p), 'ok'); });
    } else if (e.target.matches('[data-active]')) {
      p.active = e.target.checked;
      App.saveProduct(p).then(function () { drawList(); App.toast(p.name + (p.active ? ' is on the menu' : ' hidden from billing')); });
    }
  }

  // ------------------------------------------------------------------ add / edit form
  function bigUnitOf(type) { return type === 'weight' ? 'kg' : type === 'volume' ? 'L' : ''; }

  function openForm(p) {
    var isNew = !p;
    var d = Object.assign({ name: '', category: '', code: '', emoji: '🍽️', color: '#f2c14e', type: 'weight', per: 1000, unit: 'piece', price: '', active: true, trackStock: false, stock: 0, lowStock: 0 }, p || {});
    var cats = App.categories();
    var stockShown = Pricing.isMeasured(d.type) ? Pricing.round2((d.stock || 0) / 1000) : (d.stock || 0);
    var lowShown = Pricing.isMeasured(d.type) ? Pricing.round2((d.lowStock || 0) / 1000) : (d.lowStock || 0);

    var body =
      '<form id="pf" class="form-grid" autocomplete="off">' +
        '<label class="field span-2"><span>Item name *</span><input class="input input-lg" name="name" required value="' + esc(d.name) + '" placeholder="e.g. Khaman" autofocus></label>' +
        '<label class="field"><span>Category</span><input class="input" name="category" list="pf-cats" value="' + esc(d.category) + '" placeholder="e.g. Farsan"></label>' +
        '<datalist id="pf-cats">' + cats.map(function (c) { return '<option value="' + esc(c) + '">'; }).join('') + '</datalist>' +
        '<label class="field"><span>Short code (for quick search)</span><input class="input" name="code" value="' + esc(d.code || '') + '" placeholder="e.g. KH"></label>' +

        '<div class="field span-2"><span>How is it sold?</span><div class="type-cards">' +
          '<label class="type-card"><input type="radio" name="type" value="weight" ' + (d.type === 'weight' ? 'checked' : '') + '><span>⚖️ <b>By weight</b><small>grams / kg</small></span></label>' +
          '<label class="type-card"><input type="radio" name="type" value="count" ' + (d.type === 'count' ? 'checked' : '') + '><span>🔢 <b>By piece</b><small>piece, plate, dozen…</small></span></label>' +
          '<label class="type-card"><input type="radio" name="type" value="volume" ' + (d.type === 'volume' ? 'checked' : '') + '><span>🥤 <b>By volume</b><small>ml / litre</small></span></label>' +
        '</div></div>' +

        '<div class="field span-2"><span>Price *</span><div class="price-row">' +
          '<div class="input-affix"><span>' + esc(App.settings.currency) + '</span><input class="input input-lg" name="price" type="number" inputmode="decimal" min="0" step="any" required value="' + esc(d.price) + '" placeholder="0"></div>' +
          '<span class="per-word">per</span>' +
          '<select class="input input-lg" name="per" id="pf-per"></select>' +
        '</div><div class="price-help" id="pf-help"></div></div>' +

        '<div class="field span-2"><span>Icon</span><div class="emoji-row"><input class="input emoji-input" name="emoji" value="' + esc(d.emoji) + '" maxlength="4" aria-label="Emoji">' +
          '<div class="emoji-pick">' + EMOJIS.map(function (x) { return '<button type="button" data-emoji="' + x + '">' + x + '</button>'; }).join('') + '</div></div></div>' +
        '<div class="field span-2"><span>Colour</span><div class="swatches">' + COLORS.map(function (c) {
          return '<label class="swatch" style="--c:' + c + '"><input type="radio" name="color" value="' + c + '" ' + (c === d.color ? 'checked' : '') + '><span></span></label>';
        }).join('') + '</div></div>' +

        '<div class="field span-2 box">' +
          '<label class="check"><input type="checkbox" name="trackStock" ' + (d.trackStock ? 'checked' : '') + '> Track stock (reduce automatically on every sale)</label>' +
          '<div class="form-grid stock-fields" ' + (d.trackStock ? '' : 'hidden') + '>' +
            '<label class="field"><span>Stock now (<b class="pf-su">' + esc(bigUnitOf(d.type) || 'units') + '</b>)</span><input class="input" name="stock" type="number" inputmode="decimal" step="any" value="' + esc(stockShown) + '"></label>' +
            '<label class="field"><span>Warn when below (<b class="pf-su">' + esc(bigUnitOf(d.type) || 'units') + '</b>)</span><input class="input" name="lowStock" type="number" inputmode="decimal" min="0" step="any" value="' + esc(lowShown) + '"></label>' +
          '</div>' +
        '</div>' +
        '<label class="check span-2"><input type="checkbox" name="active" ' + (d.active === false ? '' : 'checked') + '> Show on billing screen</label>' +
      '</form>';

    App.modal({
      title: isNew ? 'Add item' : 'Edit ' + d.name,
      size: 'lg',
      body: body,
      footer: (isNew ? '' : '<button class="btn btn-danger-ghost" data-del>Delete</button><span class="spacer"></span>') +
        '<button class="btn" data-close>Cancel</button>' +
        (isNew ? '<button class="btn" data-again>Save &amp; add another</button>' : '') +
        '<button class="btn btn-primary" data-save>Save</button>',
      onOpen: function (el, h) {
        var form = $('#pf', el);
        var lastType = d.type;
        function type() { return form.querySelector('[name=type]:checked').value; }
        function fillPer(keep) {
          var t = type(), sel = $('#pf-per', el), opts;
          if (t === 'count') {
            opts = Object.keys(Pricing.COUNT_UNITS).map(function (k) { return [k, Pricing.COUNT_UNITS[k].one]; });
          } else {
            opts = (t === 'weight' ? Pricing.WEIGHT_BASES : Pricing.VOLUME_BASES).map(function (b) {
              return [b, Pricing.perLabel({ type: t, per: b })];
            });
          }
          var want = keep != null ? String(keep) : sel.value;
          sel.innerHTML = opts.map(function (o) { return '<option value="' + o[0] + '">' + esc(o[1]) + '</option>'; }).join('');
          if (opts.some(function (o) { return String(o[0]) === want; })) sel.value = want;
          $$('.pf-su', el).forEach(function (b) { b.textContent = bigUnitOf(t) || 'units'; });
        }
        function draft() {
          var t = type(), per = $('#pf-per', el).value;
          return { type: t, per: t === 'count' ? 1 : Number(per), unit: t === 'count' ? per : undefined, price: App.num(form.elements.price.value) };
        }
        function help() {
          var x = draft();
          var out = '';
          if (x.price > 0) {
            if (x.type === 'weight') {
              out = [100, 250, 500, 1000].map(function (g) { return '<span><b>' + esc(Pricing.formatQty('weight', g)) + '</b> = ' + esc(App.money(Pricing.amountFor(x, g))) + '</span>'; }).join('');
            } else if (x.type === 'volume') {
              out = [100, 250, 500, 1000].map(function (g) { return '<span><b>' + esc(Pricing.formatQty('volume', g)) + '</b> = ' + esc(App.money(Pricing.amountFor(x, g))) + '</span>'; }).join('');
            } else {
              out = [1, 2, 5, 10].map(function (n) { return '<span><b>' + esc(Pricing.formatQty('count', n, x.unit)) + '</b> = ' + esc(App.money(Pricing.amountFor(x, n))) + '</span>'; }).join('');
            }
          }
          $('#pf-help', el).innerHTML = out ? '<span class="muted">Customer pays:</span>' + out : '';
        }
        fillPer(d.type === 'count' ? d.unit : d.per);
        help();

        form.addEventListener('change', function (e) {
          if (e.target.name === 'type') {
            var t = type();
            fillPer(t === 'count' ? 'piece' : 1000);
            // stock is entered in kg / L / units – convert what is typed
            if (Pricing.isMeasured(t) !== Pricing.isMeasured(lastType)) { form.elements.stock.value = 0; form.elements.lowStock.value = 0; }
            lastType = t;
          }
          if (e.target.name === 'trackStock') $('.stock-fields', el).hidden = !e.target.checked;
          help();
        });
        form.addEventListener('input', help);
        el.addEventListener('click', function (e) {
          var em = e.target.closest('[data-emoji]');
          if (em) { form.elements.emoji.value = em.dataset.emoji; }
        });

        function save(again) {
          if (!form.reportValidity()) return;
          var x = draft();
          var name = form.elements.name.value.trim();
          if (!name) return;
          var dup = App.products.find(function (o) { return o.name.toLowerCase() === name.toLowerCase() && (!p || o.id !== p.id); });
          var measured = Pricing.isMeasured(x.type);
          var prod = Object.assign({}, p || { id: App.uid(), createdAt: Date.now(), sort: App.products.length }, {
            name: name,
            category: form.elements.category.value.trim(),
            code: form.elements.code.value.trim(),
            type: x.type, per: x.per, unit: x.type === 'count' ? x.unit : undefined,
            price: Pricing.round2(x.price),
            emoji: form.elements.emoji.value.trim() || '🍽️',
            color: (form.querySelector('[name=color]:checked') || {}).value || d.color,
            active: form.elements.active.checked,
            trackStock: form.elements.trackStock.checked,
            stock: Pricing.round2(App.num(form.elements.stock.value) * (measured ? 1000 : 1)),
            lowStock: Pricing.round2(App.num(form.elements.lowStock.value) * (measured ? 1000 : 1))
          });
          if (!prod.unit) delete prod.unit;
          App.saveProduct(prod).then(function () {
            App.toast((isNew ? 'Added ' : 'Saved ') + prod.name + ' · ' + App.priceTag(prod) + (dup ? ' (note: another item has the same name)' : ''), 'ok');
            h.close();
            drawList();
            if (again) openForm(null);
          });
        }
        $('[data-save]', el).addEventListener('click', function () { save(false); });
        var ag = $('[data-again]', el);
        if (ag) ag.addEventListener('click', function () { save(true); });
        form.addEventListener('submit', function (e) { e.preventDefault(); save(false); });
        var del = $('[data-del]', el);
        if (del) del.addEventListener('click', function () {
          App.confirm('Delete “' + p.name + '”?', { ok: 'Delete', danger: true }).then(function (ok) {
            if (ok) App.deleteProduct(p.id).then(function () { h.close(); drawList(); App.toast('Deleted ' + p.name); });
          });
        });
      }
    });
  }

  function addStock(p) {
    var measured = Pricing.isMeasured(p.type);
    var unit = measured ? bigUnitOf(p.type) : Pricing.perLabel(p) + 's';
    App.prompt('How much ' + p.name + ' did you add? (in ' + unit + ')', {
      title: 'Add stock · ' + p.name,
      type: 'number', inputmode: 'decimal', placeholder: measured ? 'e.g. 5' : 'e.g. 50', ok: 'Add stock'
    }).then(function (v) {
      if (v === null) return;
      var n = App.num(v);
      if (!n) return;
      p.stock = Pricing.round2((Number(p.stock) || 0) + n * (measured ? 1000 : 1));
      App.saveProduct(p).then(function () {
        App.toast(p.name + ' stock: ' + Pricing.formatQty(p.type, p.stock, p.unit), 'ok');
        drawList();
      });
    });
  }

  function bulkPrice() {
    if (!App.products.length) return;
    var cats = App.categories();
    App.modal({
      title: 'Change many prices at once',
      size: 'sm',
      body: '<form id="bp" class="form-grid">' +
        '<label class="field span-2"><span>Which items</span><select class="input" name="cat"><option value="">All items</option>' +
          cats.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('') + '</select></label>' +
        '<label class="field"><span>Change by (%)</span><input class="input" name="pct" type="number" inputmode="decimal" step="any" placeholder="e.g. 10 or -5" required autofocus></label>' +
        '<label class="field"><span>Round to nearest</span><select class="input" name="round"><option value="1">' + esc(App.settings.currency) + '1</option><option value="5">' + esc(App.settings.currency) + '5</option><option value="10">' + esc(App.settings.currency) + '10</option><option value="0">No rounding</option></select></label>' +
        '<p class="muted small span-2">Example: 10 raises ₹240 to ₹264. Use a minus sign to lower prices.</p>' +
      '</form>',
      footer: '<button class="btn" data-close>Cancel</button><button class="btn btn-primary" form="bp">Update prices</button>',
      onOpen: function (el, h) {
        $('#bp', el).addEventListener('submit', function (e) {
          e.preventDefault();
          var f = new FormData(e.target);
          var pct = App.num(f.get('pct')), r = Number(f.get('round')), cat = f.get('cat');
          if (!pct) return;
          var list = App.products.filter(function (p) { return !cat || p.category === cat; });
          list.forEach(function (p) {
            var v = p.price * (1 + pct / 100);
            p.price = r > 0 ? Math.max(0, Math.round(v / r) * r) : Pricing.round2(Math.max(0, v));
            p.updatedAt = Date.now();
          });
          DB.putMany('products', list).then(function () {
            h.close(); drawList();
            App.toast(list.length + ' prices updated', 'ok');
          });
        });
      }
    });
  }

  App.pages.products = { render: render, leave: function () { root = null; } };
})();
