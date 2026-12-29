import { ref } from 'vue'

export const updateBannerVisible = ref(false)
export const hasPendingUpdate = ref(false)
export const applyingUpdate = ref(false)

let waitingWorker: ServiceWorker | null = null
let registered = false
let preloadRecoverySetup = false

const PRELOAD_RELOAD_KEY = 'swiper:preload-reload-at'
const PRELOAD_RELOAD_COOLDOWN_MS = 10_000

function setupPreloadErrorRecovery(): void {
  if (preloadRecoverySetup || typeof window === 'undefined') return
  preloadRecoverySetup = true

  window.addEventListener('vite:preloadError', (event) => {
    try {
      const lastReloadAt = Number(sessionStorage.getItem(PRELOAD_RELOAD_KEY) || '0')
      const now = Date.now()
      if (now - lastReloadAt < PRELOAD_RELOAD_COOLDOWN_MS) return
      sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(now))
    } catch {
      // If sessionStorage is blocked, avoid risking a reload loop
      return
    }
    event.preventDefault()
    window.location.reload()
  })
}

function onWaitingWorker(worker: ServiceWorker) {
  waitingWorker = worker
  hasPendingUpdate.value = true
  updateBannerVisible.value = true
}

export function registerServiceWorker(): void {
  if (
    registered ||
    !import.meta.env.PROD ||
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    return
  }
  registered = true
  setupPreloadErrorRecovery()

  const hadController = Boolean(navigator.serviceWorker.controller)
  let reloading = false

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloading) {
      reloading = true
      window.location.reload()
    }
  })

  const startRegistration = () => {
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((registration) => {
        if (registration.waiting && navigator.serviceWorker.controller) {
          onWaitingWorker(registration.waiting)
        }

        registration.addEventListener('updatefound', () => {
          const installing = registration.installing
          if (!installing) return
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              onWaitingWorker(installing)
            }
          })
        })

        let lastCheckAt = Date.now()
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState !== 'visible') return
          const now = Date.now()
          if (now - lastCheckAt < 60_000) return
          lastCheckAt = now
          registration.update().catch(() => {
            // Update checks are non-fatal
          })
        })
      })
      .catch(() => {
        // Service worker registration is non-fatal
      })
  }

  if (document.readyState === 'complete') {
    startRegistration()
  } else {
    window.addEventListener('load', startRegistration, { once: true })
  }
}

export function applyAppUpdate(): void {
  applyingUpdate.value = true
  if (waitingWorker) {
    waitingWorker.postMessage({ type: 'SKIP_WAITING' })
  } else {
    window.location.reload()
  }
}

export function dismissUpdateBanner(): void {
  updateBannerVisible.value = false
}
