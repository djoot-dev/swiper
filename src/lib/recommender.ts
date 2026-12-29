import type {
  DiscoveryFilters,
  EraFilter,
  MediaFilter,
  MediaItem,
  MediaType,
  ScoredMediaItem,
  SwipeAction,
  SwipeRecord,
  TasteWeights,
} from '../types'

const ACTION_WEIGHT: Record<SwipeAction, number> = {
  like: 1.5,
  watchlist: 1.0,
  dislike: -1.5,
  skip: 0,
}

const DECAY_HALF_LIFE_DAYS = 120
const DECAY_FLOOR = 0.45
const RATING_PRIOR = 6.4
const RATING_SMOOTHING = 400

export function getEffectiveRating(
  item: Pick<MediaItem, 'vote_average' | 'vote_count'>
): number {
  const vc =
    typeof item.vote_count === 'number' && item.vote_count >= 0
      ? item.vote_count
      : null
  return vc !== null
    ? (item.vote_average * vc + RATING_PRIOR * RATING_SMOOTHING) / (vc + RATING_SMOOTHING)
    : item.vote_average
}

interface TraitStats {
  pos: number
  neg: number
  total: number
  rawCount: number
}

export interface AffinityMaps {
  genres: Record<string, number>
  keywords: Record<string, number>
  decades: Record<string, number>
  people: Record<string, number>
  studios: Record<string, number>
  languages: Record<string, number>
}

export function getDecade(year: number): string {
  if (!Number.isFinite(year) || year < 1900) return '2020s'
  return `${Math.floor(year / 10) * 10}s`
}

export function emptyWeights(profileId: string, userId: string): TasteWeights {
  return {
    profile_id: profileId,
    user_id: userId,
    genres: {},
    keywords: {},
    decades: {},
    people: {},
    languages: {},
  }
}

export function normalizeWeights(
  raw: Partial<TasteWeights> & { profile_id: string; user_id: string }
): TasteWeights {
  return {
    profile_id: raw.profile_id,
    user_id: raw.user_id,
    genres: raw.genres ?? {},
    keywords: raw.keywords ?? {},
    decades: raw.decades ?? {},
    people: raw.people ?? {},
    languages: raw.languages ?? {},
    updated_at: raw.updated_at,
  }
}

export function applySwipeToWeights(
  weights: TasteWeights,
  media: MediaItem,
  action: SwipeAction
): TasteWeights {
  const delta = ACTION_WEIGHT[action]
  if (delta === 0) return weights

  const genres = { ...weights.genres }
  const keywords = { ...weights.keywords }
  const decades = { ...weights.decades }
  const people = { ...(weights.people ?? {}) }
  const languages = { ...(weights.languages ?? {}) }

  const canonicalGenres = new Set(media.genres.map(canonicalizeGenre).filter(Boolean))
  for (const g of canonicalGenres) {
    genres[g] = Number(((genres[g] ?? 0) + delta).toFixed(2))
  }
  for (const k of media.keywords) {
    keywords[k] = Number(((keywords[k] ?? 0) + delta * 0.75).toFixed(2))
  }
  for (const d of media.directors ?? []) {
    people[d] = Number(((people[d] ?? 0) + delta * 1.4).toFixed(2))
  }
  for (const c of media.cast ?? []) {
    people[c] = Number(((people[c] ?? 0) + delta * 0.55).toFixed(2))
  }
  if (media.original_language) {
    const lang = media.original_language.toLowerCase()
    languages[lang] = Number(((languages[lang] ?? 0) + delta * 0.45).toFixed(2))
  }
  const dec = getDecade(media.release_year)
  decades[dec] = Number(((decades[dec] ?? 0) + delta * 0.35).toFixed(2))

  return {
    ...weights,
    genres,
    keywords,
    decades,
    people,
    languages,
  }
}

export function rebuildWeightsFromSwipes(
  profileId: string,
  userId: string,
  swipes: Array<{ action: SwipeAction; media_snapshot: MediaItem }>
): TasteWeights {
  let acc = emptyWeights(profileId, userId)
  for (const s of swipes) {
    if (!s.media_snapshot?.title) continue
    acc = applySwipeToWeights(acc, s.media_snapshot, s.action)
  }
  return acc
}

export function topTraits(
  map: Record<string, number> | undefined,
  limit = 6
): Array<{ label: string; score: number }> {
  if (!map) return []
  return Object.entries(map)
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([label, score]) => ({ label, score }))
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function recencyDecay(timestamp: string | undefined, nowMs: number): number {
  if (!timestamp) return 1
  const ts = new Date(timestamp).getTime()
  if (!Number.isFinite(ts)) return 1
  const ageDays = Math.max(0, (nowMs - ts) / (1000 * 60 * 60 * 24))
  return Math.max(DECAY_FLOOR, Math.pow(0.5, ageDays / DECAY_HALF_LIFE_DAYS))
}

function bumpStat(
  map: Record<string, TraitStats>,
  key: string,
  posAdd: number,
  negAdd: number
) {
  const cur = map[key]
  if (cur) {
    cur.pos += posAdd
    cur.neg += negAdd
    cur.total += posAdd + negAdd
    cur.rawCount += 1
  } else {
    map[key] = { pos: posAdd, neg: negAdd, total: posAdd + negAdd, rawCount: 1 }
  }
}

/**
 * Converts (pos, neg, total) counts into a bounded Bayesian-smoothed lift score in [-1.5, +1.5].
 * Broad frequent genres like Drama that match the user's average like-rate center around 0
 * instead of exploding to +80 after hundreds of swipes.
 */
