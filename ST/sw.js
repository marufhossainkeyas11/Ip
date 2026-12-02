const CACHE = 'study-v5';
const LOCAL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './data.js',
  './app.js',
  './manifest.json',
  './icon.svg'
];
const CDN_ASSETS = [
  'https://cdn.tailwindcss.com/3.4.17',
  'https://unpkg.com/lucide@0.469.0/dist/umd/lucide.min.js'
];
const CDN_HOSTS = ['cdn.tailwindcss.com', 'unpkg.com'];

// Install: cache local assets reliably, best-effort cache CDN scripts
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(async c => {
      await c.addAll(LOCAL_ASSETS);
      for (const url of CDN_ASSETS) {
        try {
          await c.add(new Request(url, { mode: 'no-cors' }));
        } catch (err) {
          // Ignore CDN pre-cache failure so offline install still succeeds
        }
      }
    }).then(() => self.skipWaiting())
  );
});

// Activate: delete old caches
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Fetch: GET only, navigation fallback, stale-while-revalidate for CDN, cache-first for local
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);

  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request).catch(() => caches.match('./index.html'))
    );
    return;
  }

  if (CDN_HOSTS.includes(url.hostname)) {
    e.respondWith(
      caches.open(CACHE).then(async c => {
        const cached = await c.match(e.request);
        const fetched = fetch(e.request).then(r => {
          if (r && (r.ok || r.type === 'opaque')) c.put(e.request, r.clone());
          return r;
        }).catch(() => null);
        return cached || fetched || new Response('', { status: 503 });
      })
    );
    return;
  }

  if (url.origin === location.origin) {
    e.respondWith(
      caches.match(e.request).then(r => r || fetch(e.request).then(res => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, clone));
        }
        return res;
      }))
    );
  }
});

// ═══════════════════════════════════════════════════════
// CHROME NOTIFICATION ACTIONS & CLICK HANDLING
// ═══════════════════════════════════════════════════════
self.addEventListener('notificationclick', e => {
  const action = e.action || 'open';
  const data = e.notification.data || {};
  e.notification.close();

  e.waitUntil((async () => {
    const allClients = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true
    });

    const params = new URLSearchParams();
    if (action && action !== 'open') params.set('notifAction', action);
    if (data.blockId) params.set('blockId', data.blockId);
    const query = params.toString() ? `?${params.toString()}` : '';
    const targetUrl = `./index.html${query}#today`;

    if (allClients.length > 0) {
      const client = allClients[0];
      client.postMessage({
        type: 'NOTIF_ACTION',
        action,
        data
      });
      if ('focus' in client) {
        try { await client.focus(); } catch (err) {}
      }
    } else if (self.clients.openWindow) {
      await self.clients.openWindow(targetUrl);
    }
  })());
});

self.addEventListener('message', e => {
  if (!e.data || e.data.type !== 'SHOW_NOTIF') return;
  const { title, options } = e.data;
  e.waitUntil(self.registration.showNotification(title, options));
});
