import { computed, ref, watch, type Ref } from 'vue'
import type {
  DiscoveryFilters,
  MediaFilter,
  MediaItem,
  Profile,
  ScoredMediaItem,
  SwipeRecord,
  TasteWeights,
} from '../types'
import { fetchMediaCatalog, fetchForYouCatalog, enrichMediaBatch } from '../lib/tmdb'
import {
  buildRankedDeck,
  getDislikedGenres,
  getEffectiveRating,
  getMemberSeedGroups,
  getTopAffinityGenres,
  getTopAffinityTraits,
  getTopSeedSwipes,
} from '../lib/recommender'

export const PINNED_STACK_SIZE = 3

export function mediaKey(item: Pick<MediaItem, 'media_type' | 'tmdb_id'>): string {
  return `${item.media_type}:${item.tmdb_id}`
}

export interface UseCatalogDecksOptions {
  activeProfile: Ref<Profile | null>
  activeProfileId: Ref<string>
  mediaFilter: Ref<MediaFilter>
  allSwipes: Ref<SwipeRecord[]>
  memberWeights: Ref<TasteWeights[]>
  boostedGenres: Ref<string[]>
  discoveryFilters: Ref<DiscoveryFilters>
  mySwipedKeys: Ref<Set<string>>
  partnerPositiveKeys: Ref<Map<string, number>>
  partnerWatchlistKeys: Ref<Map<string, number>>
  partnerDislikedKeys: Ref<Map<string, number>>
  isProfileLoading: Ref<boolean>
}

