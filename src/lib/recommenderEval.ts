import { buildRankedDeck } from './recommender'
import type { MediaFilter, MediaItem, MediaType, SwipeAction, SwipeRecord } from '../types'

export interface RankingMetrics {
  rocAuc: number | null
  ndcgAtK: number | null
  precisionAtK: number | null
  averagePrecision: number | null
}

export interface TemporalReplayParams {
  swipes: SwipeRecord[]
  targetUserId?: string
  trainRatio?: number
  k?: number
  isShared?: boolean
  filter?: MediaFilter
}

export interface TemporalReplayResult {
  targetUserId: string
  isShared: boolean
  k: number
  trainCount: number
  testCount: number
  testLikes: number
  testWatchlist: number
  testDislikes: number
  personalized: RankingMetrics
  baseline: RankingMetrics
  delta: RankingMetrics
}

export interface BenchmarkScenario {
  id: string
  name: string
  description: string
  targetUserId: string
  isShared: boolean
  swipes: SwipeRecord[]
}

export interface BenchmarkSuiteResult {
  k: number
  trainRatio: number
  scenarios: Array<{
    id: string
    name: string
    description: string
    result: TemporalReplayResult
  }>
  summary: {
    personalized: RankingMetrics
    baseline: RankingMetrics
    delta: RankingMetrics
  }
}

const EMPTY_METRICS: RankingMetrics = {
  rocAuc: null,
  ndcgAtK: null,
  precisionAtK: null,
  averagePrecision: null,
}

