<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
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
} from 'lucide-vue-next'
import { supabase } from './lib/supabase'
import { fetchMediaCatalog, fetchForYouCatalog, enrichMediaBatch } from './lib/tmdb'
import {
  applySwipeToWeights,
  buildRankedDeck,
  emptyWeights,
  getDislikedGenres,
  getMemberSeedGroups,
  getTopAffinityGenres,
  getTopSeedSwipes,
  normalizeWeights,
  rebuildWeightsFromSwipes,
} from './lib/recommender'
import type {
  AppTab,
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
import RecommendationsView from './components/RecommendationsView.vue'
import WatchlistView from './components/WatchlistView.vue'
import ProfilesView from './components/ProfilesView.vue'
import MatchModal from './components/MatchModal.vue'
import VibePickerModal from './components/VibePickerModal.vue'

const session = ref<Session | null>(null)
const authReady = ref(false)
const activeTab = ref<AppTab>('discover')
const mediaFilter = ref<MediaFilter>('both')

const profiles = ref<Profile[]>([])
const activeProfileId = ref<string>('')
const members = ref<ProfileMember[]>([])
const showSwitcher = ref(false)

const catalog = ref<MediaItem[]>([])
const catalogMode = ref<'tmdb' | 'mock'>('mock')
const loadingDeck = ref(false)
const loadingMore = ref(false)
const deckInitialized = ref(false)
const nextPage = ref(1)
const hasMorePages = ref(true)
const pinnedCardKeys = ref<string[]>([])
const PINNED_STACK_SIZE = 3

const forYouCatalog = ref<MediaItem[]>([])
const loadingForYou = ref(false)
const forYouPage = ref(1)
const hasMoreForYou = ref(true)
const forYouLoadedForProfile = ref('')

const allSwipes = ref<SwipeRecord[]>([])
const memberWeights = ref<TasteWeights[]>([])
const undoStack = ref<Array<{ item: MediaItem; previousAction?: SwipeAction }>>([])
const matchAlert = ref<MatchAlert | null>(null)
const showVibePicker = ref(false)
const boostedGenres = ref<string[]>([])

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

const rankedDeck = computed(() =>
  buildRankedDeck({
    catalog: catalog.value,
    filter: mediaFilter.value,
    mySwipedKeys: mySwipedKeys.value,
    partnerPositiveKeys: partnerPositiveKeys.value,
    memberWeights: memberWeights.value,
    isShared: activeProfile.value?.type === 'shared',
    allSwipes: allSwipes.value,
    boostedGenres: boostedGenres.value,
    includeExplore: true,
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

watch(rankedDeck, (list) => syncPinnedCards(list), { immediate: true })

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
    memberWeights: memberWeights.value,
    isShared: activeProfile.value?.type === 'shared',
    allSwipes: allSwipes.value,
    boostedGenres: boostedGenres.value,
    includeExplore: false,
  })
})

function roundRobinSeeds(
  groups: Array<Array<{ id: number; title: string }>>,
  limit = 10
): Array<{ id: number; title: string }> {
  const picked: Array<{ id: number; title: string }> = []
  const used = new Set<number>()
  let round = 0
  while (picked.length < limit) {
    let addedAny = false
    for (const group of groups) {
      if (picked.length >= limit) break
      const candidate = group[round]
      if (!candidate) continue
      addedAny = true
      if (used.has(candidate.id)) continue
      used.add(candidate.id)
      picked.push(candidate)
    }
    if (!addedAny) break
    round += 1
  }
  return picked
}

function getTasteHints() {
  const fromAffinity = getTopAffinityGenres(allSwipes.value, 3)
  const genres = [...new Set([...boostedGenres.value, ...fromAffinity])].slice(0, 4)
  const excludeGenres = getDislikedGenres(allSwipes.value, genres, 3)
  const movieGroups = getMemberSeedGroups(allSwipes.value, 'movie', 8)
  const tvGroups = getMemberSeedGroups(allSwipes.value, 'tv', 8)
  const seedMovies =
    movieGroups.length > 1
      ? roundRobinSeeds(movieGroups, 10).map((s) => s.id)
      : getTopSeedSwipes(allSwipes.value, 'movie', 10).map((s) => s.id)
  const seedTv =
    tvGroups.length > 1
      ? roundRobinSeeds(tvGroups, 10).map((s) => s.id)
      : getTopSeedSwipes(allSwipes.value, 'tv', 10).map((s) => s.id)
  const memberSeedMovies = movieGroups.map((g) => g.map((s) => s.id))
  const memberSeedTv = tvGroups.map((g) => g.map((s) => s.id))
  const excludeKeys = [...mySwipedKeys.value].slice(0, 2000)
  return { genres, excludeGenres, seedMovies, seedTv, memberSeedMovies, memberSeedTv, excludeKeys }
}

