/*
 * Storage layer. Everything is kept on this device, in the browser's IndexedDB.
 * If IndexedDB is unavailable (some browsers block it for files opened from disk),
 * it falls back to localStorage with the same API.
 *
 * Stores: products, orders, expenses, kv (settings, counters, held bills ...)
 *
 * Bills are also written to a second file on this device (copy.js, through DB.wrote).
 *
 * One device can hold several shops (DB.shops): each shop has its own database, so its
 * licence, items, bills, settings and PIN are separate. The first shop keeps the original name.
 */
(function () {
  'use strict';

  // ---------- shops on this device ----------
  var SHOPS_KEY = 'ffpos-shops', CUR_KEY = 'ffpos-shop';
  function lsRead(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function lsWrite(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  var shopList = lsRead(SHOPS_KEY, null);
  if (!Array.isArray(shopList) || !shopList.length) shopList = [{ id: '', name: '' }];
  var current = String(lsRead(CUR_KEY, '') || '');
  if (!shopList.some(function (x) { return x.id === current; })) current = shopList[0].id; // e.g. the first shop was removed
  var SUFFIX = current ? '-' + current : '';

  var DB_NAME = 'fastfood-pos' + SUFFIX;
  var DB_VERSION = 1;
  var STORES = {
    products: { keyPath: 'id' },
    orders:   { keyPath: 'id', indexes: { createdAt: 'createdAt' } },
    expenses: { keyPath: 'id', indexes: { date: 'date' } },
    kv:       { keyPath: 'key' }
  };

  function promisify(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  // ---------- IndexedDB backend ----------
  function IdbBackend(db) { this.db = db; this.kind = 'indexeddb'; }
  IdbBackend.prototype.tx = function (store, mode) {
    return this.db.transaction(store, mode || 'readonly').objectStore(store);
  };
  IdbBackend.prototype.getAll = function (store) { return promisify(this.tx(store).getAll()); };
  IdbBackend.prototype.get = function (store, key) { return promisify(this.tx(store).get(key)); };
  // written through to the disk before it counts as saved, so a power cut cannot take it back
  // (the open cart changes with every tap and is written the quick way)
  var STRICT = { durability: 'strict' }, STRICT_KV = ['licence', 'settings', 'counter', 'held', 'advance'];
  function isStrict(store, v) { return store === 'orders' || store === 'expenses' || (store === 'kv' && STRICT_KV.indexOf(v.key) >= 0); }
  IdbBackend.prototype.put = function (store, value) {
    if (isStrict(store, value)) return this.putMany(store, [value]).then(function () { return value; });
    return promisify(this.tx(store, 'readwrite').put(value)).then(function () { return value; });
  };
  IdbBackend.prototype.delete = function (store, key) { return promisify(this.tx(store, 'readwrite').delete(key)); };
  IdbBackend.prototype.clear = function (store) { return promisify(this.tx(store, 'readwrite').clear()); };
  IdbBackend.prototype.range = function (store, index, lower, upper) {
    return promisify(this.tx(store).index(index).getAll(IDBKeyRange.bound(lower, upper)));
  };
  IdbBackend.prototype.putMany = function (store, values) {
    var db = this.db;
    return new Promise(function (resolve, reject) {
      var tx = store === 'products' ? db.transaction(store, 'readwrite') : db.transaction(store, 'readwrite', STRICT);
      var os = tx.objectStore(store);
      values.forEach(function (v) { os.put(v); });
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error); };
      tx.onabort = function () { reject(tx.error); };
    });
  };

  // ---------- localStorage backend ----------
  function LsBackend(suffix) { this.kind = 'localstorage'; this.cache = {}; this.prefix = 'ffpos' + (suffix == null ? SUFFIX : suffix) + ':'; }
  LsBackend.prototype.load = function (store) {
    if (!this.cache[store]) {
      try { this.cache[store] = JSON.parse(localStorage.getItem(this.prefix + store) || '{}'); }
      catch (e) { this.cache[store] = {}; }
    }
    return this.cache[store];
  };
  LsBackend.prototype.save = function (store) {
    localStorage.setItem(this.prefix + store, JSON.stringify(this.cache[store] || {}));
  };
  LsBackend.prototype.keyOf = function (store, v) { return v[STORES[store].keyPath]; };
  LsBackend.prototype.getAll = function (store) {
    var m = this.load(store);
    return Promise.resolve(Object.keys(m).map(function (k) { return m[k]; }));
  };
  LsBackend.prototype.get = function (store, key) { return Promise.resolve(this.load(store)[key]); };
  LsBackend.prototype.put = function (store, value) {
    try {
      this.load(store)[this.keyOf(store, value)] = value; this.save(store);
      return Promise.resolve(value);
    } catch (e) { return Promise.reject(e); }
  };
  LsBackend.prototype.putMany = function (store, values) {
    try {
      var m = this.load(store), self = this;
      values.forEach(function (v) { m[self.keyOf(store, v)] = v; });
      this.save(store);
      return Promise.resolve();
    } catch (e) { return Promise.reject(e); }
  };
  LsBackend.prototype.delete = function (store, key) { delete this.load(store)[key]; this.save(store); return Promise.resolve(); };
  LsBackend.prototype.clear = function (store) { this.cache[store] = {}; this.save(store); return Promise.resolve(); };
  LsBackend.prototype.range = function (store, index, lower, upper) {
    return this.getAll(store).then(function (all) {
      return all.filter(function (v) { return v[index] >= lower && v[index] <= upper; });
    });
  };

  /** existing: only open a database that is already there (another shop's), never create one. */
  function openIdb(name, existing) {
    return new Promise(function (resolve, reject) {
      if (!('indexedDB' in window) || !window.indexedDB) return reject(new Error('no indexedDB'));
      var req;
      try { req = indexedDB.open(name || DB_NAME, DB_VERSION); } catch (e) { return reject(e); }
      req.onupgradeneeded = function () {
        if (existing) { req.transaction.abort(); return; }
        var db = req.result;
        Object.keys(STORES).forEach(function (name) {
          if (db.objectStoreNames.contains(name)) return;
          var os = db.createObjectStore(name, { keyPath: STORES[name].keyPath });
          var idx = STORES[name].indexes || {};
          Object.keys(idx).forEach(function (i) { os.createIndex(i, idx[i]); });
        });
      };
      req.onsuccess = function () {
        var db = req.result;
        db.onversionchange = function () { db.close(); }; // e.g. that shop is being removed
        resolve(new IdbBackend(db));
      };
      req.onerror = function () { reject(req.error); };
      req.onblocked = function () { reject(new Error('indexedDB blocked')); };
    });
  }

  var backend = null;

  /** Tells the second copy (copy.js) about a change. db: null for the open shop. */
  function wrote(db, op, store, v) { return DB.wrote ? DB.wrote(db, op, store, v) : Promise.resolve(); }
  function both(saved, copied) { return saved.then(function (r) { return copied.then(function () { return r; }); }); }

  /** The same API as DB, on one backend (used for another shop on this device). */
  function api(b) {
    var me = {
      kind: function () { return b.kind; },
      getAll: function (s) { return b.getAll(s); },
      get: function (s, k) { return b.get(s, k); },
      put: function (s, v) { wrote(me, 'put', s, s === 'kv' ? v : [v]); return b.put(s, v); },
      putMany: function (s, vs) { if (s !== 'kv') wrote(me, 'put', s, vs); return b.putMany(s, vs); },
      delete: function (s, k) { return both(b.delete(s, k), wrote(me, 'delete', s, k)); },
      range: function (s, i, lo, hi) { return b.range(s, i, lo, hi); },
      getKV: function (key, fallback) { return b.get('kv', key).then(function (r) { return r ? r.value : fallback; }); },
      setKV: function (key, value) { return me.put('kv', { key: key, value: value }); }
    };
    return me;
  }

  var DB = {
    STORES: Object.keys(STORES),
    open: function () {
      return openIdb().catch(function () { return new LsBackend(); }).then(function (b) {
        backend = b;
        // Ask the browser not to clear our data when disk is low.
        try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* ignore */ }
        return b;
      });
    },
    kind: function () { return backend ? backend.kind : 'none'; },
    getAll: function (s) { return backend.getAll(s); },
    get: function (s, k) { return backend.get(s, k); },
    put: function (s, v) { wrote(null, 'put', s, s === 'kv' ? v : [v]); return backend.put(s, v); },
    putMany: function (s, vs) { if (s !== 'kv') wrote(null, 'put', s, vs); return backend.putMany(s, vs); },
    delete: function (s, k) { return both(backend.delete(s, k), wrote(null, 'delete', s, k)); },
    clear: function (s) { return s === 'kv' ? backend.clear(s) : both(backend.clear(s), wrote(null, 'clear', s)); },
    range: function (s, i, lo, hi) { return backend.range(s, i, lo, hi); },
    getKV: function (key, fallback) {
      return backend.get('kv', key).then(function (r) { return r ? r.value : fallback; });
    },
    setKV: function (key, value) {
      var v = { key: key, value: value }, copied = wrote(null, 'put', 'kv', v), saved = backend.put('kv', v);
      return key === 'advance' && Array.isArray(value) && !value.length ? both(saved, copied) : saved;
    }
  };

  DB.shops = {
    list: function () { return shopList.map(function (x) { return { id: x.id, name: x.name, current: x.id === current }; }); },
    current: function () { return current; },
    /** Keeps the name shown in the shop switcher up to date. */
    setName: function (name) {
      var me = shopList.find(function (x) { return x.id === current; });
      if (me && name && me.name !== name) { me.name = name; lsWrite(SHOPS_KEY, shopList); }
    },
    /** Adds an empty shop on this device and returns its id. */
    add: function (name) {
      var id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      shopList.push({ id: id, name: String(name || '').slice(0, 80) });
      if (!lsWrite(SHOPS_KEY, shopList)) throw new Error('This browser does not allow a second shop (storage blocked).');
      return id;
    },
    /** Opens another shop: the app starts again with that shop's data. */
    switchTo: function (id, hash) {
      if (!shopList.some(function (x) { return x.id === id; })) return;
      lsWrite(CUR_KEY, id);
      DB.shops.leaving = true; // the old shop draws nothing more (App route) before the page reloads
      location.hash = hash || '';
      location.reload();
    },
    /**
     * Licence codes of the other shops on this device: [{ id, name, code }].
     * Read from each shop's own storage; a shop's database is never created by this.
     */
    otherCodes: function () {
      return Promise.all(shopList.filter(function (x) { return x.id !== current; }).map(function (x) {
        var suffix = x.id ? '-' + x.id : '';
        var fromLs = function () {
          try { var kv = JSON.parse(localStorage.getItem('ffpos' + suffix + ':kv') || '{}'); return ((kv.licence || {}).value || {}).code || ''; } catch (e) { return ''; }
        };
        return new Promise(function (resolve) {
          var done = function (code) { resolve({ id: x.id, name: x.name, code: code || fromLs() }); };
          try {
            var req = indexedDB.open('fastfood-pos' + suffix);
            req.onupgradeneeded = function () { req.transaction.abort(); }; // does not exist: do not create it
            req.onerror = req.onblocked = function () { done(''); };
            req.onsuccess = function () {
              var db = req.result;
              try {
                var g = db.transaction('kv').objectStore('kv').get('licence');
                g.onsuccess = function () { db.close(); done(g.result && g.result.value && g.result.value.code); };
                g.onerror = function () { db.close(); done(''); };
              } catch (e) { db.close(); done(''); }
            };
          } catch (e) { done(''); }
        });
      }));
    },
    /**
     * Opens another shop's data on this device (same API as DB), or resolves null when that shop
     * has no data here. Uses the same kind of storage as the open shop.
     */
    openOther: function (id) {
      if (typeof id !== 'string' || id === current || !shopList.some(function (x) { return x.id === id; })) return Promise.resolve(null);
      var suffix = id ? '-' + id : '';
      if (backend && backend.kind === 'localstorage') {
        try { if (!localStorage.getItem('ffpos' + suffix + ':kv')) return Promise.resolve(null); } catch (e) { return Promise.resolve(null); }
        return Promise.resolve(api(new LsBackend(suffix)));
      }
      return openIdb('fastfood-pos' + suffix, true).then(api, function () { return null; });
    },
    /** Removes a shop (not the open one) and all its data from this device. */
    remove: function (id) {
      // the first shop on a device has the id '' (its data uses the original, unsuffixed names)
      if (typeof id !== 'string' || id === current) return Promise.reject(new Error('The open shop cannot be removed.'));
      if (!shopList.some(function (x) { return x.id === id; })) return Promise.resolve();
      var suffix = id ? '-' + id : '';
      shopList = shopList.filter(function (x) { return x.id !== id; });
      if (!lsWrite(SHOPS_KEY, shopList)) return Promise.reject(new Error('Could not save the shop list on this device.'));
      try { DB.STORES.forEach(function (st) { localStorage.removeItem('ffpos' + suffix + ':' + st); }); } catch (e) { /* ignore */ }
      return new Promise(function (resolve) {
        try {
          var r = indexedDB.deleteDatabase('fastfood-pos' + suffix);
          r.onsuccess = r.onerror = r.onblocked = function () { resolve(); };
        } catch (e) { resolve(); }
      });
    },
    /** Removes every shop, the open one too, from this device. The page must be loaded again after it. */
    removeAll: function () {
      var ids = shopList.map(function (x) { return x.id; });
      // the open shop last: when something fails before it, the app still opens as before
      ids.sort(function (a, b) { return (a === current) - (b === current); });
      return ids.reduce(function (chain, id) {
        var suffix = id ? '-' + id : '';
        return chain.then(function () {
          return new Promise(function (resolve, reject) {
            if (!window.indexedDB) return resolve();
            var r;
            try { r = indexedDB.deleteDatabase('fastfood-pos' + suffix); } catch (e) { return resolve(); } // blocked: nothing is kept there
            // open connections close themselves (onversionchange); a blocked one is deleted when it closes
            r.onsuccess = r.onblocked = function () { resolve(); };
            r.onerror = function () { if (backend && backend.kind === 'localstorage') resolve(); else reject(r.error || new Error('Could not delete the data.')); };
          });
        }).then(function () {
          DB.STORES.forEach(function (st) { try { localStorage.removeItem('ffpos' + suffix + ':' + st); } catch (e) { /* storage blocked */ } });
        });
      }, Promise.resolve()).then(function () {
        // the screen language stays; it is not shop data
        [SHOPS_KEY, CUR_KEY, 'ffpos:setup', 'ffpos:openlock', 'ffpos:pinreset', 'ffpos:pinlock', 'ffpos-tally', 'ffp-made', 'ffp-main'].forEach(function (k) {
          try { localStorage.removeItem(k); } catch (e) { /* storage blocked */ }
        });
        ['ffpos-open', 'ffpos-combo-view', 'ffpos-advance-go'].forEach(function (k) {
          try { sessionStorage.removeItem(k); } catch (e) { /* storage blocked */ }
        });
      });
    }
  };

  window.DB = DB;
})();
