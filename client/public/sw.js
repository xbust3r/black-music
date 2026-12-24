/* Black Music — Offline-Capable App-Shell Service Worker
 * CRITICAL PRIVACY RULE (Astra): NEVER cache /api, /api/*, /api/stream/*, /api/artwork/*,
 * non-GET mutations, or cross-origin requests.
 * Caches ONLY the SPA HTML app shell ('/'), Vite immutable /assets/*, and static PWA icons/manifest.
 */

const CACHE_NAME = 'black-music-shell-v3';

const STATIC_ICON_URLS = [
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
];

const SHELL_ASSET_REGEX = /(?:src|href)=["'](\/assets\/[A-Za-z0-9._-]+)["']/g;

async function precacheShellAssets(cache, htmlText) {
  if (!htmlText) return;
  const assetUrls = new Set();
  SHELL_ASSET_REGEX.lastIndex = 0;
  let match = SHELL_ASSET_REGEX.exec(htmlText);
  while (match !== null) {
    assetUrls.add(match[1]);
    match = SHELL_ASSET_REGEX.exec(htmlText);
  }
  if (assetUrls.size === 0) return;

  await Promise.allSettled(
    Array.from(assetUrls).map(async (assetUrl) => {
      try {
        const alreadyCached = await cache.match(assetUrl);
        if (!alreadyCached) {
          await cache.add(assetUrl);
        }
      } catch {
        // Ignore individual asset precache failure gracefully
      }
    })
  );
}

async function precacheAppShell(cache) {
  try {
    const response = await fetch(new Request('/', { cache: 'reload' }));
    const ct = response.headers.get('content-type') || '';
    if (response.ok && response.type === 'basic' && ct.includes('text/html')) {
      const htmlClone = response.clone();
      await cache.put('/', response);
      const htmlText = await htmlClone.text();
      await precacheShellAssets(cache, htmlText);
    }
  } catch {
    // Offline during install or transient error: skip gracefully
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled([
        precacheAppShell(cache),
        ...STATIC_ICON_URLS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)
        ),
      ]);
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Never intercept non-GET requests (POST/PATCH/DELETE mutations)
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Only handle same-origin requests
  if (url.origin !== self.location.origin) return;

  // CRITICAL PRIVACY RULE: Always bypass Service Worker cache for ALL /api, /api/*, /api/stream/*, /api/artwork/* traffic
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return;

  // SPA HTML navigations: Network-First with Offline App-Shell Fallback ('/') + Vite /assets/* precache
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const ct = response.headers.get('content-type') || '';
          if (response.ok && response.type === 'basic' && ct.includes('text/html')) {
            const shellCopy = response.clone();
            const textCopy = response.clone();
            event.waitUntil(
              caches
                .open(CACHE_NAME)
                .then(async (cache) => {
                  await cache.put('/', shellCopy);
                  const htmlText = await textCopy.text();
                  await precacheShellAssets(cache, htmlText);
                })
                .catch(() => undefined)
            );
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          const cachedShell = await cache.match('/');
          return cachedShell || Response.error();
        })
    );
    return;
  }

  // Cache-first for Vite hashed immutable bundles (/assets/*)
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok && response.type === 'basic') {
          cache.put(request, response.clone()).catch(() => undefined);
        }
        return response;
      })
    );
    return;
  }

  // Stale-while-revalidate for static PWA manifest & icons
  if (STATIC_ICON_URLS.includes(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (response.ok && response.type === 'basic') {
              cache.put(request, response.clone()).catch(() => undefined);
            }
            return response;
          })
          .catch(() => cached || Response.error());
        return cached || networkPromise;
      })
    );
  }
});
