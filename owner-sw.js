/*
 * Owner page (/owner): shows the reminders for advance orders on the phone, also when the page is closed.
 * It saves no files: the owner page always comes fresh. The messages come from server/push-core.js.
 */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener('push', function (e) {
  var m = {};
  try { m = e.data.json(); } catch (err) { /* shown without details */ }
  e.waitUntil(self.registration.showNotification(m.title || 'Yumtrix', {
    body: m.body || '', tag: m.tag || 'yumtrix', renotify: true,
    icon: '/icons/icon-192.png', data: { order: m.order || '' }
  }));
});

// a tap opens the order, in the page that is already open or in a new one
self.addEventListener('notificationclick', function (e) {
  var id = (e.notification.data && e.notification.data.order) || '';
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    var c = list.find(function (x) { return /^\/owner(\.html)?$/.test(new URL(x.url).pathname); });
    if (!c) return self.clients.openWindow('/owner' + (id ? '?order=' + encodeURIComponent(id) : ''));
    if (id) c.postMessage({ order: id });
    return c.focus();
  }));
});