export function useCatalogDecks(options: UseCatalogDecksOptions) {
  const {
    activeProfile,
    activeProfileId,
    mediaFilter,
    allSwipes,
    memberWeights,
    boostedGenres,
    discoveryFilters,
    mySwipedKeys,
    partnerPositiveKeys,
    partnerWatchlistKeys,
    partnerDislikedKeys,
    isProfileLoading,
  } = options

  const catalog = ref<MediaItem[]>([])
  const catalogMode = ref<'tmdb' | 'mock'>('tmdb')
  const loadingDeck = ref(false)
  const loadingMore = ref(false)
  const deckInitialized = ref(false)
  const nextPage = ref(1)
  const hasMorePages = ref(true)
  const pinnedCardKeys = ref<string[]>([])

  const forYouCatalog = ref<MediaItem[]>([])
  const loadingForYou = ref(false)
  const forYouPage = ref(1)
  const hasMoreForYou = ref(true)
  const forYouLoadedForProfile = ref('')

  let deckLoadSeq = 0
  let forYouSeq = 0
  let inFlightMoreSeq: number | null = null
  const enrichingKeys = new Set<string>()

  const rankedDeck = computed(() =>
    buildRankedDeck({
      catalog: catalog.value,
      filter: mediaFilter.value,
      mySwipedKeys: mySwipedKeys.value,
      partnerPositiveKeys: partnerPositiveKeys.value,
      partnerWatchlistKeys: partnerWatchlistKeys.value,
      partnerDislikedKeys: partnerDislikedKeys.value,
      memberWeights: memberWeights.value,
      isShared: activeProfile.value?.type === 'shared',
      allSwipes: allSwipes.value,
      boostedGenres: boostedGenres.value,
      includeExplore: true,
      filters: discoveryFilters.value,
    })
  )

  function syncPinnedCards(list: ScoredMediaItem[], reset = false) {
    const available = new Set(list.map(mediaKey))
    const next = reset ? [] : pinnedCardKeys.value.filter((k) => available.has(k))
    const seen = new Set(next)
    for (const item of list) {
      if (next.length >= PINNED_STACK_SIZE) break
      const key = mediaKey(item)
      if (!seen.has(key)) {
        seen.add(key)
        next.push(key)
      }
    }
    if (
      next.length !== pinnedCardKeys.value.length ||
      next.some((k, i) => k !== pinnedCardKeys.value[i])
    ) {
      pinnedCardKeys.value = next
    }
  }

  watch(
    rankedDeck,
    (list) => {
      if (isProfileLoading.value || loadingDeck.value) return
      syncPinnedCards(list)
    },
    { immediate: true }
  )

  const displayedDeck = computed<ScoredMediaItem[]>(() => {
    const byKey = new Map(rankedDeck.value.map((item) => [mediaKey(item), item]))
    const pinned: ScoredMediaItem[] = []
    const pinnedSet = new Set<string>()
    for (const key of pinnedCardKeys.value) {
      const item = byKey.get(key)
      if (item) {
        pinned.push(item)
        pinnedSet.add(key)
      }
    }
    const rest = rankedDeck.value.filter((item) => !pinnedSet.has(mediaKey(item)))
    return [...pinned, ...rest]
  })

  const forYouDeck = computed(() => {
    const byKey = new Map<string, MediaItem>()
    for (const item of forYouCatalog.value) {
      byKey.set(`${item.media_type}:${item.tmdb_id}`, item)
    }
    for (const item of catalog.value) {
      const key = `${item.media_type}:${item.tmdb_id}`
      const existing = byKey.get(key)
      if (!existing) {
        byKey.set(key, item)
      } else if (!existing.enriched && item.enriched) {
        byKey.set(key, {
          ...existing,
          keywords: item.keywords,
          cast: item.cast,
          directors: item.directors,
          writers: item.writers,
          studios: item.studios,
          runtime: item.runtime ?? existing.runtime,
          vote_count: item.vote_count ?? existing.vote_count,
          enriched: true,
        })
      }
    }
    return buildRankedDeck({
      catalog: [...byKey.values()],
      filter: mediaFilter.value,
      mySwipedKeys: mySwipedKeys.value,
      partnerPositiveKeys: partnerPositiveKeys.value,
      partnerWatchlistKeys: partnerWatchlistKeys.value,
      partnerDislikedKeys: partnerDislikedKeys.value,
      excludePartnerDisliked: activeProfile.value?.type === 'shared',
      memberWeights: memberWeights.value,
      isShared: activeProfile.value?.type === 'shared',
      allSwipes: allSwipes.value,
      boostedGenres: boostedGenres.value,
      includeExplore: false,
      filters: discoveryFilters.value,
    })
  })

  function buildExcludeKeys(loadedItems: MediaItem[] = []): string[] {
    const seen = new Set<string>()
    const out: string[] = []
    for (const key of mySwipedKeys.value) {
      if (out.length >= 2200) break
      if (!seen.has(key)) {
        seen.add(key)
        out.push(key)
      }
    }
    for (const item of loadedItems) {
      if (out.length >= 2500) break
      const key = `${item.media_type}:${item.tmdb_id}`
      if (!seen.has(key)) {
        seen.add(key)
        out.push(key)
      }
    }
    return out
  }

  function buildDiscoveryHints(loadedItems: MediaItem[] = []) {
    const fromAffinity = getTopAffinityGenres(allSwipes.value, 3)
    const genres = [...new Set([...boostedGenres.value, ...fromAffinity])].slice(0, 4)
    const excludeGenres = getDislikedGenres(allSwipes.value, genres, 3)
    const affinityTraits = getTopAffinityTraits(allSwipes.value)
    const movieGroups = getMemberSeedGroups(allSwipes.value, 'movie', 8)
    const tvGroups = getMemberSeedGroups(allSwipes.value, 'tv', 8)
    const seedMovies = getTopSeedSwipes(allSwipes.value, 'movie', 24)
    const seedTv = getTopSeedSwipes(allSwipes.value, 'tv', 24)
    const memberSeedMovies = movieGroups.map((g) => g.map((s) => s.id))
    const memberSeedTv = tvGroups.map((g) => g.map((s) => s.id))
    const excludeKeys = buildExcludeKeys(loadedItems)
    return {
      genres,
      boostedGenres: boostedGenres.value,
      excludeGenres,
      topPeople: affinityTraits.people,
      topStudios: affinityTraits.studios,
      topKeywords: affinityTraits.keywords,
      swipedCount: mySwipedKeys.value.size,
      seedMovies,
      seedTv,
      seedMovieIds: seedMovies.slice(0, 16).map((s) => s.id),
      seedTvIds: seedTv.slice(0, 16).map((s) => s.id),
      memberSeedMovies,
      memberSeedTv,
      excludeKeys,
      filters: discoveryFilters.value,
    }
  }

  function mergeForYouItems(incoming: MediaItem[]) {
    const byKey = new Map<string, MediaItem>()
    for (const item of forYouCatalog.value) {
      byKey.set(`${item.media_type}:${item.tmdb_id}`, item)
    }
    for (const item of incoming) {
      const key = `${item.media_type}:${item.tmdb_id}`
      const existing = byKey.get(key)
      if (!existing) {
        byKey.set(key, item)
      } else if (
        (item.consensus_count ?? 0) > (existing.consensus_count ?? 0) ||
        (item.semantic_score ?? 0) > (existing.semantic_score ?? 0)
      ) {
        byKey.set(key, {
          ...existing,
          consensus_count: Math.max(existing.consensus_count ?? 0, item.consensus_count ?? 0),
          recommended_by: item.recommended_by ?? existing.recommended_by,
          semantic_score: Math.max(existing.semantic_score ?? 0, item.semantic_score ?? 0) || undefined,
        })
      }
    }
    forYouCatalog.value = [...byKey.values()]
  }

  async function enrichForYouTop(maxItems = 12, expectedSeq = forYouSeq) {
    if (catalogMode.value !== 'tmdb') return
    const targets = forYouDeck.value
      .filter((item) => {
        if (item.source !== 'tmdb' || item.enriched) return false
        const key = `${item.media_type}:${item.tmdb_id}`
        return !enrichingKeys.has(key)
      })
      .slice(0, maxItems)

    if (targets.length === 0) return
    for (const t of targets) {
      enrichingKeys.add(`${t.media_type}:${t.tmdb_id}`)
    }

    const enriched = await enrichMediaBatch(
      targets.map((t) => ({ media_type: t.media_type, tmdb_id: t.tmdb_id }))
    )
    if (expectedSeq !== forYouSeq || enriched.length === 0) return

    const byKey = new Map(enriched.map((e) => [`${e.media_type}:${e.tmdb_id}`, e]))
    const patchList = (list: MediaItem[]) =>
      list.map((item) => {
        const patch = byKey.get(`${item.media_type}:${item.tmdb_id}`)
        if (!patch) return item
        return {
          ...item,
          keywords: patch.keywords.length > 0 ? patch.keywords : item.keywords,
          cast: patch.cast,
          directors: patch.directors,
          writers: patch.writers,
          studios: patch.studios,
          runtime: patch.runtime ?? item.runtime,
          vote_count: patch.vote_count ?? item.vote_count,
          original_language: patch.original_language || item.original_language,
          enriched: true,
        }
      })
    forYouCatalog.value = patchList(forYouCatalog.value)
    catalog.value = patchList(catalog.value)
  }

  async function fetchForYouPool(reset = false) {
    let seq = forYouSeq
    if (reset) {
      seq = ++forYouSeq
      forYouPage.value = 1
      hasMoreForYou.value = true
    } else if (loadingForYou.value || !hasMoreForYou.value) {
      return
    }

    loadingForYou.value = true
    try {
      const pageToFetch = forYouPage.value
      const hints = buildDiscoveryHints(reset ? [] : forYouCatalog.value)
      const res = await fetchForYouCatalog('both', {
        page: pageToFetch,
        genres: hints.genres,
        excludeGenres: hints.excludeGenres,
        seedMovies: hints.seedMovies,
        seedTv: hints.seedTv,
        memberSeedMovies: hints.memberSeedMovies,
        memberSeedTv: hints.memberSeedTv,
        topPeople: hints.topPeople,
        topStudios: hints.topStudios,
        topKeywords: hints.topKeywords,
        swipedCount: hints.swipedCount,
        excludeKeys: hints.excludeKeys,
        filters: hints.filters,
      })
      if (seq !== forYouSeq) return
      if (res.mode === 'tmdb') {
        const serverHasMore = res.hasMore ?? res.items.length > 0
        if (res.items.length > 0) {
          mergeForYouItems(res.items)
          forYouLoadedForProfile.value = activeProfileId.value
          void enrichForYouTop(12, seq)
        }
        if (serverHasMore) {
          forYouPage.value = pageToFetch + 1
          hasMoreForYou.value = true
        } else {
          hasMoreForYou.value = false
        }
      } else {
        hasMoreForYou.value = false
      }
    } finally {
      if (seq === forYouSeq) {
        loadingForYou.value = false
      }
    }
  }

  function mergeCatalogItems(incoming: MediaItem[]): number {
    const existingKeys = new Set(
      catalog.value.map((i) => `${i.media_type}:${i.tmdb_id}`)
    )
    const fresh: MediaItem[] = []
    for (const item of incoming) {
      const key = `${item.media_type}:${item.tmdb_id}`
      if (!existingKeys.has(key)) {
        existingKeys.add(key)
        fresh.push(item)
      }
    }
    if (fresh.length > 0) {
      catalog.value = [...catalog.value, ...fresh]
    }
    return fresh.length
  }

  async function fetchNextCatalogPage(expectedSeq = deckLoadSeq): Promise<boolean> {
    if (expectedSeq !== deckLoadSeq || !hasMorePages.value) return false
    const pageToFetch = nextPage.value
    const hints = buildDiscoveryHints(catalog.value)
    const res = await fetchMediaCatalog('both', {
      page: pageToFetch,
      genres: hints.genres,
      boostedGenres: hints.boostedGenres,
      excludeGenres: hints.excludeGenres,
      seedMovies: hints.seedMovieIds,
      seedTv: hints.seedTvIds,
      memberSeedMovies: hints.memberSeedMovies,
      memberSeedTv: hints.memberSeedTv,
      topPeople: hints.topPeople,
      topStudios: hints.topStudios,
      topKeywords: hints.topKeywords,
      swipedCount: hints.swipedCount,
      excludeKeys: hints.excludeKeys,
      filters: hints.filters,
    })
    if (expectedSeq !== deckLoadSeq) return false
    catalogMode.value = res.mode
    if (res.mode === 'mock') {
      if (pageToFetch === 1) mergeCatalogItems(res.items)
      hasMorePages.value = false
      return false
    }
    const serverHasMore = res.hasMore ?? res.items.length > 0
    if (!serverHasMore) {
      hasMorePages.value = false
      return false
    }
    nextPage.value = pageToFetch + 1
    if (res.items.length > 0) {
      mergeCatalogItems(res.items)
    }
    return true
  }

  async function enrichUpcomingCandidates(maxItems = 12, expectedSeq = deckLoadSeq) {
    if (catalogMode.value !== 'tmdb') return
    const unenriched = rankedDeck.value.filter((item) => {
      if (item.source !== 'tmdb' || item.enriched) return false
      const key = `${item.media_type}:${item.tmdb_id}`
      return !enrichingKeys.has(key)
    })
    const primary = unenriched.slice(0, Math.min(8, maxItems))
    const bonusBudget = Math.max(0, maxItems - primary.length)
    const bonus =
      bonusBudget > 0
        ? unenriched
            .slice(primary.length, 40)
            .sort((a, b) => {
              const aPot =
                (a.retrieval_hint ? 2 : 0) + (a.consensus_count ?? 0) + getEffectiveRating(a) / 5
              const bPot =
                (b.retrieval_hint ? 2 : 0) + (b.consensus_count ?? 0) + getEffectiveRating(b) / 5
              return bPot - aPot
            })
            .slice(0, bonusBudget)
        : []
    const targets = [...primary, ...bonus]

    if (targets.length === 0) return
    for (const t of targets) {
      enrichingKeys.add(`${t.media_type}:${t.tmdb_id}`)
    }

    const enriched = await enrichMediaBatch(
      targets.map((t) => ({ media_type: t.media_type, tmdb_id: t.tmdb_id }))
    )
    if (expectedSeq !== deckLoadSeq || enriched.length === 0) return

    const byKey = new Map(enriched.map((e) => [`${e.media_type}:${e.tmdb_id}`, e]))
    catalog.value = catalog.value.map((item) => {
      const patch = byKey.get(`${item.media_type}:${item.tmdb_id}`)
      if (!patch) return item
      return {
        ...item,
        keywords: patch.keywords.length > 0 ? patch.keywords : item.keywords,
        cast: patch.cast,
        directors: patch.directors,
        writers: patch.writers,
        studios: patch.studios,
        runtime: patch.runtime ?? item.runtime,
        vote_count: patch.vote_count ?? item.vote_count,
        original_language: patch.original_language || item.original_language,
        enriched: true,
      }
    })
  }

  async function ensureDeckDepth(
    minCards = 12,
    maxPages = 4,
    expectedSeq = deckLoadSeq,
    opts?: { forceFirstPage?: boolean }
  ) {
    if (expectedSeq !== deckLoadSeq || !hasMorePages.value || inFlightMoreSeq === expectedSeq) {
      return
    }
    if (!opts?.forceFirstPage && rankedDeck.value.length >= minCards) {
      void enrichUpcomingCandidates(12, expectedSeq)
      return
    }

    inFlightMoreSeq = expectedSeq
    loadingMore.value = true
    try {
      let fetched = 0
      while (
        ((opts?.forceFirstPage && fetched === 0) || rankedDeck.value.length < minCards) &&
        hasMorePages.value &&
        fetched < maxPages &&
        expectedSeq === deckLoadSeq
      ) {
        const ok = await fetchNextCatalogPage(expectedSeq)
        if (!ok) break
        fetched++
      }
    } finally {
      if (inFlightMoreSeq === expectedSeq) {
        inFlightMoreSeq = null
      }
      if (expectedSeq === deckLoadSeq) {
        loadingMore.value = false
      }
    }
    if (expectedSeq === deckLoadSeq) {
      void enrichUpcomingCandidates(12, expectedSeq)
    }
  }

  async function loadCatalog(expectedSeq = ++deckLoadSeq) {
    loadingDeck.value = true
    try {
      nextPage.value = 1
      hasMorePages.value = true
      await ensureDeckDepth(15, 4, expectedSeq, { forceFirstPage: true })
      if (expectedSeq === deckLoadSeq) {
        syncPinnedCards(rankedDeck.value, true)
      }
    } finally {
      if (expectedSeq === deckLoadSeq) {
        deckInitialized.value = true
        loadingDeck.value = false
      }
    }
  }

  async function reloadForFilters() {
    const dSeq = ++deckLoadSeq
    forYouSeq++
    nextPage.value = 1
    hasMorePages.value = true
    catalog.value = []
    pinnedCardKeys.value = []
    forYouCatalog.value = []
    forYouLoadedForProfile.value = ''
    forYouPage.value = 1
    hasMoreForYou.value = true
    loadingDeck.value = true
    try {
      await ensureDeckDepth(12, 3, dSeq, { forceFirstPage: true })
      if (dSeq === deckLoadSeq) {
        syncPinnedCards(rankedDeck.value, true)
      }
    } finally {
      if (dSeq === deckLoadSeq) {
        loadingDeck.value = false
      }
    }
  }

  function resetForProfileSwitch(): number {
    const dSeq = ++deckLoadSeq
    forYouSeq++
    loadingDeck.value = true
    loadingMore.value = false
    inFlightMoreSeq = null
    catalog.value = []
    pinnedCardKeys.value = []
    nextPage.value = 1
    hasMorePages.value = true
    enrichingKeys.clear()
    forYouCatalog.value = []
    forYouLoadedForProfile.value = ''
    forYouPage.value = 1
    hasMoreForYou.value = true
    loadingForYou.value = false
    return dSeq
  }

  function resetForSignOut() {
    deckLoadSeq++
    forYouSeq++
    inFlightMoreSeq = null
    loadingDeck.value = false
    loadingMore.value = false
    loadingForYou.value = false
    catalogMode.value = 'tmdb'
    pinnedCardKeys.value = []
    catalog.value = []
    forYouCatalog.value = []
    forYouLoadedForProfile.value = ''
    forYouPage.value = 1
    hasMoreForYou.value = true
    nextPage.value = 1
    hasMorePages.value = true
    enrichingKeys.clear()
    deckInitialized.value = false
  }

  function pinUndoneCard(key: string) {
    pinnedCardKeys.value = [
      key,
      ...pinnedCardKeys.value.filter((k) => k !== key),
    ].slice(0, PINNED_STACK_SIZE)
  }

  function clearPinnedCards() {
    pinnedCardKeys.value = []
  }

  return {
    catalog,
    catalogMode,
    loadingDeck,
    loadingMore,
    deckInitialized,
    hasMorePages,
    forYouCatalog,
    loadingForYou,
    hasMoreForYou,
    forYouLoadedForProfile,
    rankedDeck,
    displayedDeck,
    forYouDeck,
    syncPinnedCards,
    ensureDeckDepth,
    loadCatalog,
    fetchForYouPool,
    reloadForFilters,
    resetForProfileSwitch,
    resetForSignOut,
    pinUndoneCard,
    clearPinnedCards,
  }
}
