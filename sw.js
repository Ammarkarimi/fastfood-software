/*
 * Offline support and fast start: the app files are saved on the device when a version is
 * installed, and the app always opens from that saved copy, so a slow or dead internet
 * connection never holds up the shop. A new version (a new CACHE name) is downloaded in the
 * background as a whole and used from the next start; the page switches to it when it is safe
 * (see App.watchUpdates in app.js).
 */
var CACHE = 'ffpos-v66';
// './' is the landing page on the website (the app itself when run from the source folder); './app' is the app
var FILES = [
  './', './app', './css/home.css', './js/home.js', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './css/style.css',
  './js/vendor/qrcode.js', './js/icons.js', './js/pricing.js', './js/backup-check.js', './js/boot.js', './js/db.js', './js/sample-data.js', './js/photo-library.js', './js/lang-text.js', './js/i18n.js', './js/app.js', './js/licence.js',
  './js/receipt.js', './js/billing.js', './js/products.js', './js/orders.js', './js/expenses.js',
  './js/reports.js', './js/settings.js', './js/sync.js', './js/lost.js', './js/copy.js', './js/copy-worker.js', './js/beat-worker.js', './js/combo.js', './js/advance.js'
];

// built-in item photos are saved too, so the billing screen shows them offline
try {
  importScripts('./js/photo-library.js');
  FILES = FILES.concat((self.PHOTO_LIBRARY || []).map(function (x) { return './' + x.file; }));
} catch (e) { /* photos then load when first shown */ }

// a file that is not saved: the internet is waited for this long, then an older saved copy is used if there is one
var NET_WAIT_MS = 4000;

self.addEventListener('install', function (e) {
  // fresh copies, not the browser's HTTP cache, so one version is never mixed with another
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// files that are not part of the app (admin and owner pages) are not saved: they always come fresh
function fromNetwork(req) { return fetch(req); }

/** The internet first, but only for NET_WAIT_MS: then the saved copy (when there is one). */
function networkWithTimeout(req) {
  return new Promise(function (resolve, reject) {
    var settled = false;
    var useCache = function () {
      caches.match(req, { ignoreSearch: true }).then(function (r) {
        if (settled) return;
        if (r) { settled = true; resolve(r); }
      });
    };
    var timer = setTimeout(useCache, NET_WAIT_MS);
    fromNetwork(req).then(function (res) {
      clearTimeout(timer);
      if (!settled) { settled = true; resolve(res); }
    }, function (err) {
      clearTimeout(timer);
      caches.match(req, { ignoreSearch: true }).then(function (r) {
        if (settled) return;
        settled = true;
        if (r) resolve(r); else reject(err);
      });
    });
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  var url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.indexOf('/api/') === 0) return;
  var path = url.pathname, nav = req.mode === 'navigate';
  // the app (/app) and the landing page (/), also with ?x and #page: the saved pages
  var page = !nav ? null : (path === '/app' || path === '/app.html') ? './app' : (path === '/' || path === '/index.html') ? './' : null;
  e.respondWith(
    caches.open(CACHE).then(function (c) {
      return c.match(page || req, { ignoreSearch: true });
    }).then(function (saved) {
      return saved || networkWithTimeout(req);
    })
  );
});