function mediaKey(item: Pick<MediaItem, 'media_type' | 'tmdb_id'>): string {
  return `${item.media_type}:${item.tmdb_id}`
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function swipeTimestampMs(swipe: SwipeRecord): number {
  const raw = swipe.created_at || swipe.updated_at
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : 0
}

function actionToBinaryLabel(action: SwipeAction): 0 | 1 {
  return action === 'like' || action === 'watchlist' ? 1 : 0
}

function actionToRelevance(action: SwipeAction): number {
  if (action === 'like') return 2
  if (action === 'watchlist') return 1
  return 0
}

function subtractMetric(a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null
  return Number((a - b).toFixed(6))
}

function diffMetrics(personalized: RankingMetrics, baseline: RankingMetrics): RankingMetrics {
  return {
    rocAuc: subtractMetric(personalized.rocAuc, baseline.rocAuc),
    ndcgAtK: subtractMetric(personalized.ndcgAtK, baseline.ndcgAtK),
    precisionAtK: subtractMetric(personalized.precisionAtK, baseline.precisionAtK),
    averagePrecision: subtractMetric(personalized.averagePrecision, baseline.averagePrecision),
  }
}

function meanNullable(values: Array<number | null>): number | null {
  const valid = values.filter((v): v is number => v !== null && Number.isFinite(v))
  if (valid.length === 0) return null
  return valid.reduce((sum, v) => sum + v, 0) / valid.length
}

/**
 * Exact pairwise Mann-Whitney U ROC-AUC with 0.5 credit for tied scores.
 */
export function computeRocAuc(scored: Array<{ score: number; label: 0 | 1 }>): number | null {
  const positives: number[] = []
  const negatives: number[] = []
  for (const entry of scored) {
    if (entry.label === 1) positives.push(entry.score)
    else negatives.push(entry.score)
  }
  if (positives.length === 0 || negatives.length === 0) return null

  let wins = 0
  for (const p of positives) {
    for (const n of negatives) {
      if (p > n) wins += 1
      else if (p === n) wins += 0.5
    }
  }
  return wins / (positives.length * negatives.length)
}

/**
 * Normalized Discounted Cumulative Gain at K using exponential gains (2^rel - 1).
 */
export function computeNdcgAtK(relevances: number[], k = 10): number | null {
  if (relevances.length === 0 || k <= 0) return null
  const limit = Math.min(k, relevances.length)

  let dcg = 0
  for (let i = 0; i < limit; i++) {
    dcg += (Math.pow(2, relevances[i]) - 1) / Math.log2(i + 2)
  }

  const ideal = [...relevances].sort((a, b) => b - a)
  let idcg = 0
  for (let i = 0; i < limit; i++) {
    idcg += (Math.pow(2, ideal[i]) - 1) / Math.log2(i + 2)
  }

  if (idcg === 0) return null
  return dcg / idcg
}

/**
 * Fraction of relevant items among the top K ranked results.
 */
export function computePrecisionAtK(labels: Array<0 | 1>, k = 10): number | null {
  if (labels.length === 0 || k <= 0) return null
  const limit = Math.min(k, labels.length)
  let hits = 0
  for (let i = 0; i < limit; i++) {
    if (labels[i] === 1) hits += 1
  }
  return hits / limit
}

/**
 * Standard Average Precision across all positive positions in the ranked list.
 */
export function computeAveragePrecision(labels: Array<0 | 1>): number | null {
  let totalPositives = 0
  let precisionSum = 0

  for (let i = 0; i < labels.length; i++) {
    if (labels[i] === 1) {
      totalPositives += 1
      precisionSum += totalPositives / (i + 1)
    }
  }

  if (totalPositives === 0) return null
  return precisionSum / totalPositives
}

function evaluateDeck(
  deck: Array<{ media_type: MediaType; tmdb_id: number; score: number }>,
  truthByKey: Map<string, SwipeAction>,
  k: number
): RankingMetrics {
  const scored: Array<{ score: number; label: 0 | 1 }> = []
  const labels: Array<0 | 1> = []
  const relevances: number[] = []

  for (const item of deck) {
    const action = truthByKey.get(mediaKey(item))
    if (!action) continue
    const label = actionToBinaryLabel(action)
    scored.push({ score: item.score, label })
    labels.push(label)
    relevances.push(actionToRelevance(action))
  }

  return {
    rocAuc: computeRocAuc(scored),
    ndcgAtK: computeNdcgAtK(relevances, k),
    precisionAtK: computePrecisionAtK(labels, k),
    averagePrecision: computeAveragePrecision(labels),
  }
}

function pickPrimaryUserId(swipes: SwipeRecord[]): string {
  const counts = new Map<string, number>()
  for (const s of swipes) {
    counts.set(s.user_id, (counts.get(s.user_id) ?? 0) + 1)
  }
  let bestUser = ''
  let bestCount = -1
  for (const [uid, count] of counts) {
    if (count > bestCount || (count === bestCount && uid < bestUser)) {
      bestUser = uid
      bestCount = count
    }
  }
  return bestUser
}

function sortSwipesChronologically(swipes: SwipeRecord[]): SwipeRecord[] {
  return [...swipes].sort((a, b) => {
    const diff = swipeTimestampMs(a) - swipeTimestampMs(b)
    if (diff !== 0) return diff
    if (a.media_type !== b.media_type) return a.media_type < b.media_type ? -1 : 1
    return a.tmdb_id - b.tmdb_id
  })
}

/**
 * Evaluates personalized ranking against an unpersonalized popularity/rating baseline
 * using a strict chronological train/test split with zero future data leakage.
 */
export function evaluateTemporalReplay(params: TemporalReplayParams): TemporalReplayResult {
  const {
    swipes,
    trainRatio: rawRatio = 0.8,
    k: rawK = 10,
    isShared = false,
    filter = 'both',
  } = params

  const trainRatio = clamp(rawRatio, 0.2, 0.95)
  const k = Math.max(1, Math.floor(rawK))

  const validRated = swipes.filter(
    (s) => s.action !== 'skip' && Boolean(s.media_snapshot?.title)
  )

  const targetUserId = params.targetUserId ?? pickPrimaryUserId(validRated)
  const targetChrono = sortSwipesChronologically(
    validRated.filter((s) => s.user_id === targetUserId)
  )

  // Deduplicate by media key keeping the latest swipe, then preserve chronological order
  const latestByKey = new Map<string, SwipeRecord>()
  for (const s of targetChrono) {
    latestByKey.set(mediaKey(s), s)
  }
  const targetSwipes = sortSwipesChronologically([...latestByKey.values()])

  if (targetSwipes.length < 2) {
    return {
      targetUserId,
      isShared,
      k,
      trainCount: targetSwipes.length,
      testCount: 0,
      testLikes: 0,
      testWatchlist: 0,
      testDislikes: 0,
      personalized: { ...EMPTY_METRICS },
      baseline: { ...EMPTY_METRICS },
      delta: { ...EMPTY_METRICS },
    }
  }

  const splitIndex = Math.max(
    1,
    Math.min(targetSwipes.length - 1, Math.floor(targetSwipes.length * trainRatio))
  )
  const trainTarget = targetSwipes.slice(0, splitIndex)
  const testTarget = targetSwipes.slice(splitIndex)
  const cutoffMs = swipeTimestampMs(testTarget[0])

  const partnerPositiveKeys = new Map<string, number>()
  const partnerWatchlistKeys = new Map<string, number>()
  const partnerDislikedKeys = new Map<string, number>()

  const trainChrono: SwipeRecord[] = [...trainTarget]
  if (isShared) {
    const partnerPreCutoff = sortSwipesChronologically(
      validRated.filter(
        (s) => s.user_id !== targetUserId && swipeTimestampMs(s) <= cutoffMs
      )
    )
    const partnerLatestByUserKey = new Map<string, SwipeRecord>()
    for (const s of partnerPreCutoff) {
      partnerLatestByUserKey.set(`${s.user_id}:${mediaKey(s)}`, s)
    }
    for (const s of partnerLatestByUserKey.values()) {
      trainChrono.push(s)
      const key = mediaKey(s)
      if (s.action === 'like' || s.action === 'watchlist') {
        partnerPositiveKeys.set(key, (partnerPositiveKeys.get(key) ?? 0) + 1)
      }
      if (s.action === 'watchlist') {
        partnerWatchlistKeys.set(key, (partnerWatchlistKeys.get(key) ?? 0) + 1)
      }
      if (s.action === 'dislike') {
        partnerDislikedKeys.set(key, (partnerDislikedKeys.get(key) ?? 0) + 1)
      }
    }
  }

  // App.vue stores allSwipes newest-first for recency-aware helpers like getTopSeedSwipes
  const trainAllSwipes = sortSwipesChronologically(trainChrono).reverse()

  const catalog: MediaItem[] = testTarget.map((s) => s.media_snapshot)
  const truthByKey = new Map<string, SwipeAction>()
  let testLikes = 0
  let testWatchlist = 0
  let testDislikes = 0

  for (const s of testTarget) {
    truthByKey.set(mediaKey(s), s.action)
    if (s.action === 'like') testLikes += 1
    else if (s.action === 'watchlist') testWatchlist += 1
    else if (s.action === 'dislike') testDislikes += 1
  }

  const personalizedDeck = buildRankedDeck({
    catalog,
    filter,
    mySwipedKeys: new Set(),
    partnerPositiveKeys,
    partnerWatchlistKeys,
    partnerDislikedKeys,
    memberWeights: [],
    isShared,
    allSwipes: trainAllSwipes,
    includeExplore: false,
    nowMs: cutoffMs,
  })

  const baselineDeck = buildRankedDeck({
    catalog,
    filter,
    mySwipedKeys: new Set(),
    partnerPositiveKeys: new Map(),
    memberWeights: [],
    isShared: false,
    allSwipes: [],
    includeExplore: false,
    nowMs: cutoffMs,
  })

  const personalized = evaluateDeck(personalizedDeck, truthByKey, k)
  const baseline = evaluateDeck(baselineDeck, truthByKey, k)

  return {
    targetUserId,
    isShared,
    k,
    trainCount: trainTarget.length,
    testCount: testTarget.length,
    testLikes,
    testWatchlist,
    testDislikes,
    personalized,
    baseline,
    delta: diffMetrics(personalized, baseline),
  }
}

// ---------------------------------------------------------------------------
// Deterministic Multi-Persona Synthetic Benchmark Suite
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pickOne<T>(items: T[], rng: () => number): T {
  return items[Math.floor(rng() * items.length)]
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = out[i]
    out[i] = out[j]
    out[j] = tmp
  }
  return out
}

