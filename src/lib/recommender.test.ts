import { describe, expect, test } from 'bun:test'
import {
  applySwipeToWeights,
  buildRankedDeck,
  emptyWeights,
  getDislikedGenres,
  getTasteSummary,
  getTopAffinityGenres,
  getTopSeedSwipes,
  hasActiveDiscoveryFilters,
  matchesDiscoveryFilters,
  normalizeDiscoveryFilters,
  rebuildWeightsFromSwipes,
  toApiDiscoverFilters,
} from './recommender'
import type { MediaItem, SwipeAction, SwipeRecord } from '../types'

function makeItem(overrides: Partial<MediaItem> & { tmdb_id: number; title: string }): MediaItem {
  return {
    media_type: 'movie',
    overview: 'A test movie',
    poster_path: '/poster.jpg',
    backdrop_path: null,
    genres: ['Drama'],
    keywords: [],
    cast: [],
    directors: [],
    writers: [],
    studios: [],
    release_year: 2022,
    runtime: 110,
    vote_average: 7.4,
    vote_count: 1200,
    popularity: 50,
    original_language: 'en',
    source: 'tmdb',
    ...overrides,
  }
}

function makeSwipe(
  userId: string,
  item: MediaItem,
  action: SwipeAction,
  updatedAt = new Date().toISOString()
): SwipeRecord {
  return {
    id: `${userId}-${item.media_type}-${item.tmdb_id}`,
    profile_id: `profile-${userId}`,
    user_id: userId,
    media_type: item.media_type,
    tmdb_id: item.tmdb_id,
    action,
    media_snapshot: item,
    created_at: updatedAt,
    updated_at: updatedAt,
  }
}

describe('recommender weights', () => {
  test('applySwipeToWeights increments genres, keywords, directors, cast, language, decade', () => {
    const item = makeItem({
      tmdb_id: 1,
      title: 'Arrival',
      genres: ['Sci-Fi', 'Drama'],
      keywords: ['alien', 'linguistics'],
      directors: ['Denis Villeneuve'],
      cast: ['Amy Adams'],
      original_language: 'en',
      release_year: 2016,
    })
    const w = applySwipeToWeights(emptyWeights('p1', 'u1'), item, 'like')
    expect(w.genres['Sci-Fi']).toBe(1.5)
    expect(w.keywords['alien']).toBe(1.13)
    expect(w.people['Denis Villeneuve']).toBe(2.1)
    expect(w.people['Amy Adams']).toBe(0.83)
    expect(w.decades['2010s']).toBe(0.52)
  })

  test('applySwipeToWeights ignores skip actions', () => {
    const base = emptyWeights('p1', 'u1')
    const item = makeItem({ tmdb_id: 2, title: 'Skipped' })
    expect(applySwipeToWeights(base, item, 'skip')).toBe(base)
  })

  test('rebuildWeightsFromSwipes matches sequential application', () => {
    const a = makeItem({ tmdb_id: 1, title: 'A', genres: ['Sci-Fi'] })
    const b = makeItem({ tmdb_id: 2, title: 'B', genres: ['Horror'] })
    const rebuilt = rebuildWeightsFromSwipes('p1', 'u1', [
      { action: 'like', media_snapshot: a },
      { action: 'dislike', media_snapshot: b },
    ])
    expect(rebuilt.genres['Sci-Fi']).toBe(1.5)
    expect(rebuilt.genres['Horror']).toBe(-1.5)
  })
})

describe('affinity & taste summary', () => {
  const sciFiLikes = Array.from({ length: 6 }, (_, i) =>
    makeSwipe(
      'u1',
      makeItem({
        tmdb_id: 100 + i,
        title: `SciFi ${i}`,
        genres: ['Sci-Fi'],
        studios: ['A24'],
        directors: ['Denis Villeneuve'],
        keywords: ['time travel'],
      }),
      'like'
    )
  )
  const horrorDislikes = Array.from({ length: 6 }, (_, i) =>
    makeSwipe(
      'u1',
      makeItem({
        tmdb_id: 200 + i,
        title: `Horror ${i}`,
        genres: ['Horror'],
      }),
      'dislike'
    )
  )

  test('getTopAffinityGenres surfaces liked genres', () => {
    const top = getTopAffinityGenres([...sciFiLikes, ...horrorDislikes], 3)
    expect(top).toContain('Sci-Fi')
    expect(top).not.toContain('Horror')
  })

  test('getDislikedGenres surfaces strongly disliked genres unless protected', () => {
    const all = [...sciFiLikes, ...horrorDislikes]
    expect(getDislikedGenres(all, [], 3)).toContain('Horror')
    expect(getDislikedGenres(all, ['Horror'], 3)).not.toContain('Horror')
  })

  test('getTasteSummary exposes studios, people, keywords, and genres', () => {
    const summary = getTasteSummary([...sciFiLikes, ...horrorDislikes])
    expect(summary.genres[0]?.label).toBe('Sci-Fi')
    expect(summary.studios[0]?.label).toBe('A24')
    expect(summary.people[0]?.label).toBe('Denis Villeneuve')
    expect(summary.keywords[0]?.label).toBe('time travel')
  })
})

