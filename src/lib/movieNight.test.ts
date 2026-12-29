import { describe, expect, test } from 'bun:test'
import {
  FINISHED_MOVIE_NIGHT_TTL_MS,
  REEL_LENGTH,
  REEL_STEP,
  REEL_WINNER_INDEX,
  areSameTieCandidates,
  buildQuickSpinPlan,
  buildRunoffDeck,
  buildTieBreakPlan,
  formatRelativeMovieNightTime,
  getAvailableMovieNightGenres,
  getQuickSpinFrame,
  getTieBreakFrame,
  getTieBreakStepTimestamps,
  getTopTieCandidates,
  getUnanimousMatches,
  isLiveSpinInProgress,
  isRecentFinishedSession,
  mediaKey,
  pickBannerSessions,
  rankMovieNightResults,
  resolveSpinReel,
  type RunoffEntry,
} from './movieNight'
import type { MediaItem, MovieNightSession, MovieNightVote } from '../types'

function makeItem(id: number, overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    tmdb_id: id,
    media_type: 'movie',
    title: `Movie ${id}`,
    overview: '',
    poster_path: null,
    backdrop_path: null,
    genres: ['Drama'],
    keywords: [],
    release_year: 2024,
    runtime: 110,
    vote_average: 7.5,
    popularity: 100,
    original_language: 'en',
    source: 'tmdb',
    ...overrides,
  }
}

function makeVote(
  userId: string,
  tmdbId: number,
  vote: MovieNightVote['vote'],
  mediaType: MovieNightVote['media_type'] = 'movie'
): MovieNightVote {
  return {
    session_id: 's1',
    user_id: userId,
    media_type: mediaType,
    tmdb_id: tmdbId,
    vote,
    created_at: '2026-12-22T20:00:00Z',
  }
}

describe('buildRunoffDeck', () => {
  const entries: RunoffEntry[] = [
    { media: makeItem(1, { runtime: 95 }), kind: 'both_watchlist' },
    { media: makeItem(2, { runtime: 140 }), kind: 'recommend' },
    { media: makeItem(3, { runtime: 100 }), kind: 'both_loved' },
    { media: makeItem(4, { media_type: 'tv', runtime: 45 }), kind: 'both_watchlist' },
  ]

  test('filters by pool, media type, max runtime, and deck size', () => {
    const deck = buildRunoffDeck(
      entries,
      { pool: 'watch_together', mediaType: 'movie', maxRuntime: 120, deckSize: 10 },
      () => 0.5
    )
    expect(deck.map((d) => d.tmdb_id)).toEqual([1])
  })

  test('caps deck size when requested', () => {
    const deck = buildRunoffDeck(
      entries,
      { pool: 'all', mediaType: 'both', maxRuntime: null, deckSize: 2 },
      () => 0.2
    )
    expect(deck.length).toBe(2)
  })

  test('filters by genres when provided and ignores empty/undefined genres', () => {
    const genreEntries: RunoffEntry[] = [
      { media: makeItem(1, { genres: ['Sci-Fi', 'Drama'] }), kind: 'both_watchlist' },
      { media: makeItem(2, { genres: ['Comedy'] }), kind: 'both_watchlist' },
      { media: makeItem(3, { genres: ['Horror', 'Thriller'] }), kind: 'both_watchlist' },
      { media: makeItem(4, { genres: [] }), kind: 'both_watchlist' },
    ]

    expect(
      buildRunoffDeck(
        genreEntries,
        { pool: 'watch_together', mediaType: 'both', maxRuntime: null, deckSize: null },
        () => 0.5
      ).length
    ).toBe(4)

    expect(
      buildRunoffDeck(
        genreEntries,
        { pool: 'watch_together', mediaType: 'both', maxRuntime: null, deckSize: null, genres: [] },
        () => 0.5
      ).length
    ).toBe(4)

    expect(
      buildRunoffDeck(
        genreEntries,
        { pool: 'watch_together', mediaType: 'both', maxRuntime: null, deckSize: null, genres: ['comedy'] },
        () => 0.5
      ).map((d) => d.tmdb_id)
    ).toEqual([2])

    const multi = buildRunoffDeck(
      genreEntries,
      {
        pool: 'watch_together',
        mediaType: 'both',
        maxRuntime: null,
        deckSize: null,
        genres: ['Sci-Fi', 'Horror'],
      },
      () => 0.5
    )
    expect(multi.map((d) => d.tmdb_id).sort()).toEqual([1, 3])
  })
})

