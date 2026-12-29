<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import type { Session, RealtimeChannel } from '@supabase/supabase-js'
import {
  Flame,
  Sparkles,
  Bookmark,
  Users,
  User,
  ChevronDown,
  Film,
  Tv,
  Layers,
  SlidersHorizontal,
  Search,
  KeyRound,
  RefreshCw,
  X,
} from 'lucide-vue-next'
import { supabase } from './lib/supabase'
import {
  applyAppUpdate,
  applyingUpdate,
  dismissUpdateBanner,
  updateBannerVisible,
} from './lib/pwa'
import { fetchMediaCatalog, fetchForYouCatalog, enrichMediaBatch } from './lib/tmdb'
import {
  applySwipeToWeights,
  buildRankedDeck,
  emptyWeights,
  getDislikedGenres,
  getEffectiveRating,
  getMemberSeedGroups,
  getTopAffinityGenres,
  getTopAffinityTraits,
  getTopSeedSwipes,
  hasActiveDiscoveryFilters,
  normalizeDiscoveryFilters,
  normalizeWeights,
  rebuildWeightsFromSwipes,
} from './lib/recommender'
import type {
  AppTab,
  DiscoveryFilters,
  MatchAlert,
  MediaFilter,
  MediaItem,
  Profile,
  ProfileMember,
  ScoredMediaItem,
  SwipeAction,
  SwipeRecord,
  TasteWeights,
} from './types'
import AuthView from './components/AuthView.vue'
import SwipeDeck from './components/SwipeDeck.vue'

const RecommendationsView = defineAsyncComponent(
  () => import('./components/RecommendationsView.vue')
)
const WatchlistView = defineAsyncComponent(
  () => import('./components/WatchlistView.vue')
)
const ProfilesView = defineAsyncComponent(
  () => import('./components/ProfilesView.vue')
)
const MatchModal = defineAsyncComponent(
  () => import('./components/MatchModal.vue')
)
const VibePickerModal = defineAsyncComponent(
  () => import('./components/VibePickerModal.vue')
)
const SearchModal = defineAsyncComponent(
  () => import('./components/SearchModal.vue')
)
const OnboardingModal = defineAsyncComponent(
  () => import('./components/OnboardingModal.vue')
)

const DEFAULT_FILTERS: DiscoveryFilters = {
  eras: [],
  maxRuntime: null,
  languages: [],
  watchProviders: [],
}

const session = ref<Session | null>(null)
const authReady = ref(false)
const activeTab = ref<AppTab>('discover')
const mediaFilter = ref<MediaFilter>('both')

const profiles = ref<Profile[]>([])
const activeProfileId = ref<string>('')
const members = ref<ProfileMember[]>([])
const showSwitcher = ref(false)

const catalog = ref<MediaItem[]>([])
const catalogMode = ref<'tmdb' | 'mock'>('tmdb')
const loadingProfiles = ref(false)
const loadingProfileData = ref(false)
const loadedProfileId = ref('')
const loadingDeck = ref(false)
const loadingMore = ref(false)
const deckInitialized = ref(false)
const nextPage = ref(1)
const hasMorePages = ref(true)
const pinnedCardKeys = ref<string[]>([])
const PINNED_STACK_SIZE = 3

let profileLoadSeq = 0
let deckLoadSeq = 0
let forYouSeq = 0
let inFlightMoreSeq: number | null = null
let bootstrappedUserId: string | null = null

const forYouCatalog = ref<MediaItem[]>([])
const loadingForYou = ref(false)
const forYouPage = ref(1)
const hasMoreForYou = ref(true)
const forYouLoadedForProfile = ref('')

const allSwipes = ref<SwipeRecord[]>([])
const memberWeights = ref<TasteWeights[]>([])
const undoStack = ref<Array<{ item: MediaItem; previousSwipe?: SwipeRecord }>>([])
const matchAlert = ref<MatchAlert | null>(null)
const showVibePicker = ref(false)
const showSearch = ref(false)
const showOnboarding = ref(false)
const boostedGenres = ref<string[]>([])
const discoveryFilters = ref<DiscoveryFilters>({ ...DEFAULT_FILTERS })

// Password recovery modal
const showPasswordReset = ref(false)
const newPassword = ref('')
const resettingPassword = ref(false)
const resetPasswordError = ref<string | null>(null)

// Toast notifications
const toast = ref<{ kind: 'ok' | 'err'; text: string } | null>(null)
let toastTimer: ReturnType<typeof setTimeout> | null = null

function showToast(text: string, kind: 'ok' | 'err' = 'ok') {
  toast.value = { kind, text }
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toast.value = null
  }, 3000)
}

let realtimeChannel: RealtimeChannel | null = null

const currentUserId = computed(() => session.value?.user.id ?? '')
const userEmail = computed(() => session.value?.user.email ?? '')
const currentDisplayName = computed(
  () =>
    members.value.find((m) => m.user_id === currentUserId.value)?.display_name ??
    ''
)
const savingDisplayName = ref(false)
const displayNameError = ref<string | null>(null)
const displayNameSavedAt = ref(0)

const activeProfile = computed(
  () => profiles.value.find((p) => p.id === activeProfileId.value) ?? null
)

const personalProfile = computed(
  () => profiles.value.find((p) => p.type === 'personal') ?? null
)

const mySwipes = computed(() =>
  allSwipes.value.filter((s) => s.user_id === currentUserId.value)
)

const myWeights = computed(
  () =>
    memberWeights.value.find((w) => w.user_id === currentUserId.value) ??
    null
)

const hasActiveTune = computed(
  () => boostedGenres.value.length > 0 || hasActiveDiscoveryFilters(discoveryFilters.value)
)

const isProfileLoading = computed(
  () =>
    loadingProfiles.value ||
    loadingProfileData.value ||
    (Boolean(activeProfileId.value) && loadedProfileId.value !== activeProfileId.value)
)

const isDeckLoading = computed(
  () => isProfileLoading.value || loadingDeck.value || !deckInitialized.value
)

const SKIP_SNOOZE_MS = 30 * 24 * 60 * 60 * 1000 // 30 days

const mySwipedKeys = computed(() => {
  const set = new Set<string>()
  const now = Date.now()
  for (const s of mySwipes.value) {
    if (s.action === 'skip') {
      const ts = new Date(s.updated_at || s.created_at).getTime()
      if (Number.isFinite(ts) && now - ts >= SKIP_SNOOZE_MS) {
        continue
      }
    }
    set.add(`${s.media_type}:${s.tmdb_id}`)
  }
  return set
})

