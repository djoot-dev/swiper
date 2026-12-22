import type {
  MediaItem,
  MovieNightFilters,
  MovieNightVote,
  MovieNightVoteValue,
} from '../types'

export interface RunoffEntry {
  media: MediaItem
  kind: 'both_watchlist' | 'recommend' | 'both_loved'
}

export interface RankedMovieNightItem {
  media: MediaItem
  key: string
  yesCount: number
  maybeCount: number
  noCount: number
  voterCount: number
  isUnanimousYes: boolean
  score: number
  votesByUser: Record<string, MovieNightVoteValue>
}

export function mediaKey(item: Pick<MediaItem, 'media_type' | 'tmdb_id'>): string {
  return `${item.media_type}:${item.tmdb_id}`
}

export function shuffleItems<T>(items: T[]): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

export function buildRunoffDeck(
  entries: RunoffEntry[],
  filters: MovieNightFilters,
  rng: () => number = Math.random
): MediaItem[] {
  const filtered = entries
    .filter((entry) => {
      if (
        filters.pool === 'watch_together' &&
        entry.kind !== 'both_watchlist' &&
        entry.kind !== 'recommend'
      ) {
        return false
      }
      if (filters.mediaType !== 'both' && entry.media.media_type !== filters.mediaType) {
        return false
      }
      if (filters.maxRuntime && entry.media.runtime && entry.media.runtime > filters.maxRuntime) {
        return false
      }
      return true
    })
    .map((entry) => entry.media)

  const shuffled = [...filtered]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }

  if (filters.deckSize && filters.deckSize > 0) {
    return shuffled.slice(0, filters.deckSize)
  }
  return shuffled
}

/**
 * Ranks items from a movie night deck based on isolated session votes.
 * - Unanimous yes (when participantCount >= 2) always ranks first.
 * - Zero vetoes beat vetoed items.
 * - Score weights: yes (+2), maybe (+0.5), no (-3).
 * - Ties break by yesCount, then maybeCount, then vote_average.
 */
export function rankMovieNightResults(
  deck: MediaItem[],
  votes: MovieNightVote[],
  participantCount: number
): RankedMovieNightItem[] {
  const votesByKey = new Map<string, Record<string, MovieNightVoteValue>>()

  for (const v of votes) {
    const key = `${v.media_type}:${v.tmdb_id}`
    let map = votesByKey.get(key)
    if (!map) {
      map = {}
      votesByKey.set(key, map)
    }
    map[v.user_id] = v.vote
  }

  const requiredForUnanimous = Math.max(2, participantCount)

  return deck
    .map((media) => {
      const key = mediaKey(media)
      const map = votesByKey.get(key) ?? {}
      const vals = Object.values(map)
      const yesCount = vals.filter((v) => v === 'yes').length
      const maybeCount = vals.filter((v) => v === 'maybe').length
      const noCount = vals.filter((v) => v === 'no').length
      const isUnanimousYes = yesCount >= requiredForUnanimous && noCount === 0
      const score = yesCount * 2 + maybeCount * 0.5 - noCount * 3

      return {
        media,
        key,
        yesCount,
        maybeCount,
        noCount,
        voterCount: vals.length,
        isUnanimousYes,
        score,
        votesByUser: map,
      }
    })
    .sort((a, b) => {
      if (a.isUnanimousYes !== b.isUnanimousYes) return a.isUnanimousYes ? -1 : 1
      if ((a.noCount === 0) !== (b.noCount === 0)) return a.noCount === 0 ? -1 : 1
      if (b.score !== a.score) return b.score - a.score
      if (b.yesCount !== a.yesCount) return b.yesCount - a.yesCount
      if (b.maybeCount !== a.maybeCount) return b.maybeCount - a.maybeCount
      return (b.media.vote_average ?? 0) - (a.media.vote_average ?? 0)
    })
}

export function getUnanimousMatches(
  deck: MediaItem[],
  votes: MovieNightVote[],
  participantCount: number
): RankedMovieNightItem[] {
  return rankMovieNightResults(deck, votes, participantCount).filter((r) => r.isUnanimousYes)
}

export function getTopTieCandidates(ranked: RankedMovieNightItem[]): RankedMovieNightItem[] {
  if (ranked.length === 0) return []
  const top = ranked[0]
  if (top.yesCount === 0 && top.maybeCount === 0) return []
  return ranked.filter(
    (item) =>
      item.isUnanimousYes === top.isUnanimousYes &&
      item.noCount === top.noCount &&
      item.score === top.score
  )
}