describe('getAvailableMovieNightGenres', () => {
  const entries: RunoffEntry[] = [
    { media: makeItem(1, { runtime: 95, genres: ['Drama', 'Sci-Fi', 'drama', '  '] }), kind: 'both_watchlist' },
    { media: makeItem(2, { runtime: 140, genres: ['Action', 'Drama'] }), kind: 'recommend' },
    { media: makeItem(3, { runtime: 100, genres: ['Comedy', 'Action'] }), kind: 'both_loved' },
    { media: makeItem(4, { media_type: 'tv', runtime: 45, genres: ['Sci-Fi', 'Mystery'] }), kind: 'both_watchlist' },
  ]

  test('counts and sorts genres by frequency descending then alphabetically', () => {
    const genres = getAvailableMovieNightGenres(entries, {
      pool: 'all',
      mediaType: 'both',
      maxRuntime: null,
    })
    expect(genres).toEqual([
      { name: 'Action', count: 2 },
      { name: 'Drama', count: 2 },
      { name: 'Sci-Fi', count: 2 },
      { name: 'Comedy', count: 1 },
      { name: 'Mystery', count: 1 },
    ])
  })

  test('reacts to pool, mediaType, and maxRuntime filters', () => {
    expect(
      getAvailableMovieNightGenres(entries, {
        pool: 'watch_together',
        mediaType: 'movie',
        maxRuntime: 120,
      })
    ).toEqual([
      { name: 'Drama', count: 1 },
      { name: 'Sci-Fi', count: 1 },
    ])

    expect(
      getAvailableMovieNightGenres(entries, {
        pool: 'watch_together',
        mediaType: 'tv',
        maxRuntime: null,
      })
    ).toEqual([
      { name: 'Mystery', count: 1 },
      { name: 'Sci-Fi', count: 1 },
    ])
  })
})

describe('rankMovieNightResults', () => {
  const deck = [
    makeItem(1, { vote_average: 7.1 }),
    makeItem(2, { vote_average: 8.5 }),
    makeItem(3, { vote_average: 8.0 }),
  ]

  test('prioritizes unanimous yes over vetoed or partial matches', () => {
    const votes: MovieNightVote[] = [
      makeVote('u1', 1, 'yes'),
      makeVote('u2', 1, 'yes'),
      makeVote('u1', 2, 'yes'),
      makeVote('u2', 2, 'maybe'),
      makeVote('u1', 3, 'yes'),
      makeVote('u2', 3, 'no'),
    ]

    const ranked = rankMovieNightResults(deck, votes, 2)
    expect(ranked.map((r) => r.media.tmdb_id)).toEqual([1, 2, 3])
    expect(ranked[0].isUnanimousYes).toBe(true)
    expect(getUnanimousMatches(deck, votes, 2).length).toBe(1)
  })

  test('handles 3-person group requiring all participants for unanimous', () => {
    const votes: MovieNightVote[] = [
      makeVote('u1', 1, 'yes'),
      makeVote('u2', 1, 'yes'),
      makeVote('u3', 1, 'maybe'),
    ]
    const ranked = rankMovieNightResults(deck, votes, 3)
    expect(ranked[0].isUnanimousYes).toBe(false)
    expect(ranked[0].yesCount).toBe(2)
    expect(ranked[0].maybeCount).toBe(1)
  })

  test('identifies top tie candidates accurately', () => {
    const votes: MovieNightVote[] = [
      makeVote('u1', 1, 'yes'),
      makeVote('u2', 1, 'yes'),
      makeVote('u1', 2, 'yes'),
      makeVote('u2', 2, 'yes'),
    ]
    const ranked = rankMovieNightResults(deck, votes, 2)
    const ties = getTopTieCandidates(ranked)
    expect(ties.map((t) => t.media.tmdb_id).sort()).toEqual([1, 2])
  })
})

