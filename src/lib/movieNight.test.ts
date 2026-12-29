import { describe, expect, test } from 'bun:test'
import {
  areSameTieCandidates,
  buildRunoffDeck,
  buildTieBreakPlan,
  getTieBreakFrame,
  getTieBreakStepTimestamps,
  getTopTieCandidates,
  getUnanimousMatches,
  rankMovieNightResults,
  type RunoffEntry,
} from './movieNight'
import type { MediaItem, MovieNightVote } from '../types'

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