describe('getTopSeedSwipes', () => {
  test('prioritizes mutual positive seeds in shared spaces and balances members', () => {
    const mutual = makeItem({ tmdb_id: 1, title: 'Dune', genres: ['Sci-Fi'] })
    const u1Only = makeItem({ tmdb_id: 2, title: 'Blade Runner', genres: ['Sci-Fi'] })
    const u2Only = makeItem({ tmdb_id: 3, title: 'Amelie', genres: ['Romance'] })
    const swipes = [
      makeSwipe('u1', mutual, 'like'),
      makeSwipe('u1', u1Only, 'like'),
      makeSwipe('u2', mutual, 'like'),
      makeSwipe('u2', u2Only, 'like'),
    ]
    const seeds = getTopSeedSwipes(swipes, 'movie', 3)
    expect(seeds[0]?.id).toBe(1)
    expect(seeds.map((s) => s.id)).toContain(2)
    expect(seeds.map((s) => s.id)).toContain(3)
  })
})

describe('discovery filters', () => {
  test('matchesDiscoveryFilters supports multi-select eras, runtimes, and languages', () => {
    const recentShortEn = makeItem({
      tmdb_id: 1,
      title: 'Quick Hit',
      release_year: 2023,
      runtime: 95,
      original_language: 'en',
    })
    const mid2010sJa = makeItem({
      tmdb_id: 2,
      title: 'Modern Classic',
      release_year: 2015,
      runtime: 118,
      original_language: 'ja',
    })
    const classicLongKo = makeItem({
      tmdb_id: 3,
      title: 'Old Epic',
      release_year: 1995,
      runtime: 160,
      original_language: 'ko',
    })

    // Multi-select eras
    expect(matchesDiscoveryFilters(recentShortEn, { eras: ['2020s', 'classics'] })).toBe(true)
    expect(matchesDiscoveryFilters(classicLongKo, { eras: ['2020s', 'classics'] })).toBe(true)
    expect(matchesDiscoveryFilters(mid2010sJa, { eras: ['2020s', 'classics'] })).toBe(false)

    // Single-select max runtime
    expect(matchesDiscoveryFilters(recentShortEn, { maxRuntime: 100 })).toBe(true)
    expect(matchesDiscoveryFilters(mid2010sJa, { maxRuntime: 100 })).toBe(false)
    expect(matchesDiscoveryFilters(mid2010sJa, { maxRuntime: 125 })).toBe(true)
    expect(matchesDiscoveryFilters(classicLongKo, { maxRuntime: 150 })).toBe(false)

    // Multi-select languages
    expect(matchesDiscoveryFilters(mid2010sJa, { languages: ['ja', 'ko'] })).toBe(true)
    expect(matchesDiscoveryFilters(classicLongKo, { languages: ['ja', 'ko'] })).toBe(true)
    expect(matchesDiscoveryFilters(recentShortEn, { languages: ['ja', 'ko'] })).toBe(false)
    expect(matchesDiscoveryFilters(mid2010sJa, { languages: ['non-en'] })).toBe(true)
    expect(matchesDiscoveryFilters(recentShortEn, { languages: ['non-en'] })).toBe(false)

    // Legacy migration
    expect(normalizeDiscoveryFilters({ era: '2010s+', maxRuntime: 125, language: 'ko' })).toEqual({
      eras: ['2020s', '2010s'],
      maxRuntime: 125,
      languages: ['ko'],
      watchProviders: [],
    })
    expect(normalizeDiscoveryFilters({ runtimes: ['short', 'medium'] }).maxRuntime).toBe(125)
    expect(normalizeDiscoveryFilters({ runtimes: ['short', 'epic'] }).maxRuntime).toBeNull()
    expect(matchesDiscoveryFilters(recentShortEn, { era: '2020s', maxRuntime: 100, language: 'en' })).toBe(true)
    expect(matchesDiscoveryFilters(classicLongKo, { era: '2020s' })).toBe(false)

    // Active check
    expect(hasActiveDiscoveryFilters({ eras: [], maxRuntime: null, languages: [], watchProviders: [] })).toBe(false)
    expect(hasActiveDiscoveryFilters({ era: 'any', maxRuntime: null, language: 'any', watchProviders: [] })).toBe(false)
    expect(hasActiveDiscoveryFilters({ eras: ['2020s'] })).toBe(true)
    expect(hasActiveDiscoveryFilters({ maxRuntime: 125 })).toBe(true)
    expect(hasActiveDiscoveryFilters({ languages: ['fr'] })).toBe(true)

    // API envelope conversion
    expect(toApiDiscoverFilters({ eras: ['2000s', '2010s'], maxRuntime: 125, languages: ['ko', 'ja'] })).toEqual({
      minYear: 2000,
      maxYear: 2019,
      maxRuntime: 125,
      languages: ['ko', 'ja'],
    })
    expect(toApiDiscoverFilters({ eras: ['classics', '2020s'], maxRuntime: null, languages: ['en', 'non-en'] })).toBeUndefined()
  })
})

