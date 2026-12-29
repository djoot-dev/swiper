const BUILD_VERSION = '__SWIPER_BUILD_VERSION__'
const CACHE_STATIC = `swiper-static-${BUILD_VERSION}`
const CACHE_POSTERS = 'swiper-posters-v1'
const MAX_POSTERS = 160

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_STATIC).then((cache) =>
      cache.addAll(['/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png'])
    )
  )
})

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_STATIC && k !== CACHE_POSTERS)
          .map((k) => caches.delete(k))
      )
    )
  )
  self.clients.claim()
})

async function trimPosterCache(cache) {
  const keys = await cache.keys()
  if (keys.length <= MAX_POSTERS) return
  const removeCount = keys.length - MAX_POSTERS
  await Promise.all(keys.slice(0, removeCount).map((req) => cache.delete(req)))
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)

  // Always bypass Supabase API / Auth / Realtime / Edge Functions
  if (url.hostname.includes('supabase.co') || url.hostname.includes('supabase.in')) {
    return
  }

  // Cache-first for TMDB poster & provider images
  if (url.hostname === 'image.tmdb.org') {
    event.respondWith(
      caches.open(CACHE_POSTERS).then(async (cache) => {
        const cached = await cache.match(request)
        if (cached) return cached
        const res = await fetch(request)
        if (res.ok || res.type === 'opaque') {
          cache.put(request, res.clone()).then(() => trimPosterCache(cache))
        }
        return res
      })
    )
    return
  }

  // Only handle same-origin requests beyond this point
  if (url.origin !== self.location.origin) return

  // Never serve the service worker script from cache
  if (url.pathname === '/sw.js') return

  // Network-first for HTML navigations
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(CACHE_STATIC).then((cache) => cache.put('/', copy))
          }
          return res
        })
        .catch(() => caches.match('/').then((m) => m || Response.error()))
    )
    return
  }

  // Stale-while-revalidate for static assets
  event.respondWith(
    caches.open(CACHE_STATIC).then(async (cache) => {
      const cached = await cache.match(request)
      const fetchPromise = fetch(request)
        .then((res) => {
          if (res.ok) cache.put(request, res.clone())
          return res
        })
        .catch(() => cached)
      return cached || fetchPromise
    })
  )
})