interface ArchetypeTemplate {
  id: string
  mediaTypes: MediaType[]
  movieGenres: string[]
  tvGenres: string[]
  keywords: string[]
  directors: string[]
  writers: string[]
  cast: string[]
  studios: string[]
  languages: string[]
  years: [number, number]
}

const ARCHETYPES: ArchetypeTemplate[] = [
  {
    id: 'auteur-scifi',
    mediaTypes: ['movie', 'tv'],
    movieGenres: ['Sci-Fi', 'Mystery'],
    tvGenres: ['Sci-Fi & Fantasy', 'Mystery'],
    keywords: ['existential', 'time loop', 'dystopia', 'first contact', 'memory'],
    directors: ['Denis Villeneuve', 'Alex Garland', 'Arrival Auteur'],
    writers: ['Eric Heisserer', 'Charlie Kaufman'],
    cast: ['Rebecca Ferguson', 'Oscar Isaac', 'Tilda Swinton'],
    studios: ['A24', 'Neon', 'Apple Studios'],
    languages: ['en'],
    years: [2012, 2025],
  },
  {
    id: 'cozy-romcom',
    mediaTypes: ['movie', 'tv'],
    movieGenres: ['Romance', 'Comedy'],
    tvGenres: ['Comedy', 'Romance'],
    keywords: ['meet cute', 'found family', 'warmhearted', 'second chance', 'small town'],
    directors: ['Nora Ephron', 'Greta Gerwig', 'Richard Curtis'],
    writers: ['Mindy Kaling', 'Nancy Meyers'],
    cast: ['Emma Stone', 'Ryan Gosling', 'Anne Hathaway'],
    studios: ['Working Title', 'Universal Pictures'],
    languages: ['en'],
    years: [2000, 2025],
  },
  {
    id: 'animation',
    mediaTypes: ['movie', 'tv'],
    movieGenres: ['Animation', 'Fantasy'],
    tvGenres: ['Animation', 'Family'],
    keywords: ['coming of age', 'magical world', 'friendship', 'hand drawn'],
    directors: ['Hayao Miyazaki', 'Pete Docter', 'Makoto Shinkai'],
    writers: ['Brad Bird', 'Isao Takahata'],
    cast: ['Voice Ensemble A', 'Voice Ensemble B', 'Voice Ensemble C'],
    studios: ['Studio Ghibli', 'Pixar'],
    languages: ['ja', 'en'],
    years: [1998, 2024],
  },
  {
    id: 'intl-thriller',
    mediaTypes: ['movie', 'tv'],
    movieGenres: ['Thriller', 'Crime'],
    tvGenres: ['Crime', 'Drama'],
    keywords: ['revenge', 'class divide', 'slow burn', 'moral ambiguity', 'conspiracy'],
    directors: ['Bong Joon-ho', 'Park Chan-wook', 'Lee Chang-dong'],
    writers: ['Jeong Seo-kyeong', 'Kim Eun-hee'],
    cast: ['Song Kang-ho', 'Choi Min-sik', 'Marion Cotillard'],
    studios: ['CJ Entertainment', 'Canal+'],
    languages: ['ko', 'ja', 'fr'],
    years: [1990, 2008],
  },
  {
    id: 'horror',
    mediaTypes: ['movie', 'tv'],
    movieGenres: ['Horror', 'Thriller'],
    tvGenres: ['Horror', 'Mystery'],
    keywords: ['haunted house', 'slasher', 'jumpscare', 'supernatural curse'],
    directors: ['James Wan', 'Mike Flanagan', 'Eli Roth'],
    writers: ['Leigh Whannell', 'Scott Derrickson'],
    cast: ['Patrick Wilson', 'Vera Farmiga', 'Jenna Ortega'],
    studios: ['Blumhouse', 'New Line Cinema'],
    languages: ['en'],
    years: [2005, 2025],
  },
  {
    id: 'action-blockbuster',
    mediaTypes: ['movie', 'tv'],
    movieGenres: ['Action', 'Adventure'],
    tvGenres: ['Action & Adventure', 'Drama'],
    keywords: ['explosions', 'heist', 'car chase', 'special forces'],
    directors: ['Michael Bay', 'Justin Lin', 'Zack Snyder'],
    writers: ['Derek Kolstad', 'Chris Morgan'],
    cast: ['Dwayne Johnson', 'Vin Diesel', 'Jason Statham'],
    studios: ['Paramount', 'Warner Bros'],
    languages: ['en'],
    years: [2018, 2026],
  },
  {
    id: 'doc-history',
    mediaTypes: ['movie', 'tv'],
    movieGenres: ['Documentary', 'History'],
    tvGenres: ['Documentary', 'Drama'],
    keywords: ['biography', 'investigative', 'archival footage', 'nature'],
    directors: ['Ken Burns', 'Werner Herzog', 'Laura Poitras'],
    writers: ['Errol Morris', 'Ezra Edelman'],
    cast: ['Narrator A', 'Narrator B'],
    studios: ['HBO Documentary', 'BBC'],
    languages: ['en'],
    years: [2005, 2025],
  },
  {
    id: 'prestige-drama',
    mediaTypes: ['movie', 'tv'],
    movieGenres: ['Drama', 'Mystery'],
    tvGenres: ['Drama', 'Mystery'],
    keywords: ['family secrets', 'character study', 'unreliable narrator', 'grief'],
    directors: ['Celine Song', 'Barry Jenkins', 'David Fincher'],
    writers: ['Jesse Armstrong', 'Gillian Flynn'],
    cast: ['Carey Mulligan', 'Andrew Scott', 'Mahershala Ali'],
    studios: ['HBO', 'Searchlight Pictures'],
    languages: ['en'],
    years: [2008, 2025],
  },
]