function finalizeStats(
  map: Record<string, TraitStats>,
  prior: number,
  alpha: number
): Record<string, number> {
  const out: Record<string, number> = {}
  const maxLift = Math.max(prior, 1 - prior, 0.25)
  for (const [key, stat] of Object.entries(map)) {
    if (stat.total <= 0) continue
    const smoothedRate = (stat.pos + alpha * prior) / (stat.total + alpha)
    const lift = smoothedRate - prior
    const confidence = Math.sqrt(stat.total / (stat.total + alpha * 0.45))
    out[key] = Number((clamp(lift / maxLift, -1, 1) * confidence * 1.5).toFixed(3))
  }
  return out
}

function buildUserAffinity(
  swipes: SwipeRecord[],
  nowMs: number
): { affinity: AffinityMaps; genreStats: Record<string, TraitStats> } {
  const genres: Record<string, TraitStats> = {}
  const keywords: Record<string, TraitStats> = {}
  const decades: Record<string, TraitStats> = {}
  const people: Record<string, TraitStats> = {}
  const studios: Record<string, TraitStats> = {}
  const languages: Record<string, TraitStats> = {}

  let totalPos = 0
  let totalNeg = 0

  for (const s of swipes) {
    if (!s.media_snapshot?.title) continue
    if (s.action === 'skip') continue

    const decay = recencyDecay(s.updated_at || s.created_at, nowMs)
    const posAdd =
      s.action === 'like' ? 1.0 * decay : s.action === 'watchlist' ? 0.65 * decay : 0
    const negAdd = s.action === 'dislike' ? 1.0 * decay : 0

    totalPos += posAdd
    totalNeg += negAdd

    const m = s.media_snapshot
    const canonicalGenres = new Set((m.genres ?? []).map(canonicalizeGenre).filter(Boolean))
    for (const g of canonicalGenres) bumpStat(genres, g, posAdd, negAdd)
    for (const k of m.keywords ?? []) bumpStat(keywords, k, posAdd, negAdd)
    for (const st of m.studios ?? []) bumpStat(studios, st, posAdd, negAdd)

    // Dedupe people within a title using highest role weight so writer-directors aren't double-counted
    const personWeights = new Map<string, number>()
    for (const d of m.directors ?? []) {
      personWeights.set(d, Math.max(personWeights.get(d) ?? 0, 1.25))
    }
    for (const w of m.writers ?? []) {
      personWeights.set(w, Math.max(personWeights.get(w) ?? 0, 1.0))
    }
    for (const c of m.cast ?? []) {
      personWeights.set(c, Math.max(personWeights.get(c) ?? 0, 0.8))
    }
    for (const [person, mult] of personWeights) {
      bumpStat(people, person, posAdd * mult, negAdd * mult)
    }

    if (m.original_language) {
      bumpStat(languages, m.original_language.toLowerCase(), posAdd, negAdd)
    }
    bumpStat(decades, getDecade(m.release_year), posAdd, negAdd)
  }

  const prior = clamp((totalPos + 2) / (totalPos + totalNeg + 4), 0.15, 0.85)

  return {
    affinity: {
      genres: finalizeStats(genres, prior, 6),
      keywords: finalizeStats(keywords, prior, 3),
      decades: finalizeStats(decades, prior, 6),
      people: finalizeStats(people, prior, 2),
      studios: finalizeStats(studios, prior, 3),
      languages: finalizeStats(languages, prior, 6),
    },
    genreStats: genres,
  }
}

/**
 * Fallback normalization for persisted raw TasteWeights (used only when swipe rows aren't available).
 */
function normalizeLegacyWeights(w: TasteWeights): AffinityMaps {
  const norm = (map: Record<string, number> | undefined, scale: number) => {
    const out: Record<string, number> = {}
    if (!map) return out
    for (const [k, v] of Object.entries(map)) {
      out[k] = Number((Math.tanh(v / scale) * 1.5).toFixed(3))
    }
    return out
  }
  return {
    genres: norm(w.genres, 12),
    keywords: norm(w.keywords, 6),
    decades: norm(w.decades, 10),
    people: norm(w.people, 4),
    studios: {},
    languages: norm(w.languages, 10),
  }
}

function buildBlendedAffinityAndGenreCounts(
  swipes: SwipeRecord[],
  nowMs: number
): { affinity: AffinityMaps; genreCounts: Record<string, number> } {
  const byUser = new Map<string, SwipeRecord[]>()
  for (const s of swipes) {
    const list = byUser.get(s.user_id)
    if (list) list.push(s)
    else byUser.set(s.user_id, [s])
  }

  const profiles: AffinityMaps[] = []
  const genreCounts: Record<string, number> = {}

  for (const userSwipes of byUser.values()) {
    const ratedCount = userSwipes.filter((s) => s.action !== 'skip').length
    if (ratedCount === 0) continue
    const { affinity, genreStats } = buildUserAffinity(userSwipes, nowMs)
    profiles.push(affinity)
    for (const [g, stat] of Object.entries(genreStats)) {
      genreCounts[g] = (genreCounts[g] ?? 0) + stat.rawCount
    }
  }

  return { affinity: blendAffinities(profiles), genreCounts }
}

export interface TasteSummary {
  genres: Array<{ label: string; score: number }>
  people: Array<{ label: string; score: number }>
  studios: Array<{ label: string; score: number }>
  keywords: Array<{ label: string; score: number }>
}

