/* سيليو — Service Worker بسيط: شبكة أولاً (دائماً أحدث نسخة)، والتخزين المؤقت للهيكل فقط كاحتياط عند انقطاع الاتصال.
   لا يلمس أي طلب خارج موقع سيليو (أي لا يلمس Supabase ولا بياناتك إطلاقاً). */
var CACHE = 'silio-shell-v23';
var SHELL = ['./', 'index.html', 'manifest.json', 'silio-hub.css', 'silio-hub.js', 'silio-space.js', 'silio-drive.js', 'silio-chat.js', 'silio-chat.css', 'silio-vision.css', 'silio-vision.js', 'silio-ext.js', 'silio-prod.js', 'silio-xlsx.js', 'silio-archive.js', 'silio-polish.css', 'silio-keys.js', 'supabase-backend.js', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return Promise.all(SHELL.map(function (u) { return c.add(u).catch(function () {}); })); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== self.location.origin) return;          // لا شيء خارج الموقع
  if (u.pathname.endsWith('/supabase-config.js')) return;                         // الإعدادات دائماً من الشبكة
  e.respondWith(fetch(r).then(function (res) {
    if (res && res.ok && res.type === 'basic') { var cp = res.clone(); caches.open(CACHE).then(function (c) { c.put(r, cp); }); }
    return res;
  }).catch(function () {
    return caches.match(r).then(function (m) { return m || (r.mode === 'navigate' ? caches.match('index.html') : undefined); });
  }));
});