const BENCHMARK_BASE_MS = Date.parse('2026-12-01T12:00:00.000Z')
const DAY_MS = 24 * 60 * 60 * 1000

function generateItemFromArchetype(
  tmdbId: number,
  archetype: ArchetypeTemplate,
  rng: () => number,
  overrides?: Partial<MediaItem>
): MediaItem {
  const mediaType = overrides?.media_type ?? pickOne(archetype.mediaTypes, rng)
  const genres =
    overrides?.genres ?? (mediaType === 'movie' ? archetype.movieGenres : archetype.tvGenres)
  const kw1 = pickOne(archetype.keywords, rng)
  const kw2 = pickOne(archetype.keywords, rng)
  const keywords = kw1 === kw2 ? [kw1] : [kw1, kw2]
  const [minYear, maxYear] = archetype.years
  const releaseYear = minYear + Math.floor(rng() * (maxYear - minYear + 1))

  // Intentionally decouple vote_average / popularity from archetype taste so baseline ~ 0.50 AUC
  const voteAverage = Number((6.2 + rng() * 2.3).toFixed(1))
  const voteCount = 600 + Math.floor(rng() * 8000)
  const popularity = Number((20 + rng() * 450).toFixed(1))

  return {
    tmdb_id: tmdbId,
    media_type: mediaType,
    title: `${archetype.id} #${tmdbId}`,
    overview: `Synthetic benchmark item for ${archetype.id}.`,
    poster_path: `/eval-${tmdbId}.jpg`,
    backdrop_path: null,
    genres: [...genres],
    keywords,
    cast: [pickOne(archetype.cast, rng), pickOne(archetype.cast, rng)],
    directors: [pickOne(archetype.directors, rng)],
    writers: [pickOne(archetype.writers, rng)],
    studios: [pickOne(archetype.studios, rng)],
    release_year: releaseYear,
    runtime: mediaType === 'movie' ? 95 + Math.floor(rng() * 55) : 45,
    vote_average: voteAverage,
    vote_count: voteCount,
    popularity,
    original_language: pickOne(archetype.languages, rng),
    source: 'tmdb',
    ...overrides,
  }
}

