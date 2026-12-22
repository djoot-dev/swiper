import { describe, expect, test } from 'bun:test'
import {
  buildRunoffDeck,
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
