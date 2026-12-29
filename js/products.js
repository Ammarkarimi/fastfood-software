/*
 * Products / menu management: add, edit, prices per kg / per 100 g / per piece, stock.
 */
(function () {
  'use strict';
  var esc = App.esc, $ = App.$, $$ = App.$$;
  var ui = { q: '', cat: 'All' };
  var root = null;

  var COLORS = ['#c9a227', '#d4802a', '#c0502f', '#a83a3a', '#8a5a33', '#6f7d32', '#3f8a4f', '#2f8a83', '#3a78a8', '#4b5fb0', '#7653a6', '#a04a7d', '#6b7480'];

  function render(el) {
    root = el;
    el.innerHTML =
      '<div class="page-head">' +
        '<div><h1>Products</h1></div>' +
        '<div class="head-actions">' +
          (App.ownerMode ? '' : '<button class="btn" id="p-lost" title="Find items that are no longer in the list">' + Icons.svg('download') + 'Bring back items</button>') +
          '<button class="btn" id="p-photos" title="Give built-in photos to items that have none">' + Icons.svg('image') + 'Add missing photos</button>' +
          '<button class="btn" id="p-bulk">' + Icons.svg('trend') + 'Revise prices</button>' +
          '<button class="btn btn-primary" id="p-add">' + Icons.svg('plus') + 'New item</button>' +
        '</div>' +
      '</div>' +
      '<div class="toolbar">' +
        '<label class="search">' + Icons.svg('search') + '<input id="p-q" type="search" placeholder="Search by name, category or code" value="' + esc(ui.q) + '"></label>' +
        '<select id="p-cat" class="input input-sm" aria-label="Category"></select>' +
      '</div>' +
      '<div id="p-list"></div>';
    $('#p-add', el).addEventListener('click', function () { openForm(null); });
    $('#p-bulk', el).addEventListener('click', bulkPrice);
    if ($('#p-lost', el)) $('#p-lost', el).addEventListener('click', function () { Lost.open(drawList); });
    $('#p-q', el).addEventListener('input', function (e) { ui.q = e.target.value; drawList(); });
    $('#p-cat', el).addEventListener('change', function (e) { ui.cat = e.target.value; drawList(); });
    $('#p-photos', el).addEventListener('click', function () {
      App.matchLibraryPhotos().then(function (n) {
        var left = App.products.filter(function (p) { return !App.photoSrc(p.image); }).length;
        App.toast(n ? 'Photos added to ' + n + ' item' + (n === 1 ? '' : 's') + '.' + (left ? ' ' + left + ' still without a photo: open them to add one.' : '')
          : (left ? 'No built-in photo matches the remaining items. Open an item to take or choose a photo.' : 'All items have a photo.'), n ? 'ok' : '');
        drawList();
      });
    });
    $('#p-list', el).addEventListener('click', onListClick);
    $('#p-list', el).addEventListener('change', onListChange);
    drawList();
  }

  function drawCats() {
    var cats = App.categories();
    if (ui.cat !== 'All' && cats.indexOf(ui.cat) < 0) ui.cat = 'All';
    $('#p-cat', root).innerHTML = ['All'].concat(cats).map(function (c) {
      return '<option value="' + esc(c) + '" ' + (c === ui.cat ? 'selected' : '') + '>' + (c === 'All' ? 'All categories' : esc(App.nameCase(c))) + '</option>';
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
    if (!App.products.length && App.ownerMode) {
      box.innerHTML = '<div class="empty"><h2>No items received from this shop yet</h2><p class="muted">The item list appears here after the shop\'s billing app has been online with the owner dashboard turned on.</p></div>';
      return;
    }
    if (!App.products.length) {
      box.innerHTML = '<div class="empty"><h2>No items in the menu</h2><p class="muted">Add each item with its price, for example Khaman at ' + esc(App.money(240, { auto: true })) + ' per kg or Samosa at ' + esc(App.money(15, { auto: true })) + ' per piece.</p>' +
        '<p><button class="btn btn-primary" data-act="add">New item</button> <button class="btn" data-act="sample">Add sample menu</button></p></div>';
      return;
    }
    if (!list.length) { box.innerHTML = '<div class="empty small">No matching items.</div>'; return; }
    var cur = esc(App.settings.currency);
    box.innerHTML = '<div class="table-wrap"><table class="table products-table"><thead><tr>' +
      '<th>Item</th><th>Category</th><th>Code</th><th>Sold by</th><th class="num">Rate</th><th>Stock</th><th>Active</th><th></th></tr></thead><tbody>' +
      list.map(function (p) {
        return '<tr data-id="' + esc(p.id) + '" class="' + (p.active === false ? 'inactive' : '') + '">' +
          '<td><button class="item-cell" data-act="edit" title="Edit">' + App.photoHtml(p, 'list-ph') + '<b class="notranslate">' + esc(App.nameCase(p.name)) + '</b></button></td>' +
          '<td>' + esc(App.nameCase(p.category) || '-') + '</td>' +
          '<td>' + esc(p.code || '') + '</td>' +
          '<td>' + (p.type === 'weight' ? 'Weight' : p.type === 'volume' ? 'Volume' : 'Count') + '</td>' +
          '<td class="num"><label class="price-edit"><span>' + cur + '</span><input class="input input-sm" type="number" inputmode="decimal" min="0" step="any" data-price value="' + (Pricing.asksPrice(p) ? '' : esc(p.price)) + '" placeholder="Ask" aria-label="Rate of ' + esc(p.name) + '"><span class="per">/ ' + esc(Pricing.perLabel(p)) + '</span></label></td>' +
          '<td>' + stockText(p) + (p.trackStock && !App.ownerMode ? ' <button class="link small" data-act="stock">Add stock</button>' : '') + '</td>' +
          '<td><label class="switch" title="Show on billing screen"><input type="checkbox" data-active ' + (p.active === false ? '' : 'checked') + '><span></span></label></td>' +
          '<td class="row-actions"><button class="icon-btn" data-act="edit" title="Edit">' + Icons.svg('edit') + '</button><button class="icon-btn" data-act="dup" title="Duplicate">' + Icons.svg('copy') + '</button><button class="icon-btn" data-act="del" title="Delete">' + Icons.svg('trash') + '</button></td>' +
        '</tr>';
      }).join('') + '</tbody></table></div>' +
      '<p class="muted small table-note">' + list.length + ' of ' + App.products.length + ' items. ' +
      (App.ownerMode ? 'Changes are saved here at once and reach the shop the next time its billing app is online (within about ' + (App.syncMinutes || 60) + ' minutes while it is in use). Stock shown is from the last update.' : 'Rates edited in the list are saved immediately.') + '</p>';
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
    if (a === 'sample') return App.loadSample().then(function () { App.toast('Sample menu added', 'ok'); drawList(); });
    var p = rowProduct(e);
    if (!p) return;
    if (a === 'edit') openForm(p);
    else if (a === 'dup') {
      var c = Object.assign({}, p, { id: App.uid(), name: p.name + ' (copy)', createdAt: Date.now() });
      App.saveProduct(c).then(function () { drawList(); openForm(c); });
    } else if (a === 'del') {
      App.confirm('Delete "' + p.name + '"? Saved bills are not affected.', { ok: 'Delete', danger: true }).then(function (ok) {
        if (ok) App.deleteProduct(p.id).then(function () { App.toast('Deleted ' + p.name); drawList(); });
      });
    } else if (a === 'stock') addStock(p);
  }

  function onListChange(e) {
    var p = rowProduct(e);
    if (!p) return;
    if (e.target.matches('[data-price]')) {
      var v = App.num(e.target.value, -1);
      if (v < 0) { e.target.value = Pricing.asksPrice(p) ? '' : p.price; return; }
      p.price = Pricing.round2(v);
      App.saveProduct(p).then(function () { App.toast(p.name + ': ' + App.priceTag(p), 'ok'); });
    } else if (e.target.matches('[data-active]')) {
      p.active = e.target.checked;
      App.saveProduct(p).then(function () { drawList(); App.toast(p.name + (p.active ? ' shown on billing screen' : ' hidden from billing screen')); });
    }
  }

  // ------------------------------------------------------------------ add / edit form
  function bigUnitOf(type) { return type === 'weight' ? 'kg' : type === 'volume' ? 'L' : ''; }

  function openForm(p) {
    var isNew = !p;
    var d = Object.assign({ name: '', category: '', code: '', color: '#c9a227', type: 'weight', per: 1000, unit: 'piece', price: '', active: true, trackStock: false, stock: 0, lowStock: 0 }, p || {});
    var cats = App.categories();
    var stockShown = Pricing.isMeasured(d.type) ? Pricing.round2((d.stock || 0) / 1000) : (d.stock || 0);
    var lowShown = Pricing.isMeasured(d.type) ? Pricing.round2((d.lowStock || 0) / 1000) : (d.lowStock || 0);

    var body =
      '<form id="pf" class="form-grid" autocomplete="off">' +
        '<label class="field span-2"><span>Item name *</span><input class="input input-lg" name="name" required value="' + esc(d.name) + '" placeholder="e.g. Khaman" autofocus></label>' +
        '<label class="field"><span>Category</span><input class="input" name="category" list="pf-cats" value="' + esc(d.category) + '" placeholder="e.g. Farsan"></label>' +
        '<datalist id="pf-cats">' + cats.map(function (c) { return '<option value="' + esc(c) + '">'; }).join('') + '</datalist>' +
        '<label class="field"><span>Item code</span><input class="input" name="code" value="' + esc(d.code || '') + '" placeholder="e.g. KH"></label>' +

        '<div class="field span-2"><span>Sold by</span><div class="type-cards">' +
          '<label class="type-card"><input type="radio" name="type" value="weight" ' + (d.type === 'weight' ? 'checked' : '') + '><span><b>Weight</b><small>g / kg</small></span></label>' +
          '<label class="type-card"><input type="radio" name="type" value="count" ' + (d.type === 'count' ? 'checked' : '') + '><span><b>Count</b><small>piece, plate, dozen</small></span></label>' +
          '<label class="type-card"><input type="radio" name="type" value="volume" ' + (d.type === 'volume' ? 'checked' : '') + '><span><b>Volume</b><small>ml / litre</small></span></label>' +
        '</div></div>' +

        '<div class="field span-2"><span>Rate</span><div class="price-row">' +
          '<div class="input-affix"><span>' + esc(App.settings.currency) + '</span><input class="input input-lg" name="price" type="number" inputmode="decimal" min="0" step="any" value="' + (p && Pricing.asksPrice(p) ? '' : esc(d.price)) + '" placeholder="0"></div>' +
          '<span class="per-word">per</span>' +
          '<select class="input input-lg" name="per" id="pf-per"></select>' +
        '</div><div class="price-help" id="pf-help"></div></div>' +

        '<div class="field span-2"><span>Photo</span><div class="photo-row">' +
          '<div id="pf-photo"></div>' +
          '<div class="photo-actions">' +
            (App.touch ? '<label class="btn">' + Icons.svg('camera') + 'Take photo<input type="file" accept="image/*" capture="environment" data-photo hidden></label>' : '') +
            '<label class="btn">' + Icons.svg('upload') + (App.touch ? 'From gallery' : 'Choose photo') + '<input type="file" accept="image/*" data-photo hidden></label>' +
            '<button type="button" class="btn" data-lib>' + Icons.svg('image') + 'Photo library</button>' +
            '<button type="button" class="btn btn-danger-ghost" data-nophoto>Remove</button>' +
            '<small class="muted">Shown on the billing screen, so staff can find the item without reading.</small>' +
          '</div></div></div>' +
        '<div class="field span-2"><span>Button colour</span><div class="swatches">' + COLORS.map(function (c) {
          return '<label class="swatch" style="--c:' + c + '"><input type="radio" name="color" value="' + c + '" ' + (c === d.color ? 'checked' : '') + '><span></span></label>';
        }).join('') + '</div></div>' +

        '<div class="field span-2 box">' +
          '<label class="check"><input type="checkbox" name="trackStock" ' + (d.trackStock ? 'checked' : '') + '> Maintain stock (reduced on every sale)</label>' +
          '<div class="form-grid stock-fields" ' + (d.trackStock ? '' : 'hidden') + '>' +
            '<label class="field"><span>Stock now (<b class="pf-su">' + esc(bigUnitOf(d.type) || 'units') + '</b>)</span><input class="input" name="stock" type="number" inputmode="decimal" step="any" value="' + esc(stockShown) + '"></label>' +
            '<label class="field"><span>Warn when below (<b class="pf-su">' + esc(bigUnitOf(d.type) || 'units') + '</b>)</span><input class="input" name="lowStock" type="number" inputmode="decimal" min="0" step="any" value="' + esc(lowShown) + '"></label>' +
          '</div>' +
        '</div>' +
        '<label class="check span-2"><input type="checkbox" name="active" ' + (d.active === false ? '' : 'checked') + '> Show on billing screen</label>' +
      '</form>';

    App.modal({
      title: isNew ? 'New item' : 'Edit item',
      size: 'lg',
      body: body,
      footer: (isNew ? '' : '<button class="btn btn-danger-ghost" data-del>Delete</button><span class="spacer"></span>') +
        '<button class="btn" data-close>Cancel</button>' +
        (isNew ? '<button class="btn" data-again>Save and new</button>' : '') +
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
          $('#pf-help', el).innerHTML = out ? '<span class="muted">Amount for:</span>' + out : '';
        }
        fillPer(d.type === 'count' ? d.unit : d.per);

        // photo: a typed name that matches a built-in photo fills it in, until the owner picks one
        var photo = App.photoSrc(d.image) ? d.image : '';
        var photoAuto = !photo;
        if (!photo && d.name) photo = App.libraryMatch(d.name);
        function drawPhoto() {
          $('#pf-photo', el).innerHTML = App.photoHtml({ name: form.elements.name.value || '?', color: (form.querySelector('[name=color]:checked') || {}).value || d.color, image: photo }, 'photo-big');
          $('[data-nophoto]', el).hidden = !photo;
        }
        form.elements.name.addEventListener('input', function () {
          if (photoAuto) photo = App.libraryMatch(form.elements.name.value);
          drawPhoto();
        });
        el.querySelectorAll('[data-photo]').forEach(function (inp) {
          inp.addEventListener('change', function () {
            var file = inp.files && inp.files[0];
            inp.value = '';
            if (!file) return;
            App.imageFromFile(file).then(function (src) { photo = src; photoAuto = false; drawPhoto(); })
              .catch(function (err) { App.toast(err.message, 'warn'); });
          });
        });
        $('[data-lib]', el).addEventListener('click', function () {
          App.pickLibraryPhoto(photo).then(function (id) { if (id) { photo = id; photoAuto = false; drawPhoto(); } });
        });
        $('[data-nophoto]', el).addEventListener('click', function () { photo = ''; photoAuto = false; drawPhoto(); });
        form.addEventListener('change', function (e) { if (e.target.name === 'color') drawPhoto(); });
        drawPhoto();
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

        var saving = false;
        /** No price typed: enter it now, or have billing ask for it every time (sold by count, saved with rate 0). */
        function noPrice(again) {
          var t = type(), name = form.elements.name.value.trim();
          App.confirm('No price is entered for "' + name + '". Should billing ask for the price every time this item is sold?' +
            (t === 'count' ? '' : ' It will then be sold by count (1, 2, 3), not by ' + t + '.'),
          { title: 'Price is empty', ok: 'Ask price at billing', cancel: 'Enter price now' }).then(function (ok) {
            if (!ok) { form.elements.price.focus(); return; }
            if (t !== 'count') {
              form.querySelector('[name=type][value=count]').checked = true;
              fillPer('piece');
              form.elements.stock.value = 0; form.elements.lowStock.value = 0;
            }
            save(again, true);
          });
        }
        function save(again, askAtBilling) {
          if (saving) return; // double click: create the item once
          if (!form.reportValidity()) return;
          var x = draft();
          if (!(x.price > 0) && !askAtBilling && !(p && Pricing.asksPrice(p) && x.type === 'count')) {
            if (form.elements.name.value.trim()) noPrice(again);
            return;
          }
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
            color: (form.querySelector('[name=color]:checked') || {}).value || d.color,
            image: photo,
            active: form.elements.active.checked,
            trackStock: form.elements.trackStock.checked,
            stock: Pricing.round2(App.num(form.elements.stock.value) * (measured ? 1000 : 1)),
            lowStock: Pricing.round2(App.num(form.elements.lowStock.value) * (measured ? 1000 : 1))
          });
          if (!prod.unit) delete prod.unit;
          if (!p || p.stock !== prod.stock) prod.stockAt = Date.now();
          saving = true;
          App.saveProduct(prod).then(function () {
            App.toast((isNew ? 'Added ' : 'Saved ') + prod.name + ', ' + App.priceTag(prod) + (dup ? '. Another item has the same name.' : ''), dup ? 'warn' : 'ok');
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
          App.confirm('Delete "' + p.name + '"?', { ok: 'Delete', danger: true }).then(function (ok) {
            if (ok) App.deleteProduct(p.id).then(function () { h.close(); drawList(); App.toast('Deleted ' + p.name); });
          });
        });
      }
    });
  }

  function addStock(p) {
    var measured = Pricing.isMeasured(p.type);
    var unit = measured ? bigUnitOf(p.type) : Pricing.perLabel(p) + 's';
    App.prompt('Quantity received (' + unit + ')', {
      title: 'Add stock: ' + p.name,
      type: 'number', inputmode: 'decimal', placeholder: measured ? 'e.g. 5' : 'e.g. 50', ok: 'Add stock'
    }).then(function (v) {
      if (v === null) return;
      var n = App.num(v);
      if (!n) return;
      p.stock = Pricing.round2((Number(p.stock) || 0) + n * (measured ? 1000 : 1));
      p.stockAt = Date.now();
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
      title: 'Revise prices',
      size: 'sm',
      body: '<form id="bp" class="form-grid">' +
        '<label class="field span-2"><span>Category</span><select class="input" name="cat"><option value="">All items</option>' +
          cats.map(function (c) { return '<option value="' + esc(c) + '">' + esc(App.nameCase(c)) + '</option>'; }).join('') + '</select></label>' +
        '<label class="field"><span>Change by (%)</span><input class="input" name="pct" type="number" inputmode="decimal" step="any" placeholder="e.g. 10 or -5" required autofocus></label>' +
        '<label class="field"><span>Round to nearest</span><select class="input" name="round"><option value="1">' + esc(App.settings.currency) + '1</option><option value="5">' + esc(App.settings.currency) + '5</option><option value="10">' + esc(App.settings.currency) + '10</option><option value="0">No rounding</option></select></label>' +
        '<p class="muted small span-2">10 raises ' + esc(App.money(240, { auto: true })) + ' to ' + esc(App.money(264, { auto: true })) + '. Enter a negative number to reduce prices.</p>' +
      '</form>',
      footer: '<button class="btn" data-close>Cancel</button><button class="btn btn-primary" form="bp">Update prices</button>',
      onOpen: function (el, h) {
        var busy = false;
        $('#bp', el).addEventListener('submit', function (e) {
          e.preventDefault();
          if (busy) return; // apply the change only once
          var f = new FormData(e.target);
          var pct = App.num(f.get('pct')), r = Number(f.get('round')), cat = f.get('cat');
          if (!pct) return;
          busy = true;
          var list = App.products.filter(function (p) { return !cat || p.category === cat; });
          list.forEach(function (p) {
            var v = p.price * (1 + pct / 100);
            p.price = r > 0 ? Math.max(0, Math.round(v / r) * r) : Pricing.round2(Math.max(0, v));
            p.updatedAt = Date.now();
          });
          DB.putMany('products', list).then(function () {
            h.close(); drawList();
            App.toast(list.length + ' rates updated', 'ok');
          });
        });
      }
    });
  }

  App.pages.products = { render: render, leave: function () { root = null; } };
})();
