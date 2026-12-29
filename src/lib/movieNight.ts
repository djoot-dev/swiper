import type {
  MediaItem,
  MovieNightFilters,
  MovieNightSession,
  MovieNightSpin,
  MovieNightTieBreak,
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

export interface MovieNightGenreOption {
  name: string
  count: number
}

function matchesBaseMovieNightFilters(
  entry: RunoffEntry,
  filters: Pick<MovieNightFilters, 'pool' | 'mediaType' | 'maxRuntime'>
): boolean {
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
}

export function getAvailableMovieNightGenres(
  entries: RunoffEntry[],
  filters: Pick<MovieNightFilters, 'pool' | 'mediaType' | 'maxRuntime'>
): MovieNightGenreOption[] {
  const counts = new Map<string, MovieNightGenreOption>()

  for (const entry of entries) {
    if (!matchesBaseMovieNightFilters(entry, filters)) continue
    const seenForEntry = new Set<string>()
    for (const raw of entry.media.genres ?? []) {
      const trimmed = raw.trim()
      if (!trimmed) continue
      const lower = trimmed.toLowerCase()
      if (seenForEntry.has(lower)) continue
      seenForEntry.add(lower)
      const existing = counts.get(lower)
      if (existing) {
        existing.count += 1
      } else {
        counts.set(lower, { name: trimmed, count: 1 })
      }
    }
  }

  return [...counts.values()].sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name)
  )
}

export function buildRunoffDeck(
  entries: RunoffEntry[],
  filters: MovieNightFilters,
  rng: () => number = Math.random
): MediaItem[] {
  const selectedGenres =
    filters.genres && filters.genres.length > 0
      ? new Set(filters.genres.map((g) => g.trim().toLowerCase()).filter(Boolean))
      : null

  const filtered = entries
    .filter((entry) => {
      if (!matchesBaseMovieNightFilters(entry, filters)) return false
      if (selectedGenres && selectedGenres.size > 0) {
        return (entry.media.genres ?? []).some((g) =>
          selectedGenres.has(g.trim().toLowerCase())
        )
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

export const TIE_BREAK_DURATION_MS = 2400
export const TIE_BREAK_STEPS = 18

export function areSameTieCandidates(a: string[], b: string[]): boolean {
  const setA = new Set(a)
  const setB = new Set(b)
  if (setA.size !== setB.size) return false
  for (const key of setA) {
    if (!setB.has(key)) return false
  }
  return true
}

export function buildTieBreakPlan(
  candidates: RankedMovieNightItem[],
  options: {
    durationMs?: number
    steps?: number
    rng?: () => number
    id?: string
  } = {}
): MovieNightTieBreak | null {
  if (candidates.length < 2) return null

  const rng = options.rng ?? Math.random
  const durationMs = options.durationMs ?? TIE_BREAK_DURATION_MS
  const steps = Math.max(4, options.steps ?? TIE_BREAK_STEPS)
  const candidateKeys = candidates.map((c) => c.key)
  const winnerKey = candidateKeys[Math.floor(rng() * candidateKeys.length)]
  const id =
    options.id ??
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `tb-${Date.now()}-${rng().toString(36).slice(2, 8)}`)

  const sequence: string[] = []
  if (candidateKeys.length === 2) {
    const otherKey = candidateKeys[0] === winnerKey ? candidateKeys[1] : candidateKeys[0]
    for (let i = 0; i < steps; i++) {
      sequence.push((steps - 1 - i) % 2 === 0 ? winnerKey : otherKey)
    }
  } else {
    let bag: string[] = []
    const refillBag = () => {
      bag = [...candidateKeys]
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1))
        ;[bag[i], bag[j]] = [bag[j], bag[i]]
      }
    }

    for (let i = 0; i < steps - 1; i++) {
      const prevKey = i > 0 ? sequence[i - 1] : null
      const avoidWinner = i === steps - 2
      let picked: string | null = null

      for (let attempt = 0; attempt < 2 && picked === null; attempt++) {
        if (bag.length === 0) refillBag()
        const idx = bag.findIndex(
          (key) => key !== prevKey && (!avoidWinner || key !== winnerKey)
        )
        if (idx >= 0) {
          picked = bag.splice(idx, 1)[0]
        } else {
          bag = []
        }
      }

      if (picked === null) {
        const fallback = candidateKeys.filter(
          (key) => key !== prevKey && (!avoidWinner || key !== winnerKey)
        )
        const pool = fallback.length > 0 ? fallback : candidateKeys
        picked = pool[Math.floor(rng() * pool.length)]
      }

      sequence.push(picked)
    }
    sequence.push(winnerKey)
  }

  return {
    id,
    candidate_keys: candidateKeys,
    sequence,
    winner_key: winnerKey,
    duration_ms: durationMs,
  }
}

