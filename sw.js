/* CGC Site Sign In service worker.
   - Lets Android install the kiosk as an app.
   - App files: newest version from the internet first, saved copy if offline.
   - Face recognition files: fixed version, so the saved copy is used first.
   Sign-in records and face templates are NOT kept here; they live in the
   app's own storage (IndexedDB) and nothing in this file touches them. */
const APP = 'cgc-signin-app-v2';
const ENGINE = 'cgc-signin-engine-3.3.6';
const CDN = 'https://cdn.jsdelivr.net/npm/@vladmandic/human@3.3.6/';
const APP_FILES = ['./', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
const ENGINE_FILES = [CDN + 'dist/human.esm.js'].concat(
  ...['blazeface', 'facemesh', 'faceres', 'antispoof', 'liveness'].map(m => [`${CDN}models/${m}.json`, `${CDN}models/${m}.bin`]),
  ['json', 'bin'].map(x => new URL(`models/face-v1.${x}`, self.registration.scope).href));

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(Promise.all([
    caches.open(APP).then(c => c.addAll(APP_FILES)),
    caches.open(ENGINE).then(c => Promise.all(ENGINE_FILES.filter(f => f.includes('/models/face-v1')).map(f => c.add(f)))),
  ]));
});

self.addEventListener('activate', e => e.waitUntil((async () => {
  // Other CGC apps share this web address, so only clear this app's old copies.
  for (const k of await caches.keys()) if (k.startsWith('cgc-signin-') && k !== APP && k !== ENGINE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('message', e => {
  if (e.data !== 'save-engine') return;
  e.waitUntil((async () => {
    const c = await caches.open(ENGINE);
    for (const f of ENGINE_FILES) {
      try { if (!(await c.match(f))) await c.add(f); } catch {}
    }
  })());
});

async function appFile(req) {
  const c = await caches.open(APP);
  const key = req.mode === 'navigate' ? './' : req;
  const net = fetch(req, { cache: 'no-cache' }).then(async r => { if (r.ok) await c.put(key, r.clone()); return r; });
  net.catch(() => {});
  const saved = await c.match(key);
  if (!saved) return net;
  // On a weak signal, don't leave the kiosk on a blank screen: 4 seconds, then use the saved copy.
  const slow = new Promise(r => setTimeout(() => r(saved), 4000));
  return Promise.race([net.then(r => (r.ok ? r : saved), () => saved), slow]);
}

async function engineFile(req) {
  const c = await caches.open(ENGINE);
  const saved = await c.match(req.url);
  if (saved) return saved;
  const r = await fetch(req);
  if (r.ok && r.type !== 'opaque') await c.put(req.url, r.clone());
  return r;
}

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  if (r.url.startsWith(CDN) || r.url.startsWith(self.registration.scope + 'models/')) e.respondWith(engineFile(r));
  else if (r.url.startsWith(self.registration.scope)) e.respondWith(appFile(r));
});
