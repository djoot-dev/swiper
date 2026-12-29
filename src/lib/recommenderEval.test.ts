import { describe, expect, test } from 'bun:test'
import {
  computeAveragePrecision,
  computeNdcgAtK,
  computePrecisionAtK,
  computeRocAuc,
  evaluateTemporalReplay,
  runBenchmarkSuite,
} from './recommenderEval'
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
    vote_average: 7.0,
    vote_count: 1000,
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
  timestampIso: string
): SwipeRecord {
  return {
    id: `${userId}-${item.media_type}-${item.tmdb_id}`,
    profile_id: `profile-${userId}`,
    user_id: userId,
    media_type: item.media_type,
    tmdb_id: item.tmdb_id,
    action,
    media_snapshot: item,
    created_at: timestampIso,
    updated_at: timestampIso,
  }
}

describe('ranking metrics', () => {
  test('computeRocAuc handles perfect, inverse, tied, partial ties, and single-class inputs', () => {
    expect(
      computeRocAuc([
        { score: 5, label: 1 },
        { score: 4, label: 1 },
        { score: 2, label: 0 },
        { score: 1, label: 0 },
      ])
    ).toBe(1)

    expect(
      computeRocAuc([
        { score: 1, label: 1 },
        { score: 5, label: 0 },
      ])
    ).toBe(0)

    expect(
      computeRocAuc([
        { score: 3, label: 1 },
        { score: 3, label: 0 },
      ])
    ).toBe(0.5)

    // Positives: [3, 2], Negatives: [3, 1] -> pairs: (3,3)=0.5, (3,1)=1, (2,3)=0, (2,1)=1 => 2.5/4 = 0.625
    expect(
      computeRocAuc([
        { score: 3, label: 1 },
        { score: 2, label: 1 },
        { score: 3, label: 0 },
        { score: 1, label: 0 },
      ])
    ).toBeCloseTo(0.625, 6)

    expect(computeRocAuc([{ score: 5, label: 1 }])).toBeNull()
    expect(computeRocAuc([{ score: 5, label: 0 }])).toBeNull()
  })

  test('computeNdcgAtK handles graded relevance, ordering, truncation, and empty/zero cases', () => {
    expect(computeNdcgAtK([2, 1, 0, 0], 4)).toBeCloseTo(1, 6)

    const dcg = (Math.pow(2, 1) - 1) / Math.log2(2) + (Math.pow(2, 2) - 1) / Math.log2(3)
    const idcg = (Math.pow(2, 2) - 1) / Math.log2(2) + (Math.pow(2, 1) - 1) / Math.log2(3)
    expect(computeNdcgAtK([1, 2], 2)).toBeCloseTo(dcg / idcg, 6)

    // Truncates to k = 1: first item is 0, ideal top-1 is 2 -> 0
    expect(computeNdcgAtK([0, 2, 1], 1)).toBe(0)
    expect(computeNdcgAtK([0, 0, 0], 3)).toBeNull()
    expect(computeNdcgAtK([], 5)).toBeNull()
  })

  test('computePrecisionAtK and computeAveragePrecision compute exact values', () => {
    expect(computePrecisionAtK([1, 0, 1, 1, 0], 4)).toBeCloseTo(0.75, 6)
    expect(computePrecisionAtK([], 5)).toBeNull()

    // Positives at ranks 1, 3, 4 -> (1/1 + 2/3 + 3/4) / 3
    expect(computeAveragePrecision([1, 0, 1, 1, 0])).toBeCloseTo((1 + 2 / 3 + 3 / 4) / 3, 6)
    expect(computeAveragePrecision([0, 0, 0])).toBeNull()
  })
})