export function getTieBreakStepTimestamps(steps: number, durationMs: number): number[] {
  if (steps <= 1) return [0]
  const timestamps: number[] = []
  for (let i = 0; i < steps; i++) {
    const u = i / (steps - 1)
    timestamps.push(durationMs * (0.28 * u + 0.72 * Math.pow(u, 2.3)))
  }
  return timestamps
}

export function getTieBreakFrame(
  tiebreak: Pick<MovieNightTieBreak, 'sequence' | 'winner_key' | 'duration_ms'>,
  elapsedMs: number
): { index: number; key: string; progress: number; done: boolean } {
  const { sequence, winner_key, duration_ms } = tiebreak
  if (sequence.length === 0 || elapsedMs >= duration_ms) {
    return {
      index: Math.max(0, sequence.length - 1),
      key: winner_key,
      progress: 1,
      done: true,
    }
  }
  if (elapsedMs <= 0) {
    return {
      index: 0,
      key: sequence[0],
      progress: 0,
      done: false,
    }
  }

  const timestamps = getTieBreakStepTimestamps(sequence.length, duration_ms)
  let activeIndex = 0
  for (let i = 0; i < sequence.length - 1; i++) {
    if (timestamps[i] <= elapsedMs && elapsedMs < timestamps[i + 1]) {
      activeIndex = i
      break
    }
  }

  return {
    index: activeIndex,
    key: sequence[activeIndex],
    progress: elapsedMs / duration_ms,
    done: false,
  }
}

export const REEL_CARD_WIDTH = 132
export const REEL_CARD_GAP = 12
export const REEL_STEP = REEL_CARD_WIDTH + REEL_CARD_GAP
export const REEL_LENGTH = 36
export const REEL_WINNER_INDEX = 31
export const QUICK_SPIN_DURATION_MS = 2500
export const FINISHED_MOVIE_NIGHT_TTL_MS = 12 * 60 * 60 * 1000

// Smooth ramp-up → fast cruise → long dramatic ease-out lookup table
// Velocity profile: v(u) = u^1.2 * (1 - u)^3.0 (peaks at u ≈ 0.285)
const SPIN_EASE_SAMPLES = 128
const SPIN_EASE_LUT: number[] = (() => {
  const raw: number[] = [0]
  let acc = 0
  for (let i = 1; i <= SPIN_EASE_SAMPLES; i++) {
    const u = (i - 0.5) / SPIN_EASE_SAMPLES
    acc += Math.pow(u, 1.2) * Math.pow(1 - u, 3.0)
    raw.push(acc)
  }
  return raw.map((v) => v / acc)
})()

export function sampleSpinEase(p: number): number {
  const clamped = Math.max(0, Math.min(1, p))
  const scaled = clamped * SPIN_EASE_SAMPLES
  const lo = Math.floor(scaled)
  const hi = Math.min(SPIN_EASE_SAMPLES, lo + 1)
  const frac = scaled - lo
  return SPIN_EASE_LUT[lo] + (SPIN_EASE_LUT[hi] - SPIN_EASE_LUT[lo]) * frac
}

export function buildQuickSpinPlan(
  pool: MediaItem[],
  options: {
    rng?: () => number
    id?: string
    durationMs?: number
  } = {}
): { spin: MovieNightSpin; deck: MediaItem[]; winner: MediaItem } | null {
  if (pool.length === 0) return null

  const rng = options.rng ?? Math.random
  const id =
    options.id ??
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `qs-${Date.now()}-${rng().toString(36).slice(2, 8)}`)

  if (pool.length === 1) {
    const only = pool[0]
    const key = mediaKey(only)
    return {
      spin: {
        id,
        reel_keys: [key],
        winner_index: 0,
        winner_key: key,
        pool_size: 1,
        overshoot_x: 0,
        duration_ms: options.durationMs ?? 280,
      },
      deck: [only],
      winner: only,
    }
  }

  // Draw in shuffled passes so we cover as many distinct titles as possible with no adjacent repeats
  const reel: MediaItem[] = []
  let bag: MediaItem[] = []
  while (reel.length < REEL_LENGTH) {
    if (bag.length === 0) {
      bag = [...pool]
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1))
        ;[bag[i], bag[j]] = [bag[j], bag[i]]
      }
      if (reel.length > 0 && bag.length > 1 && mediaKey(bag[0]) === mediaKey(reel[reel.length - 1])) {
        const swapIdx = 1 + Math.floor(rng() * (bag.length - 1))
        ;[bag[0], bag[swapIdx]] = [bag[swapIdx], bag[0]]
      }
    }
    reel.push(bag.shift()!)
  }

  const winner = reel[REEL_WINNER_INDEX]
  const winnerKey = mediaKey(winner)
  const reelKeys = reel.map((item) => mediaKey(item))

  const seen = new Map<string, MediaItem>()
  for (const item of reel) {
    const key = mediaKey(item)
    if (!seen.has(key)) seen.set(key, item)
  }

  const overshootSign = rng() > 0.5 ? 1 : -1
  const overshootX = overshootSign * (Math.round((14 + rng() * 14) * 10) / 10)

  return {
    spin: {
      id,
      reel_keys: reelKeys,
      winner_index: REEL_WINNER_INDEX,
      winner_key: winnerKey,
      pool_size: pool.length,
      overshoot_x: overshootX,
      duration_ms: options.durationMs ?? QUICK_SPIN_DURATION_MS,
    },
    deck: [...seen.values()],
    winner,
  }
}