const partnerPositiveKeys = computed(() => {
  const map = new Map<string, number>()
  for (const s of allSwipes.value) {
    if (s.user_id === currentUserId.value) continue
    if (s.action !== 'like' && s.action !== 'watchlist') continue
    const key = `${s.media_type}:${s.tmdb_id}`
    map.set(key, (map.get(key) ?? 0) + 1)
  }
  return map
})

const partnerWatchlistKeys = computed(() => {
  const map = new Map<string, number>()
  for (const s of allSwipes.value) {
    if (s.user_id === currentUserId.value) continue
    if (s.action !== 'watchlist') continue
    const key = `${s.media_type}:${s.tmdb_id}`
    map.set(key, (map.get(key) ?? 0) + 1)
  }
  return map
})

const partnerDislikedKeys = computed(() => {
  const map = new Map<string, number>()
  for (const s of allSwipes.value) {
    if (s.user_id === currentUserId.value) continue
    if (s.action !== 'dislike') continue
    const key = `${s.media_type}:${s.tmdb_id}`
    map.set(key, (map.get(key) ?? 0) + 1)
  }
  return map
})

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

function mediaKey(item: Pick<MediaItem, 'media_type' | 'tmdb_id'>): string {
  return `${item.media_type}:${item.tmdb_id}`
}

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
  // Merge dedicated For You consensus pool with any already-loaded catalog items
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