export function getTasteSummary(swipes: SwipeRecord[]): TasteSummary {
  if (swipes.length === 0) {
    return { genres: [], people: [], studios: [], keywords: [] }
  }
  const { affinity } = buildBlendedAffinityAndGenreCounts(swipes, Date.now())
  return {
    genres: topTraits(affinity.genres, 6),
    people: topTraits(affinity.people, 6),
    studios: topTraits(affinity.studios, 5),
    keywords: topTraits(affinity.keywords, 8),
  }
}

export interface NormalizedDiscoveryFilters {
  eras: EraFilter[]
  maxRuntime: number | null
  languages: string[]
  watchProviders: number[]
}

const VALID_ERAS = new Set<EraFilter>(['2020s', '2010s', '2000s', 'classics'])

export function normalizeDiscoveryFilters(filters?: DiscoveryFilters | null): NormalizedDiscoveryFilters {
  const eras = new Set<EraFilter>()
  let maxRuntime: number | null = null
  const languages = new Set<string>()
  const watchProviders = new Set<number>()

  if (filters) {
    if (Array.isArray(filters.eras)) {
      for (const e of filters.eras) {
        if (VALID_ERAS.has(e)) eras.add(e)
      }
    } else if (filters.era && filters.era !== 'any') {
      if (filters.era === '2010s+') {
        eras.add('2020s')
        eras.add('2010s')
      } else if (VALID_ERAS.has(filters.era)) {
        eras.add(filters.era)
      }
    }

    if (typeof filters.maxRuntime === 'number' && Number.isFinite(filters.maxRuntime) && filters.maxRuntime > 0) {
      maxRuntime = Math.floor(filters.maxRuntime)
    } else if (Array.isArray(filters.runtimes) && filters.runtimes.length > 0 && !filters.runtimes.includes('epic')) {
      if (filters.runtimes.includes('long')) maxRuntime = 150
      else if (filters.runtimes.includes('medium')) maxRuntime = 125
      else if (filters.runtimes.includes('short')) maxRuntime = 100
    }

    if (Array.isArray(filters.languages)) {
      for (const l of filters.languages) {
        const cleaned = String(l).trim().toLowerCase()
        if (cleaned && cleaned !== 'any') languages.add(cleaned)
      }
    } else if (filters.language && filters.language !== 'any') {
      languages.add(filters.language.trim().toLowerCase())
    }

    if (Array.isArray(filters.watchProviders)) {
      for (const id of filters.watchProviders) {
        const num = Number(id)
        if (Number.isFinite(num) && num > 0) watchProviders.add(num)
      }
    }
  }

  return {
    eras: [...eras],
    maxRuntime,
    languages: [...languages],
    watchProviders: [...watchProviders],
  }
}

function matchesEra(year: number, era: EraFilter): boolean {
  if (era === '2020s') return year >= 2020
  if (era === '2010s') return year >= 2010 && year <= 2019
  if (era === '2000s') return year >= 2000 && year <= 2009
  return year <= 1999
}

export function hasActiveDiscoveryFilters(filters?: DiscoveryFilters): boolean {
  if (!filters) return false
  const norm = normalizeDiscoveryFilters(filters)
  return (
    norm.eras.length > 0 ||
    norm.maxRuntime !== null ||
    norm.languages.length > 0 ||
    norm.watchProviders.length > 0
  )
}

export function matchesDiscoveryFilters(
  item: MediaItem,
  filters?: DiscoveryFilters
): boolean {
  if (!filters) return true
  const norm = normalizeDiscoveryFilters(filters)

  if (norm.eras.length > 0 && !norm.eras.some((era) => matchesEra(item.release_year, era))) {
    return false
  }

  if (
    norm.maxRuntime !== null &&
    typeof item.runtime === 'number' &&
    item.runtime > 0 &&
    item.runtime > norm.maxRuntime
  ) {
    return false
  }

  if (norm.languages.length > 0) {
    const itemLang = (item.original_language ?? '').toLowerCase()
    if (
      itemLang &&
      !norm.languages.some((lang) =>
        lang === 'non-en' ? itemLang !== 'en' : itemLang === lang
      )
    ) {
      return false
    }
  }

  return true
}

export interface ApiDiscoverFilters {
  minYear?: number
  maxYear?: number
  minRuntime?: number
  maxRuntime?: number
  languages?: string[]
  watchProviders?: number[]
  watchRegion?: string
}

export function toApiDiscoverFilters(
  filters?: DiscoveryFilters,
  watchRegion = 'US'
): ApiDiscoverFilters | undefined {
  if (!filters) return undefined
  const norm = normalizeDiscoveryFilters(filters)
  const out: ApiDiscoverFilters = {}

  if (norm.eras.length > 0) {
    let minYear: number | undefined = Infinity
    let maxYear: number | undefined = -Infinity
    for (const era of norm.eras) {
      if (era === '2020s') {
        if (minYear !== undefined) minYear = Math.min(minYear, 2020)
        maxYear = undefined
      } else if (era === '2010s') {
        if (minYear !== undefined) minYear = Math.min(minYear, 2010)
        if (maxYear !== undefined) maxYear = Math.max(maxYear, 2019)
      } else if (era === '2000s') {
        if (minYear !== undefined) minYear = Math.min(minYear, 2000)
        if (maxYear !== undefined) maxYear = Math.max(maxYear, 2009)
      } else if (era === 'classics') {
        minYear = undefined
        if (maxYear !== undefined) maxYear = Math.max(maxYear, 1999)
      }
    }
    if (minYear !== undefined && Number.isFinite(minYear)) out.minYear = minYear
    if (maxYear !== undefined && Number.isFinite(maxYear)) out.maxYear = maxYear
  }

  if (norm.maxRuntime !== null) {
    out.maxRuntime = norm.maxRuntime
  }

  if (norm.languages.length > 0) {
    const hasEn = norm.languages.includes('en')
    const hasNonEn = norm.languages.includes('non-en')
    if (!(hasEn && hasNonEn)) {
      out.languages = norm.languages
    }
  }

  if (norm.watchProviders.length > 0) {
    out.watchProviders = norm.watchProviders
    out.watchRegion = watchRegion
  }

  return Object.keys(out).length > 0 ? out : undefined
}