function getForYouHints() {
  const fromAffinity = getTopAffinityGenres(allSwipes.value, 3)
  const genres = [...new Set([...boostedGenres.value, ...fromAffinity])].slice(0, 4)
  const excludeGenres = getDislikedGenres(allSwipes.value, genres, 3)
  const movieGroups = getMemberSeedGroups(allSwipes.value, 'movie', 8)
  const tvGroups = getMemberSeedGroups(allSwipes.value, 'tv', 8)
  const seedMovies =
    movieGroups.length > 1
      ? roundRobinSeeds(movieGroups, 10)
      : getTopSeedSwipes(allSwipes.value, 'movie', 10)
  const seedTv =
    tvGroups.length > 1
      ? roundRobinSeeds(tvGroups, 10)
      : getTopSeedSwipes(allSwipes.value, 'tv', 10)
  const memberSeedMovies = movieGroups.map((g) => g.map((s) => s.id))
  const memberSeedTv = tvGroups.map((g) => g.map((s) => s.id))
  const excludeKeys = [...mySwipedKeys.value].slice(0, 2000)
  return { genres, excludeGenres, seedMovies, seedTv, memberSeedMovies, memberSeedTv, excludeKeys }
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
  if (loadingForYou.value) return
  if (reset) {
    forYouPage.value = 1
    hasMoreForYou.value = true
  } else if (!hasMoreForYou.value) {
    return
  }

  loadingForYou.value = true
  try {
    const pageToFetch = forYouPage.value
    const res = await fetchForYouCatalog('both', {
      page: pageToFetch,
      ...getForYouHints(),
    })
    if (res.mode === 'tmdb' && res.items.length > 0) {
      mergeForYouItems(res.items)
      forYouPage.value = pageToFetch + 1
      forYouLoadedForProfile.value = activeProfileId.value
      void enrichForYouTop(12)
    } else if (res.mode === 'mock') {
      hasMoreForYou.value = false
    } else {
      hasMoreForYou.value = false
    }
  } finally {
    loadingForYou.value = false
  }
}