function makeBenchmarkSwipe(
  profileId: string,
  userId: string,
  item: MediaItem,
  action: SwipeAction,
  timestampMs: number
): SwipeRecord {
  const iso = new Date(timestampMs).toISOString()
  return {
    id: `${userId}-${item.media_type}-${item.tmdb_id}`,
    profile_id: profileId,
    user_id: userId,
    media_type: item.media_type,
    tmdb_id: item.tmdb_id,
    action,
    media_snapshot: item,
    created_at: iso,
    updated_at: iso,
  }
}

function buildPersonaScenario(config: {
  id: string
  name: string
  description: string
  seed: number
  count: number
  likeArchetypes: string[]
  dislikeArchetypes: string[]
  neutralArchetypes?: string[]
  watchlistRate?: number
}): BenchmarkScenario {
  const rng = mulberry32(config.seed)
  const archetypeById = new Map(ARCHETYPES.map((a) => [a.id, a]))
  const pool: Array<{ item: MediaItem; archetypeId: string }> = []

  const likeList = config.likeArchetypes
  const dislikeList = config.dislikeArchetypes
  const neutralList = config.neutralArchetypes ?? []
  const allIds = [...likeList, ...dislikeList, ...neutralList]

  for (let i = 0; i < config.count; i++) {
    const archetypeId = allIds[i % allIds.length]
    const archetype = archetypeById.get(archetypeId)!
    pool.push({
      item: generateItemFromArchetype(1000 + config.seed * 1000 + i, archetype, rng),
      archetypeId,
    })
  }

  const ordered = shuffle(pool, rng)
  const userId = `persona-${config.id}`
  const profileId = `profile-${config.id}`
  const watchlistRate = config.watchlistRate ?? 0.3

  const swipes = ordered.map(({ item, archetypeId }, idx) => {
    const ts = BENCHMARK_BASE_MS - (ordered.length - idx) * DAY_MS * 0.5
    let action: SwipeAction = 'dislike'
    if (archetypeId === likeList[0]) {
      action = rng() < watchlistRate * 0.35 ? 'watchlist' : 'like'
    } else if (likeList.includes(archetypeId)) {
      action = rng() < 0.55 ? 'watchlist' : 'like'
    } else if (dislikeList.includes(archetypeId)) {
      action = 'dislike'
    } else {
      action = rng() < 0.45 ? 'watchlist' : 'dislike'
    }
    return makeBenchmarkSwipe(profileId, userId, item, action, ts)
  })

  return {
    id: config.id,
    name: config.name,
    description: config.description,
    targetUserId: userId,
    isShared: false,
    swipes,
  }
}

