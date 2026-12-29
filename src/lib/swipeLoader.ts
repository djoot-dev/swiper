import type { SwipeRecord } from '../types'
import { supabase } from './supabase'
import {
  mergeSwipeRecords,
  readCachedUserSwipes,
  writeCachedUserSwipes,
} from './swipeCache'

const SWIPE_PAGE_SIZE = 1000
const SHARED_SWIPE_COLUMNS =
  'id, profile_id, user_id, media_type, tmdb_id, action, media_snapshot, created_at, updated_at'

export function persistUserSwipesCache(userId: string, allSwipes: SwipeRecord[]) {
  if (!userId) return
  void writeCachedUserSwipes(
    userId,
    allSwipes.filter((s) => s.user_id === userId)
  )
}

export function getSwipeTimeMs(s: SwipeRecord): number {
  const raw = s.updated_at || s.created_at
  if (!raw) return 0
  const ms = new Date(raw).getTime()
  return Number.isFinite(ms) ? ms : 0
}

export async function fetchSwipePage(params: {
  userId: string
  personalProfileId?: string
  from: number
  to: number
  minUpdatedAt?: string
  withCount?: boolean
}): Promise<{ rows: SwipeRecord[]; count: number | null; error: unknown }> {
  const { userId, personalProfileId, from, to, minUpdatedAt, withCount = false } = params
  const selectCols = personalProfileId ? '*' : SHARED_SWIPE_COLUMNS
  let query = supabase
    .from('swipes')
    .select(selectCols, withCount ? { count: 'exact' } : undefined)
  if (personalProfileId) {
    query = query.eq('profile_id', personalProfileId)
  } else {
    query = query.eq('user_id', userId)
  }
  if (minUpdatedAt) {
    query = query.gte('updated_at', minUpdatedAt)
  }
  const { data, count, error } = await query
    .order('updated_at', { ascending: false })
    .range(from, to)

  if (error) return { rows: [], count: null, error }
  return {
    rows: ((data ?? []) as unknown) as SwipeRecord[],
    count: typeof count === 'number' ? count : null,
    error: null,
  }
}

export async function fetchDeltaSwipesSince(
  userId: string,
  minUpdatedAt: string,
  personalProfileId?: string
): Promise<{ rows: SwipeRecord[]; error: unknown }> {
  const collected: SwipeRecord[] = []
  let from = 0
  while (true) {
    const res = await fetchSwipePage({
      userId,
      personalProfileId,
      from,
      to: from + SWIPE_PAGE_SIZE - 1,
      minUpdatedAt,
    })
    if (res.error) return { rows: [], error: res.error }
    collected.push(...res.rows)
    if (res.rows.length < SWIPE_PAGE_SIZE) break
    from += SWIPE_PAGE_SIZE
  }
  return { rows: collected, error: null }
}

export async function fetchAllSwipesParallel(
  userId: string,
  personalProfileId?: string
): Promise<SwipeRecord[]> {
  const first = await fetchSwipePage({
    userId,
    personalProfileId,
    from: 0,
    to: SWIPE_PAGE_SIZE - 1,
    withCount: true,
  })
  if (first.error || first.rows.length === 0) return []

  const all: SwipeRecord[] = [...first.rows]
  if (first.count !== null && first.count > SWIPE_PAGE_SIZE) {
    const ranges: Array<{ from: number; to: number }> = []
    for (let from = SWIPE_PAGE_SIZE; from < first.count; from += SWIPE_PAGE_SIZE) {
      ranges.push({ from, to: from + SWIPE_PAGE_SIZE - 1 })
    }
    const chunkSize = 6
    for (let i = 0; i < ranges.length; i += chunkSize) {
      const chunk = ranges.slice(i, i + chunkSize)
      const results = await Promise.all(
        chunk.map((r) =>
          fetchSwipePage({
            userId,
            personalProfileId,
            from: r.from,
            to: r.to,
          })
        )
      )
      for (const res of results) {
        if (!res.error && res.rows.length > 0) all.push(...res.rows)
      }
    }
  } else if (first.count === null && first.rows.length === SWIPE_PAGE_SIZE) {
    let from = SWIPE_PAGE_SIZE
    while (true) {
      const res = await fetchSwipePage({
        userId,
        personalProfileId,
        from,
        to: from + SWIPE_PAGE_SIZE - 1,
      })
      if (res.error || res.rows.length === 0) break
      all.push(...res.rows)
      if (res.rows.length < SWIPE_PAGE_SIZE) break
      from += SWIPE_PAGE_SIZE
    }
  }

  const deduped = mergeSwipeRecords([], all)
  void writeCachedUserSwipes(userId, deduped)
  return deduped
}

export async function loadSwipesForUser(
  userId: string,
  personalProfileId?: string
): Promise<SwipeRecord[]> {
  if (!userId) return []
  const cached = await readCachedUserSwipes(userId)

  if (cached && cached.swipes.length > 0 && cached.maxUpdatedAt) {
    let countQuery = supabase
      .from('swipes')
      .select('id', { count: 'exact', head: true })
    if (personalProfileId) {
      countQuery = countQuery.eq('profile_id', personalProfileId)
    } else {
      countQuery = countQuery.eq('user_id', userId)
    }

    const [countRes, deltaRes] = await Promise.all([
      countQuery,
      fetchDeltaSwipesSince(userId, cached.maxUpdatedAt, personalProfileId),
    ])

    const serverCount = typeof countRes.count === 'number' ? countRes.count : null
    if (!countRes.error && !deltaRes.error && serverCount !== null) {
      const merged = mergeSwipeRecords(cached.swipes, deltaRes.rows)
      if (merged.length === serverCount) {
        if (deltaRes.rows.length > 0) {
          void writeCachedUserSwipes(userId, merged)
        }
        return merged
      }
    }
  }

  return await fetchAllSwipesParallel(userId, personalProfileId)
}
