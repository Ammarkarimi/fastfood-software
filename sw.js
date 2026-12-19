/* Offline support: caches the app so it opens without internet once installed. */
var CACHE = 'ffpos-v23';
var FILES = [
  './', './index.html', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './css/style.css',
  './js/vendor/qrcode.js', './js/icons.js', './js/pricing.js', './js/backup-check.js', './js/boot.js', './js/db.js', './js/sample-data.js', './js/photo-library.js', './js/lang-text.js', './js/i18n.js', './js/app.js', './js/licence.js',
  './js/receipt.js', './js/billing.js', './js/products.js', './js/orders.js', './js/expenses.js',
  './js/reports.js', './js/settings.js', './js/sync.js', './js/combo.js'
];

// built-in item photos are cached too, so the billing screen shows them offline
try {
  importScripts('./js/photo-library.js');
  FILES = FILES.concat((self.PHOTO_LIBRARY || []).map(function (x) { return './' + x.file; }));
} catch (e) { /* photos then load when first shown */ }

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// Network first (so updates arrive), cache as fallback when offline.
self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.indexOf('/api/') === 0) return;
  e.respondWith(
    fetch(e.request).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
      return res;
    }).catch(function () {
      return caches.match(e.request, { ignoreSearch: true }).then(function (r) { return r || caches.match('./index.html'); });
    })
  );
});