async function enrichForYouTop(maxItems = 12) {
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
  if (enriched.length === 0) return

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

async function applyVibeBoost(selected: string[]) {
  boostedGenres.value = selected
  showVibePicker.value = false

  const profile = activeProfile.value
  const targetId = personalProfile.value?.id ?? profile?.id
  const uid = currentUserId.value
  if (profile && targetId && uid) {
    localStorage.setItem(`swiper:boosted:${profile.id}`, JSON.stringify(selected))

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

  // Immediately pull a fresh page tuned to the selected vibes
  hasMorePages.value = true
  pinnedCardKeys.value = []
  loadingDeck.value = true
  try {
    const res = await fetchMediaCatalog('both', {
      page: 1,
      ...getTasteHints(),
    })
    catalogMode.value = res.mode
    mergeCatalogItems(res.items)
    syncPinnedCards(rankedDeck.value, true)
    void enrichUpcomingCandidates(12)
  } finally {
    loadingDeck.value = false
  }
  if (activeTab.value === 'picks') {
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

async function fetchNextCatalogPage(): Promise<boolean> {
  if (loadingMore.value || !hasMorePages.value) return false
  loadingMore.value = true
  try {
    const pageToFetch = nextPage.value
    const hints = getTasteHints()
    const res = await fetchMediaCatalog('both', {
      page: pageToFetch,
      ...hints,
    })
    catalogMode.value = res.mode
    if (res.mode === 'mock') {
      if (pageToFetch === 1) mergeCatalogItems(res.items)
      hasMorePages.value = false
      return false
    }
    nextPage.value = pageToFetch + 1
    if (res.items.length === 0) {
      hasMorePages.value = false
      return false
    }
    mergeCatalogItems(res.items)
    return true
  } finally {
    loadingMore.value = false
  }
}

const enrichingKeys = new Set<string>()

async function enrichUpcomingCandidates(maxItems = 12) {
  if (catalogMode.value !== 'tmdb') return
  const targets = rankedDeck.value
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
  if (enriched.length === 0) return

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

async function ensureDeckDepth(minCards = 12, maxPages = 4) {
  let fetched = 0
  while (
    rankedDeck.value.length < minCards &&
    hasMorePages.value &&
    fetched < maxPages
  ) {
    const ok = await fetchNextCatalogPage()
    if (!ok) break
    fetched++
  }
  void enrichUpcomingCandidates(12)
}

async function loadCatalog() {
  loadingDeck.value = catalog.value.length === 0
  try {
    nextPage.value = 1
    hasMorePages.value = true
    await ensureDeckDepth(15, 3)
  } finally {
    deckInitialized.value = true
    loadingDeck.value = false
  }
}

async function loadProfiles() {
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
  const match = profiles.value.find((p) => p.id === stored)
  if (match) {
    activeProfileId.value = match.id
  } else if (profiles.value[0]) {
    activeProfileId.value = profiles.value[0].id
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

async function loadProfileData(profileId: string) {
  if (!profileId || !session.value) return
  undoStack.value = []
  localStorage.setItem('swiper:activeProfileId', profileId)
  try {
    const savedBoost = localStorage.getItem(`swiper:boosted:${profileId}`)
    boostedGenres.value = savedBoost ? JSON.parse(savedBoost) : []
  } catch {
    boostedGenres.value = []
  }

  const targetProfile = profiles.value.find((p) => p.id === profileId)
  const myPersonalId = personalProfile.value?.id ?? profileId

  if (targetProfile?.type === 'shared') {
    const membersRes = await supabase
      .from('profile_members')
      .select('*')
      .eq('profile_id', profileId)

    members.value = (membersRes.data ?? []) as ProfileMember[]
    const memberUserIds = members.value.map((m) => m.user_id)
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

    members.value = (membersRes.data ?? []) as ProfileMember[]
    allSwipes.value = swipesList
    memberWeights.value = (weightsRes.data ?? []).map((w) =>
      normalizeWeights(w as Partial<TasteWeights> & { profile_id: string; user_id: string })
    )
  }

  subscribeRealtime()
}

async function handleSwipe(item: ScoredMediaItem, action: SwipeAction) {
  const profile = activeProfile.value
  const targetId = personalProfile.value?.id
  const uid = currentUserId.value
  if (!profile || !targetId || !uid) return

  const snapshot: MediaItem = {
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
    release_year: item.release_year,
    runtime: item.runtime,
    vote_average: item.vote_average,
    popularity: item.popularity,
    original_language: item.original_language,
    source: item.source,
    accent: item.accent,
  }

  // Optimistic local update
  const now = new Date().toISOString()
  const optimistic: SwipeRecord = {
    id: `temp-${Date.now()}`,
    profile_id: targetId,
    user_id: uid,
    media_type: item.media_type,
    tmdb_id: item.tmdb_id,
    action,
    media_snapshot: snapshot,
    created_at: now,
    updated_at: now,
  }
  allSwipes.value = [optimistic, ...allSwipes.value]
  undoStack.value.push({ item: snapshot })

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

  // Update taste weights optimistically (always on user's single personal profile)
  const baseWeights =
    memberWeights.value.find((w) => w.user_id === uid) ??
    emptyWeights(targetId, uid)
  const nextWeights = applySwipeToWeights(baseWeights, snapshot, action)
  const wIdx = memberWeights.value.findIndex((w) => w.user_id === uid)
  if (wIdx >= 0) {
    memberWeights.value[wIdx] = nextWeights
  } else {
    memberWeights.value.push(nextWeights)
  }

  // Persist swipe + weights to personal profile (single source of truth)
  const { data: saved } = await supabase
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

  if (saved) {
    const sIdx = allSwipes.value.findIndex((s) => s.id === optimistic.id)
    if (sIdx >= 0) allSwipes.value[sIdx] = saved as SwipeRecord
  }

  await supabase.from('taste_weights').upsert(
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

  // Quietly prefetch & enrich upcoming TMDB titles
  void ensureDeckDepth(12, 2)
}

async function handleUndo() {
  const last = undoStack.value.pop()
  const targetId = personalProfile.value?.id
  const uid = currentUserId.value
  if (!last || !targetId || !uid) return

  const undoneKey = mediaKey(last.item)
  pinnedCardKeys.value = [
    undoneKey,
    ...pinnedCardKeys.value.filter((k) => k !== undoneKey),
  ].slice(0, PINNED_STACK_SIZE)

  allSwipes.value = allSwipes.value.filter(
    (s) =>
      !(
        s.user_id === uid &&
        s.media_type === last.item.media_type &&
        s.tmdb_id === last.item.tmdb_id
      )
  )

  await supabase
    .from('swipes')
    .delete()
    .eq('profile_id', targetId)
    .eq('user_id', uid)
    .eq('media_type', last.item.media_type)
    .eq('tmdb_id', last.item.tmdb_id)

  // Rebuild weights from remaining personal swipes
  const rebuilt = rebuildWeightsFromSwipes(
    targetId,
    uid,
    mySwipes.value
  )
  const wIdx = memberWeights.value.findIndex((w) => w.user_id === uid)
  if (wIdx >= 0) {
    memberWeights.value[wIdx] = rebuilt
  } else {
    memberWeights.value.push(rebuilt)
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

  pinnedCardKeys.value = []
  allSwipes.value = allSwipes.value.filter(
    (s) => !(s.user_id === uid && s.action === 'skip')
  )
  await supabase
    .from('swipes')
    .delete()
    .eq('profile_id', targetId)
    .eq('user_id', uid)
    .eq('action', 'skip')
}

async function handleRemoveSwipe(swipe: SwipeRecord) {
  const targetId = personalProfile.value?.id
  const uid = currentUserId.value
  if (!targetId || !uid) return

  allSwipes.value = allSwipes.value.filter((s) => s.id !== swipe.id)
  await supabase.from('swipes').delete().eq('id', swipe.id)

  const rebuilt = rebuildWeightsFromSwipes(targetId, uid, mySwipes.value)
  const wIdx = memberWeights.value.findIndex((w) => w.user_id === uid)
  if (wIdx >= 0) memberWeights.value[wIdx] = rebuilt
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
  await loadProfiles()
  if (data?.id) {
    activeProfileId.value = data.id
  }
}

async function handleJoinShared(code: string) {
  const { data, error } = await supabase.rpc('join_shared_profile', {
    p_invite_code: code,
  })
  if (error) throw error
  await loadProfiles()
  if (data?.id) {
    activeProfileId.value = data.id
  }
}

async function handleLeaveShared(profileId: string) {
  const uid = currentUserId.value
  if (!uid) return
  const { error } = await supabase
    .from('profile_members')
    .delete()
    .eq('profile_id', profileId)
    .eq('user_id', uid)
  if (error) throw error
  await loadProfiles()
  const personal = profiles.value.find((p) => p.type === 'personal')
  if (personal) activeProfileId.value = personal.id
}

async function handleDeleteShared(profileId: string) {
  const { error } = await supabase
    .from('profiles')
    .delete()
    .eq('id', profileId)
  if (error) throw error
  await loadProfiles()
  const personal = profiles.value.find((p) => p.type === 'personal')
  if (personal) activeProfileId.value = personal.id
}

async function handleSignOut() {
  unsubscribeRealtime()
  await supabase.auth.signOut()
  profiles.value = []
  activeProfileId.value = ''
  allSwipes.value = []
  memberWeights.value = []
  members.value = []
  pinnedCardKeys.value = []
  deckInitialized.value = false
}

function selectProfile(id: string) {
  activeProfileId.value = id
  showSwitcher.value = false
}

watch(activeProfileId, async (id) => {
  if (id) {
    pinnedCardKeys.value = []
    await loadProfileData(id)
    syncPinnedCards(rankedDeck.value, true)
    void ensureDeckDepth(12, 3)
    if (activeTab.value === 'picks') {
      void fetchForYouPool(true)
    }
  }
})

watch(activeTab, (tab) => {
  if (
    tab === 'picks' &&
    session.value &&
    mySwipes.value.length >= 20 &&
    forYouLoadedForProfile.value !== activeProfileId.value
  ) {
    void fetchForYouPool(true)
  }
})

watch(mediaFilter, () => {
  pinnedCardKeys.value = []
  syncPinnedCards(rankedDeck.value, true)
  if (session.value) {
    void ensureDeckDepth(10, 3)
  }
})

onMounted(async () => {
  const { data } = await supabase.auth.getSession()
  session.value = data.session
  authReady.value = true

  supabase.auth.onAuthStateChange((event, nextSession) => {
    const hadSession = Boolean(session.value)
    session.value = nextSession
    if (nextSession && event === 'SIGNED_IN' && !hadSession) {
      loadProfiles()
      loadCatalog()
    } else if (!nextSession) {
      unsubscribeRealtime()
    }
  })

  if (session.value) {
    await Promise.all([loadProfiles(), loadCatalog()])
  }
})

onUnmounted(() => unsubscribeRealtime())
</script>

<template>
  <div v-if="!authReady" class="flex h-full items-center justify-center bg-zinc-950">
    <Flame class="h-8 w-8 animate-pulse text-amber-400" />
  </div>

  <AuthView v-else-if="!session" @authenticated="loadProfiles" />

  <div v-else class="flex h-full flex-col overflow-hidden bg-zinc-950">
    <!-- Header -->
    <header
      class="sticky top-0 z-30 flex items-center justify-between gap-1.5 border-b border-white/[0.06] bg-zinc-950 px-3 pb-2.5 pt-safe sm:gap-2 sm:px-4"
    >
      <!-- Profile Switcher Pill -->
      <div class="relative min-w-0">
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-full border border-white/10 bg-zinc-900 py-1.5 pl-2.5 pr-2.5 text-xs font-semibold text-white transition hover:bg-zinc-800"
          @click="showSwitcher = !showSwitcher"
        >
          <Users
            v-if="activeProfile?.type === 'shared'"
            class="h-3.5 w-3.5 shrink-0 text-emerald-400"
          />
          <User v-else class="h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span class="max-w-[96px] truncate sm:max-w-[130px]">{{
            activeProfile?.name ?? 'Profile'
          }}</span>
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

      <!-- Movies | Series | Both Toggle + Vibes -->
      <div
        v-if="activeTab === 'discover' || activeTab === 'picks'"
        class="flex shrink-0 items-center gap-1.5"
      >
        <button
          type="button"
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition"
          :class="
            boostedGenres.length > 0
              ? 'border-amber-400/50 bg-amber-400/20 text-amber-300'
              : 'border-white/15 bg-zinc-900 text-zinc-200 hover:bg-zinc-800'
          "
          title="Tune genres & vibes"
          aria-label="Tune genres and vibes"
          @click="showVibePicker = true"
        >
          <SlidersHorizontal class="h-3.5 w-3.5" />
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
        :loading="loadingDeck"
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
        v-else-if="activeTab === 'picks' && activeProfile"
        :active-profile="activeProfile"
        :deck="forYouDeck"
        :all-swipes="allSwipes"
        :member-weights="memberWeights"
        :swipe-count="mySwipes.length"
        :loading-more="loadingForYou"
        :has-more-pages="hasMoreForYou"
        @swipe="handleSwipe"
        @load-more="fetchForYouPool(false)"
        @refresh="fetchForYouPool(true)"
        @go-discover="activeTab = 'discover'"
      />

      <WatchlistView
        v-else-if="activeTab === 'library' && activeProfile"
        :active-profile="activeProfile"
        :my-swipes="mySwipes"
        :all-swipes="allSwipes"
        :current-user-id="currentUserId"
        :member-count="members.length"
        @remove-swipe="handleRemoveSwipe"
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
        :swipe-count="mySwipes.length"
        @select="selectProfile"
        @update-display-name="handleUpdateDisplayName"
        @create-shared="handleCreateShared"
        @join-shared="handleJoinShared"
        @leave-shared="handleLeaveShared"
        @delete-shared="handleDeleteShared"
        @sign-out="handleSignOut"
      />
    </main>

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

    <!-- Vibe / Genre Picker Modal -->
    <VibePickerModal
      v-if="showVibePicker"
      :active-genres="boostedGenres"
      @close="showVibePicker = false"
      @apply="applyVibeBoost"
    />

    <!-- Realtime Match Modal -->
    <MatchModal
      v-if="matchAlert"
      :match="matchAlert"
      @close="matchAlert = null"
      @view-matches="matchAlert = null; activeTab = 'library'"
    />
  </div>
</template>