function buildTasteDriftScenario(): BenchmarkScenario {
  const rng = mulberry32(4242)
  const archetypeById = new Map(ARCHETYPES.map((a) => [a.id, a]))
  const userId = 'persona-taste-drift'
  const profileId = 'profile-taste-drift'
  const swipes: SwipeRecord[] = []

  // Phase 1 (50 older swipes, 240–150 days ago): loves Action & Comedy, dislikes Documentary & Drama
  const oldIds = ['action-blockbuster', 'cozy-romcom', 'doc-history', 'prestige-drama']
  const oldPool = shuffle(
    Array.from({ length: 50 }, (_, i) => {
      const id = oldIds[i % oldIds.length]
      return { id, item: generateItemFromArchetype(50000 + i, archetypeById.get(id)!, rng) }
    }),
    rng
  )
  oldPool.forEach(({ id, item }, idx) => {
    const ts = BENCHMARK_BASE_MS - (240 - idx * 1.8) * DAY_MS
    const isOldLike = id === 'action-blockbuster' || id === 'cozy-romcom'
    const action: SwipeAction = isOldLike ? (rng() < 0.25 ? 'watchlist' : 'like') : 'dislike'
    swipes.push(makeBenchmarkSwipe(profileId, userId, item, action, ts))
  })

  // Phase 2 (50 recent swipes, 35–0 days ago): shifted strongly to Documentary & Drama
  const recentPool = shuffle(
    Array.from({ length: 50 }, (_, i) => {
      const id = oldIds[i % oldIds.length]
      return { id, item: generateItemFromArchetype(51000 + i, archetypeById.get(id)!, rng) }
    }),
    rng
  )
  recentPool.forEach(({ id, item }, idx) => {
    const ts = BENCHMARK_BASE_MS - (35 - idx * 0.7) * DAY_MS
    const isNewLike = id === 'doc-history' || id === 'prestige-drama'
    const action: SwipeAction = isNewLike ? (rng() < 0.25 ? 'watchlist' : 'like') : 'dislike'
    swipes.push(makeBenchmarkSwipe(profileId, userId, item, action, ts))
  })

  return {
    id: 'taste-drift',
    name: 'Taste Drift (6-Month Shift)',
    description: 'Shifted from Action/Comedy to Documentary/Drama; tests 120-day recency decay.',
    targetUserId: userId,
    isShared: false,
    swipes,
  }
}

