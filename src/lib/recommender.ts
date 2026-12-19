import type {
  MediaFilter,
  MediaItem,
  ScoredMediaItem,
  SwipeAction,
  TasteWeights,
} from '../types'

const ACTION_WEIGHT: Record<SwipeAction, number> = {
  like: 1.5,
  watchlist: 1.0,
  dislike: -1.5,
  skip: 0,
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

export function normalizeWeights(raw: Partial<TasteWeights> & { profile_id: string; user_id: string }): TasteWeights {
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

  for (const g of media.genres) {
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

function blendMemberWeights(allWeights: TasteWeights[]) {
  const genres: Record<string, number> = {}
  const keywords: Record<string, number> = {}
  const decades: Record<string, number> = {}
  const people: Record<string, number> = {}
  const languages: Record<string, number> = {}

  if (allWeights.length === 0) {
    return { genres, keywords, decades, people, languages }
  }

  type Field = 'genres' | 'keywords' | 'decades' | 'people' | 'languages'
  const keysFrom = (field: Field) => {
    const set = new Set<string>()
    for (const w of allWeights) {
      Object.keys(w[field] ?? {}).forEach((k) => set.add(k))
    }
    return [...set]
  }

  // Consensus-biased blend: average score, slightly boosted when multiple members share positive affinity
  const blendField = (field: Field, target: Record<string, number>) => {
    for (const k of keysFrom(field)) {
      const vals = allWeights.map((w) => (w[field] ?? {})[k] ?? 0)
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length
      const positiveCount = vals.filter((v) => v > 0).length
      const negativeCount = vals.filter((v) => v < 0).length
      const bonus = positiveCount >= 2 ? 0.5 : 0
      const veto = negativeCount >= 1 && avg < 0.8 ? -0.4 : 0
      target[k] = avg + bonus + veto
    }
  }

  blendField('genres', genres)
  blendField('keywords', keywords)
  blendField('decades', decades)
  blendField('people', people)
  blendField('languages', languages)

  return { genres, keywords, decades, people, languages }
}

export function buildRankedDeck(params: {
  catalog: MediaItem[]
  filter: MediaFilter
  mySwipedKeys: Set<string>
  partnerPositiveKeys: Map<string, number>
  memberWeights: TasteWeights[]
  isShared: boolean
}) {
  const {
    catalog,
    filter,
    mySwipedKeys,
    partnerPositiveKeys,
    memberWeights,
    isShared,
  } = params

  const blended = blendMemberWeights(memberWeights)
  const hasSignals =
    Object.values(blended.genres).some((v) => v !== 0) ||
    Object.values(blended.keywords).some((v) => v !== 0) ||
    Object.values(blended.people).some((v) => v !== 0)

  const candidates = catalog.filter((item) => {
    if (filter !== 'both' && item.media_type !== filter) return false
    const key = `${item.media_type}:${item.tmdb_id}`
    return !mySwipedKeys.has(key)
  })

  const scored = candidates.map((item) => {
    const key = `${item.media_type}:${item.tmdb_id}`
    const partnerLikes = partnerPositiveKeys.get(key) ?? 0

    let score = item.vote_average * 0.45 + item.popularity * 0.02
    const matchedGenres: Array<{ g: string; val: number }> = []
    const matchedKeywords: Array<{ k: string; val: number }> = []
    const matchedPeople: Array<{ name: string; val: number; isDirector: boolean }> = []

    for (const g of item.genres) {
      const val = blended.genres[g] ?? 0
      score += val * 1.0
      if (val > 0.4) matchedGenres.push({ g, val })
    }

    for (const k of item.keywords) {
      const val = blended.keywords[k] ?? 0
      score += val * 0.75
      if (val > 0.4) matchedKeywords.push({ k, val })
    }

    for (const d of item.directors ?? []) {
      const val = blended.people[d] ?? 0
      score += val * 1.4
      if (val > 0.5) matchedPeople.push({ name: d, val, isDirector: true })
    }

    for (const c of item.cast ?? []) {
      const val = blended.people[c] ?? 0
      score += val * 0.55
      if (val > 0.4) matchedPeople.push({ name: c, val, isDirector: false })
    }

    if (item.original_language) {
      const langVal = blended.languages[item.original_language.toLowerCase()] ?? 0
      score += langVal * 0.35
    }

    const dec = getDecade(item.release_year)
    score += (blended.decades[dec] ?? 0) * 0.35

    // In shared profiles, strongly prioritize titles another member already liked/watchlisted
    if (isShared && partnerLikes > 0) {
      score += partnerLikes * 3.5
    }

    matchedGenres.sort((a, b) => b.val - a.val)
    matchedKeywords.sort((a, b) => b.val - a.val)
    matchedPeople.sort((a, b) => b.val - a.val)

    let reason = 'Critically acclaimed pick'
    if (isShared && partnerLikes > 0) {
      reason =
        partnerLikes > 1
          ? `${partnerLikes} members already liked this`
          : 'Someone in this space liked this'
    } else if (matchedPeople.length > 0) {
      const top = matchedPeople[0]
      reason = top.isDirector
        ? `From ${top.name}`
        : `Features ${top.name}`
    } else if (matchedKeywords.length > 0) {
      const vibes = matchedKeywords.slice(0, 2).map((x) => x.k)
      reason = `Vibe: ${vibes.join(' · ')}`
    } else if (hasSignals && matchedGenres.length > 0) {
      const names = matchedGenres.slice(0, 2).map((x) => x.g)
      reason = `Because you like ${names.join(' & ')}`
    } else if (item.vote_average >= 8.4) {
      reason = 'Top-rated crowd favorite'
    } else if (item.release_year >= 2023) {
      reason = 'Fresh standout release'
    }

    return {
      ...item,
      score,
      reason,
      matchPartnerCount: partnerLikes,
    }
  })

  if (!hasSignals && partnerPositiveKeys.size === 0) {
    return scored.sort(
      (a, b) => b.popularity + b.vote_average * 3 - (a.popularity + a.vote_average * 3)
    )
  }

  const byScore = [...scored].sort((a, b) => b.score - a.score)
  const byQuality = [...scored].sort(
    (a, b) => b.vote_average * 10 + b.popularity - (a.vote_average * 10 + a.popularity)
  )

  const result: ScoredMediaItem[] = []
  const used = new Set<string>()
  let sIdx = 0
  let eIdx = 0

  while (result.length < scored.length) {
    const pickExplore = (result.length + 1) % 3 === 0
    if (pickExplore) {
      while (eIdx < byQuality.length) {
        const candidate = byQuality[eIdx++]
        const key = `${candidate.media_type}:${candidate.tmdb_id}`
        if (!used.has(key)) {
          used.add(key)
          result.push({
            ...candidate,
            isExplore: true,
            reason:
              candidate.matchPartnerCount && candidate.matchPartnerCount > 0
                ? candidate.reason
                : 'Wildcard discovery pick',
          })
          break
        }
      }
    } else {
      while (sIdx < byScore.length) {
        const candidate = byScore[sIdx++]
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
