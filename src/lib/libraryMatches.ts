import type { MediaFilter, MediaItem, SwipeRecord } from '../types'

export type MatchKind = 'both_watchlist' | 'recommend' | 'both_loved'
export type LibrarySortBy = 'recent' | 'rating' | 'year' | 'title'

export interface MatchEntry {
  media: MediaItem
  matchCount: number
  kind: MatchKind
  latestAt: string
  participants: Array<{ name: string; action: 'like' | 'watchlist' }>
}

export function computeSharedMatches(
  allSwipes: SwipeRecord[],
  currentUserId: string,
  memberNameById: Map<string, string>
): MatchEntry[] {
  const byMedia = new Map<
    string,
    {
      media: MediaItem
      actions: Map<string, 'like' | 'watchlist'>
      latestAt: string
    }
  >()

  for (const s of allSwipes) {
    if (s.action !== 'like' && s.action !== 'watchlist') continue
    const key = `${s.media_type}:${s.tmdb_id}`
    const existing = byMedia.get(key)
    if (existing) {
      existing.actions.set(s.user_id, s.action)
      if (s.updated_at > existing.latestAt) existing.latestAt = s.updated_at
    } else {
      byMedia.set(key, {
        media: s.media_snapshot,
        actions: new Map([[s.user_id, s.action]]),
        latestAt: s.updated_at,
      })
    }
  }

  return [...byMedia.values()]
    .filter((entry) => entry.actions.size >= 2)
    .map((entry) => {
      const vals = [...entry.actions.values()]
      const watchlistCount = vals.filter((a) => a === 'watchlist').length
      const likeCount = vals.filter((a) => a === 'like').length
      let kind: MatchKind = 'both_loved'
      if (watchlistCount === vals.length) kind = 'both_watchlist'
      else if (watchlistCount >= 1 && likeCount >= 1) kind = 'recommend'
      const participants = [...entry.actions.entries()].map(([uid, action]) => ({
        name: uid === currentUserId ? 'You' : memberNameById.get(uid) ?? 'Member',
        action,
      }))
      return {
        media: entry.media,
        matchCount: entry.actions.size,
        kind,
        latestAt: entry.latestAt,
        participants,
      }
    })
    .sort((a, b) => b.latestAt.localeCompare(a.latestAt))
}

export function passesSearchAndMedia(
  media: MediaItem | undefined,
  searchQuery: string,
  mediaFilter: MediaFilter
): boolean {
  if (!media) return false
  if (mediaFilter !== 'both' && media.media_type !== mediaFilter) return false
  const q = searchQuery.trim().toLowerCase()
  if (!q) return true
  return (
    (media.title ?? '').toLowerCase().includes(q) ||
    (media.genres ?? []).some((g) => g.toLowerCase().includes(q)) ||
    (media.directors ?? []).some((d) => d.toLowerCase().includes(q))
  )
}

export function compareLibraryMedia(
  a: MediaItem,
  b: MediaItem,
  aDate: string,
  bDate: string,
  sortBy: LibrarySortBy
): number {
  if (sortBy === 'rating') return (b.vote_average ?? 0) - (a.vote_average ?? 0)
  if (sortBy === 'year') return (b.release_year ?? 0) - (a.release_year ?? 0)
  if (sortBy === 'title') return (a.title ?? '').localeCompare(b.title ?? '')
  return bDate.localeCompare(aDate)
}

export function getMatchKindBadge(kind: MatchKind): { label: string; cls: string } {
  if (kind === 'both_watchlist') {
    return {
      label: 'Watch together',
      cls: 'bg-emerald-500/20 text-emerald-300',
    }
  }
  if (kind === 'recommend') {
    return {
      label: 'Partner loved it',
      cls: 'bg-sky-500/20 text-sky-300',
    }
  }
  return {
    label: 'Both loved',
    cls: 'bg-amber-400/20 text-amber-200',
  }
}
