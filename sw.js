const VERSION = 'pallettrack-v9';
const CORE = 'pallettrack-core-' + VERSION;
const EXTRA = 'pallettrack-extra-' + VERSION;
const CORE_ASSETS = [
  './',
  './index.html',
  './users.config.js',
  './items.config.js',
  './manifest.webmanifest',
  './favicon.ico',
  './favicon.svg',
  './favicon-32.png',
  './apple-touch-icon.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png'
];
const CDN_ASSETS = [
  'https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js',
  'https://cdn.jsdelivr.net/npm/@undecaf/zbar-wasm@0.9.16/dist/index.js',
  'https://cdn.jsdelivr.net/npm/@undecaf/zbar-wasm@0.9.16/dist/zbar.wasm',
  'https://cdn.jsdelivr.net/npm/@undecaf/barcode-detector-polyfill@0.9.24/dist/index.js'
];
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Manrope:wght@500;600;700;800&family=Noto+Sans+Khmer:wght@500;600;700;800&display=swap';

async function addAll(cache, urls) {
  await Promise.all(urls.map(url => cache.add(url).catch(() => {})));
}

async function cacheFonts(cache) {
  try {
    const res = await fetch(FONT_CSS, { mode: 'cors' });
    if (!res.ok) return;
    await cache.put(FONT_CSS, res.clone());
    const css = await res.text();
    const urls = [...new Set([...css.matchAll(/url\((https:\/\/[^)'"]+)\)/g)].map(m => m[1]))];
    await addAll(cache, urls);
  } catch (e) {}
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const core = await caches.open(CORE);
    const extra = await caches.open(EXTRA);
    await addAll(core, CORE_ASSETS);
    await addAll(extra, CDN_ASSETS);
    await cacheFonts(extra);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key !== CORE && key !== EXTRA).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  if (req.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith((async () => {
      const scopePath = new URL(self.registration.scope).pathname;
      const isRoot = url.pathname === scopePath || url.pathname === scopePath + 'index.html';
      try {
        const res = await fetch(req);
        if (res.ok && isRoot) {
          const cache = await caches.open(CORE);
          await cache.put('./index.html', res.clone());
        }
        return res;
      } catch (e) {
        return (await caches.match(req, { ignoreSearch: true })) ||
          (await caches.match('./index.html')) ||
          (await caches.match('./')) ||
          new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
      }
    })());
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith((async () => {
      const hit = await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res.ok) {
          const cache = await caches.open(CORE);
          await cache.put(req, res.clone());
        }
        return res;
      } catch (e) {
        return new Response('', { status: 504, statusText: 'Offline' });
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const hit = await caches.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') {
        const cache = await caches.open(EXTRA);
        await cache.put(req, res.clone());
      }
      return res;
    } catch (e) {
      return new Response('', { status: 504, statusText: 'Offline' });
    }
  })());
});
