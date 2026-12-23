// Network first, so updates arrive; cached copy when there is no signal.
const N = 'van-gauge-4', F = ['./','index.html','style.css','core.js','app.js','manifest.webmanifest','icon-192.png','icon-512.png'];
addEventListener('install', e => { e.waitUntil(caches.open(N).then(c => c.addAll(F))); skipWaiting(); });
addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('van-gauge-') && n !== N).map(n => caches.delete(n)))).then(() => clients.claim())));
addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(N), hit = await c.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; });
    if (!hit) return net;
    net.catch(() => {});
    return Promise.race([net, new Promise(r => setTimeout(r, 2500, hit))]).catch(() => hit);
  })());
});