describe('tie-break plan helpers', () => {
  const makeTieCandidates = (ids: number[]) =>
    rankMovieNightResults(
      ids.map((id) => makeItem(id)),
      ids.flatMap((id) => [makeVote('u1', id, 'yes'), makeVote('u2', id, 'yes')]),
      2
    )

  test('buildTieBreakPlan returns null for fewer than 2 candidates', () => {
    expect(buildTieBreakPlan([])).toBeNull()
    expect(buildTieBreakPlan(makeTieCandidates([1]))).toBeNull()
  })

  test('buildTieBreakPlan alternates cleanly for 2-way tie and ends on winner', () => {
    const candidates = makeTieCandidates([1, 2])
    const plan = buildTieBreakPlan(candidates, {
      id: 'tb-2way',
      steps: 10,
      durationMs: 2400,
      rng: () => 0.1,
    })
    expect(plan).not.toBeNull()
    expect(plan!.id).toBe('tb-2way')
    expect(plan!.sequence.length).toBe(10)
    expect(plan!.sequence[plan!.sequence.length - 1]).toBe(plan!.winner_key)
    for (let i = 1; i < plan!.sequence.length; i++) {
      expect(plan!.sequence[i]).not.toBe(plan!.sequence[i - 1])
    }
  })

  test('buildTieBreakPlan avoids adjacent duplicates and penultimate winner on 3+ way tie', () => {
    const candidates = makeTieCandidates([1, 2, 3, 4])
    const plan = buildTieBreakPlan(candidates, {
      id: 'tb-4way',
      steps: 18,
      durationMs: 2400,
      rng: () => 0.65,
    })
    expect(plan).not.toBeNull()
    expect(plan!.sequence.length).toBe(18)
    expect(plan!.sequence[plan!.sequence.length - 1]).toBe(plan!.winner_key)
    expect(plan!.sequence[plan!.sequence.length - 2]).not.toBe(plan!.winner_key)
    for (let i = 1; i < plan!.sequence.length; i++) {
      expect(plan!.sequence[i]).not.toBe(plan!.sequence[i - 1])
    }
  })

  test('getTieBreakStepTimestamps increases strictly and decelerates', () => {
    const ts = getTieBreakStepTimestamps(18, 2400)
    expect(ts.length).toBe(18)
    expect(ts[0]).toBe(0)
    expect(ts[ts.length - 1]).toBeCloseTo(2400, 6)
    for (let i = 1; i < ts.length; i++) {
      expect(ts[i]).toBeGreaterThan(ts[i - 1])
    }
    const earlyGap = ts[2] - ts[1]
    const lateGap = ts[17] - ts[16]
    expect(lateGap).toBeGreaterThan(earlyGap)
  })

  test('getTieBreakFrame returns deterministic frames across timeline', () => {
    const plan = buildTieBreakPlan(makeTieCandidates([1, 2, 3]), {
      id: 'tb-frame',
      steps: 10,
      durationMs: 2000,
      rng: () => 0.3,
    })!

    const start = getTieBreakFrame(plan, 0)
    expect(start).toEqual({ index: 0, key: plan.sequence[0], progress: 0, done: false })

    const beforeStart = getTieBreakFrame(plan, -50)
    expect(beforeStart).toEqual(start)

    const mid = getTieBreakFrame(plan, 1000)
    expect(mid.done).toBe(false)
    expect(mid.key).toBe(plan.sequence[mid.index])
    expect(mid.progress).toBeCloseTo(0.5, 6)
    expect(getTieBreakFrame(plan, 1000)).toEqual(mid)

    const end = getTieBreakFrame(plan, 2000)
    expect(end).toEqual({ index: 9, key: plan.winner_key, progress: 1, done: true })

    const after = getTieBreakFrame(plan, 5000)
    expect(after).toEqual(end)
  })

  test('areSameTieCandidates compares candidate sets independent of order', () => {
    expect(areSameTieCandidates(['movie:1', 'movie:2'], ['movie:2', 'movie:1'])).toBe(true)
    expect(areSameTieCandidates(['movie:1', 'movie:1', 'movie:2'], ['movie:2', 'movie:1'])).toBe(true)
    expect(areSameTieCandidates(['movie:1', 'movie:2'], ['movie:1', 'movie:3'])).toBe(false)
    expect(areSameTieCandidates(['movie:1'], ['movie:1', 'movie:2'])).toBe(false)
  })
})

