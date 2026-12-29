import type { SwipeRecord } from '../types'

const DB_NAME = 'swiper-cache'
const DB_VERSION = 1
const STORE_NAME = 'user_swipes'

interface CachedSwipesEntry {
  userId: string
  swipes: SwipeRecord[]
  maxUpdatedAt: string | null
  cachedAt: number
}

function getSwipeTimestampMs(swipe: Pick<SwipeRecord, 'updated_at' | 'created_at'>): number {
  const raw = swipe.updated_at || swipe.created_at
  if (!raw) return 0
  const ts = new Date(raw).getTime()
  return Number.isFinite(ts) ? ts : 0
}

export function getMaxUpdatedAt(swipes: SwipeRecord[]): string | null {
  let maxMs = -Infinity
  let maxIso: string | null = null
  for (const s of swipes) {
    const iso = s.updated_at || s.created_at
    if (!iso) continue
    const ms = new Date(iso).getTime()
    if (Number.isFinite(ms) && ms > maxMs) {
      maxMs = ms
      maxIso = iso
    }
  }
  return maxIso
}

export function mergeSwipeRecords(
  existing: SwipeRecord[],
  incoming: SwipeRecord[]
): SwipeRecord[] {
  const byId = new Map<string, SwipeRecord>()
  const upsertById = (row: SwipeRecord) => {
    const cur = byId.get(row.id)
    if (!cur || getSwipeTimestampMs(row) >= getSwipeTimestampMs(cur)) {
      byId.set(row.id, row)
    }
  }
  for (const row of existing) upsertById(row)
  for (const row of incoming) upsertById(row)

  const byMedia = new Map<string, SwipeRecord>()
  for (const row of byId.values()) {
    const key = `${row.user_id}:${row.media_type}:${row.tmdb_id}`
    const cur = byMedia.get(key)
    if (!cur || getSwipeTimestampMs(row) >= getSwipeTimestampMs(cur)) {
      byMedia.set(key, row)
    }
  }

  return [...byMedia.values()].sort(
    (a, b) => getSwipeTimestampMs(b) - getSwipeTimestampMs(a)
  )
}

function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null
  } catch {
    return false
  }
}

let dbPromise: Promise<IDBDatabase | null> | null = null

function openDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null)
  if (dbPromise) return dbPromise

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'userId' })
        }
      }
      req.onsuccess = () => {
        const db = req.result
        db.onversionchange = () => {
          db.close()
          dbPromise = null
        }
        resolve(db)
      }
      req.onerror = () => {
        dbPromise = null
        resolve(null)
      }
      req.onblocked = () => {
        resolve(null)
      }
    } catch {
      dbPromise = null
      resolve(null)
    }
  })

  return dbPromise
}

export async function readCachedUserSwipes(
  userId: string
): Promise<{ swipes: SwipeRecord[]; maxUpdatedAt: string | null } | null> {
  if (!userId) return null
  try {
    const db = await openDb()
    if (!db) return null
    return await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly')
        const store = tx.objectStore(STORE_NAME)
        const req = store.get(userId)
        req.onsuccess = () => {
          const entry = req.result as CachedSwipesEntry | undefined
          if (!entry || !Array.isArray(entry.swipes)) {
            resolve(null)
            return
          }
          resolve({
            swipes: entry.swipes,
            maxUpdatedAt: entry.maxUpdatedAt ?? getMaxUpdatedAt(entry.swipes),
          })
        }
        req.onerror = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
  } catch {
    return null
  }
}

export async function writeCachedUserSwipes(
  userId: string,
  swipes: SwipeRecord[]
): Promise<void> {
  if (!userId) return
  try {
    const db = await openDb()
    if (!db) return
    const entry: CachedSwipesEntry = {
      userId,
      swipes,
      maxUpdatedAt: getMaxUpdatedAt(swipes),
      cachedAt: Date.now(),
    }
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        const store = tx.objectStore(STORE_NAME)
        store.put(entry)
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
        tx.onabort = () => resolve()
      } catch {
        resolve()
      }
    })
  } catch {
    // Non-fatal: cache writes degrade cleanly in restricted environments
  }
}

export async function clearAllCachedSwipes(): Promise<void> {
  try {
    const db = await openDb()
    if (!db) return
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        const store = tx.objectStore(STORE_NAME)
        store.clear()
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
        tx.onabort = () => resolve()
      } catch {
        resolve()
      }
    })
  } catch {
    // Non-fatal
  }
}
