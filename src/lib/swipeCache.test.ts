import { describe, expect, test } from 'bun:test'
import type { MediaItem, SwipeRecord } from '../types'
import { getMaxUpdatedAt, mergeSwipeRecords } from './swipeCache'

function makeItem(tmdbId: number, mediaType: 'movie' | 'tv' = 'movie'): MediaItem {
  return {
    tmdb_id: tmdbId,
    media_type: mediaType,
    title: `Title ${tmdbId}`,
    overview: '',
    poster_path: null,
    backdrop_path: null,
    genres: ['Drama'],
    keywords: [],
    cast: [],
    directors: [],
    release_year: 2024,
    runtime: 120,
    vote_average: 7.5,
    popularity: 50,
    original_language: 'en',
    source: 'tmdb',
  }
}

function makeSwipe(overrides: Partial<SwipeRecord> & { id: string; tmdb_id: number }): SwipeRecord {
  const mediaType = overrides.media_type ?? 'movie'
  return {
    profile_id: 'p1',
    user_id: 'u1',
    media_type: mediaType,
    action: 'like',
    media_snapshot: makeItem(overrides.tmdb_id, mediaType),
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('swipeCache helpers', () => {
  test('getMaxUpdatedAt returns newest ISO timestamp or null when empty', () => {
    expect(getMaxUpdatedAt([])).toBeNull()
    const swipes = [
      makeSwipe({ id: '1', tmdb_id: 1, updated_at: '2026-12-01T10:00:00.000Z' }),
      makeSwipe({ id: '2', tmdb_id: 2, updated_at: '2026-12-10T12:30:00.000Z' }),
      makeSwipe({ id: '3', tmdb_id: 3, updated_at: '2026-12-05T08:00:00.000Z' }),
    ]
    expect(getMaxUpdatedAt(swipes)).toBe('2026-12-10T12:30:00.000Z')
  })

  test('mergeSwipeRecords updates existing rows by id and sorts newest first', () => {
    const existing = [
      makeSwipe({ id: 'a', tmdb_id: 10, action: 'watchlist', updated_at: '2026-12-01T00:00:00.000Z' }),
      makeSwipe({ id: 'b', tmdb_id: 20, action: 'like', updated_at: '2026-12-02T00:00:00.000Z' }),
    ]
    const incoming = [
      makeSwipe({ id: 'a', tmdb_id: 10, action: 'like', updated_at: '2026-12-05T00:00:00.000Z' }),
      makeSwipe({ id: 'c', tmdb_id: 30, action: 'dislike', updated_at: '2026-12-03T00:00:00.000Z' }),
    ]

    const merged = mergeSwipeRecords(existing, incoming)
    expect(merged.map((s) => s.id)).toEqual(['a', 'c', 'b'])
    expect(merged[0].action).toBe('like')
  })

  test('mergeSwipeRecords deduplicates by user_id:media_type:tmdb_id keeping newest', () => {
    const existing = [
      makeSwipe({ id: 'old-id', user_id: 'u1', tmdb_id: 42, action: 'skip', updated_at: '2026-12-01T00:00:00.000Z' }),
      makeSwipe({ id: 'other-user', user_id: 'u2', tmdb_id: 42, action: 'like', updated_at: '2026-12-01T00:00:00.000Z' }),
    ]
    const incoming = [
      makeSwipe({ id: 'new-id', user_id: 'u1', tmdb_id: 42, action: 'like', updated_at: '2026-12-04T00:00:00.000Z' }),
      makeSwipe({ id: 'tv-42', user_id: 'u1', media_type: 'tv', tmdb_id: 42, action: 'watchlist', updated_at: '2026-12-02T00:00:00.000Z' }),
    ]

    const merged = mergeSwipeRecords(existing, incoming)
    expect(merged).toHaveLength(3)
    expect(merged.map((s) => s.id)).toEqual(['new-id', 'tv-42', 'other-user'])
    expect(merged[0].action).toBe('like')
  })
})