async function applyVibeBoost(selected: string[], nextFilters: DiscoveryFilters) {
  boostedGenres.value = selected
  discoveryFilters.value = normalizeDiscoveryFilters(nextFilters)
  showVibePicker.value = false

  const profile = activeProfile.value
  const targetId = personalProfile.value?.id ?? profile?.id
  const uid = currentUserId.value
  if (profile && targetId && uid) {
    localStorage.setItem(`swiper:boosted:${profile.id}`, JSON.stringify(selected))
    localStorage.setItem(`swiper:filters:${profile.id}`, JSON.stringify(discoveryFilters.value))

    if (selected.length > 0) {
      const base =
        memberWeights.value.find((w) => w.user_id === uid) ??
        emptyWeights(targetId, uid)
      const nextGenres = { ...base.genres }
      for (const g of selected) {
        if (g === 'Rom-Com') {
          nextGenres.Romance = Math.max(nextGenres.Romance ?? 0, 3.0)
          nextGenres.Comedy = Math.max(nextGenres.Comedy ?? 0, 2.5)
        } else {
          nextGenres[g] = Math.max(nextGenres[g] ?? 0, 3.0)
        }
      }
      const nextWeights: TasteWeights = { ...base, profile_id: targetId, genres: nextGenres }
      const wIdx = memberWeights.value.findIndex((w) => w.user_id === uid)
      if (wIdx >= 0) memberWeights.value[wIdx] = nextWeights
      else memberWeights.value.push(nextWeights)

      await supabase.from('taste_weights').upsert(
        {
          profile_id: targetId,
          user_id: uid,
          genres: nextWeights.genres,
          keywords: nextWeights.keywords,
          decades: nextWeights.decades,
          people: nextWeights.people,
          languages: nextWeights.languages,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'profile_id,user_id' }
      )
    }
  }

  // Immediately pull a fresh page tuned to the selected vibes & filters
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
  if (activeTab.value === 'picks' && mySwipes.value.length >= 20) {
    void fetchForYouPool(true)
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

const enrichingKeys = new Set<string>()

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
            const aPot = (a.retrieval_hint ? 2 : 0) + (a.consensus_count ?? 0) + getEffectiveRating(a) / 5
            const bPot = (b.retrieval_hint ? 2 : 0) + (b.consensus_count ?? 0) + getEffectiveRating(b) / 5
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

  const byKey = new Map(
    enriched.map((e) => [`${e.media_type}:${e.tmdb_id}`, e])
  )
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
  options?: { forceFirstPage?: boolean }
) {
  if (expectedSeq !== deckLoadSeq || !hasMorePages.value || inFlightMoreSeq === expectedSeq) {
    return
  }
  if (!options?.forceFirstPage && rankedDeck.value.length >= minCards) {
    void enrichUpcomingCandidates(12, expectedSeq)
    return
  }

  inFlightMoreSeq = expectedSeq
  loadingMore.value = true
  try {
    let fetched = 0
    while (
      ((options?.forceFirstPage && fetched === 0) || rankedDeck.value.length < minCards) &&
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

async function tryAutoJoinPendingInvite(): Promise<string | undefined> {
  const pending = localStorage.getItem('swiper:pendingJoinCode')
  if (!pending || !session.value) return undefined
  localStorage.removeItem('swiper:pendingJoinCode')
  try {
    const { data, error } = await supabase.rpc('join_shared_profile', {
      p_invite_code: pending,
    })
    if (error) throw error
    showToast('Joined shared space!')
    return data?.id ? String(data.id) : undefined
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'Invalid invite link.', 'err')
    return undefined
  }
}

function maybeShowOnboarding() {
  const uid = currentUserId.value
  if (!uid || !deckInitialized.value) return
  if (mySwipes.value.length > 0) return
  if (localStorage.getItem(`swiper:onboarded:${uid}`)) return
  showOnboarding.value = true
}

async function loadProfiles(preferredProfileId?: string) {
  if (!session.value) return
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .order('type', { ascending: true })
    .order('created_at', { ascending: true })

  if (error) {
    console.error('Failed to load profiles', error)
    return
  }

  profiles.value = (data ?? []) as Profile[]
  const stored = localStorage.getItem('swiper:activeProfileId')
  const preferred = preferredProfileId
    ? profiles.value.find((p) => p.id === preferredProfileId)
    : undefined
  const current = activeProfileId.value
    ? profiles.value.find((p) => p.id === activeProfileId.value)
    : undefined
  const storedMatch = stored
    ? profiles.value.find((p) => p.id === stored)
    : undefined

  const next = preferred ?? current ?? storedMatch ?? profiles.value[0]
  activeProfileId.value = next ? next.id : ''
}

async function bootstrapSession() {
  const uid = session.value?.user.id
  if (!uid || bootstrappedUserId === uid) return
  bootstrappedUserId = uid
  loadingProfiles.value = true
  loadingDeck.value = true
  deckInitialized.value = false
  try {
    const joinedId = await tryAutoJoinPendingInvite()
    if (bootstrappedUserId !== uid) return
    await loadProfiles(joinedId)
  } finally {
    if (bootstrappedUserId === uid) {
      loadingProfiles.value = false
      if (!activeProfileId.value) {
        loadingDeck.value = false
        deckInitialized.value = true
      }
    }
  }
}

function unsubscribeRealtime() {
  if (realtimeChannel) {
    supabase.removeChannel(realtimeChannel)
    realtimeChannel = null
  }
}

function subscribeRealtime() {
  unsubscribeRealtime()
  if (activeProfile.value?.type !== 'shared') return

  const memberIds = new Set(members.value.map((m) => m.user_id))

  realtimeChannel = supabase
    .channel(`live-lens:${activeProfile.value.id}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'swipes',
      },
      async (payload) => {
        const row = payload.new as SwipeRecord | undefined
        if (!row || !row.id) return
        if (row.user_id === currentUserId.value) return
        if (!memberIds.has(row.user_id)) return

        const idx = allSwipes.value.findIndex((s) => s.id === row.id)
        if (idx >= 0) {
          allSwipes.value[idx] = row
        } else {
          allSwipes.value.push(row)
        }

        // Trigger instant match popup if current user already liked/watchlisted this item
        if (row.action === 'like' || row.action === 'watchlist') {
          const mine = mySwipes.value.find(
            (s) =>
              s.media_type === row.media_type &&
              s.tmdb_id === row.tmdb_id &&
              (s.action === 'like' || s.action === 'watchlist')
          )
          if (mine) {
            const partner = members.value.find((m) => m.user_id === row.user_id)
            matchAlert.value = {
              media: row.media_snapshot,
              profileName: activeProfile.value?.name ?? 'Shared Space',
              partnerNames: [partner?.display_name ?? 'Member'],
            }
          }
        }
      }
    )
    .subscribe()
}

async function fetchAllSwipesForShared(memberUserIds: string[]): Promise<SwipeRecord[]> {
  const pageSize = 1000
  const all: SwipeRecord[] = []
  let from = 0

  while (true) {
    const { data, error } = await supabase
      .from('swipes')
      .select('id, profile_id, user_id, media_type, tmdb_id, action, media_snapshot, created_at, updated_at')
      .in('user_id', memberUserIds)
      .order('updated_at', { ascending: false })
      .range(from, from + pageSize - 1)

    if (error || !data || data.length === 0) break
    all.push(...(data as SwipeRecord[]))
    if (data.length < pageSize) break
    from += pageSize
  }

  return all
}

async function fetchAllSwipesForPersonal(profileId: string): Promise<SwipeRecord[]> {
  const pageSize = 1000
  const all: SwipeRecord[] = []
  let from = 0

  while (true) {
    const { data, error } = await supabase
      .from('swipes')
      .select('*')
      .eq('profile_id', profileId)
      .order('updated_at', { ascending: false })
      .range(from, from + pageSize - 1)

    if (error || !data || data.length === 0) break
    all.push(...(data as SwipeRecord[]))
    if (data.length < pageSize) break
    from += pageSize
  }

  return all
}

async function loadProfileData(profileId: string, seq: number): Promise<boolean> {
  if (!profileId || !session.value) return false
  localStorage.setItem('swiper:activeProfileId', profileId)
  try {
    const savedBoost = localStorage.getItem(`swiper:boosted:${profileId}`)
    boostedGenres.value = savedBoost ? JSON.parse(savedBoost) : []
  } catch {
    boostedGenres.value = []
  }
  try {
    const savedFilters = localStorage.getItem(`swiper:filters:${profileId}`)
    discoveryFilters.value = savedFilters
      ? normalizeDiscoveryFilters(JSON.parse(savedFilters) as DiscoveryFilters)
      : { ...DEFAULT_FILTERS }
  } catch {
    discoveryFilters.value = { ...DEFAULT_FILTERS }
  }

  const targetProfile = profiles.value.find((p) => p.id === profileId)
  const myPersonalId = personalProfile.value?.id ?? profileId

  if (targetProfile?.type === 'shared') {
    const membersRes = await supabase
      .from('profile_members')
      .select('*')
      .eq('profile_id', profileId)

    if (seq !== profileLoadSeq) return false
    const loadedMembers = (membersRes.data ?? []) as ProfileMember[]
    const memberUserIds = loadedMembers.map((m) => m.user_id)
    if (!memberUserIds.includes(currentUserId.value)) {
      memberUserIds.push(currentUserId.value)
    }

    // Live-Lens: RLS already restricts visible rows to personal profiles of co-members.
    // Do NOT inner-join profiles here because profiles RLS hides co-members' personal profile rows.
    const [swipesList, weightsRes] = await Promise.all([
      fetchAllSwipesForShared(memberUserIds),
      supabase
        .from('taste_weights')
        .select('profile_id, user_id, genres, keywords, decades, people, languages, updated_at')
        .in('user_id', memberUserIds),
    ])

    if (seq !== profileLoadSeq) return false
    members.value = loadedMembers
    allSwipes.value = swipesList
    memberWeights.value = (weightsRes.data ?? []).map((w) =>
      normalizeWeights(w as Partial<TasteWeights> & { profile_id: string; user_id: string })
    )
  } else {
    const [membersRes, swipesList, weightsRes] = await Promise.all([
      supabase
        .from('profile_members')
        .select('*')
        .eq('profile_id', myPersonalId),
      fetchAllSwipesForPersonal(myPersonalId),
      supabase
        .from('taste_weights')
        .select('*')
        .eq('profile_id', myPersonalId),
    ])

    if (seq !== profileLoadSeq) return false
    members.value = (membersRes.data ?? []) as ProfileMember[]
    allSwipes.value = swipesList
    memberWeights.value = (weightsRes.data ?? []).map((w) =>
      normalizeWeights(w as Partial<TasteWeights> & { profile_id: string; user_id: string })
    )
  }

  subscribeRealtime()
  loadedProfileId.value = profileId
  return true
}

async function activateProfile(id: string) {
  const seq = ++profileLoadSeq
  const dSeq = ++deckLoadSeq
  forYouSeq++

  loadingProfileData.value = true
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
  undoStack.value = []
  members.value = []
  allSwipes.value = []
  memberWeights.value = []
  unsubscribeRealtime()

  const ok = await loadProfileData(id, seq)
  if (seq === profileLoadSeq) {
    loadingProfileData.value = false
  }
  if (!ok || seq !== profileLoadSeq) return

  await loadCatalog(dSeq)
  if (seq !== profileLoadSeq) return

  maybeShowOnboarding()
  if (activeTab.value === 'picks' && mySwipes.value.length >= 20) {
    void fetchForYouPool(true)
  }
}

function buildSnapshot(item: MediaItem): MediaItem {
  return {
    tmdb_id: item.tmdb_id,
    media_type: item.media_type,
    title: item.title,
    overview: item.overview,
    poster_path: item.poster_path,
    backdrop_path: item.backdrop_path,
    genres: item.genres,
    keywords: item.keywords,
    cast: item.cast,
    directors: item.directors,
    writers: item.writers,
    studios: item.studios,
    release_year: item.release_year,
    runtime: item.runtime,
    vote_average: item.vote_average,
    vote_count: item.vote_count,
    popularity: item.popularity,
    original_language: item.original_language,
    source: item.source,
    accent: item.accent,
  }
}

async function handleSwipe(
  item: MediaItem | ScoredMediaItem,
  action: SwipeAction,
  options: { silent?: boolean; recordUndo?: boolean } = {}
) {
  const { recordUndo = true } = options
  const profile = activeProfile.value
  const targetId = personalProfile.value?.id
  const uid = currentUserId.value
  if (!profile || !targetId || !uid) return

  const snapshot = buildSnapshot(item)
  const prevSwipes = allSwipes.value
  const prevWeights = memberWeights.value.map((w) => ({ ...w }))
  const previousSwipe = allSwipes.value.find(
    (s) =>
      s.user_id === uid &&
      s.media_type === item.media_type &&
      s.tmdb_id === item.tmdb_id
  )

  // Optimistic local update (deduped so re-swipes replace instead of duplicating)
  const now = new Date().toISOString()
  const optimistic: SwipeRecord = {
    id: previousSwipe?.id ?? `temp-${Date.now()}`,
    profile_id: targetId,
    user_id: uid,
    media_type: item.media_type,
    tmdb_id: item.tmdb_id,
    action,
    media_snapshot: snapshot,
    created_at: previousSwipe?.created_at ?? now,
    updated_at: now,
  }
  allSwipes.value = [
    optimistic,
    ...allSwipes.value.filter(
      (s) =>
        !(
          s.user_id === uid &&
          s.media_type === item.media_type &&
          s.tmdb_id === item.tmdb_id
        )
    ),
  ]
  if (recordUndo) {
    undoStack.value.push({ item: snapshot, previousSwipe })
  }

  // Check if this triggers a match in a shared space
  if (
    profile.type === 'shared' &&
    (action === 'like' || action === 'watchlist')
  ) {
    const partnerSwipes = allSwipes.value.filter(
      (s) =>
        s.user_id !== uid &&
        s.media_type === item.media_type &&
        s.tmdb_id === item.tmdb_id &&
        (s.action === 'like' || s.action === 'watchlist')
    )
    if (partnerSwipes.length > 0) {
      const names = partnerSwipes.map((ps) => {
        const m = members.value.find((mm) => mm.user_id === ps.user_id)
        return m?.display_name ?? 'Member'
      })
      matchAlert.value = {
        media: snapshot,
        profileName: profile.name,
        partnerNames: [...new Set(names)],
      }
    }
  }

  // Update taste weights optimistically (rebuild if changing an existing action)
  const nextWeights = previousSwipe
    ? rebuildWeightsFromSwipes(targetId, uid, mySwipes.value)
    : applySwipeToWeights(
        memberWeights.value.find((w) => w.user_id === uid) ?? emptyWeights(targetId, uid),
        snapshot,
        action
      )
  const wIdx = memberWeights.value.findIndex((w) => w.user_id === uid)
  if (wIdx >= 0) {
    memberWeights.value = memberWeights.value.map((w, i) => (i === wIdx ? nextWeights : w))
  } else {
    memberWeights.value = [...memberWeights.value, nextWeights]
  }

  // Persist swipe + weights to personal profile (single source of truth)
  const { data: saved, error: swipeErr } = await supabase
    .from('swipes')
    .upsert(
      {
        profile_id: targetId,
        user_id: uid,
        media_type: item.media_type,
        tmdb_id: item.tmdb_id,
        action,
        media_snapshot: snapshot,
        updated_at: now,
      },
      { onConflict: 'profile_id,user_id,media_type,tmdb_id' }
    )
    .select()
    .single()

  if (swipeErr) {
    allSwipes.value = prevSwipes
    memberWeights.value = prevWeights
    if (recordUndo) undoStack.value.pop()
    showToast('Could not save swipe. Please try again.', 'err')
    return
  }

  if (saved) {
    allSwipes.value = allSwipes.value.map((s) =>
      s.id === optimistic.id ? (saved as SwipeRecord) : s
    )
  }

  const { error: weightErr } = await supabase.from('taste_weights').upsert(
    {
      profile_id: targetId,
      user_id: uid,
      genres: nextWeights.genres,
      keywords: nextWeights.keywords,
      decades: nextWeights.decades,
      people: nextWeights.people,
      languages: nextWeights.languages,
      updated_at: now,
    },
    { onConflict: 'profile_id,user_id' }
  )

  if (weightErr) {
    showToast('Swipe saved, but taste weights failed to sync.', 'err')
  }

  // Quietly prefetch & enrich upcoming TMDB titles
  void ensureDeckDepth(12, 2)
}

async function handleUpdateSwipeAction(item: MediaItem, action: SwipeAction) {
  const existing = mySwipes.value.find(
    (s) => s.media_type === item.media_type && s.tmdb_id === item.tmdb_id
  )
  if (existing?.action === action) return
  await handleSwipe(item, action, { recordUndo: false })
  if (action === 'like') showToast(`Added "${item.title}" to Liked`)
  else if (action === 'watchlist') showToast(`Saved "${item.title}" to Watchlist`)
  else if (action === 'dislike') showToast(`Marked "${item.title}" as Nope`)
}

async function handleRemoveMedia(item: MediaItem) {
  const existing = mySwipes.value.find(
    (s) => s.media_type === item.media_type && s.tmdb_id === item.tmdb_id
  )
  if (existing) await handleRemoveSwipe(existing)
}

async function handleUndo() {
  const last = undoStack.value.pop()
  const targetId = personalProfile.value?.id
  const uid = currentUserId.value
  if (!last || !targetId || !uid) return

  const prevSwipes = allSwipes.value
  const prevWeights = memberWeights.value.map((w) => ({ ...w }))
  const undoneKey = mediaKey(last.item)
  pinnedCardKeys.value = [
    undoneKey,
    ...pinnedCardKeys.value.filter((k) => k !== undoneKey),
  ].slice(0, PINNED_STACK_SIZE)

  if (last.previousSwipe) {
    allSwipes.value = [
      last.previousSwipe,
      ...allSwipes.value.filter(
        (s) =>
          !(
            s.user_id === uid &&
            s.media_type === last.item.media_type &&
            s.tmdb_id === last.item.tmdb_id
          )
      ),
    ]
    const { error } = await supabase.from('swipes').upsert(
      {
        profile_id: targetId,
        user_id: uid,
        media_type: last.previousSwipe.media_type,
        tmdb_id: last.previousSwipe.tmdb_id,
        action: last.previousSwipe.action,
        media_snapshot: last.previousSwipe.media_snapshot,
        updated_at: last.previousSwipe.updated_at,
      },
      { onConflict: 'profile_id,user_id,media_type,tmdb_id' }
    )
    if (error) {
      allSwipes.value = prevSwipes
      memberWeights.value = prevWeights
      undoStack.value.push(last)
      showToast('Could not undo swipe.', 'err')
      return
    }
  } else {
    allSwipes.value = allSwipes.value.filter(
      (s) =>
        !(
          s.user_id === uid &&
          s.media_type === last.item.media_type &&
          s.tmdb_id === last.item.tmdb_id
        )
    )
    const { error } = await supabase
      .from('swipes')
      .delete()
      .eq('profile_id', targetId)
      .eq('user_id', uid)
      .eq('media_type', last.item.media_type)
      .eq('tmdb_id', last.item.tmdb_id)
    if (error) {
      allSwipes.value = prevSwipes
      memberWeights.value = prevWeights
      undoStack.value.push(last)
      showToast('Could not undo swipe.', 'err')
      return
    }
  }

  // Rebuild weights from remaining personal swipes
  const rebuilt = rebuildWeightsFromSwipes(targetId, uid, mySwipes.value)
  const wIdx = memberWeights.value.findIndex((w) => w.user_id === uid)
  if (wIdx >= 0) {
    memberWeights.value = memberWeights.value.map((w, i) => (i === wIdx ? rebuilt : w))
  } else {
    memberWeights.value = [...memberWeights.value, rebuilt]
  }

  await supabase.from('taste_weights').upsert(
    {
      profile_id: targetId,
      user_id: uid,
      genres: rebuilt.genres,
      keywords: rebuilt.keywords,
      decades: rebuilt.decades,
      people: rebuilt.people,
      languages: rebuilt.languages,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'profile_id,user_id' }
  )
}

async function handleResetSkips() {
  const targetId = personalProfile.value?.id
  const uid = currentUserId.value
  if (!targetId || !uid) return

  const prevSwipes = allSwipes.value
  pinnedCardKeys.value = []
  allSwipes.value = allSwipes.value.filter(
    (s) => !(s.user_id === uid && s.action === 'skip')
  )
  const { error } = await supabase
    .from('swipes')
    .delete()
    .eq('profile_id', targetId)
    .eq('user_id', uid)
    .eq('action', 'skip')

  if (error) {
    allSwipes.value = prevSwipes
    showToast('Could not reset unseen skips.', 'err')
  } else {
    showToast('Unseen skips brought back!')
  }
}

async function handleRemoveSwipe(swipe: SwipeRecord) {
  const targetId = personalProfile.value?.id
  const uid = currentUserId.value
  if (!targetId || !uid) return

  const prevSwipes = allSwipes.value
  const prevWeights = memberWeights.value.map((w) => ({ ...w }))
  allSwipes.value = allSwipes.value.filter((s) => s.id !== swipe.id)
  const { error } = await supabase.from('swipes').delete().eq('id', swipe.id)
  if (error) {
    allSwipes.value = prevSwipes
    memberWeights.value = prevWeights
    showToast('Could not remove item.', 'err')
    return
  }

  const rebuilt = rebuildWeightsFromSwipes(targetId, uid, mySwipes.value)
  const wIdx = memberWeights.value.findIndex((w) => w.user_id === uid)
  if (wIdx >= 0) {
    memberWeights.value = memberWeights.value.map((w, i) => (i === wIdx ? rebuilt : w))
  }
  await supabase.from('taste_weights').upsert(
    {
      profile_id: targetId,
      user_id: uid,
      genres: rebuilt.genres,
      keywords: rebuilt.keywords,
      decades: rebuilt.decades,
      people: rebuilt.people,
      languages: rebuilt.languages,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'profile_id,user_id' }
  )
}

async function handleUpdateDisplayName(name: string) {
  const cleaned = name.trim()
  if (!cleaned) return
  savingDisplayName.value = true
  displayNameError.value = null
  try {
    const { data, error } = await supabase.rpc('update_display_name', {
      p_name: cleaned,
    })
    if (error) throw error
    const updated = typeof data === 'string' && data ? data : cleaned
    members.value = members.value.map((m) =>
      m.user_id === currentUserId.value ? { ...m, display_name: updated } : m
    )
    displayNameSavedAt.value = Date.now()
  } catch (e) {
    displayNameError.value =
      e instanceof Error ? e.message : 'Could not update display name.'
  } finally {
    savingDisplayName.value = false
  }
}

async function handleCreateShared(name: string) {
  const { data, error } = await supabase.rpc('create_shared_profile', {
    p_name: name,
  })
  if (error) throw error
  await loadProfiles(data?.id)
}

async function handleJoinShared(code: string) {
  const { data, error } = await supabase.rpc('join_shared_profile', {
    p_invite_code: code,
  })
  if (error) throw error
  await loadProfiles(data?.id)
}

async function handleRenameShared(profileId: string, name: string) {
  const { error } = await supabase
    .from('profiles')
    .update({ name })
    .eq('id', profileId)
  if (error) throw error
  profiles.value = profiles.value.map((p) =>
    p.id === profileId ? { ...p, name } : p
  )
}

async function handleRegenerateInvite(profileId: string): Promise<string> {
  const { data, error } = await supabase.rpc('regenerate_invite_code', {
    p_profile_id: profileId,
  })
  if (error) throw error
  const code = String(data ?? '')
  profiles.value = profiles.value.map((p) =>
    p.id === profileId ? { ...p, invite_code: code } : p
  )
  return code
}

async function handleRemoveMember(profileId: string, userId: string) {
  const { error } = await supabase
    .from('profile_members')
    .delete()
    .eq('profile_id', profileId)
    .eq('user_id', userId)
  if (error) throw error
  members.value = members.value.filter((m) => m.user_id !== userId)
  allSwipes.value = allSwipes.value.filter((s) => s.user_id !== userId)
}

async function handleLeaveShared(profileId: string) {
  const uid = currentUserId.value
  if (!uid) return
  const personalId = personalProfile.value?.id
  const { error } = await supabase
    .from('profile_members')
    .delete()
    .eq('profile_id', profileId)
    .eq('user_id', uid)
  if (error) throw error
  await loadProfiles(personalId)
}

async function handleDeleteShared(profileId: string) {
  const personalId = personalProfile.value?.id
  const { error } = await supabase
    .from('profiles')
    .delete()
    .eq('id', profileId)
  if (error) throw error
  await loadProfiles(personalId)
}

async function handleCompleteOnboarding(payload: {
  displayName: string
  genres: string[]
}) {
  const uid = currentUserId.value
  if (uid) localStorage.setItem(`swiper:onboarded:${uid}`, '1')
  showOnboarding.value = false
  if (payload.displayName) {
    await handleUpdateDisplayName(payload.displayName)
  }
  if (payload.genres.length > 0) {
    await applyVibeBoost(payload.genres, discoveryFilters.value)
  }
}

function handleSkipOnboarding() {
  const uid = currentUserId.value
  if (uid) localStorage.setItem(`swiper:onboarded:${uid}`, '1')
  showOnboarding.value = false
}

async function submitNewPassword() {
  resetPasswordError.value = null
  if (newPassword.value.length < 6) {
    resetPasswordError.value = 'Password must be at least 6 characters.'
    return
  }
  resettingPassword.value = true
  try {
    const { error } = await supabase.auth.updateUser({ password: newPassword.value })
    if (error) throw error
    showPasswordReset.value = false
    newPassword.value = ''
    showToast('Password updated!')
  } catch (e) {
    resetPasswordError.value =
      e instanceof Error ? e.message : 'Could not update password.'
  } finally {
    resettingPassword.value = false
  }
}

async function handleSignOut() {
  profileLoadSeq++
  deckLoadSeq++
  forYouSeq++
  bootstrappedUserId = null
  inFlightMoreSeq = null
  unsubscribeRealtime()
  await supabase.auth.signOut()
  profiles.value = []
  activeProfileId.value = ''
  loadedProfileId.value = ''
  loadingProfiles.value = false
  loadingProfileData.value = false
  loadingDeck.value = false
  loadingMore.value = false
  loadingForYou.value = false
  catalogMode.value = 'tmdb'
  allSwipes.value = []
  memberWeights.value = []
  members.value = []
  pinnedCardKeys.value = []
  catalog.value = []
  forYouCatalog.value = []
  forYouLoadedForProfile.value = ''
  forYouPage.value = 1
  hasMoreForYou.value = true
  nextPage.value = 1
  hasMorePages.value = true
  boostedGenres.value = []
  discoveryFilters.value = { ...DEFAULT_FILTERS }
  undoStack.value = []
  enrichingKeys.clear()
  activeTab.value = 'discover'
  deckInitialized.value = false
}

function selectProfile(id: string) {
  activeProfileId.value = id
  showSwitcher.value = false
}

async function handleAuthenticated() {
  if (!session.value) {
    const { data } = await supabase.auth.getSession()
    session.value = data.session
  }
  await bootstrapSession()
}

watch(activeProfileId, (id) => {
  if (id) {
    void activateProfile(id)
  }
})

watch(activeTab, (tab) => {
  if (
    tab === 'picks' &&
    session.value &&
    !isProfileLoading.value &&
    activeProfileId.value &&
    mySwipes.value.length >= 20 &&
    forYouLoadedForProfile.value !== activeProfileId.value
  ) {
    void fetchForYouPool(true)
  }
})

watch(mediaFilter, () => {
  if (!session.value || isDeckLoading.value) return
  pinnedCardKeys.value = []
  syncPinnedCards(rankedDeck.value, true)
  void ensureDeckDepth(10, 3)
})

onMounted(async () => {
  // Capture ?join=CODE deep links for inviting partners
  const params = new URLSearchParams(window.location.search)
  const joinCode = params.get('join')
  if (joinCode && joinCode.trim()) {
    localStorage.setItem('swiper:pendingJoinCode', joinCode.trim().toUpperCase())
    params.delete('join')
    const nextSearch = params.toString()
    const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
    window.history.replaceState({}, '', cleanUrl)
  }

  const { data } = await supabase.auth.getSession()
  session.value = data.session
  authReady.value = true

  supabase.auth.onAuthStateChange((event, nextSession) => {
    session.value = nextSession
    if (event === 'PASSWORD_RECOVERY') {
      showPasswordReset.value = true
    }
    if (nextSession && event === 'SIGNED_IN') {
      void bootstrapSession()
    } else if (!nextSession) {
      bootstrappedUserId = null
      unsubscribeRealtime()
    }
  })

  if (session.value) {
    await bootstrapSession()
  }
})

onUnmounted(() => {
  unsubscribeRealtime()
  if (toastTimer) clearTimeout(toastTimer)
})
</script>

<template>
  <div v-if="!authReady" class="flex h-full items-center justify-center bg-zinc-950">
    <Flame class="h-8 w-8 animate-pulse text-amber-400" />
  </div>

  <AuthView v-else-if="!session" @authenticated="handleAuthenticated" />

  <div v-else class="flex h-full flex-col overflow-hidden bg-zinc-950">
    <!-- Header -->
    <header
      class="sticky top-0 z-30 flex items-center justify-between gap-1.5 border-b border-white/[0.06] bg-zinc-950 px-3 pb-2.5 pt-safe sm:gap-2 sm:px-4"
    >
      <!-- Profile Switcher Pill -->
      <div class="relative min-w-0">
        <button
          type="button"
          :disabled="loadingProfiles && !activeProfile"
          class="flex items-center gap-1.5 rounded-full border border-white/10 bg-zinc-900 py-1.5 pl-2.5 pr-2.5 text-xs font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-80"
          @click="showSwitcher = !showSwitcher"
        >
          <template v-if="loadingProfiles && !activeProfile">
            <span class="h-3.5 w-3.5 shrink-0 animate-pulse rounded-full bg-white/10" />
            <span class="h-3.5 w-16 animate-pulse rounded-full bg-white/10" />
          </template>
          <template v-else>
            <Users
              v-if="activeProfile?.type === 'shared'"
              class="h-3.5 w-3.5 shrink-0 text-emerald-400"
            />
            <User v-else class="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span class="max-w-[84px] truncate sm:max-w-[130px]">{{
              activeProfile?.name ?? 'Profile'
            }}</span>
          </template>
          <ChevronDown class="h-3.5 w-3.5 shrink-0 text-zinc-400" />
        </button>

        <!-- Dropdown -->
        <div
          v-if="showSwitcher"
          class="absolute left-0 top-11 z-40 w-56 rounded-2xl border border-white/10 bg-zinc-900/95 p-1.5 shadow-2xl backdrop-blur-xl"
        >
          <button
            v-for="p in profiles"
            :key="p.id"
            type="button"
            class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition"
            :class="
              p.id === activeProfileId
                ? 'bg-white/10 text-white'
                : 'text-zinc-300 hover:bg-white/5'
            "
            @click="selectProfile(p.id)"
          >
            <Users
              v-if="p.type === 'shared'"
              class="h-3.5 w-3.5 shrink-0 text-emerald-400"
            />
            <User v-else class="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span class="truncate">{{ p.name }}</span>
          </button>
          <div class="my-1 border-t border-white/10" />
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-amber-300 transition hover:bg-white/5"
            @click="showSwitcher = false; activeTab = 'profiles'"
          >
            Manage or join spaces…
          </button>
        </div>
      </div>

      <!-- Search + Vibes + Movies | Series | Both Toggle -->
      <div class="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 bg-zinc-900 text-zinc-200 transition hover:bg-zinc-800"
          title="Search & log titles"
          aria-label="Search and log titles"
          @click="showSearch = true"
        >
          <Search class="h-3.5 w-3.5" />
        </button>

        <template v-if="activeTab === 'discover' || activeTab === 'picks'">
          <button
            type="button"
            class="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition"
            :class="
              hasActiveTune
                ? 'border-amber-400/50 bg-amber-400/20 text-amber-300'
                : 'border-white/15 bg-zinc-900 text-zinc-200 hover:bg-zinc-800'
            "
            title="Tune genres & filters"
            aria-label="Tune genres and filters"
            @click="showVibePicker = true"
          >
            <SlidersHorizontal class="h-3.5 w-3.5" />
            <span
              v-if="hasActiveTune"
              class="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-400"
            />
          </button>

          <div
            class="flex shrink-0 items-center rounded-full border border-white/10 bg-zinc-900 p-0.5 text-[11px] font-semibold"
          >
            <button
              type="button"
              class="flex items-center gap-1 rounded-full px-2 py-1 transition sm:px-2.5"
              :class="
                mediaFilter === 'both'
                  ? 'bg-white text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-200'
              "
              @click="mediaFilter = 'both'"
            >
              <Layers class="hidden h-3 w-3 sm:block" />
              All
            </button>
            <button
              type="button"
              class="flex items-center gap-1 rounded-full px-2 py-1 transition sm:px-2.5"
              :class="
                mediaFilter === 'movie'
                  ? 'bg-white text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-200'
              "
              @click="mediaFilter = 'movie'"
            >
              <Film class="hidden h-3 w-3 sm:block" />
              Film
            </button>
            <button
              type="button"
              class="flex items-center gap-1 rounded-full px-2 py-1 transition sm:px-2.5"
              :class="
                mediaFilter === 'tv'
                  ? 'bg-white text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-200'
              "
              @click="mediaFilter = 'tv'"
            >
              <Tv class="hidden h-3 w-3 sm:block" />
              TV
            </button>
          </div>
        </template>
      </div>
    </header>

    <!-- Backdrop for closing switcher -->
    <div
      v-if="showSwitcher"
      class="fixed inset-0 z-20"
      @click="showSwitcher = false"
    />

    <!-- Main View -->
    <main class="min-h-0 flex-1 overflow-hidden">
      <SwipeDeck
        v-if="activeTab === 'discover'"
        :deck="displayedDeck"
        :can-undo="undoStack.length > 0"
        :catalog-mode="catalogMode"
        :loading="isDeckLoading"
        :loading-more="loadingMore"
        :has-more-pages="hasMorePages"
        :initialized="deckInitialized"
        :media-filter="mediaFilter"
        @swipe="handleSwipe"
        @undo="handleUndo"
        @reset-skips="handleResetSkips"
        @load-more="ensureDeckDepth(12, 4)"
      />

      <RecommendationsView
        v-else-if="activeTab === 'picks'"
        :active-profile="activeProfile"
        :deck="forYouDeck"
        :all-swipes="allSwipes"
        :member-weights="memberWeights"
        :swipe-count="mySwipes.length"
        :loading="isProfileLoading"
        :loading-more="loadingForYou"
        :has-more-pages="hasMoreForYou"
        @swipe="handleSwipe"
        @load-more="fetchForYouPool(false)"
        @refresh="fetchForYouPool(true)"
        @go-discover="activeTab = 'discover'"
      />

      <WatchlistView
        v-else-if="activeTab === 'library'"
        :active-profile="activeProfile"
        :my-swipes="mySwipes"
        :all-swipes="allSwipes"
        :current-user-id="currentUserId"
        :member-count="members.length"
        :members="members"
        :loading="isProfileLoading"
        @remove-swipe="handleRemoveSwipe"
        @update-swipe="handleUpdateSwipeAction"
      />

      <ProfilesView
        v-else
        :profiles="profiles"
        :active-profile-id="activeProfileId"
        :members="members"
        :user-email="userEmail"
        :display-name="currentDisplayName"
        :saving-display-name="savingDisplayName"
        :display-name-error="displayNameError"
        :display-name-saved-at="displayNameSavedAt"
        :current-user-id="currentUserId"
        :active-weights="myWeights"
        :all-swipes="allSwipes"
        :swipe-count="mySwipes.length"
        :loading="isProfileLoading"
        @select="selectProfile"
        @update-display-name="handleUpdateDisplayName"
        @create-shared="handleCreateShared"
        @join-shared="handleJoinShared"
        @rename-shared="handleRenameShared"
        @regenerate-invite="handleRegenerateInvite"
        @remove-member="handleRemoveMember"
        @leave-shared="handleLeaveShared"
        @delete-shared="handleDeleteShared"
        @sign-out="handleSignOut"
      />
    </main>

    <!-- Floating Toast -->
    <div
      v-if="toast"
      class="pointer-events-none fixed left-1/2 top-16 z-50 -translate-x-1/2 rounded-full border px-4 py-2 text-xs font-semibold shadow-2xl backdrop-blur-md"
      :class="
        toast.kind === 'err'
          ? 'border-rose-400/40 bg-rose-950/90 text-rose-200'
          : 'border-emerald-400/40 bg-zinc-900/95 text-emerald-200'
      "
    >
      {{ toast.text }}
    </div>

    <!-- Bottom Tab Bar -->
    <nav
      class="grid grid-cols-4 border-t border-white/[0.06] bg-zinc-950/95 px-2 pt-2 backdrop-blur-md pb-safe"
    >
      <button
        type="button"
        class="flex flex-col items-center gap-1 py-1 text-[11px] font-medium transition"
        :class="
          activeTab === 'discover' ? 'text-amber-400' : 'text-zinc-500 hover:text-zinc-300'
        "
        @click="activeTab = 'discover'"
      >
        <Flame class="h-5 w-5" />
        <span>Discover</span>
      </button>

      <button
        type="button"
        class="relative flex flex-col items-center gap-1 py-1 text-[11px] font-medium transition"
        :class="
          activeTab === 'picks' ? 'text-amber-400' : 'text-zinc-500 hover:text-zinc-300'
        "
        @click="activeTab = 'picks'"
      >
        <Sparkles class="h-5 w-5" />
        <span>For You</span>
      </button>

      <button
        type="button"
        class="flex flex-col items-center gap-1 py-1 text-[11px] font-medium transition"
        :class="
          activeTab === 'library' ? 'text-amber-400' : 'text-zinc-500 hover:text-zinc-300'
        "
        @click="activeTab = 'library'"
      >
        <Bookmark class="h-5 w-5" />
        <span>{{ activeProfile?.type === 'shared' ? 'Matches' : 'Watchlist' }}</span>
      </button>

      <button
        type="button"
        class="flex flex-col items-center gap-1 py-1 text-[11px] font-medium transition"
        :class="
          activeTab === 'profiles' ? 'text-amber-400' : 'text-zinc-500 hover:text-zinc-300'
        "
        @click="activeTab = 'profiles'"
      >
        <Users class="h-5 w-5" />
        <span>Profiles</span>
      </button>
    </nav>

    <!-- Search Modal -->
    <SearchModal
      v-if="showSearch"
      :my-swipes="mySwipes"
      @close="showSearch = false"
      @action="handleUpdateSwipeAction"
      @remove="handleRemoveMedia"
    />

    <!-- Vibe / Genre & Filter Picker Modal -->
    <VibePickerModal
      v-if="showVibePicker"
      :active-genres="boostedGenres"
      :active-filters="discoveryFilters"
      @close="showVibePicker = false"
      @apply="applyVibeBoost"
    />

    <!-- Onboarding Modal -->
    <OnboardingModal
      v-if="showOnboarding"
      :initial-display-name="currentDisplayName"
      @complete="handleCompleteOnboarding"
      @skip="handleSkipOnboarding"
    />

    <!-- Password Recovery Modal -->
    <div
      v-if="showPasswordReset"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-5 backdrop-blur-md"
    >
      <form
        class="w-full max-w-xs space-y-4 rounded-[28px] border border-white/10 bg-zinc-900 p-6 shadow-2xl"
        @submit.prevent="submitNewPassword"
      >
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2 text-amber-400">
            <KeyRound class="h-4 w-4" />
            <h3 class="text-sm font-bold text-white">Set new password</h3>
          </div>
          <button
            type="button"
            class="text-zinc-400 hover:text-white"
            @click="showPasswordReset = false"
          >
            <X class="h-4 w-4" />
          </button>
        </div>
        <input
          v-model="newPassword"
          type="password"
          minlength="6"
          required
          placeholder="New password (6+ chars)"
          class="w-full rounded-xl border border-white/10 bg-zinc-950/70 px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 outline-none focus:border-amber-400/60"
        />
        <p v-if="resetPasswordError" class="text-xs text-rose-300">
          {{ resetPasswordError }}
        </p>
        <button
          type="submit"
          :disabled="resettingPassword"
          class="w-full rounded-xl bg-amber-400 py-2.5 text-sm font-semibold text-zinc-950 disabled:opacity-50"
        >
          {{ resettingPassword ? 'Saving…' : 'Update password' }}
        </button>
      </form>
    </div>

    <!-- Realtime Match Modal -->
    <MatchModal
      v-if="matchAlert"
      :match="matchAlert"
      @close="matchAlert = null"
      @view-matches="matchAlert = null; activeTab = 'library'"
    />
  </div>

  <!-- App Update Banner -->
  <div
    v-if="updateBannerVisible"
    class="fixed inset-x-4 z-50 mx-auto max-w-sm"
    :class="
      session
        ? 'bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))]'
        : 'bottom-6'
    "
    role="status"
    aria-live="polite"
  >
    <div
      class="flex items-center justify-between gap-2.5 rounded-2xl border border-amber-400/35 bg-zinc-900/95 px-3.5 py-2.5 shadow-2xl backdrop-blur-xl"
    >
      <div class="flex min-w-0 items-center gap-2">
        <RefreshCw
          class="h-4 w-4 shrink-0 text-amber-300"
          :class="applyingUpdate ? 'animate-spin' : ''"
        />
        <span class="truncate text-xs font-medium text-zinc-100">
          New version available
        </span>
      </div>
      <div class="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          :disabled="applyingUpdate"
          class="rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-60"
          @click="applyAppUpdate"
        >
          {{ applyingUpdate ? 'Updating…' : 'Update' }}
        </button>
        <button
          type="button"
          class="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-white/10 hover:text-white"
          aria-label="Dismiss update notice"
          @click="dismissUpdateBanner"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  </div>
</template>