export function getTopAffinityGenres(
  swipes: SwipeRecord[],
  limit = 3
): string[] {
  const { affinity, genreCounts } = buildBlendedAffinityAndGenreCounts(swipes, Date.now())
  return Object.entries(affinity.genres)
    .filter(([g, score]) => score > 0.12 && (genreCounts[g] ?? 0) >= 3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([g]) => g)
}

const GENRE_ALIASES: Record<string, string[]> = {
  'sci-fi': ['sci-fi', 'science fiction', 'sci-fi & fantasy'],
  'science fiction': ['sci-fi', 'science fiction', 'sci-fi & fantasy'],
  'sci-fi & fantasy': ['sci-fi', 'science fiction', 'fantasy', 'sci-fi & fantasy'],
  fantasy: ['fantasy', 'sci-fi & fantasy'],
  action: ['action', 'action & adventure'],
  adventure: ['adventure', 'action & adventure'],
  'action & adventure': ['action', 'adventure', 'action & adventure'],
  war: ['war', 'war & politics'],
  'war & politics': ['war', 'war & politics'],
}

const COMPOUND_GENRE_PARTS: Record<string, string[]> = {
  'Sci-Fi & Fantasy': ['Sci-Fi', 'Fantasy'],
  'Action & Adventure': ['Action', 'Adventure'],
  'War & Politics': ['War'],
}

const GENRE_TO_COMPOUND: Record<string, string> = {
  'Sci-Fi': 'Sci-Fi & Fantasy',
  Fantasy: 'Sci-Fi & Fantasy',
  Action: 'Action & Adventure',
  Adventure: 'Action & Adventure',
  War: 'War & Politics',
}

export function canonicalizeGenre(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.toLowerCase() === 'science fiction') return 'Sci-Fi'
  return trimmed
}

export function matchesGenreAlias(itemGenres: string[], targetGenre: string): boolean {
  const tLower = targetGenre.trim().toLowerCase()
  if (!tLower || itemGenres.length === 0) return false
  const itemLower = new Set(itemGenres.map((g) => g.trim().toLowerCase()))
  if (tLower === 'rom-com') {
    return itemLower.has('romance') && itemLower.has('comedy')
  }
  const aliases = GENRE_ALIASES[tLower] ?? [tLower]
  return aliases.some((a) => itemLower.has(a))
}

function getGenreAffinity(genresMap: Record<string, number>, rawGenre: string): number {
  const canonical = canonicalizeGenre(rawGenre)
  const direct = genresMap[canonical]

  let bridged: number | undefined
  const compoundParts = COMPOUND_GENRE_PARTS[canonical]
  if (compoundParts) {
    const present = compoundParts
      .map((p) => genresMap[p])
      .filter((v): v is number => v !== undefined)
    if (present.length > 0) {
      bridged = (present.reduce((a, b) => a + b, 0) / present.length) * 0.8
    }
  } else {
    const compound = GENRE_TO_COMPOUND[canonical]
    if (compound && genresMap[compound] !== undefined) {
      bridged = genresMap[compound] * 0.8
    }
  }

  if (direct !== undefined && bridged !== undefined) {
    return clamp(direct * 0.7 + bridged * 0.3, -1.5, 1.5)
  }
  if (direct !== undefined) return direct
  if (bridged !== undefined) return bridged
  return 0
}

function expandGenreAliases(genres: string[]): Set<string> {
  const expanded = new Set<string>()
  for (const raw of genres) {
    const lower = raw.trim().toLowerCase()
    if (!lower) continue
    expanded.add(lower)
    if (lower === 'rom-com') {
      expanded.add('romance')
      expanded.add('comedy')
      continue
    }
    const aliases = GENRE_ALIASES[lower]
    if (aliases) {
      for (const a of aliases) expanded.add(a)
    }
  }
  return expanded
}

function getMatchedBoostedGenres(itemGenres: string[], boostedGenres: string[]): string[] {
  if (boostedGenres.length === 0 || itemGenres.length === 0) return []
  const itemLower = new Set(itemGenres.map((g) => g.trim().toLowerCase()))
  const matched: string[] = []
  for (const boost of boostedGenres) {
    const bLower = boost.trim().toLowerCase()
    if (!bLower) continue
    if (bLower === 'rom-com') {
      if (itemLower.has('romance') && itemLower.has('comedy')) {
        matched.push(boost)
      }
      continue
    }
    const aliases = GENRE_ALIASES[bLower] ?? [bLower]
    if (aliases.some((a) => itemLower.has(a))) {
      matched.push(boost)
    }
  }
  return matched
}