describe('quick spin plan helpers', () => {
  test('buildQuickSpinPlan returns null for empty pool', () => {
    expect(buildQuickSpinPlan([])).toBeNull()
  })

  test('buildQuickSpinPlan handles single-item pool cleanly', () => {
    const only = makeItem(42)
    const plan = buildQuickSpinPlan([only], { id: 'qs-one', rng: () => 0.4 })
    expect(plan).not.toBeNull()
    expect(plan!.spin.id).toBe('qs-one')
    expect(plan!.spin.reel_keys).toEqual(['movie:42'])
    expect(plan!.spin.winner_index).toBe(0)
    expect(plan!.spin.overshoot_x).toBe(0)
    expect(plan!.deck).toEqual([only])
    expect(plan!.winner).toEqual(only)
  })

  test('buildQuickSpinPlan builds 36-card reel with no adjacent duplicates and compact deck', () => {
    const pool = [makeItem(1), makeItem(2), makeItem(3), makeItem(4)]
    let seed = 0.13
    const rng = () => {
      seed = (seed * 9301 + 49297) % 233280
      return seed / 233280
    }
    const plan = buildQuickSpinPlan(pool, { id: 'qs-multi', rng })
    expect(plan).not.toBeNull()
    expect(plan!.spin.reel_keys.length).toBe(REEL_LENGTH)
    expect(plan!.spin.winner_index).toBe(REEL_WINNER_INDEX)
    expect(plan!.spin.winner_key).toBe(plan!.spin.reel_keys[REEL_WINNER_INDEX])
    expect(mediaKey(plan!.winner)).toBe(plan!.spin.winner_key)
    for (let i = 1; i < plan!.spin.reel_keys.length; i++) {
      expect(plan!.spin.reel_keys[i]).not.toBe(plan!.spin.reel_keys[i - 1])
    }
    const deckKeys = new Set(plan!.deck.map((d) => mediaKey(d)))
    expect(deckKeys.size).toBe(plan!.deck.length)
    for (const key of plan!.spin.reel_keys) {
      expect(deckKeys.has(key)).toBe(true)
    }
  })

  test('resolveSpinReel maps keys into ordered MediaItems', () => {
    const items = [makeItem(1), makeItem(2)]
    const reel = resolveSpinReel({ reel_keys: ['movie:2', 'movie:1', 'movie:999', 'movie:2'] }, items)
    expect(reel.map((r) => r.tmdb_id)).toEqual([2, 1, 2])
  })

  test('getQuickSpinFrame evaluates deterministic timeline and snaps at end', () => {
    const plan = buildQuickSpinPlan([makeItem(1), makeItem(2), makeItem(3)], {
      id: 'qs-frame',
      rng: () => 0.6,
    })!

    const start = getQuickSpinFrame(plan.spin, 0)
    expect(start).toEqual({ offsetX: 0, activeIndex: 0, done: false })

    const early = getQuickSpinFrame(plan.spin, 400)
    const mid = getQuickSpinFrame(plan.spin, 1200)
    expect(early.done).toBe(false)
    expect(mid.done).toBe(false)
    expect(mid.offsetX).toBeGreaterThan(early.offsetX)
    expect(getQuickSpinFrame(plan.spin, 1200)).toEqual(mid)

    const end = getQuickSpinFrame(plan.spin, plan.spin.duration_ms)
    expect(end).toEqual({
      offsetX: plan.spin.winner_index * REEL_STEP,
      activeIndex: plan.spin.winner_index,
      done: true,
    })
  })
})

