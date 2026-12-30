/*
 * Cloud copy and owner dashboard, shop side.
 *
 * Every shop with a licence keeps a copy of its bills, expenses, items and settings on the server,
 * so a new or replaced device can get everything back (S.restore). Data is sent only when something
 * changed, every hour from 9 am to 11 pm (lastTime), and only when online. Every send is a paid write at the
 * server's storage, so it is not sent more often. Billing never waits for it: all data stays on
 * this device and without internet everything works as before.
 *
 * Advance orders go within about a minute, as the owner's phone reminders need them. Shops whose
 * owner has the dashboard also apply the item and rate changes made by the owner at /owner.
 */
(function () {
  'use strict';
  var REMOTE = 'https://fastfood-pos-xi.vercel.app';
  var API = (/^https?:$/.test(location.protocol) ? '' : REMOTE) + '/api/sync';
  var KEY = 'sync';
  // bill settings the owner's screens need; never the PIN or printer (the cloud copy has all settings, see backupSettings)
  var SETTING_KEYS = ['shopName', 'tagline', 'address', 'phone', 'gstin', 'footer', 'currency', 'locale', 'taxEnabled', 'taxRate', 'taxInclusive', 'taxLabel',
    'rounding', 'upiId', 'upiName', 'showUpiOnReceipt', 'paperWidth', 'billPrefix', 'tokenReset', 'orderTypes', 'defaultOrderType', 'itemCase'];

  var S = { state: null, running: false, tick: function () { return Promise.resolve(); } };
  var ready = null;

  function blank() { return { dirty: {}, ownerRev: -1, initDone: false, liveHash: '', liveDate: '', catalogHash: '', lastSentAt: 0, lastTryAt: 0, lastError: '', doneAt: 0, touched: 0, itemMark: '', joined: false }; }
  function load() {
    if (!ready) ready = DB.getKV(KEY, null).then(function (s) { S.state = Object.assign(blank(), s || {}); return S.state; });
    return ready;
  }
  function save() { return DB.setKV(KEY, S.state); }
  function on() { return !!(window.Licence && Licence.state && (Licence.state.backup || Licence.state.sync) && Licence.state.code && !Licence.locked()); }
  function dashboard() { return !!(Licence.state && Licence.state.sync); }
  S.enabled = on;

  // all settings for the cloud copy; the PIN, printer and direct printing belong to the device
  // (theme and paper size go to a new device, but are not kept the same: BackupCheck.DEVICE_SETTINGS)
  var BACKUP_SKIP = ['pin', 'pinHash', 'printerName', 'directPrint', 'lastBackupAt'];
  function backupSettings(all) {
    var out = {};
    Object.keys(all || {}).forEach(function (k) {
      var v = all[k];
      if (BACKUP_SKIP.indexOf(k) < 0 && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) out[k] = v;
    });
    return out;
  }
  function ownerSettings(all) {
    var out = {};
    SETTING_KEYS.forEach(function (k) { if (all && k in all) out[k] = all[k]; });
    return out;
  }

  // ---------------------------------------------------------------- items and settings the same on all devices
  // Every device of a shop sends its items and settings when they changed (S.run) and takes over what
  // another device changed later (pull; the rules are in BackupCheck.inStep). For that the time of each
  // change is kept: items carry it (updatedAt), settings and deleted items have it here.
  var EDITS = 'edits', editing = Promise.resolve();
  function readEdits(db) { return (db || DB).getKV(EDITS, null).then(BackupCheck.edits); }
  function note(fn) {
    editing = editing.catch(function () { /* the next one still counts */ }).then(function () { return readEdits(); }).then(function (e) { fn(e); return DB.setKV(EDITS, e); });
    return editing;
  }
  /** Settings changed by the user on this device. */
  S.changed = function (keys) {
    keys = keys.filter(function (k) { return BackupCheck.DEVICE_SETTINGS.indexOf(k) < 0; });
    if (keys.length) note(function (e) { keys.forEach(function (k) { e.set[k] = Date.now(); }); });
  };
  /** Items deleted on this device. left: the items still there (another one may have the same name). */
  S.deleted = function (list, left) {
    if (!list.length) return;
    var names = {}, now = Date.now();
    left.forEach(function (p) { names[BackupCheck.nameKey(p.name)] = 1; });
    note(function (e) {
      list.forEach(function (p) {
        var k = BackupCheck.nameKey(p.name);
        e.gone[p.id] = now;
        if (!names[k]) e.gone['n:' + k] = now;
      });
    });
  };
  /** All settings of a shop, with those of combined billing. */
  function withCombo(all, conf) { return Object.assign({}, App.DEFAULT_SETTINGS, all || {}, { comboHeader: String((conf && conf.header) || ''), comboOff: !!(conf && conf.off) }); }
  function cleanSettings(s) { return BackupCheck.settings(s || {}, withCombo()); }
  function catalogOf(products, all, edits) {
    products = products.slice().sort(function (a, b) { return a.id < b.id ? -1 : 1; }); // the same list always gives the same mark
    return { products: products, settings: ownerSettings(all), backup: backupSettings(all), edits: { set: edits.set, gone: edits.gone } };
  }
  /** As it is sent: with the owner's changes so far, and when a bill was last made on this device. */
  function catalogFile(c, st) { return Object.assign({ ownerRev: Math.max(0, st.ownerRev) }, c, { edits: Object.assign({ made: madeAt() }, c.edits) }); }

  /**
   * Takes over what other devices of this shop changed in items and settings. st is saved by the caller.
   * Resolves the number of changes. A failed question changes nothing and is asked again next time.
   */
  function pull(db, lic, st) {
    var home = db === DB;
    return editing.catch(function () { /* see note */ }).then(function () { return ask({ restore: 'newer', mark: st.joined ? st.itemMark || '' : '?' }, lic); }).then(function (x) {
      if (x.same || !Array.isArray(x.lists)) return 0;
      var lists = x.lists.map(function (l) {
        return { products: (l.products || []).map(BackupCheck.product).filter(Boolean), settings: cleanSettings(l.settings), edits: BackupCheck.edits(l.edits), ownerRev: Number(l.ownerRev) || 0, made: Number(l.edits && l.edits.made) || 0 };
      });
      return Promise.all([db.getAll('products'), home ? App.settings : db.getKV('settings', null), db.getKV('combo', null), readEdits(db)]).then(function (r) {
        var m = mainNow(), made = madeAt(), all = withCombo(r[1], r[2]);
        var main = m ? !!m.me : made > lists.reduce(function (a, l) { return Math.max(a, l.made); }, 0);
        var s = BackupCheck.inStep({ products: r[0], settings: all, edits: r[3] }, lists, { now: Date.now(), join: !st.joined, keep: main });
        var keys = Object.keys(s.settings), combo = keys.filter(function (k) { return /^combo/.test(k); }).length;
        Object.assign(all, s.settings);
        var plain = {};
        keys.forEach(function (k) { if (!/^combo/.test(k)) plain[k] = s.settings[k]; });
        return (home && s.del.length ? Lost.keep() : Promise.resolve()).then(function () {
          return Promise.all([
            s.put.length ? db.putMany('products', s.put) : null,
            Promise.all(s.del.map(function (id) { return db.delete('products', id); })),
            db.setKV(EDITS, s.edits),
            combo ? db.setKV('combo', { off: all.comboOff, header: all.comboHeader }) : null,
            !Object.keys(plain).length ? null : home ? App.saveSettings(plain, true) : db.setKV('settings', Object.assign({}, r[1] || {}, plain))
          ]);
        }).then(function () {
          st.itemMark = x.mark;
          st.joined = true;
          // the owner's changes already in those items are not applied once more over a newer rate
          if (st.ownerRev >= 0) lists.forEach(function (l) { st.ownerRev = Math.max(st.ownerRev, l.ownerRev); });
          if (home) App.products = s.products;
          if (s.covered) st.catalogHash = hash(JSON.stringify(catalogOf(s.products, all, s.edits)));
          var n = s.put.length + s.del.length + keys.length;
          return Promise.resolve(combo && home && window.Combo ? Combo.init() : !home && n && window.Combo ? Combo.reloadProducts() : null).then(function () {
            if (!n) return 0;
            App.toast('Items and settings updated from another device of this shop', 'ok');
            if ((App.current === 'billing' || App.current === 'products') && !App.topModal()) App.refresh();
            return n;
          });
        });
      });
    }).catch(function (e) { console.warn('items', e); return 0; });
  }
  /** Only asks and takes over; for a device that has nothing to send now. */
  function pullHome() {
    if (S.stopped || S.running || !on() || !navigator.onLine || !App.isSetUp()) return Promise.resolve();
    S.running = true;
    return load().then(function (st) { return pull(DB, Licence.state, st); }).then(save).then(function () { S.running = false; }, function () { S.running = false; });
  }
  function pullOther(db, lic) {
    if (S.stopped || otherRunning || !lic || !(lic.sync || lic.backup) || !lic.code || !navigator.onLine) return Promise.resolve();
    otherRunning = true;
    return db.getKV(KEY, null).then(function (s) {
      var st = Object.assign(blank(), s || {});
      return pull(db, lic, st).then(function () { return db.getKV(KEY, null); }).then(function (cur) {
        return db.setKV(KEY, Object.assign(blank(), cur || {}, { itemMark: st.itemMark, joined: st.joined, ownerRev: st.ownerRev, catalogHash: st.catalogHash }));
      });
    }).then(function () { otherRunning = false; }, function () { otherRunning = false; });
  }

  // ---------------------------------------------------------------- what changed
  function mark(day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) return;
    load().then(function (st) {
      if (st.dirty[day]) return;
      st.dirty[day] = 1;
      return save();
    });
  }
  function markValue(store, v) {
    if (!v) return;
    if (store === 'orders') mark(v.day || App.dateKey(v.createdAt));
    else if (store === 'expenses') mark(v.date);
  }

  // Sent every hour from OPEN to CLOSE, on the hour of this device's clock, when something changed. An
  // hour missed (computer off or no internet) is made up as soon as the app is open and online again.
  var OPEN = 9, CLOSE = 23;
  var RETRY_GAP = 600e3, TOUCH_GAP = 60e3, touchTimer = null;

  /** The last of the hourly times that has passed; at night the CLOSE of the evening before. */
  function lastTime(now) {
    var d = new Date(now);
    if (d.getHours() < OPEN) { d.setDate(d.getDate() - 1); d.setHours(CLOSE); }
    return d.setMinutes(0, 0, 0);
  }
  /** What a shop should send now: 'all', 'advance' (an advance order changed) or ''. */
  function wanted(st, now) {
    if (st.lastError && st.lastTryAt <= now && now - st.lastTryAt < RETRY_GAP) return '';
    // (a time in the future: the clock was moved back)
    if (!(st.doneAt >= lastTime(now)) || st.doneAt > now) return 'all';
    return st.touched ? 'advance' : '';
  }

  /** An advance order changed, or the owner dashboard was just turned on: sent within about a minute. */
  S.touch = function () {
    return load().then(function (st) { st.touched = Date.now(); return save(); }).then(function () {
      if (touchTimer || !on()) return;
      touchTimer = setTimeout(function () { touchTimer = null; if (navigator.onLine) S.tick(); },
        Math.max(5000, Math.min(TOUCH_GAP, S.state.lastTryAt + TOUCH_GAP - Date.now())));
    });
  };
  /** The same for another shop's data (combined billing); goes out with the next minute's timer. */
  S.touchOther = function (db) {
    return db.getKV(KEY, null).then(function (s) { return db.setKV(KEY, Object.assign(blank(), s || {}, { touched: Date.now(), lastError: '' })); });
  };

  /** Bills put back from the second copy (copy.js) go to the cloud with the next minute's timer. db: null for the open shop. */
  S.sendSoon = function (db, days) {
    var set = function (st) { days.forEach(function (d) { st.dirty[d] = 1; }); st.doneAt = 0; st.lastError = ''; return st; };
    if (!db) return load().then(function (st) { set(st); return save(); });
    return db.getKV(KEY, null).then(function (s) { return db.setKV(KEY, set(Object.assign(blank(), s || {}))); });
  };
  /**
   * The app was just opened, e.g. after a power cut: bills not sent yet go at once instead of at
   * the next hour. Not within 5 minutes of the last send.
   */
  function afterOpening(st) {
    if (Object.keys(st.dirty).length && Date.now() - st.doneAt > 300e3) st.doneAt = 0;
    return st;
  }

  // ---------------------------------------------------------------- the owner's Refresh
  // The device that makes the bills asks whether the owner pressed Refresh on the owner dashboard. If so,
  // the bills of every shop on this device are sent at once. It keeps a silent connection open (the live
  // channel, cloudflare/live) and asks when it hears "look" there, and every CALM_MS in case one was missed.
  // While there is no connection it asks every LOOK_MS.
  var MADE = 'ffp-made', MAIN = 'ffp-main', LOOK_MS = 15e3, LOOK_DAYS = 7, asked = 0, looking = false, told = 0;
  var CALM_MS = 5 * 60e3, PING_MS = 45e3, DEAD_MS = 100e3, line = null, again = false, knocked = false, lookedAt = 0, fails = 0, retryAt = 0;
  function ls(key, value) {
    try {
      if (value === undefined) return JSON.parse(localStorage.getItem(key));
      if (value) localStorage.setItem(key, JSON.stringify(value)); else localStorage.removeItem(key);
    } catch (e) { return null; }
  }
  function madeAt() { return Number(ls(MADE)) || 0; }
  /** The device chosen for billing, as last heard from the server: { me, at } or null. */
  function mainNow() { var m = ls(MAIN); return m && m.at ? m : null; }
  /** Is this the billing device? Chosen in Settings; while none is chosen, the one where bills are made. */
  function isMain() { var m = mainNow(); return m ? !!m.me : Date.now() - madeAt() < LOOK_DAYS * 864e5; }
  /** A bill was made on this device: it is a billing device, not one that only looks at the bills. */
  S.made = function () {
    ls(MADE, Date.now());
    var m = mainNow();
    if (!dashboard() || !m || m.me || told === m.at) return;
    told = m.at;
    App.toast('Billing is set to another device. If billing is back here, turn on "This is the billing device" in Settings, Licence.', 'warn');
  };
  /** Today's file as it is sent: with the Refresh it answers. */
  function liveFile(live, at) { return Object.assign({ asked: Math.max(at || 0, asked), made: madeAt() }, live); }

  /** Runs job(db, lic) for the other shops on this device, one after the other. */
  function eachOther(job) {
    return DB.shops.list().filter(function (x) { return !x.current; }).reduce(function (chain, x) {
      return chain.then(function () { return DB.shops.openOther(x.id); }).then(function (db) {
        return db && db.getKV('licence', null).then(function (lic) { return lic && lic.code ? job(db, lic, x.id) : null; });
      });
    }, Promise.resolve());
  }
  /** Sends today's bills of every shop on this device now, also when nothing changed. */
  function sendAll(at) {
    var step = function (free, job) {
      return until(free).then(function () {
        if (!free()) throw new Error('busy');
        return job();
      }).then(function (r) { if (r && r.error) throw new Error(r.error); });
    };
    return step(function () { return !S.running; }, function () { return S.run(true, false, at); }).then(function () {
      return eachOther(function (db, lic) {
        return step(function () { return !otherRunning; }, function () { return S.runOther(db, lic, false, at); });
      });
    });
  }
  function askServer(lic, more) { return post(Object.assign({ code: lic.code, deviceId: lic.deviceId }, more)); }
  /** Asks the server; draws the switch again when another device was chosen meanwhile. */
  function lookNow() {
    return askServer(Licence.state, { look: true }).then(function (r) {
      var was = JSON.stringify(mainNow());
      ls(MAIN, r.main || null);
      var box = document.getElementById('s-sync');
      if (box && was !== JSON.stringify(mainNow())) S.renderStatus(box);
      return r;
    });
  }
  function looks() {
    return !S.stopped && navigator.onLine && on() && dashboard() && (isMain() || Date.now() - madeAt() <= LOOK_DAYS * 864e5);
  }
  function look() {
    if (looking) { again = true; return; }
    if (!looks()) return;
    looking = true;
    again = false;
    lookedAt = Date.now();
    lookNow().then(function (r) {
      if (r.live) connect(r.live);
      // knocked, but nothing new yet: the server may know it a few seconds later
      if (knocked && !(r.ask > asked) && !(r.items && r.items !== S.state.itemMark)) setTimeout(look, 7000);
      knocked = false;
      return (r.ask > asked ? sendAll(r.ask).then(function () { asked = r.ask; }) : Promise.resolve()).then(function () {
        // another device sent items or settings
        if (r.items && r.items !== S.state.itemMark) return pullHome();
      });
    }).catch(function () { lookedAt = 0; /* asked again in a few seconds */ }).then(function () {
      looking = false;
      if (again) look();
    });
  }
  function hangUp() {
    var l = line;
    line = null;
    if (l) try { l.ws.close(); } catch (e) { /* closed */ }
  }
  function connect(url) {
    if (line || !window.WebSocket || Date.now() < retryAt) return;
    var l = { ws: null, open: 0, heard: Date.now(), pinged: Date.now() };
    try { l.ws = new WebSocket(url); } catch (e) { retryAt = Date.now() + CALM_MS; return; }
    line = l;
    l.ws.onopen = function () { l.open = l.heard = Date.now(); if (line === l) look(); }; // asked for while connecting?
    l.ws.onmessage = function (e) { l.heard = Date.now(); if (line === l && e.data === 'look') { knocked = true; look(); } };
    l.ws.onclose = function () {
      if (line !== l) return;
      line = null;
      // tried again after 15 seconds, then less and less often
      fails = l.open && Date.now() - l.open > 60e3 ? 0 : fails + 1;
      retryAt = Date.now() + Math.min(CALM_MS, LOOK_MS * Math.pow(2, fails));
    };
  }
  /** Every LOOK_MS. */
  function beat() {
    var now = Date.now();
    if (!looks()) return hangUp();
    // no answer: the internet was away or the computer slept
    if (line && now - line.heard > DEAD_MS) hangUp();
    if (line && line.open) {
      if (now - line.pinged >= PING_MS) { line.pinged = now; try { line.ws.send('ping'); } catch (e) { /* closing */ } }
      if (now - lookedAt < CALM_MS) return;
    }
    look();
  }

  // ---------------------------------------------------------------- "This is the billing device"
  /** Tells the server for every shop on this device. */
  function tellMain(yes) {
    return askServer(Licence.state, { main: yes }).then(function (r) {
      return eachOther(function (db, lic) { return lic.sync ? askServer(lic, { main: yes }) : null; }).then(function () { ls(MAIN, r.main || null); });
    });
  }
  /**
   * The bill number to go on with here: after the last one in the cloud copy and on this device.
   * Combined bills are numbered in the main shop's tab, whatever shop they belong to.
   */
  function numbering() {
    var combo = window.Combo && (Combo.active() ? Combo.partner.id : Combo.mainTab ? Combo.mainTab.id : null);
    var home = { db: DB, set: App.settings }, lics = [Licence.state];
    return (combo == null ? Promise.resolve() : eachOther(function (db, lic, id) {
      if (id !== combo) return;
      lics.push(lic);
      if (Combo.mainTab) return db.getKV('settings', null).then(function (s) { home = { db: db, set: Object.assign({}, App.DEFAULT_SETTINGS, s || {}) }; });
    })).then(function () {
      var mo = App.dateKey().slice(0, 7), daily = home.set.tokenReset === 'daily';
      var months = daily ? [mo] : [App.addDays(mo + '-01', -1).slice(0, 7), mo];
      var jobs = [];
      lics.forEach(function (lic) { if (lic.sync || lic.backup) months.forEach(function (m) { jobs.push(ask({ restore: 'month', month: m }, lic)); }); });
      return Promise.all([home.db.getKV('counter', null)].concat(jobs)).then(function (r) {
        var c = r[0] || {}, today = App.dateKey(), last = daily && c.day !== today ? 0 : c.n || 0, orders = [];
        r.slice(1).forEach(function (x) { orders = orders.concat(x.orders || []); });
        orders.forEach(function (o) { if (!daily || dayOf(o) === today) last = Math.max(last, Number(o.billNo) || 0); });
        return { db: home.db, orders: orders, next: last + 1 };
      });
    });
  }
  function useNumber(n, next) {
    return nextNumbers(n.orders, n.db).then(function () { return n.db.getKV('counter', null); }).then(function (c) {
      return n.db.setKV('counter', Object.assign({ total: 0 }, c || {}, { day: App.dateKey(), n: next - 1 }));
    });
  }

  /** Resolves true when it was turned on. */
  function turnOn() {
    // the items and settings of the device used until now
    return pullHome().then(function () { return eachOther(pullOther); }).then(numbering).then(function (n) {
      return new Promise(function (resolve) {
        var done = false;
        App.modal({
          title: 'Bill from this device',
          size: 'sm',
          body: '<p>The owner dashboard now takes the new bills from this device.</p>' +
            '<label class="field"><span>Next bill number</span><input class="input input-lg" id="mb-no" type="number" inputmode="numeric" min="' + n.next + '" step="1" value="' + n.next + '"></label>' +
            '<p class="muted small">Look at the last printed bill. If its number is higher, enter the number after it here, so no number is used twice.</p>' +
            '<p class="field-error" id="mb-err" hidden></p>',
          footer: '<button class="btn" data-close>Cancel</button><button class="btn btn-primary" id="mb-ok">Start billing here</button>',
          onOpen: function (el, h) {
            var btn = el.querySelector('#mb-ok'), err = el.querySelector('#mb-err');
            var fail = function (t) { err.textContent = t; err.hidden = false; btn.disabled = false; };
            btn.addEventListener('click', function () {
              var no = Number(el.querySelector('#mb-no').value);
              if (!(no >= n.next && no < 1e7 && no % 1 === 0)) return fail('Enter ' + n.next + ' or a higher number.');
              btn.disabled = true;
              tellMain(true).then(function () {
                ls(MADE, Date.now());
                return useNumber(n, no);
              }).then(function () {
                done = true;
                h.close();
                App.toast('Billing is now on this device.', 'ok');
                sendAll(asked || 1).catch(function () { /* goes with the next send */ });
              }, function (e) { fail('Could not save: ' + ((e && e.message) || e)); });
            });
          },
          onClose: function () { resolve(done); }
        });
      });
    });
  }
  /** Bills not sent yet go first, so none stays behind on a phone that is put away. */
  function turnOff() {
    var was = madeAt();
    ls(MADE, 0);
    return sendAll(asked || 1).then(function () { return tellMain(false); }).then(function () {
      App.toast('The bills of this device are in the cloud. Billing is off here.', 'ok');
    }, function (e) { ls(MADE, was); throw e; });
  }
  function mainHtml() {
    var yes = isMain(), m = mainNow();
    return '<label class="check"><input type="checkbox" data-main' + (yes ? ' checked' : '') + '> <span><b>This is the billing device</b><br><span class="muted small">' +
      (yes ? 'If billing moves to another device, turn this off first: the bills made here are then sent.' :
        'If the shop\'s computer is off, for example when there is no light, turn this on on the phone or laptop you bill from. When the computer is back, turn it off on the phone or laptop first, then turn it on on the computer.') + '</span>' +
      (m && !m.me ? '<br><span class="small">' + App.esc('Billing is on another device since ' + App.fmtDateTime(m.at) + '.') + '</span>' : '') + '</span></label>';
  }
  function bindMain(box) {
    var c = box.querySelector('[data-main]');
    if (!c) return;
    c.onchange = function () {
      var yes = c.checked;
      c.checked = !yes; // shown as changed only when it is done
      if (!navigator.onLine) { App.toast('No internet connection.', 'warn'); return; }
      c.disabled = true;
      (yes ? turnOn() : turnOff()).catch(function (e) { App.toast('Could not reach the cloud copy: ' + ((e && e.message) || e), 'warn'); })
        .then(function () { var b = document.getElementById('s-sync'); if (b) S.renderStatus(b); });
    };
  }

  /** The browser slows down the timers of a page that is behind other windows, but not those of a worker. */
  function startLooking() {
    var plain = function () { setInterval(beat, LOOK_MS); };
    if (!/^https?:$/.test(location.protocol) || !window.Worker) return plain();
    try {
      var w = new Worker('js/beat-worker.js');
      w.onmessage = beat;
      w.onerror = function () { w.terminate(); plain(); };
      w.postMessage(LOOK_MS);
    } catch (e) { plain(); }
  }

  // every change to a bill or expense marks its day, so that day is sent again
  var put = DB.put, putMany = DB.putMany, del = DB.delete, clear = DB.clear;
  DB.put = function (store, value) { markValue(store, value); return put.apply(DB, arguments); };
  DB.putMany = function (store, values) { (values || []).forEach(function (v) { markValue(store, v); }); return putMany.apply(DB, arguments); };
  DB.delete = function (store, key) {
    var args = arguments;
    if (store !== 'expenses' && store !== 'orders') return del.apply(DB, args);
    return DB.get(store, key).then(function (v) { markValue(store, v); return del.apply(DB, args); });
  };
  DB.clear = function (store) {
    // data restored from a backup: send everything again
    if (store === 'orders' || store === 'expenses') load().then(function (st) { st.initDone = false; return save(); });
    return clear.apply(DB, arguments);
  };

  function hash(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return s.length + ':' + h.toString(36);
  }
  function monthEnd(m) { var p = m.split('-'); return App.dateKey(new Date(+p[0], +p[1], 0)); }

  /** Bills and expenses of days from..to (date keys). db: another shop's data (combined billing). */
  function daysData(from, to, db) {
    db = db || DB;
    return Promise.all([
      db.range('orders', 'createdAt', App.startOfDay(from), App.endOfDay(to)),
      db.range('expenses', 'date', from, to)
    ]).then(function (r) { return { orders: r[0], expenses: r[1] }; });
  }

  /** Months that hold data, the last 13 months (first time this device sends). */
  function allMonths(today, db) {
    var d = App.parseDateKey(today); d.setDate(1); d.setMonth(d.getMonth() - 12);
    var from = App.dateKey(d), seen = {};
    return daysData(from, App.addDays(today, -1), db).then(function (x) {
      x.orders.forEach(function (o) { seen[(o.day || App.dateKey(o.createdAt)).slice(0, 7)] = 1; });
      x.expenses.forEach(function (e) { seen[e.date.slice(0, 7)] = 1; });
      return Object.keys(seen).sort();
    });
  }

  /** Advance orders (advance.js) for the cloud copy: all open ones, and those changed in the last 100 days. */
  function advances(db) {
    var old = Date.now() - 100 * 864e5;
    return (db || DB).getKV('advance', []).then(function (l) {
      return (Array.isArray(l) ? l : []).filter(function (e) { return e.status === 'open' || (e.updatedAt || 0) > old; }).slice(-2000);
    });
  }
  function liveData(today, r, adv) {
    var live = { date: today, orders: r.orders, expenses: r.expenses };
    if (adv.length) live.advance = adv;
    return live;
  }

  function gzip(text) {
    if (!window.CompressionStream || !window.Response || !window.Blob) return Promise.resolve(null);
    try {
      var stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
      return new Response(stream).blob();
    } catch (e) { return Promise.resolve(null); }
  }

  function post(body) {
    var text = JSON.stringify(body);
    return gzip(text).then(function (gz) {
      var ctrl = window.AbortController ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 60000) : null;
      return fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': gz ? 'application/octet-stream' : 'application/json' },
        body: gz || text,
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (r) {
        if (timer) clearTimeout(timer);
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok || !j.ok) throw new Error(j.error || ('HTTP ' + r.status));
          return j;
        });
      });
    });
  }

  // ---------------------------------------------------------------- owner changes
  function findProduct(c) {
    var p = App.productById(c.id);
    if (!p && c.name) {
      var n = c.name.toLowerCase();
      p = App.products.find(function (x) { return String(x.name || '').toLowerCase() === n; });
    }
    return p;
  }

  /** Applies the item changes made on the owner dashboard. Returns the names changed. */
  function applyChanges(changes) {
    var names = [];
    return changes.reduce(function (chain, c) {
      return chain.then(function () {
        var p = findProduct(c);
        if (c.delete) {
          if (!p) return;
          names.push(p.name);
          return App.deleteProduct(p.id);
        }
        if (!p && !c.isNew) return;
        var np = Object.assign({}, p || { id: c.id, active: true, trackStock: false, stock: 0, lowStock: 0, createdAt: Date.now(), sort: App.products.length }, c.fields || {});
        if (np.unit == null) delete np.unit;
        names.push(np.name);
        return App.saveProduct(np);
      });
    }, Promise.resolve()).then(function () {
      if (names.length) {
        App.toast('Items updated from the owner dashboard: ' + names.slice(0, 4).join(', ') + (names.length > 4 ? ' and ' + (names.length - 4) + ' more' : ''), 'ok');
        if ((App.current === 'billing' || App.current === 'products') && !App.topModal()) App.refresh();
      }
      return names;
    });
  }

  function afterReply(res) {
    var st = S.state;
    if (typeof res.backup === 'boolean') Licence.state.backup = res.backup;
    if (res.sync === false) {
      // no owner dashboard (any more): only the cloud copy
      Licence.state.sync = false;
      return DB.setKV('licence', Licence.state);
    }
    if (res.syncMinutes) Licence.state.syncMinutes = res.syncMinutes;
    var changes = Array.isArray(res.changes) ? res.changes : [];
    return applyChanges(changes).then(function () {
      st.ownerRev = Number(res.ownerRev) || 0;
      Licence.state.ownerRev = st.ownerRev;
    });
  }

  // ---------------------------------------------------------------- send
  /**
   * Sends what changed. force: also ask for owner changes when nothing changed here.
   * advanceOnly: for an advance order; the item list waits for the next hour.
   * at: answers the owner's Refresh of that time; today's bills go even when nothing changed.
   */
  S.run = function (force, advanceOnly, at) {
    // a new device sends nothing until it is set up (or restored), so its empty item list
    // never replaces the shop's items in the cloud copy
    if (S.stopped || !on() || S.running || (App.isSetUp && !App.isSetUp())) return Promise.resolve({ skipped: true });
    S.running = true;
    var st, today = App.dateKey(), sentDirty = {}, months, liveHash, catHash, catalog, live, touched;
    return load().then(function (s) {
      st = s;
      touched = st.touched;
      st.lastTryAt = Date.now();
      // newer items and settings of another device first, so an older list never goes over them
      return advanceOnly ? 0 : pull(DB, Licence.state, st);
    }).then(function () {
      Object.keys(st.dirty).forEach(function (d) { sentDirty[d] = 1; });
      // the day the last "today" file was for is now an old day: it goes into its month
      if (st.liveDate && st.liveDate !== today) sentDirty[st.liveDate] = 1;
      var m = {};
      Object.keys(sentDirty).forEach(function (d) { if (d < today) m[d.slice(0, 7)] = 1; });
      return (st.initDone ? Promise.resolve([]) : allMonths(today)).then(function (all) {
        all.forEach(function (x) { m[x] = 1; });
        months = Object.keys(m).sort();
        return Promise.all([daysData(today, today), advances(), readEdits(), DB.getKV('combo', null)]);
      });
    }).then(function (r) {
      live = liveData(today, r[0], r[1]);
      liveHash = hash(JSON.stringify(live));
      catalog = catalogOf(App.products, withCombo(App.settings, r[3]), r[2]);
      catHash = hash(JSON.stringify(catalog));
      var dash = dashboard();
      var needLive = !!at || liveHash !== st.liveHash || st.liveDate !== today;
      // owner dashboard just turned on: the items go again, marked with the owner's changes so far
      var needCat = App.products.length > 0 && ((!advanceOnly && catHash !== st.catalogHash) || (dash && st.ownerRev < 0));
      var pull = dash && st.ownerRev >= 0 && (Licence.state.ownerRev || 0) > st.ownerRev;
      if (!needLive && !needCat && !months.length && !pull && !force) return { nothing: true };
      var first = { code: Licence.state.code, deviceId: Licence.state.deviceId };
      if (dash && st.ownerRev >= 0) first.ownerRev = st.ownerRev;
      if (needLive) first.live = liveFile(live, at);
      if (needCat) first.catalog = catalogFile(catalog, st);
      return post(first).then(function (res) {
        if (needLive) { st.liveHash = liveHash; st.liveDate = today; }
        if (needCat) st.catalogHash = catHash;
        return afterReply(res).then(function () {
          // one month per request keeps each request small
          return months.reduce(function (chain, mo) {
            return chain.then(function () {
              if (!on()) return;
              var to = monthEnd(mo);
              if (to >= today) to = App.addDays(today, -1);
              return daysData(mo + '-01', to).then(function (x) {
                var b = { code: Licence.state.code, deviceId: Licence.state.deviceId, months: [{ month: mo, orders: x.orders, expenses: x.expenses }] };
                if (dashboard() && st.ownerRev >= 0) b.ownerRev = st.ownerRev;
                return post(b);
              }).then(afterReply);
            });
          }, Promise.resolve());
        });
      }).then(function () {
        Object.keys(sentDirty).forEach(function (d) { delete st.dirty[d]; });
        st.initDone = true;
        st.lastSentAt = Date.now();
        st.lastError = '';
        return { sent: true };
      });
    }).then(function (r) {
      st.lastError = '';
      if (!advanceOnly) st.doneAt = Date.now();
      if (st.touched === touched) st.touched = 0; // not when another one changed meanwhile
      return r;
    }).catch(function (e) {
      st = st || S.state || blank();
      st.lastError = (e && e.name === 'AbortError') ? 'No reply from the server' : String((e && e.message) || e);
      return { error: st.lastError };
    }).then(function (r) {
      S.running = false;
      return Promise.all([save(), DB.setKV('licence', Licence.state)]).then(function () {
        var box = document.getElementById('s-sync');
        if (box) S.renderStatus(box);
        return r;
      });
    });
  };

  /** Asks for item changes made by the owner, without sending anything. */
  function askOwner() {
    if (S.stopped || S.running || !(S.state.ownerRev >= 0)) return Promise.resolve();
    S.running = true;
    return post({ code: Licence.state.code, deviceId: Licence.state.deviceId, ownerRev: S.state.ownerRev }).then(afterReply).then(function () {
      return Promise.all([save(), DB.setKV('licence', Licence.state)]);
    }).catch(function () { /* asked again next time */ }).then(function () { S.running = false; });
  }

  // ---------------------------------------------------------------- the other shop (combined billing)
  /** Marks a day of another shop's data as changed, so it is sent again. */
  S.markOther = function (db, day) {
    if (!db || !/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) return Promise.resolve();
    return db.getKV(KEY, null).then(function (s) {
      var st = Object.assign(blank(), s || {});
      if (st.dirty[day]) return;
      st.dirty[day] = 1;
      return db.setKV(KEY, st);
    });
  };

  var otherRunning = false;
  /**
   * Sends another shop's bills, expenses, items and settings from this screen, for combined
   * billing, where that shop's own tab may not be opened for days. The owner's item changes
   * are left to that shop's own tab.
   */
  S.runOther = function (db, lic, advanceOnly, at) {
    var li = lic && Licence.info(lic).mode;
    if (S.stopped || !db || !lic || !(lic.sync || lic.backup) || !lic.code || li === 'locked' || li === 'none' || otherRunning || !navigator.onLine) return Promise.resolve({ skipped: true });
    otherRunning = true;
    var st, today = App.dateKey(), sentDirty = {}, months, live, liveHash, catalog, catHash, before = {}, touched;
    return db.getKV(KEY, null).then(function (s) {
      st = Object.assign(blank(), s || {});
      before = Object.assign({}, st.dirty);
      touched = st.touched;
      st.lastTryAt = Date.now();
      return advanceOnly ? 0 : pull(db, lic, st);
    }).then(function () {
      Object.keys(st.dirty).forEach(function (d) { sentDirty[d] = 1; });
      if (st.liveDate && st.liveDate !== today) sentDirty[st.liveDate] = 1;
      var m = {};
      Object.keys(sentDirty).forEach(function (d) { if (d < today) m[d.slice(0, 7)] = 1; });
      return (st.initDone ? Promise.resolve([]) : allMonths(today, db)).then(function (all) {
        all.forEach(function (x) { m[x] = 1; });
        months = Object.keys(m).sort();
        return Promise.all([daysData(today, today, db), db.getAll('products'), db.getKV('settings', null), advances(db), readEdits(db), db.getKV('combo', null)]);
      });
    }).then(function (r) {
      live = liveData(today, r[0], r[3]);
      liveHash = hash(JSON.stringify(live));
      catalog = catalogOf(r[1] || [], withCombo(r[2], r[5]), r[4]);
      catHash = hash(JSON.stringify(catalog));
      var needLive = !!at || liveHash !== st.liveHash || st.liveDate !== today;
      // items only when that shop has some (a shop tab never opened on this device has none)
      var needCat = catalog.products.length > 0 && catHash !== st.catalogHash && (!advanceOnly || (lic.sync && st.ownerRev < 0));
      if (!needLive && !needCat && !months.length) return { nothing: true };
      var base = { code: lic.code, deviceId: lic.deviceId };
      if (lic.sync && st.ownerRev >= 0) base.ownerRev = st.ownerRev;
      var first = Object.assign({}, base);
      if (needLive) first.live = liveFile(live, at);
      if (needCat) first.catalog = catalogFile(catalog, st);
      return (needLive || needCat ? post(first) : Promise.resolve()).then(function (res) {
        if (needLive) { st.liveHash = liveHash; st.liveDate = today; }
        if (needCat) st.catalogHash = catHash;
        // first send of that shop: its items count as up to date with the owner's changes so far
        // (the same as for a new device); later owner changes are applied when its tab is opened
        if (res && res.sync && st.ownerRev < 0 && res.ownerRev != null) st.ownerRev = Number(res.ownerRev) || 0;
        return months.reduce(function (chain, mo) {
          return chain.then(function () {
            var to = monthEnd(mo);
            if (to >= today) to = App.addDays(today, -1);
            return daysData(mo + '-01', to, db).then(function (x) {
              return post(Object.assign({ months: [{ month: mo, orders: x.orders, expenses: x.expenses }] }, base));
            });
          });
        }, Promise.resolve());
      }).then(function () {
        Object.keys(sentDirty).forEach(function (d) { delete st.dirty[d]; });
        st.initDone = true;
        st.lastSentAt = Date.now();
        st.lastError = '';
        return { sent: true };
      });
    }).then(function (r) {
      st.lastError = '';
      if (!advanceOnly) st.doneAt = Date.now();
      st.touched = 0;
      return r;
    }).catch(function (e) {
      if (st) st.lastError = (e && e.name === 'AbortError') ? 'No reply from the server' : String((e && e.message) || e);
      return { error: st ? st.lastError : String(e) };
    }).then(function (r) {
      if (!st) { otherRunning = false; return r; }
      // days and advance orders changed while it was sending stay marked for the next time
      return db.getKV(KEY, null).then(function (cur) {
        Object.keys((cur && cur.dirty) || {}).forEach(function (d) { if (!before[d]) st.dirty[d] = 1; });
        if (cur && cur.touched && cur.touched !== touched) st.touched = cur.touched;
        return db.setKV(KEY, st);
      }).then(function () { otherRunning = false; return r; }, function (e) { otherRunning = false; throw e; });
    });
  };

  // ---------------------------------------------------------------- restore from the cloud copy
  function ask(body, lic) {
    lic = lic || Licence.state;
    var b = Object.assign({ code: lic.code, deviceId: lic.deviceId }, body);
    return post(b).catch(function (e) {
      // a device registered a moment ago may not be known to every server yet: try once more
      if (!/not registered/i.test(String(e && e.message))) throw e;
      return new Promise(function (r) { setTimeout(r, 2500); }).then(function () { return post(b); });
    });
  }

  /** What the cloud copy of this shop holds: { months, catalog, lastCopyAt, ... } or null when there is nothing. */
  S.findCopy = function () {
    if (!Licence.state || !Licence.state.code || !navigator.onLine) return Promise.resolve(null);
    return ask({ restore: 'index' }).then(function (x) {
      var items = x.catalog && Array.isArray(x.catalog.products) ? x.catalog.products.length : 0;
      x.itemCount = items;
      return (x.months && x.months.length) || items || (x.advance && x.advance.length) ? x : null;
    });
  };

  /** The item lists other devices of this shop have sent, for "Bring back items". */
  S.itemLists = function () {
    if (!on() || !navigator.onLine) return Promise.resolve([]);
    return ask({ restore: 'items' }).then(function (x) { return Array.isArray(x.lists) ? x.lists : []; });
  };

  function stamp(o) { return Math.max(Number(o.editedAt) || 0, Number(o.cancelledAt) || 0, Number(o.paidAt) || 0, Number(o.createdAt) || 0); }

  /**
   * Brings the cloud copy to this device. Bills and expenses are added (a bill on both keeps the
   * newer copy); items and settings are replaced by the cloud copy when it has them. keepItems: items
   * that are only on this device stay. The PIN, printer and licence of this device stay as they are.
   * progress(done, total) per month.
   */
  S.restore = function (index, progress, keepItems) {
    var months = (index && index.months) || [], orders = [], expenses = [];
    var chain = Promise.resolve();
    months.forEach(function (mo, i) {
      chain = chain.then(function () { return ask({ restore: 'month', month: mo }); }).then(function (x) {
        (x.orders || []).forEach(function (o) { var c = BackupCheck.order(o); if (c) orders.push(c); });
        (x.expenses || []).forEach(function (e) { var c = BackupCheck.expense(e); if (c) expenses.push(c); });
        if (progress) progress(i + 1, months.length);
      });
    });
    var cat = index && index.catalog;
    var products = cat && Array.isArray(cat.products) ? cat.products.map(BackupCheck.product).filter(Boolean) : [];
    var settings = cat ? cleanSettings(cat.settings) : {}, combo = null;
    BACKUP_SKIP.forEach(function (k) { delete settings[k]; });
    if ('comboHeader' in settings) combo = { off: !!settings.comboOff, header: settings.comboHeader };
    delete settings.comboHeader; delete settings.comboOff;
    var added = { bills: 0, expenses: 0, items: products.length };
    return chain.then(function () {
      return products.length ? Lost.keep() : null;
    }).then(function () {
      return Promise.all([DB.getAll('orders'), DB.getAll('expenses'), DB.getAll('products')]);
    }).then(function (r) {
      if (keepItems && products.length) {
        var had = {};
        products.forEach(function (p) { had[p.id] = had['n:' + p.name.toLowerCase()] = 1; });
        products = products.concat(r[2].filter(function (p) { return !had[p.id] && !had['n:' + String(p.name).trim().toLowerCase()]; }));
      }
      var mine = {}, myExp = {};
      r[0].forEach(function (o) { mine[o.id] = o; });
      r[1].forEach(function (e) { myExp[e.id] = 1; });
      var putO = orders.filter(function (o) { return !mine[o.id] || stamp(o) > stamp(mine[o.id]); });
      var putE = expenses.filter(function (e) { return !myExp[e.id]; });
      added.bills = putO.length;
      added.expenses = putE.length;
      var all = r[0].concat(putO);
      return Promise.all([
        putO.length ? DB.putMany('orders', putO) : null,
        putE.length ? DB.putMany('expenses', putE) : null,
        products.length ? DB.clear('products').then(function () { return DB.putMany('products', products); }) : null
      ]).then(function () {
        return Promise.all([Object.keys(settings).length ? App.saveSettings(settings, true) : null, combo ? DB.setKV('combo', combo) : null,
          cat && cat.edits ? DB.setKV(EDITS, BackupCheck.edits(cat.edits)) : null]);
      }).then(function () { return nextNumbers(all); }).then(function () {
        // advance orders: the newer copy of each
        var got = BackupCheck.advances(index && index.advance);
        if (!got.length) return;
        return DB.getKV('advance', []).then(function (mineNow) {
          var by = {};
          (mineNow || []).concat(got).forEach(function (e) { if (!by[e.id] || BackupCheck.advanceNewer(e, by[e.id])) by[e.id] = e; });
          return DB.setKV('advance', Object.keys(by).map(function (k) { return by[k]; }));
        });
      });
    }).then(function () {
      return Promise.all([DB.setKV('setupDone', true), load()]);
    }).then(function (r) {
      var st = r[1];
      // owner item changes up to now are already in the restored items
      if (dashboard() && index.ownerRev != null) { st.ownerRev = Number(index.ownerRev) || 0; Licence.state.ownerRev = st.ownerRev; }
      st.catalogHash = '';
      st.joined = true;
      st.itemMark = '';
      return Promise.all([save(), DB.setKV('licence', Licence.state)]);
    }).then(function () { return added; });
  };

  /** The bill and token counter continues after the restored bills, so no number is used twice. */
  function nextNumbers(orders, db) {
    db = db || DB;
    var today = App.dateKey(), maxSerial = 0, maxNo = 0, maxToday = 0;
    orders.forEach(function (o) {
      var n = Number(o.billNo) || 0;
      maxSerial = Math.max(maxSerial, Number(o.serial) || 0);
      maxNo = Math.max(maxNo, n);
      if ((o.day || App.dateKey(o.createdAt)) === today) maxToday = Math.max(maxToday, n);
    });
    return Promise.all([db.getKV('counter', null), db === DB ? App.settings : db.getKV('settings', null)]).then(function (r) {
      var c = r[0], set = Object.assign({}, App.DEFAULT_SETTINGS, r[1] || {});
      c = Object.assign({ day: '', n: 0, total: 0 }, c || {});
      c.total = Math.max(c.total || 0, maxSerial);
      if (set.tokenReset === 'daily') {
        if (maxToday) { c.n = c.day === today ? Math.max(c.n, maxToday) : maxToday; c.day = today; }
      } else c.n = Math.max(c.n || 0, maxNo);
      return db.setKV('counter', c);
    });
  }
  S.stamp = stamp;
  S.nextNumbers = nextNumbers;

  function monthsText(x) { return x.months.length === 1 ? '1 month' : x.months.length + ' months'; }

  /** Runs a restore with a progress window, then reloads the app. */
  function runRestore(x, keepItems) {
    var h = App.modal({
      title: 'Restoring from the cloud',
      size: 'sm',
      dismissible: false,
      body: '<p id="rs-msg">Getting bills from the cloud...</p><p class="muted small">Keep this screen open.</p>'
    });
    var msg = function (t) { var el = document.getElementById('rs-msg'); if (el) el.textContent = t; };
    return S.restore(x, function (done, total) { msg('Getting bills from the cloud: ' + done + ' of ' + total + ' months'); }, keepItems).then(function (r) {
      h.close();
      App.toast('Restored: ' + r.bills + ' bills, ' + r.expenses + ' expenses, ' + r.items + ' items', 'ok');
      setTimeout(function () { location.hash = '#billing'; location.reload(); }, 900);
      return r;
    }, function (e) {
      h.close();
      App.toast('Could not restore: ' + ((e && e.message) || e) + '. Check the internet connection and try again.', 'warn');
      throw e;
    });
  }

  /**
   * After activating a licence on a device without data: offers the shop's cloud copy.
   * Resolves true when it was restored (the app reloads), false otherwise.
   */
  S.offerRestore = function () {
    if (!on()) return Promise.resolve(false);
    return S.findCopy().catch(function () { return null; }).then(function (x) {
      if (!x) return false;
      return App.confirm('A cloud copy of this shop was found, with bills of ' + monthsText(x) + ' and ' + x.itemCount + ' items. Last copy: ' +
        (x.lastCopyAt ? App.fmtDateTime(Date.parse(x.lastCopyAt)) : 'not known') + '. Restore it to this device?',
        { title: 'Restore from the cloud', ok: 'Restore', cancel: 'Start fresh' }).then(function (ok) {
        if (!ok) return false;
        return runRestore(x).then(function () { return true; }, function () { return false; });
      });
    });
  };

  /** Settings: Restore from the cloud. */
  S.askRestore = function () {
    if (!on()) { App.toast('The cloud copy needs an active licence.', 'warn'); return; }
    if (!navigator.onLine) { App.toast('No internet connection.', 'warn'); return; }
    S.findCopy().then(function (x) {
      if (!x) { App.toast('There is no cloud copy of this shop yet.', 'warn'); return; }
      return App.confirm('Restore bills of ' + monthsText(x) + ' and ' + x.itemCount + ' items from the cloud copy? Bills on this device are kept and missing bills are added. Items that are only on this device stay in the list; the other items and the settings come from the cloud copy. The PIN and printer of this device stay as they are.',
        { title: 'Restore from the cloud', ok: 'Restore' }).then(function (ok) { if (ok) return runRestore(x, true); });
    }).catch(function (e) { App.toast('Could not reach the cloud copy: ' + ((e && e.message) || e), 'warn'); });
  };

  // ---------------------------------------------------------------- before a shop is removed from this device
  function until(free) {
    return new Promise(function (resolve) {
      (function look(n) { if (free() || n <= 0) resolve(); else setTimeout(function () { look(n - 1); }, 250); })(160);
    });
  }

  /** Everything of one shop on this device that a restore should bring back, and a mark that changes with it. */
  function holding(db) {
    return Promise.all([db.getAll('orders'), db.getAll('expenses'), db.getKV('held', []), advances(db), db.getAll('products')]).then(function (r) {
      var x = { orders: r[0], expenses: r[1], held: (r[2] || []).length, advance: r[3], items: r[4].length };
      x.any = x.orders.length + x.expenses.length + x.advance.length > 0;
      x.sig = hash(JSON.stringify([x.orders.map(function (o) { return [o.id, stamp(o)]; }), x.expenses, x.advance, x.held]));
      return x;
    });
  }

  function dayOf(o) { return o.day || App.dateKey(o.createdAt); }

  /** Compares with the cloud copy itself, record by record: { bills, others, days } that are not in it. */
  function notInCloud(have, lic) {
    var by = {}, out = { bills: 0, others: 0, days: {} };
    function month(d) { d = d.slice(0, 7); return by[d] || (by[d] = { orders: [], expenses: [] }); }
    have.orders.forEach(function (o) { month(dayOf(o)).orders.push(o); });
    have.expenses.forEach(function (e) { month(e.date).expenses.push(e); });
    return Object.keys(by).sort().reduce(function (chain, mo) {
      return chain.then(function () { return ask({ restore: 'month', month: mo }, lic); }).then(function (x) {
        var o = {}, e = {};
        (x.orders || []).forEach(function (v) { o[v.id] = v; });
        (x.expenses || []).forEach(function (v) { e[v.id] = v; });
        by[mo].orders.forEach(function (v) { if (!o[v.id] || stamp(o[v.id]) < stamp(v)) { out.bills++; out.days[dayOf(v)] = 1; } });
        by[mo].expenses.forEach(function (v) { if (!e[v.id]) { out.others++; out.days[v.date] = 1; } });
      });
    }, Promise.resolve()).then(function () {
      if (!have.advance.length) return;
      return ask({ restore: 'index' }, lic).then(function (x) {
        var a = {};
        (x.advance || []).forEach(function (v) { a[v.id] = v; });
        have.advance.forEach(function (v) { if (!a[v.id] || BackupCheck.advanceNewer(v, a[v.id])) { out.others++; out.live = true; } });
      });
    }).then(function () { return out; });
  }

  /** Bills changed after the last copy, as far as this device knows (for when the cloud cannot be asked). */
  function notSent(have, st) {
    return have.orders.filter(function (o) { return !st || !st.initDone || stamp(o) > (st.lastSentAt || 0); }).length;
  }

  /**
   * Sends what one shop on this device has not sent yet, then reads the cloud copy to be sure.
   * shop: from DB.shops.list(). again: also send the records found missing in the cloud copy.
   * Resolves { ok, state, bills, others, held, sig }; state: empty | saved | missing | offline | licence | off (no cloud copy for this licence) | error
   */
  S.checkSaved = function (shop, again) {
    var db, lic, st, have, locked = false, why = 'licence';
    function send() {
      return until(function () { return shop.current ? !S.running : !otherRunning; }).then(function () {
        return shop.current ? S.run(true) : S.runOther(db, lic);
      }).then(function (r) {
        if (r && r.error) throw new Error(r.error);
        return holding(db);
      }).then(function (h) { have = h; return notInCloud(have, lic); });
    }
    function reply(state, x) {
      return { ok: state === 'empty' || state === 'saved', state: state, bills: x ? x.bills : 0, others: x ? x.others : 0, held: have ? have.held : 0, sig: have ? have.sig : '' };
    }
    return (shop.current ? Promise.resolve(DB) : DB.shops.openOther(shop.id)).then(function (d) {
      if (!d) { // no data was ever saved for it, or it cannot be read
        return DB.shops.otherCodes().then(function (l) {
          return reply(l.some(function (x) { return x.id === shop.id && x.code; }) ? 'error' : 'empty');
        });
      }
      db = d;
      return Promise.all([holding(db), shop.current ? Promise.resolve(Licence.state) : db.getKV('licence', null), shop.current ? load() : db.getKV(KEY, null)]).then(function (r) {
        have = r[0]; lic = r[1] || {}; st = r[2];
        locked = !lic.code || Licence.info(lic).mode === 'locked' || !(lic.sync || lic.backup);
        if (lic.code && Licence.info(lic).mode !== 'locked') why = 'off';
        if (!have.any && (locked || !have.items)) return reply('empty');
        if (!lic.code) return reply('licence', { bills: have.orders.length, others: 0 });
        if (!navigator.onLine) return reply('offline', { bills: notSent(have, st), others: 0 });
        return send().then(function (x) {
          if (!again || locked || !(x.bills + x.others)) return x;
          // sent earlier but no longer in the cloud copy: these days go once more
          return (shop.current ? load() : db.getKV(KEY, null)).then(function (s) {
            var t = shop.current ? s : Object.assign(blank(), s || {});
            Object.keys(x.days).forEach(function (day) { t.dirty[day] = 1; });
            t.liveHash = '';
            return shop.current ? save() : db.setKV(KEY, t);
          }).then(send);
        }).then(function (x) {
          return reply(!(x.bills + x.others) ? 'saved' : locked ? why : 'missing', x);
        });
      });
    }).catch(function (e) {
      console.error(e);
      return reply(!navigator.onLine ? 'offline' : locked ? why : 'error', have ? { bills: notSent(have, st), others: 0 } : null);
    });
  };

  /** True when nothing changed in that shop on this device since checkSaved gave this mark. */
  S.sameAs = function (shop, sig) {
    return (shop.current ? Promise.resolve(DB) : DB.shops.openOther(shop.id)).then(function (db) {
      return db ? holding(db).then(function (h) { return h.sig === sig; }) : !sig;
    });
  };

  // ---------------------------------------------------------------- settings
  var statusAt = 0;
  S.renderStatus = function (box) {
    if (!box) return;
    if (!on()) { box.hidden = true; box.innerHTML = ''; return; }
    var st = S.state || blank(), dash = dashboard();
    var every = (Licence.state.syncMinutes || 60);
    box.hidden = false;
    box.innerHTML =
      (dash ? '<div style="margin-bottom:12px">' + mainHtml() + '</div>' : '') +
      '<table class="kv-table">' +
        '<tr><th>Cloud copy</th><td><span class="badge good">On</span></td></tr>' +
        (dash ? '<tr><th>Owner dashboard</th><td><span class="badge good">On</span></td></tr>' : '') +
        '<tr><th>Last copy</th><td>' + App.esc(st.lastSentAt ? App.fmtDateTime(st.lastSentAt) : 'not yet') + '</td></tr>' +
        (st.lastError ? '<tr><th>Last try</th><td><span class="badge warn">' + App.esc(st.lastError) + '</span></td></tr>' : '') +
      '</table>' +
      '<div class="btn-row"><button class="btn" data-sync-now>' + Icons.svg('upload') + 'Send now</button>' +
        '<button class="btn" data-sync-restore>' + Icons.svg('download') + 'Restore from cloud</button></div>' +
      '<p class="muted small">Bills, expenses, items and settings of this shop are copied to the cloud every hour from 9:00 am to 11:00 pm, while this app is open and online. If it is closed at that time, they are copied when it is opened next. To copy them at once, press Send now.</p>' +
      '<p class="muted small">Advance orders are copied within about a minute.</p>' +
      '<p class="muted small">Items and settings are kept the same on all devices of this shop. The last change counts. The PIN, printer, paper size and theme belong to each device.</p>' +
      '<p class="muted small">If this device breaks or is replaced, enter the same licence code on the new device and restore everything from the cloud. The PIN is not copied.</p>' +
      (dash ? '<p class="muted small">Item and rate changes made by the owner arrive here about every ' + every + ' minutes.</p>' : '');
    var b = box.querySelector('[data-sync-now]');
    b.onclick = function () {
      b.disabled = true;
      S.run(true).then(function (r) {
        App.toast(r.error ? 'Could not send: ' + r.error : 'Copied to the cloud', r.error ? 'warn' : 'ok');
      });
    };
    box.querySelector('[data-sync-restore]').onclick = S.askRestore;
    bindMain(box);
    // has another device been chosen meanwhile? (asked at most once in 10 seconds)
    if (dash && navigator.onLine && Date.now() - statusAt > 10e3) { statusAt = Date.now(); lookNow().catch(function () { /* shown as last known */ }); }
  };

  // ---------------------------------------------------------------- timer
  S.start = function () {
    load().then(function () {
      var askedAt = 0, otherOpened = false, otherAt = 0;
      afterOpening(S.state);
      function mine() {
        if (!on()) return Promise.resolve();
        var w = wanted(S.state, Date.now());
        if (w) return S.run(false, w === 'advance');
        // owner's item changes: every 15 to 120 minutes (set by the vendor); only a question, nothing is saved
        if (!dashboard() || Date.now() - askedAt < (Licence.state.syncMinutes || 60) * 60e3) return Promise.resolve();
        askedAt = Date.now();
        return pullHome().then(askOwner);
      }
      // combined billing: the other shop's bills go out at the same times
      function other() {
        var c = window.Combo && Combo.partner;
        if (!c) return Promise.resolve();
        return c.db.getKV(KEY, null).then(function (s) {
          var st = Object.assign(blank(), s || {}), w = wanted(otherOpened ? st : afterOpening(st), Date.now());
          if (!w) {
            if (!st.lastError) otherOpened = true;
            // items changed in that shop on another device: asked every 5 minutes
            if (Date.now() - otherAt < 300e3) return null;
            otherAt = Date.now();
            return pullOther(c.db, c.lic);
          }
          return S.runOther(c.db, c.lic, w === 'advance').then(function (r) { if (r && !r.error && !r.skipped) otherOpened = true; });
        });
      }
      var ticking = null;
      // one after the other, so the two shops never save at the server at the same moment
      S.tick = function () {
        if (!navigator.onLine) return Promise.resolve();
        if (!ticking) ticking = mine().then(other).catch(function (e) { console.error(e); }).then(function () { ticking = null; });
        return ticking;
      };
      // what another device changed while this one was closed
      setTimeout(function () { pullHome().then(function () { var c = window.Combo && Combo.partner; otherAt = Date.now(); return c && pullOther(c.db, c.lic); }); }, 2500);
      setTimeout(S.tick, 20000);
      setInterval(S.tick, 60000);
      startLooking();
      window.addEventListener('online', function () { if (S.state.lastError) setTimeout(function () { S.state.lastTryAt = 0; S.tick(); }, 5000); });
    });
  };

  window.Sync = S;
})();