function buildSharedMovieNightScenario(): BenchmarkScenario {
  const rng = mulberry32(9001)
  const archetypeById = new Map(ARCHETYPES.map((a) => [a.id, a]))
  const profileId = 'profile-shared-night'
  const userA = 'partner-a'
  const userB = 'partner-b'
  const allIds = ['prestige-drama', 'auteur-scifi', 'cozy-romcom', 'horror', 'action-blockbuster']

  const catalog = shuffle(
    Array.from({ length: 120 }, (_, i) => {
      const archetypeId = allIds[i % allIds.length]
      return {
        archetypeId,
        item: generateItemFromArchetype(90000 + i, archetypeById.get(archetypeId)!, rng),
      }
    }),
    rng
  )

  const swipes: SwipeRecord[] = []

  // Partner A swipes all 120 titles across 60 days
  catalog.forEach(({ archetypeId, item }, idx) => {
    const ts = BENCHMARK_BASE_MS - (120 - idx) * DAY_MS * 0.5
    let action: SwipeAction = 'dislike'
    if (archetypeId === 'prestige-drama' || archetypeId === 'auteur-scifi') {
      action = rng() < 0.3 ? 'watchlist' : 'like'
    } else if (archetypeId === 'cozy-romcom') {
      action = rng() < 0.5 ? 'watchlist' : 'dislike'
    }
    swipes.push(makeBenchmarkSwipe(profileId, userA, item, action, ts))
  })

  // Partner B swipes 100 titles early enough (before A's 80% cutoff) so overlap is strictly causal
  const cutoffMs = BENCHMARK_BASE_MS - (120 - 96) * DAY_MS * 0.5
  catalog.slice(0, 120).forEach(({ archetypeId, item }, idx) => {
    // 80% of Partner B swipes occur strictly before cutoff, including overlap on A's holdout items
    if (idx >= 24 && rng() > 0.85) return
    const ts = cutoffMs - (120 - idx) * DAY_MS * 0.25
    let action: SwipeAction = 'dislike'
    if (archetypeId === 'prestige-drama' || archetypeId === 'cozy-romcom') {
      action = rng() < 0.35 ? 'watchlist' : 'like'
    } else if (archetypeId === 'auteur-scifi') {
      action = rng() < 0.45 ? 'watchlist' : 'dislike'
    }
    swipes.push(makeBenchmarkSwipe(profileId, userB, item, action, ts))
  })

  return {
    id: 'shared-movie-night',
    name: 'Shared Movie-Night Couple',
    description: '2-member space with overlapping pre-cutoff likes, watchlists, and dislikes.',
    targetUserId: userA,
    isShared: true,
    swipes,
  }
}

