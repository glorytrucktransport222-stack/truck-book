const V = 'truck-book-2', FILES = ['./', 'index.html', 'book.js', 'layout.js', 'config.js', 'exceljs.min.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('truck-book-') && x !== V).map(x => caches.delete(x)))).then(() => clients.claim())));
addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // the Google Sheet is never kept here
  // Newest version when there is internet, the kept copy when there is none or it is slow.
  e.respondWith((async () => {
    const c = await caches.open(V), kept = await c.match(e.request, { ignoreSearch: true }) || (e.request.mode === 'navigate' ? await c.match('index.html') : undefined);
    const fresh = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; });
    if (!kept) return fresh;
    if (/exceljs|icon-/.test(u.pathname)) { fresh.catch(() => {}); return kept; }
    return Promise.race([fresh.catch(() => kept), new Promise(r => setTimeout(() => r(kept), 3000))]);
  })());
});