describe('evaluateTemporalReplay causality', () => {
  test('sorts shuffled swipes chronologically and ignores skips', () => {
    const base = Date.parse('2026-01-01T00:00:00.000Z')
    const day = 24 * 60 * 60 * 1000
    const ordered: SwipeRecord[] = []

    for (let i = 0; i < 8; i++) {
      const isLike = i % 2 === 0
      ordered.push(
        makeSwipe(
          'u1',
          makeItem({ tmdb_id: 100 + i, title: `Train ${i}`, genres: [isLike ? 'Sci-Fi' : 'Horror'] }),
          isLike ? 'like' : 'dislike',
          new Date(base + i * day).toISOString()
        )
      )
    }
    ordered.push(
      makeSwipe('u1', makeItem({ tmdb_id: 999, title: 'Skipped', genres: ['Drama'] }), 'skip', new Date(base + 9 * day).toISOString())
    )
    ordered.push(
      makeSwipe('u1', makeItem({ tmdb_id: 201, title: 'Test SciFi', genres: ['Sci-Fi'] }), 'like', new Date(base + 10 * day).toISOString()),
      makeSwipe('u1', makeItem({ tmdb_id: 202, title: 'Test Horror', genres: ['Horror'] }), 'dislike', new Date(base + 11 * day).toISOString())
    )

    const shuffled = [...ordered].reverse()
    const result = evaluateTemporalReplay({ swipes: shuffled, trainRatio: 0.8, k: 2 })

    expect(result.trainCount).toBe(8)
    expect(result.testCount).toBe(2)
    expect(result.personalized.rocAuc).toBe(1)
    expect(result.personalized.ndcgAtK).toBe(1)
  })

  test('shared replay excludes partner swipes timestamped after holdout cutoff', () => {
    const base = Date.parse('2026-06-01T00:00:00.000Z')
    const day = 24 * 60 * 60 * 1000

    const trainA = [
      makeSwipe('a', makeItem({ tmdb_id: 1, title: 'T1', genres: ['Drama'] }), 'like', new Date(base + 1 * day).toISOString()),
      makeSwipe('a', makeItem({ tmdb_id: 2, title: 'T2', genres: ['Drama'] }), 'dislike', new Date(base + 2 * day).toISOString()),
    ]
    // Equal-rating, equal-genre holdout items; testA starts at day 10
    const holdoutLike = makeItem({ tmdb_id: 10, title: 'Holdout A', genres: ['Drama'], vote_average: 7.0, popularity: 50 })
    const holdoutDislike = makeItem({ tmdb_id: 11, title: 'Holdout B', genres: ['Drama'], vote_average: 7.0, popularity: 50 })
    const testA = [
      makeSwipe('a', holdoutLike, 'like', new Date(base + 10 * day).toISOString()),
      makeSwipe('a', holdoutDislike, 'dislike', new Date(base + 11 * day).toISOString()),
    ]

    // Partner swipes strictly AFTER cutoff (day 10) should NOT leak into evaluation
    const futurePartnerSwipes = [
      makeSwipe('b', holdoutLike, 'like', new Date(base + 12 * day).toISOString()),
      makeSwipe('b', holdoutDislike, 'dislike', new Date(base + 12 * day).toISOString()),
    ]
    const withoutPartner = evaluateTemporalReplay({
      swipes: [...trainA, ...testA],
      targetUserId: 'a',
      trainRatio: 0.5,
      isShared: true,
    })
    const withFuturePartner = evaluateTemporalReplay({
      swipes: [...trainA, ...testA, ...futurePartnerSwipes],
      targetUserId: 'a',
      trainRatio: 0.5,
      isShared: true,
    })
    expect(withFuturePartner.personalized.rocAuc).toBe(withoutPartner.personalized.rocAuc)
    expect(withFuturePartner.personalized.ndcgAtK).toBe(withoutPartner.personalized.ndcgAtK)

    // Pre-cutoff partner swipes (day 5 <= day 10) SHOULD help separate identical holdout items
    const preCutoffPartnerSwipes = [
      makeSwipe('b', holdoutLike, 'watchlist', new Date(base + 5 * day).toISOString()),
      makeSwipe('b', holdoutDislike, 'dislike', new Date(base + 5 * day).toISOString()),
    ]
    const withPreCutoffPartner = evaluateTemporalReplay({
      swipes: [...trainA, ...testA, ...preCutoffPartnerSwipes],
      targetUserId: 'a',
      trainRatio: 0.5,
      isShared: true,
    })
    expect(withPreCutoffPartner.personalized.rocAuc).toBe(1)
  })

  test('is invariant to wall-clock time when all timestamps are shifted together', () => {
    const twoYearsMs = 2 * 365 * 24 * 60 * 60 * 1000
    const base = Date.parse('2026-06-01T00:00:00.000Z')
    const day = 24 * 60 * 60 * 1000
    const buildHistory = (anchorMs: number): SwipeRecord[] => {
      const items: SwipeRecord[] = []
      // Old phase (240–150 days before anchor): likes Action, dislikes Documentary
      for (let i = 0; i < 6; i++) {
        items.push(
          makeSwipe('u1', makeItem({ tmdb_id: 1 + i, title: `OldA${i}`, genres: ['Action'] }), 'like', new Date(anchorMs - (240 - i * 10) * day).toISOString()),
          makeSwipe('u1', makeItem({ tmdb_id: 10 + i, title: `OldD${i}`, genres: ['Documentary'] }), 'dislike', new Date(anchorMs - (235 - i * 10) * day).toISOString())
        )
      }
      // Recent phase (20–0 days before anchor): likes Documentary, dislikes Action
      for (let i = 0; i < 6; i++) {
        items.push(
          makeSwipe('u1', makeItem({ tmdb_id: 20 + i, title: `NewD${i}`, genres: ['Documentary'] }), 'like', new Date(anchorMs - (20 - i * 2) * day).toISOString()),
          makeSwipe('u1', makeItem({ tmdb_id: 30 + i, title: `NewA${i}`, genres: ['Action'] }), 'dislike', new Date(anchorMs - (19 - i * 2) * day).toISOString())
        )
      }
      return items
    }

    const recentEval = evaluateTemporalReplay({ swipes: buildHistory(base), trainRatio: 0.75, k: 4 })
    const oldEval = evaluateTemporalReplay({ swipes: buildHistory(base - twoYearsMs), trainRatio: 0.75, k: 4 })
    expect(oldEval.personalized).toEqual(recentEval.personalized)
    expect(oldEval.baseline).toEqual(recentEval.baseline)
  })
})

describe('synthetic benchmark suite', () => {
  test('is deterministic across runs and beats unpersonalized baseline across all scenarios', () => {
    const run1 = runBenchmarkSuite()
    const run2 = runBenchmarkSuite()
    expect(run1).toEqual(run2)

    expect(run1.scenarios.length).toBe(5)
    expect(run1.summary.personalized.rocAuc).not.toBeNull()
    expect(run1.summary.personalized.ndcgAtK).not.toBeNull()
    expect(run1.summary.delta.rocAuc).not.toBeNull()

    expect(run1.summary.personalized.rocAuc!).toBeGreaterThanOrEqual(0.78)
    expect(run1.summary.personalized.ndcgAtK!).toBeGreaterThanOrEqual(0.8)
    expect(run1.summary.delta.rocAuc!).toBeGreaterThan(0.15)

    for (const s of run1.scenarios) {
      expect(s.result.delta.rocAuc).not.toBeNull()
      expect(s.result.delta.rocAuc!).toBeGreaterThan(0)
    }
  })
})