export function getDislikedGenres(
  swipes: SwipeRecord[],
  excludeFromDrop: string[] = [],
  limit = 3
): string[] {
  const protectedLower = expandGenreAliases(excludeFromDrop)
  const { affinity, genreCounts } = buildBlendedAffinityAndGenreCounts(swipes, Date.now())
  return Object.entries(affinity.genres)
    .filter(
      ([g, score]) =>
        !protectedLower.has(g.trim().toLowerCase()) &&
        score <= -0.35 &&
        (genreCounts[g] ?? 0) >= 5
    )
    .sort((a, b) => a[1] - b[1])
    .slice(0, limit)
    .map(([g]) => g)
}

function getSingleUserSeeds(
  swipes: SwipeRecord[],
  mediaType: MediaType,
  limit: number
): Array<{ id: number; title: string }> {
  const liked = swipes.filter(
    (s) => s.media_type === mediaType && s.action === 'like' && s.media_snapshot?.title
  )
  const watchlisted = swipes.filter(
    (s) => s.media_type === mediaType && s.action === 'watchlist' && s.media_snapshot?.title
  )
  const pool = liked.length >= 4 ? liked : [...liked, ...watchlisted]
  if (pool.length === 0) return []

  const picked: Array<{ id: number; title: string }> = []
  const usedIds = new Set<number>()
  const usedPrimaryGenres = new Set<string>()

  const push = (s: SwipeRecord) => {
    if (usedIds.has(s.tmdb_id)) return
    usedIds.add(s.tmdb_id)
    picked.push({ id: s.tmdb_id, title: s.media_snapshot.title })
  }

  // First half: most recent positive swipes (already sorted newest-first in App.vue)
  const recentQuota = Math.ceil(limit / 2)
  for (const s of pool) {
    if (picked.length >= recentQuota) break
    push(s)
    const g0 = s.media_snapshot.genres?.[0]
    if (g0) usedPrimaryGenres.add(g0)
  }

  // Second half: highest-rated older titles prioritizing genre diversity
  const byRating = [...pool].sort(
    (a, b) => (b.media_snapshot.vote_average ?? 0) - (a.media_snapshot.vote_average ?? 0)
  )
  for (const s of byRating) {
    if (picked.length >= limit) break
    if (usedIds.has(s.tmdb_id)) continue
    const g0 = s.media_snapshot.genres?.[0]
    if (g0 && usedPrimaryGenres.has(g0)) continue
    push(s)
    if (g0) usedPrimaryGenres.add(g0)
  }

  for (const s of byRating) {
    if (picked.length >= limit) break
    push(s)
  }

  return picked
}

/**
 * Selects a diverse mix of positive seed titles.
 * - Solo profile: half recent likes, half older high-rated distinct-genre likes.
 * - Shared space: prioritizes mutual positive titles (up to half the budget),
 *   then round-robins across each member's diverse seeds so everyone is represented.
 */
export function getTopSeedSwipes(
  swipes: SwipeRecord[],
  mediaType: MediaType,
  limit = 10
): Array<{ id: number; title: string }> {
  const positiveByUser = new Map<string, SwipeRecord[]>()
  for (const s of swipes) {
    if (s.media_type !== mediaType || !s.media_snapshot?.title) continue
    if (s.action !== 'like' && s.action !== 'watchlist') continue
    const list = positiveByUser.get(s.user_id)
    if (list) list.push(s)
    else positiveByUser.set(s.user_id, [s])
  }

  const userEntries = [...positiveByUser.entries()]
  if (userEntries.length <= 1) {
    return getSingleUserSeeds(userEntries[0]?.[1] ?? [], mediaType, limit)
  }

  const mutualStats = new Map<
    number,
    { title: string; count: number; likeCount: number; voteAvg: number }
  >()
  const seenUserTitle = new Set<string>()

  for (const [userId, list] of userEntries) {
    for (const s of list) {
      const k = `${userId}:${s.tmdb_id}`
      if (seenUserTitle.has(k)) continue
      seenUserTitle.add(k)
      const cur = mutualStats.get(s.tmdb_id)
      const isLike = s.action === 'like' ? 1 : 0
      if (cur) {
        cur.count += 1
        cur.likeCount += isLike
      } else {
        mutualStats.set(s.tmdb_id, {
          title: s.media_snapshot.title,
          count: 1,
          likeCount: isLike,
          voteAvg: s.media_snapshot.vote_average ?? 0,
        })
      }
    }
  }

  const picked: Array<{ id: number; title: string }> = []
  const usedIds = new Set<number>()
  const push = (id: number, title: string) => {
    if (usedIds.has(id) || picked.length >= limit) return
    usedIds.add(id)
    picked.push({ id, title })
  }

  // 1. Prioritize mutual positive titles (up to half the budget so individual tastes also seed)
  const mutualQuota = Math.ceil(limit / 2)
  const mutualRanked = [...mutualStats.entries()]
    .filter(([, info]) => info.count >= 2)
    .sort(
      (a, b) =>
        b[1].count - a[1].count ||
        b[1].likeCount - a[1].likeCount ||
        b[1].voteAvg - a[1].voteAvg
    )
  for (const [id, info] of mutualRanked) {
    if (picked.length >= mutualQuota) break
    push(id, info.title)
  }

  // 2. Round-robin diverse seeds across members so heavy swipers don't crowd out partners
  const perUserSeeds = userEntries.map(([, list]) => getSingleUserSeeds(list, mediaType, limit))
  let round = 0
  while (picked.length < limit) {
    let addedAny = false
    for (const seeds of perUserSeeds) {
      if (picked.length >= limit) break
      if (round < seeds.length) {
        const seed = seeds[round]
        if (!usedIds.has(seed.id)) {
          push(seed.id, seed.title)
          addedAny = true
        }
      }
    }
    round += 1
    if (!addedAny && perUserSeeds.every((s) => round >= s.length)) break
  }

  return picked
}