describe('buildRankedDeck', () => {
  test('excludes swiped keys and boosts partner picks in shared spaces', () => {
    const partnerPick = makeItem({ tmdb_id: 10, title: 'Partner Pick', genres: ['Drama'], vote_average: 7.0 })
    const soloPick = makeItem({ tmdb_id: 11, title: 'Solo Pick', genres: ['Drama'], vote_average: 7.2 })
    const alreadySwiped = makeItem({ tmdb_id: 12, title: 'Seen', genres: ['Drama'] })

    const deck = buildRankedDeck({
      catalog: [partnerPick, soloPick, alreadySwiped],
      filter: 'movie',
      mySwipedKeys: new Set(['movie:12']),
      partnerPositiveKeys: new Map([['movie:10', 1]]),
      memberWeights: [],
      isShared: true,
      includeExplore: false,
    })

    expect(deck.map((i) => i.tmdb_id)).toEqual([10, 11])
    expect(deck[0]?.reason).toBe('Partner liked this')
  })

  test('injects explore/wildcard picks every 3rd slot when includeExplore is true', () => {
    const catalog = Array.from({ length: 6 }, (_, i) =>
      makeItem({
        tmdb_id: 50 + i,
        title: `Title ${i}`,
        genres: ['Sci-Fi'],
        vote_average: 6.5 + i * 0.4,
      })
    )
    const swipes = [makeSwipe('u1', makeItem({ tmdb_id: 99, title: 'Seed', genres: ['Sci-Fi'] }), 'like')]
    const deck = buildRankedDeck({
      catalog,
      filter: 'both',
      mySwipedKeys: new Set(),
      partnerPositiveKeys: new Map(),
      memberWeights: [],
      isShared: false,
      allSwipes: swipes,
      includeExplore: true,
    })
    expect(deck.some((i) => i.isExplore)).toBe(true)
  })

  test('boosted genres match TMDB aliases (Science Fiction, Sci-Fi & Fantasy, Action & Adventure, Rom-Com) and float to top', () => {
    const sciFiMovieRaw = makeItem({
      tmdb_id: 201,
      title: 'Interstellar',
      genres: ['Science Fiction', 'Drama'],
      vote_average: 7.2,
    })
    const sciFiTvCompound = makeItem({
      tmdb_id: 202,
      media_type: 'tv',
      title: 'Dark',
      genres: ['Sci-Fi & Fantasy', 'Mystery'],
      vote_average: 7.2,
    })
    const dramaOnly = makeItem({
      tmdb_id: 203,
      title: 'Popular Drama',
      genres: ['Drama'],
      vote_average: 8.6,
      popularity: 120,
    })
    const actionTv = makeItem({
      tmdb_id: 204,
      media_type: 'tv',
      title: 'Andor',
      genres: ['Action & Adventure', 'Drama'],
      vote_average: 7.5,
    })

    const sciFiDeck = buildRankedDeck({
      catalog: [dramaOnly, sciFiMovieRaw, sciFiTvCompound],
      filter: 'both',
      mySwipedKeys: new Set(),
      partnerPositiveKeys: new Map(),
      memberWeights: [],
      isShared: false,
      boostedGenres: ['Sci-Fi'],
      includeExplore: true,
    })

    expect(sciFiDeck.slice(0, 2).map((i) => i.tmdb_id).sort()).toEqual([201, 202])
    expect(sciFiDeck[0]?.reason).toBe('Boosted: Sci-Fi')
    expect(sciFiDeck[1]?.reason).toBe('Boosted: Sci-Fi')

    const actionDeck = buildRankedDeck({
      catalog: [dramaOnly, actionTv],
      filter: 'both',
      mySwipedKeys: new Set(),
      partnerPositiveKeys: new Map(),
      memberWeights: [],
      isShared: false,
      boostedGenres: ['Action'],
      includeExplore: false,
    })
    expect(actionDeck[0]?.tmdb_id).toBe(204)
    expect(actionDeck[0]?.reason).toBe('Boosted: Action')
  })

  test('getDislikedGenres protects genre aliases when boosted', () => {
    const likes = Array.from({ length: 6 }, (_, i) =>
      makeSwipe(
        'u1',
        makeItem({ tmdb_id: 250 + i, title: `Drama ${i}`, genres: ['Drama'] }),
        'like'
      )
    )
    const dislikes = Array.from({ length: 6 }, (_, i) =>
      makeSwipe(
        'u1',
        makeItem({ tmdb_id: 300 + i, title: `SF ${i}`, genres: ['Science Fiction'] }),
        'dislike'
      )
    )
    const swipes = [...likes, ...dislikes]
    expect(getDislikedGenres(swipes, [], 3)).toContain('Science Fiction')
    expect(getDislikedGenres(swipes, ['Sci-Fi'], 3)).not.toContain('Science Fiction')
  })
})