export function buildSyntheticBenchmarkScenarios(): BenchmarkScenario[] {
  return [
    buildPersonaScenario({
      id: 'auteur-scifi',
      name: 'Auteur Sci-Fi & Indie',
      description: 'Loves Sci-Fi (movie & TV Sci-Fi & Fantasy) and A24; dislikes Comedy & Horror.',
      seed: 101,
      count: 120,
      likeArchetypes: ['auteur-scifi', 'prestige-drama'],
      dislikeArchetypes: ['cozy-romcom', 'horror', 'action-blockbuster'],
    }),
    buildPersonaScenario({
      id: 'cozy-romcom-anim',
      name: 'Cozy Rom-Com & Animation',
      description: 'Loves Romance/Comedy and Animation studios; dislikes Horror and Crime.',
      seed: 202,
      count: 120,
      likeArchetypes: ['cozy-romcom', 'animation'],
      dislikeArchetypes: ['horror', 'intl-thriller', 'action-blockbuster'],
    }),
    buildPersonaScenario({
      id: 'intl-thriller-classics',
      name: 'Intl Thriller & Classics',
      description: 'Loves ko/ja/fr thrillers & 1990s classics; dislikes modern English blockbusters.',
      seed: 303,
      count: 120,
      likeArchetypes: ['intl-thriller', 'prestige-drama'],
      dislikeArchetypes: ['action-blockbuster', 'cozy-romcom', 'horror'],
    }),
    buildTasteDriftScenario(),
    buildSharedMovieNightScenario(),
  ]
}

export function runBenchmarkSuite(options?: {
  trainRatio?: number
  k?: number
  scenarios?: BenchmarkScenario[]
}): BenchmarkSuiteResult {
  const trainRatio = clamp(options?.trainRatio ?? 0.8, 0.2, 0.95)
  const k = Math.max(1, Math.floor(options?.k ?? 10))
  const scenarios = options?.scenarios ?? buildSyntheticBenchmarkScenarios()

  const results = scenarios.map((scenario) => ({
    id: scenario.id,
    name: scenario.name,
    description: scenario.description,
    result: evaluateTemporalReplay({
      swipes: scenario.swipes,
      targetUserId: scenario.targetUserId,
      trainRatio,
      k,
      isShared: scenario.isShared,
    }),
  }))

  const personalized: RankingMetrics = {
    rocAuc: meanNullable(results.map((r) => r.result.personalized.rocAuc)),
    ndcgAtK: meanNullable(results.map((r) => r.result.personalized.ndcgAtK)),
    precisionAtK: meanNullable(results.map((r) => r.result.personalized.precisionAtK)),
    averagePrecision: meanNullable(results.map((r) => r.result.personalized.averagePrecision)),
  }
  const baseline: RankingMetrics = {
    rocAuc: meanNullable(results.map((r) => r.result.baseline.rocAuc)),
    ndcgAtK: meanNullable(results.map((r) => r.result.baseline.ndcgAtK)),
    precisionAtK: meanNullable(results.map((r) => r.result.baseline.precisionAtK)),
    averagePrecision: meanNullable(results.map((r) => r.result.baseline.averagePrecision)),
  }

  return {
    k,
    trainRatio,
    scenarios: results,
    summary: {
      personalized,
      baseline,
      delta: diffMetrics(personalized, baseline),
    },
  }
}
