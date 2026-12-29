import { describe, expect, test } from 'bun:test'
import {
  applySwipeToWeights,
  buildRankedDeck,
  diversifyRankedList,
  emptyWeights,
  getDislikedGenres,
  getEffectiveRating,
  getFranchiseKey,
  getTasteSummary,
  getTopAffinityGenres,
  getTopAffinityTraits,
  getTopSeedSwipes,
  hasActiveDiscoveryFilters,
  matchesDiscoveryFilters,
  matchesGenreAlias,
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

  test('getDislikedGenres canonicalizes Science Fiction and protects genre aliases when boosted', () => {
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
    expect(getDislikedGenres(swipes, [], 3)).toContain('Sci-Fi')
    expect(getDislikedGenres(swipes, ['Sci-Fi'], 3)).not.toContain('Sci-Fi')
    expect(getDislikedGenres(swipes, ['Science Fiction'], 3)).not.toContain('Sci-Fi')
  })

  test('penalizes partner dislikes, optionally excludes them, and prioritizes watchlist over like', () => {
    const watchlistPick = makeItem({ tmdb_id: 401, title: 'Watch Together', genres: ['Drama'], vote_average: 7.2 })
    const likedPick = makeItem({ tmdb_id: 402, title: 'Partner Liked', genres: ['Drama'], vote_average: 7.2 })
    const neutralPick = makeItem({ tmdb_id: 403, title: 'Neutral', genres: ['Drama'], vote_average: 7.2 })
    const partnerDisliked = makeItem({ tmdb_id: 404, title: 'Partner Nope', genres: ['Drama'], vote_average: 7.5 })
    const mixedPartner = makeItem({ tmdb_id: 405, title: 'Split Opinion', genres: ['Drama'], vote_average: 7.5 })

    const discoverDeck = buildRankedDeck({
      catalog: [partnerDisliked, likedPick, neutralPick, watchlistPick, mixedPartner],
      filter: 'movie',
      mySwipedKeys: new Set(),
      partnerPositiveKeys: new Map([
        ['movie:401', 1],
        ['movie:402', 1],
        ['movie:405', 1],
      ]),
      partnerWatchlistKeys: new Map([['movie:401', 1]]),
      partnerDislikedKeys: new Map([
        ['movie:404', 1],
        ['movie:405', 1],
      ]),
      memberWeights: [],
      isShared: true,
      includeExplore: true,
    })

    expect(discoverDeck[0]?.tmdb_id).toBe(401)
    expect(discoverDeck[0]?.reason).toBe('Partner wants to watch')
    expect(discoverDeck[1]?.tmdb_id).toBe(402)
    expect(discoverDeck[1]?.reason).toBe('Partner liked this')
    expect(discoverDeck[discoverDeck.length - 1]?.tmdb_id).toBe(404)
    const mixed = discoverDeck.find((i) => i.tmdb_id === 405)
    expect(mixed?.matchPartnerCount).toBe(0)
    expect(mixed?.reason).not.toBe('Partner liked this')
    const disliked = discoverDeck.find((i) => i.tmdb_id === 404)
    expect(disliked?.isExplore).toBeFalsy()

    const forYouDeck = buildRankedDeck({
      catalog: [partnerDisliked, likedPick, neutralPick, mixedPartner],
      filter: 'movie',
      mySwipedKeys: new Set(),
      partnerPositiveKeys: new Map([
        ['movie:402', 1],
        ['movie:405', 1],
      ]),
      partnerDislikedKeys: new Map([
        ['movie:404', 1],
        ['movie:405', 1],
      ]),
      excludePartnerDisliked: true,
      memberWeights: [],
      isShared: true,
      includeExplore: false,
    })

    expect(forYouDeck.some((i) => i.tmdb_id === 404)).toBe(false)
    expect(forYouDeck.some((i) => i.tmdb_id === 405)).toBe(true)
    expect(forYouDeck.find((i) => i.tmdb_id === 405)!.score).toBeLessThan(
      forYouDeck.find((i) => i.tmdb_id === 402)!.score
    )
  })

  test('bridges cross-media genre aliases during affinity scoring and matchesGenreAlias', () => {
    expect(matchesGenreAlias(['Sci-Fi & Fantasy', 'Mystery'], 'Sci-Fi')).toBe(true)
    expect(matchesGenreAlias(['Romance', 'Comedy'], 'Rom-Com')).toBe(true)
    expect(matchesGenreAlias(['Romance', 'Drama'], 'Rom-Com')).toBe(false)

    const sciFiMovieLikes = Array.from({ length: 6 }, (_, i) =>
      makeSwipe('u1', makeItem({ tmdb_id: 500 + i, title: `SF Movie ${i}`, genres: ['Sci-Fi'] }), 'like')
    )
    const actionMovieLikes = Array.from({ length: 6 }, (_, i) =>
      makeSwipe('u1', makeItem({ tmdb_id: 520 + i, title: `Action Movie ${i}`, genres: ['Action'] }), 'like')
    )
    const horrorDislikes = Array.from({ length: 6 }, (_, i) =>
      makeSwipe('u1', makeItem({ tmdb_id: 540 + i, title: `Horror ${i}`, genres: ['Horror'] }), 'dislike')
    )

    const sciFiTv = makeItem({ tmdb_id: 601, media_type: 'tv', title: 'Dark', genres: ['Sci-Fi & Fantasy'] })
    const actionTv = makeItem({ tmdb_id: 602, media_type: 'tv', title: 'Andor', genres: ['Action & Adventure'] })
    const horrorTv = makeItem({ tmdb_id: 603, media_type: 'tv', title: 'Spooky', genres: ['Horror'] })

    const likedDeck = buildRankedDeck({
      catalog: [horrorTv, sciFiTv, actionTv],
      filter: 'tv',
      mySwipedKeys: new Set(),
      partnerPositiveKeys: new Map(),
      memberWeights: [],
      isShared: false,
      allSwipes: [...sciFiMovieLikes, ...actionMovieLikes, ...horrorDislikes],
      includeExplore: false,
    })

    expect(likedDeck.map((i) => i.tmdb_id).slice(0, 2).sort()).toEqual([601, 602])
    expect(likedDeck[2]?.tmdb_id).toBe(603)

    const sciFiMovieDislikes = Array.from({ length: 6 }, (_, i) =>
      makeSwipe('u1', makeItem({ tmdb_id: 650 + i, title: `Bad SF ${i}`, genres: ['Sci-Fi'] }), 'dislike')
    )
    const comedyMovieLikes = Array.from({ length: 6 }, (_, i) =>
      makeSwipe('u1', makeItem({ tmdb_id: 670 + i, title: `Good Comedy ${i}`, genres: ['Comedy'] }), 'like')
    )
    const comedyTv = makeItem({ tmdb_id: 690, media_type: 'tv', title: 'Sitcom', genres: ['Comedy'] })
    const dislikedBridgeDeck = buildRankedDeck({
      catalog: [sciFiTv, comedyTv],
      filter: 'tv',
      mySwipedKeys: new Set(),
      partnerPositiveKeys: new Map(),
      memberWeights: [],
      isShared: false,
      allSwipes: [...sciFiMovieDislikes, ...comedyMovieLikes],
      includeExplore: false,
    })
    expect(dislikedBridgeDeck[0]?.tmdb_id).toBe(690)
    expect(dislikedBridgeDeck[1]?.tmdb_id).toBe(601)
  })

  test('applies Bayesian rating smoothing to cold-start and wildcard ranking', () => {
    const lowVoteOutlier = makeItem({
      tmdb_id: 701,
      title: 'Obscure 9.8',
      genres: ['Drama'],
      vote_average: 9.8,
      vote_count: 3,
      popularity: 15,
    })
    const acclaimedClassic = makeItem({
      tmdb_id: 702,
      title: 'Acclaimed Film',
      genres: ['Drama'],
      vote_average: 8.3,
      vote_count: 5000,
      popularity: 120,
    })
    const hypeFlop = makeItem({
      tmdb_id: 703,
      title: 'Overhyped Flop',
      genres: ['Drama'],
      vote_average: 5.0,
      vote_count: 1500,
      popularity: 3000,
    })

    expect(getEffectiveRating(lowVoteOutlier)).toBeCloseTo((9.8 * 3 + 6.4 * 400) / 403, 5)
    expect(getEffectiveRating(acclaimedClassic)).toBeGreaterThan(8.1)

    const coldDeck = buildRankedDeck({
      catalog: [hypeFlop, acclaimedClassic, lowVoteOutlier],
      filter: 'movie',
      mySwipedKeys: new Set(),
      partnerPositiveKeys: new Map(),
      memberWeights: [],
      isShared: false,
      includeExplore: false,
    })
    expect(coldDeck[0]?.tmdb_id).toBe(702)
    expect(coldDeck.findIndex((i) => i.tmdb_id === 703)).toBeGreaterThan(0)

    const swipes = [makeSwipe('u1', makeItem({ tmdb_id: 799, title: 'Seed', genres: ['Comedy'] }), 'like')]
    const wildcardDeck = buildRankedDeck({
      catalog: [
        makeItem({ tmdb_id: 710, title: 'C1', genres: ['Comedy'], vote_average: 7.4, vote_count: 2000, consensus_count: 2 }),
        makeItem({ tmdb_id: 711, title: 'C2', genres: ['Comedy'], vote_average: 7.3, vote_count: 2000, consensus_count: 2 }),
        lowVoteOutlier,
        acclaimedClassic,
      ],
      filter: 'movie',
      mySwipedKeys: new Set(),
      partnerPositiveKeys: new Map(),
      memberWeights: [],
      isShared: false,
      allSwipes: swipes,
      includeExplore: true,
    })
    expect(wildcardDeck[2]?.isExplore).toBe(true)
    expect(wildcardDeck[2]?.tmdb_id).toBe(702)
  })

  test('getTopAffinityTraits extracts repeated positive people, studios, and keywords only', () => {
    const swipes = [
      makeSwipe(
        'u1',
        makeItem({
          tmdb_id: 801,
          title: 'Fav 1',
          genres: ['Sci-Fi'],
          directors: ['Denis Villeneuve'],
          studios: ['A24'],
          keywords: ['time loop'],
        }),
        'like'
      ),
      makeSwipe(
        'u1',
        makeItem({
          tmdb_id: 802,
          title: 'Fav 2',
          genres: ['Sci-Fi'],
          directors: ['Denis Villeneuve'],
          studios: ['A24'],
          keywords: ['time loop'],
        }),
        'like'
      ),
      makeSwipe(
        'u1',
        makeItem({
          tmdb_id: 803,
          title: 'One Off',
          genres: ['Drama'],
          directors: ['One Hit Director'],
          studios: ['One Off Studio'],
          keywords: ['rare motif'],
        }),
        'like'
      ),
      makeSwipe(
        'u1',
        makeItem({
          tmdb_id: 804,
          title: 'Disliked 1',
          genres: ['Horror'],
          directors: ['Nope Director'],
          studios: ['Nope Studio'],
          keywords: ['jump scare'],
        }),
        'dislike'
      ),
      makeSwipe(
        'u1',
        makeItem({
          tmdb_id: 805,
          title: 'Disliked 2',
          genres: ['Horror'],
          directors: ['Nope Director'],
          studios: ['Nope Studio'],
          keywords: ['jump scare'],
        }),
        'dislike'
      ),
    ]

    const traits = getTopAffinityTraits(swipes)
    expect(traits.people).toEqual(['Denis Villeneuve'])
    expect(traits.studios).toEqual(['A24'])
    expect(traits.keywords).toEqual(['time loop'])
  })

  test('applies retrieval_hint before enrichment without double-counting after enrichment', () => {
    const swipes = [
      ...Array.from({ length: 4 }, (_, i) =>
        makeSwipe(
          'u1',
          makeItem({
            tmdb_id: 900 + i,
            title: `Liked ${i}`,
            genres: ['Drama'],
            directors: ['Celine Song'],
            studios: ['A24'],
            keywords: ['slow burn'],
          }),
          'like'
        )
      ),
      ...Array.from({ length: 4 }, (_, i) =>
        makeSwipe(
          'u1',
          makeItem({
            tmdb_id: 920 + i,
            title: `Disliked ${i}`,
            genres: ['Action'],
          }),
          'dislike'
        )
      ),
    ]

    const unenrichedNoHint = makeItem({
      tmdb_id: 950,
      title: 'Plain Drama',
      genres: ['Drama'],
      vote_average: 7.4,
    })
    const unenrichedWithHint = makeItem({
      tmdb_id: 951,
      title: 'Hinted Film',
      genres: ['Drama'],
      vote_average: 7.4,
      retrieval_hint: { kind: 'person', label: 'Celine Song' },
    })
    const enrichedWithSameHint = makeItem({
      tmdb_id: 952,
      title: 'Enriched Film',
      genres: ['Drama'],
      vote_average: 7.4,
      cast: ['Celine Song'],
      enriched: true,
      retrieval_hint: { kind: 'person', label: 'Celine Song' },
    })
    const enrichedWithoutHint = makeItem({
      tmdb_id: 953,
      title: 'Enriched No Hint',
      genres: ['Drama'],
      vote_average: 7.4,
      cast: ['Celine Song'],
      enriched: true,
    })

    const deck = buildRankedDeck({
      catalog: [unenrichedNoHint, unenrichedWithHint, enrichedWithSameHint, enrichedWithoutHint],
      filter: 'movie',
      mySwipedKeys: new Set(),
      partnerPositiveKeys: new Map(),
      memberWeights: [],
      isShared: false,
      allSwipes: swipes,
      includeExplore: false,
      diversify: false,
    })

    const plain = deck.find((i) => i.tmdb_id === 950)!
    const hinted = deck.find((i) => i.tmdb_id === 951)!
    const enrichedDup = deck.find((i) => i.tmdb_id === 952)!
    const enrichedBase = deck.find((i) => i.tmdb_id === 953)!

    expect(hinted.score).toBeGreaterThan(plain.score)
    expect(hinted.reason).toBe('Features Celine Song')
    expect(enrichedDup.score).toBeCloseTo(enrichedBase.score, 5)
  })

  test('soft-caps stacked enriched traits and compensates unenriched strong genre matches', () => {
    const swipes = [
      ...Array.from({ length: 5 }, (_, i) =>
        makeSwipe(
          'u1',
          makeItem({
            tmdb_id: 1000 + i,
            title: `SciFi Hit ${i}`,
            genres: ['Sci-Fi'],
            directors: ['Dir A'],
            writers: ['Writer A'],
            cast: ['Star A', 'Star B'],
            studios: ['Studio A'],
            keywords: ['space', 'ai', 'future'],
          }),
          'like'
        )
      ),
      ...Array.from({ length: 5 }, (_, i) =>
        makeSwipe(
          'u1',
          makeItem({
            tmdb_id: 1020 + i,
            title: `Horror Miss ${i}`,
            genres: ['Horror'],
          }),
          'dislike'
        )
      ),
    ]

    const stackedEnriched = makeItem({
      tmdb_id: 1050,
      title: 'Stacked Enriched',
      genres: ['Sci-Fi'],
      directors: ['Dir A'],
      writers: ['Writer A'],
      cast: ['Star A', 'Star B'],
      studios: ['Studio A'],
      keywords: ['space', 'ai', 'future'],
      vote_average: 7.4,
      enriched: true,
    })
    const freshUnenriched = makeItem({
      tmdb_id: 1051,
      title: 'Fresh Unenriched',
      genres: ['Sci-Fi'],
      vote_average: 7.4,
    })
    const neutralDrama = makeItem({
      tmdb_id: 1052,
      title: 'Neutral Drama',
      genres: ['Drama'],
      vote_average: 7.4,
    })

    const deck = buildRankedDeck({
      catalog: [stackedEnriched, freshUnenriched, neutralDrama],
      filter: 'movie',
      mySwipedKeys: new Set(),
      partnerPositiveKeys: new Map(),
      memberWeights: [],
      isShared: false,
      allSwipes: swipes,
      includeExplore: false,
      diversify: false,
    })

    const enrichedItem = deck.find((i) => i.tmdb_id === 1050)!
    const unenrichedItem = deck.find((i) => i.tmdb_id === 1051)!
    const neutralItem = deck.find((i) => i.tmdb_id === 1052)!

    // Unenriched strong genre match gets compensation over neutral items
    expect(unenrichedItem.score).toBeGreaterThan(neutralItem.score)
    expect(unenrichedItem.match_percent ?? 0).toBeGreaterThanOrEqual(60)
    // Enriched item stays ahead but soft-capped well below linear sum explosion
    expect(enrichedItem.score).toBeGreaterThan(unenrichedItem.score)
    expect(enrichedItem.score - unenrichedItem.score).toBeLessThan(5.3)
  })

  test('getFranchiseKey extracts sequel stems and diversifyRankedList spreads sequels, directors, and media types', () => {
    expect(getFranchiseKey('Dune: Part Two')).toBe('dune')
    expect(getFranchiseKey('John Wick: Chapter 4')).toBe('john wick')
    expect(getFranchiseKey('Toy Story 3')).toBe('toy story')
    expect(getFranchiseKey('Rocky II')).toBe('rocky')
    expect(getFranchiseKey('Up')).toBe('')
    expect(getFranchiseKey('It')).toBe('')

    const dune1 = makeItem({ tmdb_id: 1101, title: 'Dune', directors: ['Denis Villeneuve'], vote_average: 8.1 })
    const dune2 = makeItem({ tmdb_id: 1102, title: 'Dune: Part Two', directors: ['Denis Villeneuve'], vote_average: 8.0 })
    const arrival = makeItem({ tmdb_id: 1103, title: 'Arrival', directors: ['Denis Villeneuve'], vote_average: 7.9 })
    const otherMovie = makeItem({ tmdb_id: 1104, title: 'Ex Machina', directors: ['Alex Garland'], vote_average: 7.9 })

    const sequelDeck = buildRankedDeck({
      catalog: [dune1, dune2, arrival, otherMovie],
      filter: 'movie',
      mySwipedKeys: new Set(),
      partnerPositiveKeys: new Map(),
      memberWeights: [],
      isShared: false,
      includeExplore: false,
    })
    expect(sequelDeck[0]?.tmdb_id).toBe(1101)
    expect(sequelDeck[1]?.tmdb_id).toBe(1104)

    // Media type balancing in filter: 'both'
    const movies = Array.from({ length: 4 }, (_, i) => ({
      ...makeItem({ tmdb_id: 1200 + i, media_type: 'movie', title: `Movie ${i}`, genres: [`Genre${i}`] }),
      score: 5.0 - i * 0.1,
      reason: 'Pick',
    }))
    const tvShow = {
      ...makeItem({ tmdb_id: 1210, media_type: 'tv', title: 'Great Show', genres: ['Mystery'] }),
      score: 4.5,
      reason: 'Pick',
    }
    const balanced = diversifyRankedList([...movies, tvShow], { balanceMediaTypes: true })
    expect(balanced.slice(0, 3).every((i) => i.media_type === 'movie')).toBe(true)
    expect(balanced[3]?.media_type).toBe('tv')

    // Strong score gap (e.g. Partner/Boosted picks) is NOT overridden
    const weakTv = { ...tvShow, score: 1.0 }
    const unforced = diversifyRankedList([...movies, weakTv], { balanceMediaTypes: true })
    expect(unforced.slice(0, 4).every((i) => i.media_type === 'movie')).toBe(true)
  })

  test('UCB wildcard favors under-explored high-rated genres while respecting disliked vetoes', () => {
    const comedyLikes = Array.from({ length: 8 }, (_, i) =>
      makeSwipe(
        'u1',
        makeItem({ tmdb_id: 1300 + i, title: `Comedy ${i}`, genres: ['Comedy'], release_year: 2022, original_language: 'en' }),
        'like'
      )
    )
    const comedyDislikes = Array.from({ length: 4 }, (_, i) =>
      makeSwipe(
        'u1',
        makeItem({ tmdb_id: 1320 + i, title: `Bad Comedy ${i}`, genres: ['Comedy'], release_year: 2022, original_language: 'en' }),
        'dislike'
      )
    )
    const horrorDislikes = Array.from({ length: 6 }, (_, i) =>
      makeSwipe(
        'u1',
        makeItem({ tmdb_id: 1340 + i, title: `Horror ${i}`, genres: ['Horror'], release_year: 2022, original_language: 'en' }),
        'dislike'
      )
    )

    const swipes = [...comedyLikes, ...comedyDislikes, ...horrorDislikes]
    const catalog = [
      makeItem({ tmdb_id: 1401, title: 'Com 1', genres: ['Comedy'], vote_average: 7.5, vote_count: 2000, consensus_count: 3, release_year: 2022 }),
      makeItem({ tmdb_id: 1402, title: 'Com 2', genres: ['Comedy'], vote_average: 7.4, vote_count: 2000, consensus_count: 3, release_year: 2022 }),
      makeItem({ tmdb_id: 1403, title: 'Com 3', genres: ['Comedy'], vote_average: 7.8, vote_count: 2000, release_year: 2022 }),
      makeItem({ tmdb_id: 1404, title: 'Mystery Gem', genres: ['Mystery'], vote_average: 7.6, vote_count: 2000, release_year: 1998, original_language: 'en' }),
      makeItem({ tmdb_id: 1405, title: 'Horror Acclaimed', genres: ['Horror'], vote_average: 8.9, vote_count: 5000, release_year: 1995, original_language: 'en' }),
    ]

    const deck = buildRankedDeck({
      catalog,
      filter: 'movie',
      mySwipedKeys: new Set(),
      partnerPositiveKeys: new Map(),
      memberWeights: [],
      isShared: false,
      allSwipes: swipes,
      includeExplore: true,
    })

    expect(deck[2]?.isExplore).toBe(true)
    expect(deck[2]?.tmdb_id).toBe(1404)
    expect(deck[2]?.reason).toBe('Wildcard · Explore Mystery')
    expect(deck.find((i) => i.tmdb_id === 1405)?.isExplore).toBeFalsy()
  })
})
