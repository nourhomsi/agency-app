/* قشرة التطبيق بس. مفيش أي بيانات جدول بتتخزن هنا.
   استراتيجية: الشبكة الأول دايمًا، والكاش بديل لما النت يقطع بس.
   كده أي نشر جديد بيوصل لأي حد عنده النسخة القديمة، من غير ما يمسح بيانات الموقع. */
var CACHE = 'agency-shell-v17';
var SHELL = ['./', './index.html', './styles.css', './app.js', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE)
      .then(function (c) { return c.addAll(SHELL); })
      .then(function () { return self.skipWaiting(); })
      .catch(function () { return self.skipWaiting(); })
  );
});

/* الضمان: أي كاش اسمه غير CACHE بيتمسح عند التنشيط. لو مسح واحد فشل، الباقي بيكمل
   والعميل بياخد الجديد برضه — يعني قشرة قديمة مايفضلش لها كاش تعيش فيه. */
self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) {
        return caches.delete(k).catch(function () { return false; });
      }));
    }).catch(function () { return null; }).then(function () { return self.clients.claim(); })
  );
});

function put(req, res) {
  if (!res || res.status !== 200 || res.type === 'opaque') { return; }
  var copy = res.clone();
  caches.open(CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
}

self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  /* أي حاجة برّه موقعنا (جوجل، الـOAuth، الـAPI) مابتمسش الكاش خالص. */
  if (url.origin !== self.location.origin) { return; }
  if (e.request.method !== 'GET') { return; }

  e.respondWith(
    fetch(e.request).then(function (res) {
      put(e.request, res);
      return res;
    }).catch(function () {
      return caches.match(e.request, { ignoreSearch: true }).then(function (hit) {
        if (hit) { return hit; }
        if (e.request.mode === 'navigate') { return caches.match('./index.html'); }
        return new Response('', { status: 504, statusText: 'offline' });
      });
    })
  );
});

/* ضغطة على الإشعار بتفتح التطبيق أو بترجّعه للمقدمة. */
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        if ('focus' in list[i]) { return list[i].focus(); }
      }
      if (self.clients.openWindow) { return self.clients.openWindow('./'); }
    })
  );
});