/**
 * Groups diverse positive seed titles per user so shared-space retrieval can balance
 * every member fairly instead of letting the most active swiper dominate.
 */
export function getMemberSeedGroups(
  swipes: SwipeRecord[],
  mediaType: MediaType,
  perMemberLimit = 8
): Array<Array<{ id: number; title: string }>> {
  const byUser = new Map<string, SwipeRecord[]>()
  for (const s of swipes) {
    const list = byUser.get(s.user_id)
    if (list) list.push(s)
    else byUser.set(s.user_id, [s])
  }
  const groups: Array<Array<{ id: number; title: string }>> = []
  for (const userSwipes of byUser.values()) {
    const seeds = getTopSeedSwipes(userSwipes, mediaType, perMemberLimit)
    if (seeds.length > 0) groups.push(seeds)
  }
  return groups
}

function blendAffinities(profiles: AffinityMaps[]): AffinityMaps {
  const genres: Record<string, number> = {}
  const keywords: Record<string, number> = {}
  const decades: Record<string, number> = {}
  const people: Record<string, number> = {}
  const studios: Record<string, number> = {}
  const languages: Record<string, number> = {}

  if (profiles.length === 0) {
    return { genres, keywords, decades, people, studios, languages }
  }
  if (profiles.length === 1) {
    return profiles[0]
  }

  type Field = keyof AffinityMaps
  const keysFrom = (field: Field) => {
    const set = new Set<string>()
    for (const p of profiles) {
      Object.keys(p[field]).forEach((k) => set.add(k))
    }
    return [...set]
  }

  // Consensus-biased blend over bounded [-1.5, +1.5] profiles
  const blendField = (field: Field, target: Record<string, number>) => {
    for (const k of keysFrom(field)) {
      const vals = profiles.map((p) => p[field][k] ?? 0)
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length
      const positiveCount = vals.filter((v) => v > 0.15).length
      const negativeCount = vals.filter((v) => v < -0.25).length
      const bonus = positiveCount >= 2 ? 0.25 : 0
      const veto = negativeCount >= 1 && avg < 0.3 ? -0.35 : 0
      target[k] = clamp(avg + bonus + veto, -1.5, 1.5)
    }
  }

  blendField('genres', genres)
  blendField('keywords', keywords)
  blendField('decades', decades)
  blendField('people', people)
  blendField('studios', studios)
  blendField('languages', languages)

  return { genres, keywords, decades, people, studios, languages }
}

/**
 * Calibrates raw score into a meaningful match percentage without min-max stretching weak decks.
 */
function scoreToMatchPercent(score: number): number {
  const sigmoid = 1 / (1 + Math.exp(-(score - 0.85) * 0.62))
  return Math.round(clamp(sigmoid * 100, 32, 98))
}

