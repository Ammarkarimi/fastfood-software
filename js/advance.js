/*
 * Advance orders: an order taken now for a later date and time.
 *
 * Billing > "Save as advance order" keeps the items with the customer, the delivery time and the
 * money taken in advance. The order is listed on the Advance orders page, a reminder with a sound
 * comes 24 hours, 12 hours and 1 hour before delivery, and "Deliver and bill" makes the normal bill
 * with the advance taken off. It counts as a sale only when that bill is made.
 *
 * Kept in the shop's key-value store ('advance', a list), so no database version changes. With
 * combined billing the orders are taken in the main shop's tab; both tabs show and remind them.
 * The owner dashboard uses the same page, view only (owner.js sets Advance.load).
 */
(function () {
  'use strict';
  var esc = App.esc, $ = App.$;
  var KEY = 'advance', GO_KEY = 'ffpos-advance-go';
  var HOUR = 3600e3, DAY = 24 * HOUR;
  var STAGES = [24, 12, 1];             // hours before delivery
  var KEEP_DAYS = 400;                  // delivered and cancelled orders stay this long
  var CHECK_MS = 15e3, RING_MS = 30e3, RING_TIMES = 10, WAIT_MS = 60e3;
  var METHODS = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card']];

  var A = { STAGES: STAGES };
  var root = null, ui = { tab: 'open' }, shown = [];

  // ---------------------------------------------------------------- storage
  var queue = Promise.resolve();
  /** One change after the other, each on the list as it is stored now. */
  function change(db, fn) {
    var job = queue.then(function () {
      return db.getKV(KEY, []).then(function (list) {
        list = Array.isArray(list) ? list : [];
        var out = fn(list), old = Date.now() - KEEP_DAYS * DAY;
        list = list.filter(function (e) { return e.status === 'open' || (e.updatedAt || 0) > old; });
        return db.setKV(KEY, list).then(function () { return out; });
      });
    });
    queue = job.catch(function () { /* the caller gets the error */ });
    return job.then(function (out) {
      if (db === DB) { if (window.Sync && Sync.touch) Sync.touch(); }
      else if (window.Combo && Combo.partner && Combo.partner.db === db) Sync.touchOther(db);
      return out;
    });
  }

  /** This shop's store, and with combined billing the other shop's: [{ db, partner }]. */
  function stores() {
    var mine = { db: DB, partner: false };
    if (!window.Combo || !DB.shops) return Promise.resolve([mine]);
    return Combo.otherShop().then(function (o) { return o ? [mine, { db: o.db, partner: !!Combo.partner }] : [mine]; }, function () { return [mine]; });
  }

  /** All advance orders this screen knows (both shops of combined billing). */
  A.load = function () {
    return stores().then(function (list) {
      return Promise.all(list.map(function (s) {
        return s.db.getKV(KEY, []).then(function (x) {
          return (Array.isArray(x) ? x : []).map(function (e) {
            // an order from the other shop's own store: its items are the other shop's items here
            if (s.partner) e = Object.assign({}, e, { items: e.items.map(function (it) { return Object.assign({}, it, { productId: Combo.mark(it.productId) }); }) });
            return e;
          });
        }, function () { return []; });
      }));
    }).then(function (r) { return r.reduce(function (a, x) { return a.concat(x); }, []); });
  };
  A.get = function (id) { return A.load().then(function (l) { return l.find(function (e) { return e.id === id; }) || null; }); };

  /** Changes one order where it is stored. Resolves the changed order, or null when it is not there. seenOnly: only its reminders. */
  function update(id, fn, seenOnly) {
    return stores().then(function (list) {
      return list.reduce(function (p, s) {
        return p.then(function (done) {
          if (done) return done;
          return s.db.getKV(KEY, []).then(function (x) {
            if (!(x || []).some(function (e) { return e.id === id; })) return null;
            return change(s.db, function (all) {
              var e = all.find(function (y) { return y.id === id; });
              if (!e) return null;
              fn(e);
              e.advance = paidSum(e);
              // a reminder seen here says nothing new about the order: another device may have delivered it
              if (!seenOnly) e.updatedAt = Date.now();
              return e;
            });
          });
        });
      }, Promise.resolve(null));
    }).then(function (e) { changed(); return e; });
  }

  function changed() {
    badge();
    if (root && !App.topModal()) draw();
  }

  // ---------------------------------------------------------------- money
  // pays: every amount taken in advance (+) or given back (-), with its day, so each day's cash matches
  function paidSum(e) { return Pricing.round2((e.pays || []).reduce(function (a, p) { return a + (Number(p.amount) || 0); }, 0)); }
  function pay(amount, by) { return { amount: Pricing.round2(amount), by: by || 'cash', at: Date.now(), day: App.dateKey() }; }
  /** The way most of the advance was paid (used on the bill and for Tally). */
  function mainMethod(e) {
    var sum = {}, best = 'cash';
    (e.pays || []).forEach(function (p) { sum[p.by] = (sum[p.by] || 0) + p.amount; });
    Object.keys(sum).forEach(function (k) { if (sum[k] > (sum[best] || 0)) best = k; });
    return best;
  }
  A.methodName = function (by) { return (METHODS.find(function (m) { return m[0] === by; }) || METHODS[0])[1]; };

  /** Advance money of a period, for Reports: { taken: {cash, upi, card, total, n}, back: {...} }. */
  A.money = function (list, from, to) {
    var z = function () { return { cash: 0, upi: 0, card: 0, total: 0, n: 0 }; };
    var r = { taken: z(), back: z() };
    (list || []).forEach(function (e) {
      (e.pays || []).forEach(function (p) {
        if (!p.amount || p.day < from || p.day > to) return;
        var x = p.amount > 0 ? r.taken : r.back, v = Math.abs(p.amount);
        x[p.by] = Pricing.round2((x[p.by] || 0) + v); x.total = Pricing.round2(x.total + v); x.n++;
      });
    });
    return r;
  };

  // ---------------------------------------------------------------- texts
  function dayWord(t) {
    var k = App.dateKey(t), today = App.dateKey();
    if (k === today) return 'Today';
    if (k === App.addDays(today, 1)) return 'Tomorrow';
    return new Date(t).toLocaleDateString(App.locale(), { day: 'numeric', month: 'short' });
  }
  A.when = function (t) { return dayWord(t) + ', ' + App.fmtTime(t); };
  function left(ms) {
    if (ms < 59.5 * 60e3) { var m = Math.max(1, Math.round(ms / 60e3)); return m + ' minute' + (m === 1 ? '' : 's'); }
    if (ms < 47.5 * HOUR) { var h = Math.round(ms / HOUR); return h + ' hour' + (h === 1 ? '' : 's'); }
    return Math.round(ms / DAY) + ' days';
  }
  A.badge = function (e) {
    if (e.status === 'delivered') return '<span class="badge good">Delivered</span>';
    if (e.status === 'cancelled') return '<span class="badge bad">Cancelled</span>';
    var ms = e.dueAt - Date.now();
    if (ms <= 0) return '<span class="badge bad">Late</span>';
    return '<span class="badge ' + (ms < 1.5 * HOUR ? 'bad' : ms <= DAY ? 'warn' : '') + '">In ' + left(ms) + '</span>';
  };
  A.itemsText = function (e) { return e.items.map(function (i) { return App.nameCase(i.name) + ' ' + Pricing.lineQty(i); }).join(', '); };
  A.soon = function (list) { return list.filter(function (e) { return e.status === 'open' && e.dueAt - Date.now() <= DAY; }); };
  function byDue(a, b) { return a.dueAt - b.dueAt; }
  function balance(e) { return Pricing.round2(e.total - (e.advance || 0)); }
  function m(v) { return esc(App.money(v)); }
  function nt(v) { return '<span class="notranslate">' + v + '</span>'; }

  /** Which reminders an order gets: those whose time is still to come when the order is taken. */
  function stagesFrom(dueAt, from) { return STAGES.filter(function (h) { return dueAt - h * HOUR > from; }); }
  function remindText(dueAt) {
    var n = dueAt ? stagesFrom(dueAt, Date.now()).length : 3;
    return ['No reminder: delivery is in less than 1 hour.', 'Reminder: 1 hour before delivery.', 'Reminders: 12 hours and 1 hour before delivery.',
      'Reminders: 24 hours, 12 hours and 1 hour before delivery.'][n];
  }

  // ---------------------------------------------------------------- the order form
  /**
   * "Save as advance order" in Billing. x: { cart, total, id (when an advance order is changed), done() }
   */
  A.openForm = function (x) {
    (x.id ? A.get(x.id) : Promise.resolve(null)).then(function (old) {
      if (x.id && (!old || old.status !== 'open')) { App.toast('This advance order is already billed or cancelled.', 'warn'); return; }
      var c = x.cart, before = old ? old.advance || 0 : 0;
      var d = old ? new Date(old.dueAt) : null;
      var two = function (n) { return (n < 10 ? '0' : '') + n; };
      App.modal({
        title: 'Advance order',
        size: 'md',
        body:
          '<div class="pay-total"><span>Order total</span><b>' + m(x.total) + '</b></div>' +
          '<div class="form-grid">' +
            '<label class="field"><span>Customer name</span><input id="a-name" class="input" maxlength="80" autocomplete="off" autofocus data-nokbd value="' + esc(c.customerName || (old && old.customerName) || '') + '"></label>' +
            '<label class="field"><span>Phone</span><input id="a-phone" class="input" type="tel" inputmode="tel" maxlength="20" autocomplete="off" value="' + esc(c.customerPhone || (old && old.customerPhone) || '') + '"></label>' +
            '<label class="field"><span>Delivery date</span><input id="a-date" class="input" type="date" min="' + App.dateKey() + '" value="' + (d ? App.dateKey(d) : App.addDays(App.dateKey(), 1)) + '"></label>' +
            '<label class="field"><span>Delivery time</span><input id="a-time" class="input" type="time" value="' + (d ? two(d.getHours()) + ':' + two(d.getMinutes()) : '') + '"></label>' +
            '<label class="field"><span>Advance taken now</span><input id="a-adv" class="input" type="number" inputmode="decimal" min="0" step="any" placeholder="0"></label>' +
            '<label class="field"><span>Advance paid by</span><select id="a-by" class="input">' + METHODS.map(function (k) { return '<option value="' + k[0] + '">' + k[1] + '</option>'; }).join('') + '</select></label>' +
            '<label class="field span-2"><span>Note</span><input id="a-note" class="input" maxlength="200" autocomplete="off" value="' + esc(c.note || (old && old.note) || '') + '"></label>' +
          '</div>' +
          (before ? '<p class="muted small">Advance already taken: <b>' + m(before) + '</b></p>' : '') +
          '<div class="pay-total adv-balance"><span>Balance at delivery</span><b id="a-bal"></b></div>' +
          '<p class="muted small" id="a-rem"></p>' +
          '<p class="field-error" id="a-err" hidden></p>',
        footer: '<button class="btn" data-close>Cancel</button><button class="btn" id="a-save">Save</button><button class="btn btn-primary" id="a-print">' + Icons.svg('print') + 'Save and print slip</button>',
        onOpen: function (el, h) {
          var saving = false;
          var due = function () {
            var dv = $('#a-date', el).value, tv = $('#a-time', el).value;
            var t = dv && tv ? new Date(dv + 'T' + tv).getTime() : NaN;
            return isFinite(t) ? t : 0;
          };
          var adv = function () { return Math.max(0, Pricing.round2(App.num($('#a-adv', el).value) || 0)); };
          function refresh() {
            $('#a-bal', el).textContent = App.money(Pricing.round2(x.total - before - adv()));
            $('#a-rem', el).textContent = remindText(due());
          }
          function fail(msg, id) { var err = $('#a-err', el); err.textContent = msg; err.hidden = false; $(id, el).focus(); }
          function save(print) {
            if (saving) return;
            var name = $('#a-name', el).value.trim(), at = due(), now = Date.now(), a = adv();
            if (!name) return fail('Enter the customer name.', '#a-name');
            if (!at) return fail('Choose the delivery date and time.', '#a-time');
            if (at <= now && !(old && old.dueAt === at)) return fail('The delivery time has already passed. Choose a later time.', '#a-time');
            if (Pricing.round2(before + a) > x.total) return fail(before && !a
              ? 'The advance already taken is more than the order total.'
              : 'The advance is more than the order total.', '#a-adv');
            saving = true;
            var by = $('#a-by', el).value;
            var fill = function (e) {
              if (e.dueAt !== at) { e.dueAt = at; e.from = now; e.seen = []; }
              e.items = c.items.map(function (it) { return Object.assign({}, it); });
              e.discountType = c.discountType; e.discountValue = c.discountValue;
              e.orderType = c.orderType; e.total = x.total;
              e.customerName = name; e.customerPhone = $('#a-phone', el).value.trim(); e.note = $('#a-note', el).value.trim();
              e.shopName = shopNames(e.items);
              if (a) e.pays = (e.pays || []).concat([pay(a, by)]);
            };
            (old ? update(old.id, fill) : change(DB, function (list) {
              var e = { id: App.uid(), createdAt: now, status: 'open', pays: [] };
              fill(e);
              e.advance = paidSum(e); e.updatedAt = now;
              list.push(e);
              return e;
            })).then(function (e) {
              if (!e) throw new Error('the order was not found');
              h.close();
              x.done();
              changed();
              App.toast('Advance order saved: ' + A.when(e.dueAt), 'ok');
              if (print) Receipt.printAdvance(e);
            }).catch(function (er) { saving = false; fail('Could not save the order: ' + (er && er.message || er), '#a-name'); });
          }
          el.addEventListener('input', refresh);
          el.addEventListener('change', refresh);
          $('#a-save', el).addEventListener('click', function () { save(false); });
          $('#a-print', el).addEventListener('click', function () { save(true); });
          refresh();
        }
      });
    });
  };

  /** The shop(s) an order is for, as shown to the owner. */
  function shopNames(items) {
    var here = window.Combo ? Combo.mainName() : App.settings.shopName;
    if (!window.Combo || !Combo.partner) return here;
    var other = items.some(function (i) { return Combo.isOther(i.productId); }), mine = items.some(function (i) { return !Combo.isOther(i.productId); });
    return other && mine ? here + ' & ' + Combo.otherName() : other ? Combo.otherName() : here;
  }

  // ---------------------------------------------------------------- delivering, cancelling
  /** Puts the order on the Billing screen; pay: opens the payment window at once. */
  A.toBilling = function (id, payNow) {
    if (window.Combo && Combo.mainTab) {
      // bills are made in the main shop's tab: carry on there
      try { sessionStorage.setItem(GO_KEY, JSON.stringify({ id: id, pay: !!payNow })); } catch (e) { /* the order is then opened from the list */ }
      App.comboView(DB.shops.current());
      DB.shops.switchTo(Combo.mainTab.id);
      return;
    }
    A.get(id).then(function (e) {
      if (!e || e.status !== 'open') { App.toast('This advance order is already billed or cancelled.', 'warn'); changed(); return; }
      App.billAdvance(e, mainMethod(e), payNow);
    });
  };

  /** Billing, before a bill with an advance is saved: the order must still be open. */
  A.checkOpen = function (id) {
    return A.get(id).then(function (e) {
      if (!e || e.status !== 'open') throw new Error('this advance order is already billed or cancelled.');
    });
  };
  /** Billing, after the bill is saved (or an edited one saved again). back: advance given back, when the bill is less than it. */
  A.billed = function (id, order, back) {
    return update(id, function (e) {
      if (e.status !== 'delivered') { e.status = 'delivered'; e.deliveredAt = Date.now(); }
      e.billNo = order.billNo;
      if (back > 0) e.pays = (e.pays || []).concat([pay(-back, 'cash')]);
    });
  };
  /** Orders, after such a bill is cancelled: the order is open again (its advance is still with the shop). */
  A.reopen = function (id) {
    return update(id, function (e) {
      if (e.status !== 'delivered') return;
      e.reopenedAt = Math.max(Date.now(), (e.deliveredAt || 0) + 1);
      e.status = 'open'; delete e.deliveredAt; delete e.billNo;
      e.seen = STAGES.slice();
    });
  };

  function cancel(e, h) {
    App.requirePin('Enter the owner PIN to cancel an advance order.').then(function (ok) {
      if (!ok) return;
      App.modal({
        title: 'Cancel advance order',
        size: 'sm',
        body: '<p>' + nt(esc(e.customerName)) + ', ' + esc(A.when(e.dueAt)) + '</p>' +
          (e.advance > 0 ? '<div class="form-grid"><label class="field"><span>Advance given back</span><input class="input" id="x-back" type="number" inputmode="decimal" min="0" max="' + e.advance + '" step="any" value="' + e.advance + '"></label>' +
            '<label class="field"><span>Given back by</span><select class="input" id="x-by">' + METHODS.map(function (k) { return '<option value="' + k[0] + '"' + (k[0] === mainMethod(e) ? ' selected' : '') + '>' + k[1] + '</option>'; }).join('') + '</select></label></div>' : '') +
          '<p class="field-error" id="x-err" hidden></p>',
        footer: '<button class="btn" data-close>Keep the order</button><button class="btn btn-danger" id="x-ok">Cancel order</button>',
        onOpen: function (el, h2) {
          $('#x-ok', el).addEventListener('click', function () {
            var back = e.advance > 0 ? Math.max(0, Pricing.round2(App.num($('#x-back', el).value) || 0)) : 0;
            if (back > e.advance) { var er = $('#x-err', el); er.textContent = 'This is more than the advance taken.'; er.hidden = false; return; }
            var by = back ? $('#x-by', el).value : '';
            update(e.id, function (y) {
              if (y.status !== 'open') return;
              y.status = 'cancelled'; y.cancelledAt = Date.now();
              if (back) y.pays = (y.pays || []).concat([pay(-back, by)]);
            }).then(function () {
              h2.close(); if (h) h.close();
              if (alert && alert.id === e.id) alert.done();
              App.toast('Advance order cancelled');
              changed();
            }, function (err) { App.toast(err.message, 'warn'); });
          });
        }
      });
    });
  }

  // ---------------------------------------------------------------- one order
  function rows(e) {
    return '<table class="kv-table">' +
      '<tr><th>Items</th><td class="notranslate">' + esc(A.itemsText(e)) + '</td></tr>' +
      (e.customerPhone ? '<tr><th>Phone</th><td class="notranslate">' + esc(e.customerPhone) + '</td></tr>' : '') +
      (e.note ? '<tr><th>Note</th><td class="notranslate">' + esc(e.note) + '</td></tr>' : '') +
      '<tr><th>Total</th><td>' + m(e.total) + '</td></tr>' +
      '<tr><th>Advance</th><td>' + m(e.advance || 0) + '</td></tr>' +
      (e.status === 'open' ? '<tr><th>Balance to take</th><td><b>' + m(balance(e)) + '</b></td></tr>' : '');
  }
  function head(e) { return '<div class="pay-total"><span>' + esc(A.when(e.dueAt)) + '</span><b class="notranslate">' + esc(e.customerName) + '</b></div>'; }

  A.open = function (e) {
    var open = e.status === 'open' && !App.ownerMode;
    App.modal({
      title: 'Advance order',
      size: 'md',
      body: head(e) + rows(e) +
        (e.pays || []).map(function (p) {
          return '<tr><th>' + (p.amount < 0 ? 'Given back' : 'Advance taken') + '</th><td>' + m(Math.abs(p.amount)) + ', <span>' + A.methodName(p.by) + '</span>, ' + nt(esc(App.fmtDateTime(p.at))) + '</td></tr>';
        }).join('') +
        '<tr><th>Order taken</th><td>' + esc(App.fmtDateTime(e.createdAt)) + '</td></tr>' +
        (e.shopName && e.shopName !== App.settings.shopName ? '<tr><th>Shop</th><td class="notranslate">' + esc(e.shopName) + '</td></tr>' : '') +
        (e.status === 'delivered' ? '<tr><th>Delivered</th><td>' + esc(App.fmtDateTime(e.deliveredAt)) + '</td></tr><tr><th>Bill No.</th><td class="notranslate">' + esc(e.billNo) + '</td></tr>' : '') +
        (e.status === 'cancelled' ? '<tr><th>Cancelled at</th><td>' + esc(App.fmtDateTime(e.cancelledAt)) + '</td></tr>' : '') + '</table>',
      footer: open ? '<button class="btn btn-danger-ghost" data-cancel>Cancel order</button><span class="spacer"></span>' +
          '<button class="btn" data-edit>Edit order</button>' +
          '<button class="btn" data-slip>Print slip</button>' +
          '<button class="btn" data-kot>Print KOT</button>' +
          '<button class="btn btn-primary" data-bill>Deliver and bill</button>'
        : '<span class="spacer"></span><button class="btn" data-close>Close</button>',
      onOpen: function (el, h) {
        el.addEventListener('click', function (ev) {
          var hit = function (k) { return ev.target.closest('[data-' + k + ']'); };
          if (hit('cancel')) cancel(e, h);
          else if (hit('slip')) Receipt.printAdvance(e);
          else if (hit('kot')) Receipt.printKot(kotOf(e));
          else if (hit('edit') || hit('bill')) {
            h.close();
            if (alert) alert.done(); // opened from the reminder: somebody is on it
            A.toBilling(e.id, !!hit('bill'));
          }
        });
      }
    });
  };

  /** The order as the KOT wants it: the delivery time in place of a bill number. */
  function kotOf(e) {
    return { deliverAt: e.dueAt, createdAt: e.createdAt, orderType: e.orderType, customerName: e.customerName, note: e.note, status: 'paid',
      items: e.items.map(function (it) {
        return window.Combo && Combo.partner ? Object.assign({}, it, { shopName: Combo.isOther(it.productId) ? Combo.otherName() : Combo.mainName() }) : it;
      }) };
  }

  // ---------------------------------------------------------------- the page
  var TABS = [['open', 'To deliver'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled']];

  function render(el) {
    root = el;
    el.innerHTML =
      '<div class="page-head"><div><h1>Advance orders</h1></div><div class="head-actions">' +
        (App.ownerMode ? '' : '<button class="btn btn-primary" id="a-new">' + Icons.svg('plus') + 'New advance order</button>') + '</div></div>' +
      '<div class="toolbar wrap"><div class="chips" id="a-tabs">' + TABS.map(function (t) { return '<button class="chip" data-tab="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div></div>' +
      '<div class="kpis small-kpis" id="a-kpis"></div><div id="a-list"></div>';
    if (!App.ownerMode) $('#a-new', el).addEventListener('click', function () {
      App.go('billing');
      App.toast('Add the items, then press Save as advance order.');
    });
    $('#a-tabs', el).addEventListener('click', function (e) {
      var b = e.target.closest('[data-tab]');
      if (b) { ui.tab = b.dataset.tab; draw(); }
    });
    var pick = function (e) {
      var tr = e.target.closest('[data-aid]');
      var x = tr && shown.find(function (y) { return y.id === tr.dataset.aid; });
      if (!x) return;
      if (e.target.closest('[data-bill]')) A.toBilling(x.id, true); else A.open(x);
    };
    $('#a-list', el).addEventListener('click', pick);
    $('#a-list', el).addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.matches('tr')) pick(e); });
    draw();
  }

  function draw() {
    var el = root;
    return A.load().then(function (all) {
      if (!root || root !== el) return;
      var open = all.filter(function (e) { return e.status === 'open'; }).sort(byDue), soon = A.soon(open);
      var today = App.dateKey(), tomorrow = App.addDays(today, 1);
      var on = function (k) { return open.filter(function (e) { return App.dateKey(e.dueAt) === k; }); };
      var closed = function (s, at) { return all.filter(function (e) { return e.status === s; }).sort(function (a, b) { return (b[at] || 0) - (a[at] || 0); }).slice(0, 200); };
      shown = ui.tab === 'today' ? on(today) : ui.tab === 'tomorrow' ? on(tomorrow)
        : ui.tab === 'delivered' ? closed('delivered', 'deliveredAt') : ui.tab === 'cancelled' ? closed('cancelled', 'cancelledAt') : open;
      App.$$('#a-tabs [data-tab]', el).forEach(function (b) {
        b.classList.toggle('on', b.dataset.tab === ui.tab);
        if (b.dataset.tab === 'open') b.textContent = 'To deliver (' + open.length + ')';
      });
      var sum = function (f) { return Pricing.round2(open.reduce(function (a, e) { return a + f(e); }, 0)); };
      var tile = function (label, value, cls) { return '<div class="kpi ' + (cls || '') + '"><span>' + label + '</span><b>' + esc(value) + '</b></div>'; };
      var n = function (k) { return k + ' order' + (k === 1 ? '' : 's'); };
      $('#a-kpis', el).innerHTML = tile('Next 24 hours', n(soon.length), soon.length ? 'warn' : '') + tile('Later', n(open.length - soon.length)) +
        tile('Advance taken', App.money(sum(function (e) { return e.advance || 0; }))) + tile('Balance to take', App.money(sum(balance)));
      $('#a-list', el).innerHTML = shown.length ? A.table(shown) :
        '<div class="empty small">' + (ui.tab === 'open' && !App.ownerMode ? 'No advance orders. In Billing, add the items and press Save as advance order.' : 'No advance orders here.') + '</div>';
    });
  }

  A.table = function (list) {
    var act = !App.ownerMode && list.some(function (e) { return e.status === 'open'; });
    return '<div class="table-wrap"><table class="table adv-table"><thead><tr><th>Deliver on</th><th>Customer</th><th>Items</th><th class="num">Total</th><th class="num">Advance</th><th class="num">Balance</th>' + (act ? '<th></th>' : '') + '</tr></thead><tbody>' +
      list.map(function (e) {
        return '<tr class="clickable' + (e.status === 'open' && e.dueAt - Date.now() <= DAY ? ' adv-soon' : '') + '" data-aid="' + esc(e.id) + '" tabindex="0">' +
          '<td class="nowrap"><b>' + esc(A.when(e.dueAt)) + '</b><br>' + A.badge(e) + '</td>' +
          '<td class="notranslate">' + esc(e.customerName) + '<br><span class="muted small">' + esc(e.customerPhone || '') + '</span></td>' +
          '<td class="notranslate">' + esc(A.itemsText(e)) + (e.note ? '<br><span class="muted small">' + esc(e.note) + '</span>' : '') +
            (App.ownerMode && e.shopName ? '<br><span class="muted small">' + esc(e.shopName) + '</span>' : '') + '</td>' +
          '<td class="num">' + m(e.total) + '</td><td class="num">' + m(e.advance || 0) + '</td>' +
          '<td class="num"><b>' + (e.status === 'open' ? m(balance(e)) : '-') + '</b></td>' +
          (act ? '<td class="num"><button class="btn btn-sm" data-bill>Deliver and bill</button></td>' : '') + '</tr>';
      }).join('') + '</tbody></table></div>';
  };

  /** Number of orders to deliver, beside the menu entry. */
  function badge(list) {
    return (list ? Promise.resolve(list) : A.load()).then(function (all) {
      var b = document.querySelector('.nav-item[data-nav="advance"]');
      if (!b) return;
      var n = all.filter(function (e) { return e.status === 'open'; }).length, c = b.querySelector('.nav-count');
      if (!c) { c = document.createElement('span'); c.className = 'nav-count'; b.appendChild(c); }
      c.hidden = !n; c.textContent = n;
    }).catch(function () { /* shown next time */ });
  }
  A.drawBadge = badge;

  // ---------------------------------------------------------------- reminders
  var alert = null, waiting = 0, audio = null;

  /** Reminders of this order that are due now and not seen yet (hours). */
  function dueStages(e, now) {
    if (e.status !== 'open') return [];
    return stagesFrom(e.dueAt, e.from || e.createdAt).filter(function (h) { return now >= e.dueAt - h * HOUR && (e.seen || []).indexOf(h) < 0; });
  }

  /** Three short tones, made here so nothing has to be downloaded. */
  function ring() {
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audio) audio = new Ctx();
      if (audio.state === 'suspended') audio.resume();
      [0, 0.28, 0.56, 1.1, 1.38, 1.66].forEach(function (at, i) {
        var o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + at;
        o.type = 'triangle'; o.frequency.value = [880, 1108, 1318][i % 3];
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.6, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
        o.connect(g); g.connect(audio.destination);
        o.start(t); o.stop(t + 0.27);
      });
      A.rings = (A.rings || 0) + 1;
    } catch (e) { /* no sound on this device: the window is still shown */ }
  }

  A.check = function () {
    if (DB.shops && DB.shops.leaving) return Promise.resolve();
    return A.load().then(function (all) {
      badge(all);
      if (root && !App.topModal()) draw(); // "In 4 hours" moves on
      var now = Date.now();
      if (alert) { alert.tick(all.reduce(function (n, x) { return n + dueStages(x, now).length; }, 0)); return; }
      var e = all.filter(function (x) { return dueStages(x, now).length; }).sort(byDue)[0];
      if (!e) { waiting = 0; return; }
      // not in the middle of a payment or another window, unless that stays open for long
      if (App.topModal()) {
        if (!waiting) waiting = now;
        if (now - waiting < WAIT_MS) { setTimeout(A.check, 3000); return; }
      }
      waiting = 0;
      showAlert(e);
    }).catch(function (e) { console.error(e); });
  };

  function showAlert(e) {
    var openedAt = Date.now(), rung = 0, timer = null;
    alert = { id: e.id, done: function () {}, tick: function () {} };
    var count = 0;
    var title = function () { var ms = e.dueAt - Date.now(); return ms > 0 ? 'Advance order: deliver in ' + left(ms) : 'Advance order: the delivery time has passed'; };
    var act = document.activeElement;
    if (act && act.blur) act.blur(); // Enter typed for the screen below does not close the reminder
    App.modal({
      title: title(),
      size: 'md',
      sticky: true,
      body: head(e) + rows(e) + '</table>',
      footer: '<button class="btn" data-open>Open order</button><button class="btn" data-kot>' + Icons.svg('print') + 'Print KOT</button><button class="btn btn-primary" data-seen>OK, seen</button>',
      onOpen: function (el, h) {
        el.classList.add('adv-alert');
        var finished = false;
        alert.done = function () {
          if (finished) return;
          finished = true;
          clearInterval(timer);
          h.close();
          // only the reminders reached when this window came up; a later one comes by itself
          update(e.id, function (x) { x.seen = STAGES.filter(function (k) { return (x.seen || []).indexOf(k) >= 0 || openedAt >= x.dueAt - k * HOUR; }); }, true)
            .catch(function (er) { console.error(er); })
            .then(function () { alert = null; setTimeout(A.check, 600); });
        };
        el.addEventListener('click', function (ev) {
          if (Date.now() - openedAt < 700) return; // a tap meant for the screen below
          if (ev.target.closest('[data-seen]')) alert.done();
          else if (ev.target.closest('[data-kot]')) Receipt.printKot(kotOf(e));
          else if (ev.target.closest('[data-open]')) A.open(e);
        });
        // left open: the time in the title moves on, and the next reminder that comes due rings again
        alert.tick = function (n) {
          var t = el.querySelector('.modal-head h2'), text = title();
          if (t && text !== t.dataset.en) { t.dataset.en = text; t.textContent = text; }
          if (count && n > count) rung = 0;
          count = n;
        };
        ring();
        timer = setInterval(function () { if (++rung < RING_TIMES) ring(); }, RING_MS);
      }
    });
  }

  /** Shop app, after start-up (and after the opening PIN). */
  A.start = function () {
    var go = null;
    try { go = JSON.parse(sessionStorage.getItem(GO_KEY) || 'null'); sessionStorage.removeItem(GO_KEY); } catch (e) { /* nothing to carry on */ }
    if (go && go.id) A.toBilling(go.id, go.pay);
    badge();
    setTimeout(A.check, 1500);
    setInterval(A.check, CHECK_MS);
  };

  App.pages.advance = { render: render, leave: function () { root = null; } };
  window.Advance = A;
})();