describe('movie night persistence helpers', () => {
  function makeSession(overrides: Partial<MovieNightSession>): MovieNightSession {
    return {
      id: 's1',
      profile_id: 'p1',
      created_by: 'u1',
      mode: 'runoff',
      status: 'finished',
      filters: { pool: 'watch_together', mediaType: 'both', maxRuntime: null, deckSize: 15 },
      deck: [],
      winner: makeItem(1),
      created_at: '2026-12-29T08:00:00Z',
      updated_at: '2026-12-29T08:00:00Z',
      ...overrides,
    }
  }

  const baseNow = Date.parse('2026-12-29T09:00:00Z')

  test('isRecentFinishedSession respects 12h TTL and winner requirement', () => {
    const fresh = makeSession({ updated_at: new Date(baseNow - 60_000).toISOString() })
    const exactBoundary = makeSession({
      updated_at: new Date(baseNow - FINISHED_MOVIE_NIGHT_TTL_MS).toISOString(),
    })
    const expired = makeSession({
      updated_at: new Date(baseNow - FINISHED_MOVIE_NIGHT_TTL_MS - 1).toISOString(),
    })
    const noWinner = makeSession({ winner: null })

    expect(isRecentFinishedSession(fresh, baseNow)).toBe(true)
    expect(isRecentFinishedSession(exactBoundary, baseNow)).toBe(true)
    expect(isRecentFinishedSession(expired, baseNow)).toBe(false)
    expect(isRecentFinishedSession(noWinner, baseNow)).toBe(false)
  })

  test('isLiveSpinInProgress detects active spin window', () => {
    const live = makeSession({
      mode: 'spin',
      spin: {
        id: 'sp1',
        reel_keys: ['movie:1'],
        winner_index: 0,
        winner_key: 'movie:1',
        pool_size: 1,
        overshoot_x: 0,
        duration_ms: 2500,
        ends_at: new Date(baseNow + 1500).toISOString(),
      },
    })
    const done = makeSession({
      mode: 'spin',
      spin: {
        ...live.spin!,
        ends_at: new Date(baseNow - 100).toISOString(),
      },
    })
    expect(isLiveSpinInProgress(live, baseNow)).toBe(true)
    expect(isLiveSpinInProgress(done, baseNow)).toBe(false)
  })

  test('pickBannerSessions returns newest active and newest recent finished', () => {
    const oldFinished = makeSession({
      id: 'fin-old',
      updated_at: '2026-12-29T07:00:00Z',
    })
    const newFinished = makeSession({
      id: 'fin-new',
      updated_at: '2026-12-29T08:30:00Z',
    })
    const active = makeSession({
      id: 'act-1',
      status: 'active',
      winner: null,
      updated_at: '2026-12-29T08:45:00Z',
    })
    const picked = pickBannerSessions([oldFinished, active, newFinished], baseNow)
    expect(picked.active?.id).toBe('act-1')
    expect(picked.recentFinished?.id).toBe('fin-new')
  })

  test('formatRelativeMovieNightTime formats minutes and hours', () => {
    expect(formatRelativeMovieNightTime(new Date(baseNow - 30_000).toISOString(), baseNow)).toBe('Just now')
    expect(formatRelativeMovieNightTime(new Date(baseNow - 5 * 60_000).toISOString(), baseNow)).toBe('5m ago')
    expect(formatRelativeMovieNightTime(new Date(baseNow - 3 * 3600_000).toISOString(), baseNow)).toBe('3h ago')
  })
})