export function buildRankedDeck(params: {
  catalog: MediaItem[]
  filter: MediaFilter
  mySwipedKeys: Set<string>
  partnerPositiveKeys: Map<string, number>
  partnerWatchlistKeys?: Map<string, number>
  partnerDislikedKeys?: Map<string, number>
  excludePartnerDisliked?: boolean
  memberWeights: TasteWeights[]
  isShared: boolean
  allSwipes?: SwipeRecord[]
  boostedGenres?: string[]
  includeExplore?: boolean
  filters?: DiscoveryFilters
}): ScoredMediaItem[] {
  const {
    catalog,
    filter,
    mySwipedKeys,
    partnerPositiveKeys,
    partnerWatchlistKeys,
    partnerDislikedKeys,
    excludePartnerDisliked = false,
    memberWeights,
    isShared,
    allSwipes = [],
    boostedGenres = [],
    includeExplore = true,
    filters,
  } = params

  const nowMs = Date.now()

  // Prefer normalized Bayesian lift computed directly from swipes; fall back to tanh-normalized weights
  const blended =
    allSwipes.length > 0
      ? buildBlendedAffinityAndGenreCounts(allSwipes, nowMs).affinity
      : blendAffinities(memberWeights.map(normalizeLegacyWeights))
  const hasSignals =
    Object.values(blended.genres).some((v) => Math.abs(v) > 0.05) ||
    Object.values(blended.keywords).some((v) => Math.abs(v) > 0.05) ||
    Object.values(blended.people).some((v) => Math.abs(v) > 0.05) ||
    Object.values(blended.studios).some((v) => Math.abs(v) > 0.05)

  const candidates = catalog.filter((item) => {
    if (filter !== 'both' && item.media_type !== filter) return false
    if (!matchesDiscoveryFilters(item, filters)) return false
    const key = `${item.media_type}:${item.tmdb_id}`
    if (mySwipedKeys.has(key)) return false
    if (
      isShared &&
      excludePartnerDisliked &&
      (partnerDislikedKeys?.get(key) ?? 0) > 0 &&
      (partnerPositiveKeys.get(key) ?? 0) === 0
    ) {
      return false
    }
    return true
  })

  const scored: Array<
    ScoredMediaItem & { genreScore: number; matchesBoost: boolean; partnerDislikes: number }
  > = candidates.map((item) => {
    const key = `${item.media_type}:${item.tmdb_id}`
    const partnerLikes = partnerPositiveKeys.get(key) ?? 0
    const partnerWatchlist = Math.min(partnerLikes, partnerWatchlistKeys?.get(key) ?? 0)
    const partnerLoved = Math.max(0, partnerLikes - partnerWatchlist)
    const partnerDislikes = partnerDislikedKeys?.get(key) ?? 0
    const consensusCount = item.consensus_count ?? 0
    const recommendedBy = item.recommended_by ?? []

    // Quality base with Bayesian vote_count smoothing (falls back cleanly if vote_count is unavailable)
    const effectiveRating = getEffectiveRating(item)
    const qualityBase =
      (effectiveRating - 5.5) * 0.45 + Math.log10(Math.max(1, item.popularity)) * 0.2
    let score = qualityBase

    // 1. Genres: average across item genres (prevents 5-genre movies dominating 1-genre movies)
    const matchedGenres: Array<{ g: string; val: number }> = []
    let genreSum = 0
    let minGenreVal = 0
    for (const g of item.genres) {
      const val = getGenreAffinity(blended.genres, g)
      genreSum += val
      if (val < minGenreVal) minGenreVal = val
      if (val > 0.18) matchedGenres.push({ g, val })
    }
    const genreAvg = item.genres.length > 0 ? genreSum / item.genres.length : 0
    const strongVetoPenalty = minGenreVal < -0.55 ? (minGenreVal + 0.55) * 1.4 : 0
    const genreContribution = genreAvg * 2.2 + strongVetoPenalty
    score += genreContribution

    // 2. Keywords: average of top 3 strongest signals (positive or negative)
    const matchedKeywords: Array<{ k: string; val: number }> = []
    const kwVals: number[] = []
    for (const k of item.keywords) {
      const val = blended.keywords[k] ?? 0
      if (val !== 0) kwVals.push(val)
      if (val > 0.2) matchedKeywords.push({ k, val })
    }
    if (kwVals.length > 0) {
      const topKw = kwVals.sort((a, b) => Math.abs(b) - Math.abs(a)).slice(0, 3)
      const kwAvg = topKw.reduce((a, b) => a + b, 0) / topKw.length
      score += kwAvg * 1.8
    }

    // 3. Directors / Creators, Writers, Cast & Studios
    const matchedPeople: Array<{ name: string; val: number; role: 'director' | 'writer' | 'cast' }> = []
    const directors = item.directors ?? []
    const directorSet = new Set(directors)
    if (directors.length > 0) {
      const dVals = directors.map((d) => {
        const val = blended.people[d] ?? 0
        if (val > 0.2) matchedPeople.push({ name: d, val, role: 'director' })
        return val
      })
      score += (dVals.reduce((a, b) => a + b, 0) / dVals.length) * 2.6
    }

    const writers = (item.writers ?? []).filter((w) => !directorSet.has(w))
    const writerSet = new Set(writers)
    if (writers.length > 0) {
      const wVals = writers.map((w) => {
        const val = blended.people[w] ?? 0
        if (val > 0.2) matchedPeople.push({ name: w, val, role: 'writer' })
        return val
      })
      score += (wVals.reduce((a, b) => a + b, 0) / wVals.length) * 1.8
    }

    const cast = (item.cast ?? []).filter((c) => !directorSet.has(c) && !writerSet.has(c))
    if (cast.length > 0) {
      const cVals = cast
        .map((c) => {
          const val = blended.people[c] ?? 0
          if (val > 0.2) matchedPeople.push({ name: c, val, role: 'cast' })
          return val
        })
        .sort((a, b) => Math.abs(b) - Math.abs(a))
        .slice(0, 2)
      score += (cVals.reduce((a, b) => a + b, 0) / cVals.length) * 1.4
    }

    const matchedStudios: Array<{ name: string; val: number }> = []
    const studios = item.studios ?? []
    if (studios.length > 0) {
      const sVals = studios
        .map((st) => {
          const val = blended.studios[st] ?? 0
          if (val > 0.2) matchedStudios.push({ name: st, val })
          return val
        })
        .filter((val) => val !== 0)
      if (sVals.length > 0) {
        score += (sVals.reduce((a, b) => a + b, 0) / sVals.length) * 1.5
      }
    }

    // 4. Language & Decade
    if (item.original_language) {
      score += (blended.languages[item.original_language.toLowerCase()] ?? 0) * 0.9
    }
    score += (blended.decades[getDecade(item.release_year)] ?? 0) * 0.7

    // 5. TMDB multi-seed consensus bonus (strong collaborative signal)
    if (consensusCount > 0) {
      score += Math.min(consensusCount, 5) * 1.4
    }

    // 5b. Semantic vector similarity bonus (pgvector / Gemini embeddings)
    const semanticScore =
      typeof item.semantic_score === 'number' && Number.isFinite(item.semantic_score)
        ? item.semantic_score
        : 0
    if (semanticScore > 0.55) {
      score += Math.min(1, (semanticScore - 0.55) / 0.35) * 3.0
    }

    // 6. Explicit Vibe Picker boost (alias-aware across TMDB movie & TV names)
    const matchedBoosts = getMatchedBoostedGenres(item.genres, boostedGenres)
    const matchesBoost = matchedBoosts.length > 0
    if (matchesBoost) {
      score += 5.5
    }

    // 7. Shared space partner bonus & dislike penalty
    if (isShared) {
      if (partnerLikes > 0) {
        score += partnerWatchlist * 4.0 + partnerLoved * 3.5
      }
      if (partnerDislikes > 0) {
        score -= partnerDislikes * 4.5
      }
    }

    matchedGenres.sort((a, b) => b.val - a.val)
    matchedKeywords.sort((a, b) => b.val - a.val)
    matchedPeople.sort((a, b) => b.val - a.val)
    matchedStudios.sort((a, b) => b.val - a.val)

    let reason = 'Critically acclaimed pick'
    if (isShared && partnerLikes > 0 && partnerDislikes === 0) {
      if (partnerLikes > 1) {
        reason =
          partnerWatchlist === partnerLikes
            ? `${partnerWatchlist} members want to watch this`
            : `${partnerLikes} members already liked this`
      } else {
        reason =
          partnerWatchlist === 1
            ? 'Partner wants to watch'
            : 'Partner liked this'
      }
    } else if (matchesBoost) {
      reason = `Boosted: ${matchedBoosts.slice(0, 2).join(' · ')}`
    } else if (consensusCount >= 2) {
      reason =
        recommendedBy.length > 0
          ? `Like ${recommendedBy[0]} + ${consensusCount - 1} more`
          : `Recommended by ${consensusCount} favorites`
    } else if (consensusCount === 1 && recommendedBy.length > 0) {
      reason = `Because you liked ${recommendedBy[0]}`
    } else if (matchedPeople.length > 0) {
      const top = matchedPeople[0]
      reason =
        top.role === 'director'
          ? `From ${top.name}`
          : top.role === 'writer'
            ? `Written by ${top.name}`
            : `Features ${top.name}`
    } else if (matchedStudios.length > 0) {
      reason = `From ${matchedStudios[0].name}`
    } else if (semanticScore >= 0.72) {
      reason = 'Similar vibe to your favorites'
    } else if (matchedKeywords.length > 0) {
      const vibes = matchedKeywords.slice(0, 2).map((x) => x.k)
      reason = `Vibe: ${vibes.join(' · ')}`
    } else if (hasSignals && matchedGenres.length > 0) {
      const names = matchedGenres.slice(0, 2).map((x) => x.g)
      reason = `Because you like ${names.join(' & ')}`
    } else if (item.vote_average >= 8.2) {
      reason = 'Top-rated crowd favorite'
    } else if (item.release_year >= 2023) {
      reason = 'Fresh standout release'
    }

    return {
      ...item,
      score,
      match_percent: scoreToMatchPercent(score),
      reason,
      matchPartnerCount: isShared && partnerDislikes === 0 ? partnerLikes : 0,
      genreScore: genreAvg,
      matchesBoost,
      partnerDislikes,
    }
  })

  if (
    !hasSignals &&
    partnerPositiveKeys.size === 0 &&
    (partnerDislikedKeys?.size ?? 0) === 0 &&
    boostedGenres.length === 0
  ) {
    const coldScore = (i: MediaItem) =>
      (getEffectiveRating(i) - 5.5) * 0.5 + Math.log10(Math.max(1, i.popularity)) * 0.55
    return scored
      .sort((a, b) => coldScore(b) - coldScore(a))
      .map(({ genreScore: _gs, matchesBoost: _mb, partnerDislikes: _pd, ...rest }) => rest)
  }

  const byScore = [...scored].sort((a, b) => b.score - a.score)

  if (!includeExplore) {
    return byScore.map(({ genreScore: _gs, matchesBoost: _mb, partnerDislikes: _pd, ...rest }) => rest)
  }

  // Explore/wildcard pool respects negative tastes, partner dislikes, and active genre boosts
  const wildcardQuality = (i: MediaItem) =>
    getEffectiveRating(i) * 10 + Math.log10(Math.max(1, i.popularity)) * 4
  const baseQuality = [...scored]
    .filter((i) => i.genreScore >= -0.4 && i.score >= -0.5 && (!isShared || i.partnerDislikes === 0))
    .sort((a, b) => wildcardQuality(b) - wildcardQuality(a))
  const boostedQuality =
    boostedGenres.length > 0 ? baseQuality.filter((i) => i.matchesBoost) : []
  const byQuality =
    boostedGenres.length > 0 && boostedQuality.length > 0 ? boostedQuality : baseQuality

  const result: ScoredMediaItem[] = []
  const used = new Set<string>()
  let sIdx = 0
  let eIdx = 0

  while (result.length < scored.length) {
    const pickExplore = (result.length + 1) % 3 === 0
    if (pickExplore && eIdx < byQuality.length) {
      while (eIdx < byQuality.length) {
        const { genreScore: _gs, matchesBoost: _mb, partnerDislikes: _pd, ...candidate } = byQuality[eIdx++]
        const key = `${candidate.media_type}:${candidate.tmdb_id}`
        if (!used.has(key)) {
          used.add(key)
          result.push({
            ...candidate,
            isExplore: true,
            reason:
              candidate.matchPartnerCount && candidate.matchPartnerCount > 0
                ? candidate.reason
                : boostedGenres.length > 0 && candidate.reason.startsWith('Boosted:')
                  ? candidate.reason
                  : candidate.consensus_count && candidate.consensus_count > 0
                    ? candidate.reason
                    : 'Wildcard discovery pick',
          })
          break
        }
      }
    } else {
      while (sIdx < byScore.length) {
        const { genreScore: _gs, matchesBoost: _mb, partnerDislikes: _pd, ...candidate } = byScore[sIdx++]
        const key = `${candidate.media_type}:${candidate.tmdb_id}`
        if (!used.has(key)) {
          used.add(key)
          result.push(candidate)
          break
        }
      }
    }
    if (sIdx >= byScore.length && eIdx >= byQuality.length) break
  }

  return result
}