export function resolveSpinReel(
  spin: Pick<MovieNightSpin, 'reel_keys'>,
  deck: MediaItem[]
): MediaItem[] {
  const byKey = new Map<string, MediaItem>()
  for (const item of deck) {
    byKey.set(mediaKey(item), item)
  }
  const result: MediaItem[] = []
  for (const key of spin.reel_keys) {
    const item = byKey.get(key)
    if (item) result.push(item)
  }
  return result
}

export function getQuickSpinFrame(
  spin: Pick<MovieNightSpin, 'reel_keys' | 'winner_index' | 'overshoot_x' | 'duration_ms'>,
  elapsedMs: number
): { offsetX: number; activeIndex: number; done: boolean } {
  const count = spin.reel_keys.length
  const maxIndex = Math.max(0, count - 1)
  const clampedWinnerIdx = Math.max(0, Math.min(maxIndex, spin.winner_index))
  const targetX = clampedWinnerIdx * REEL_STEP

  if (count <= 1 || elapsedMs >= spin.duration_ms) {
    return {
      offsetX: targetX,
      activeIndex: clampedWinnerIdx,
      done: count <= 1 ? elapsedMs >= spin.duration_ms : true,
    }
  }

  if (elapsedMs <= 0) {
    return {
      offsetX: 0,
      activeIndex: 0,
      done: false,
    }
  }

  const t = Math.min(1, elapsedMs / spin.duration_ms)
  let currentX: number
  if (t < 0.89) {
    const eased = sampleSpinEase(t / 0.89)
    currentX = eased * (targetX + spin.overshoot_x)
  } else {
    const p = (t - 0.89) / 0.11
    const settle = 1 - Math.pow(1 - p, 3)
    currentX = targetX + spin.overshoot_x * (1 - settle)
  }

  const activeIndex = Math.max(0, Math.min(maxIndex, Math.round(currentX / REEL_STEP)))
  return {
    offsetX: currentX,
    activeIndex,
    done: false,
  }
}

export function isRecentFinishedSession(
  session: MovieNightSession,
  nowMs = Date.now()
): boolean {
  if (session.status !== 'finished' || session.winner == null) return false
  const updatedMs = Date.parse(session.updated_at)
  if (!Number.isFinite(updatedMs)) return false
  return nowMs - updatedMs <= FINISHED_MOVIE_NIGHT_TTL_MS
}

export function isLiveSpinInProgress(
  session: MovieNightSession,
  nowMs = Date.now()
): boolean {
  if (session.mode !== 'spin' || !session.spin?.ends_at) return false
  const endsMs = Date.parse(session.spin.ends_at)
  return Number.isFinite(endsMs) && endsMs > nowMs
}

export function pickBannerSessions(
  sessions: MovieNightSession[],
  nowMs = Date.now()
): { active: MovieNightSession | null; recentFinished: MovieNightSession | null } {
  const sorted = [...sessions].sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
  let active: MovieNightSession | null = null
  let recentFinished: MovieNightSession | null = null

  for (const s of sorted) {
    if (!active && (s.status === 'lobby' || s.status === 'active')) {
      active = s
    }
    if (!recentFinished && isRecentFinishedSession(s, nowMs)) {
      recentFinished = s
    }
    if (active && recentFinished) break
  }

  return { active, recentFinished }
}

export function formatRelativeMovieNightTime(iso: string, nowMs = Date.now()): string {
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ''
  const diffMs = Math.max(0, nowMs - ts)
  const mins = Math.floor(diffMs / 60000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  return `${hours}h ago`
}
