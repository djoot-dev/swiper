<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import type { Session, RealtimeChannel } from '@supabase/supabase-js'
import { AnimatePresence, motion } from 'motion-v'
import { RefreshCw, X } from 'lucide-vue-next'
import { supabase } from './lib/supabase'
import { hapticSuccess, hapticUndo } from './lib/haptics'
import { clearAllCachedSwipes, writeCachedUserSwipes } from './lib/swipeCache'
import {
  getSwipeTimeMs,
  loadSwipesForUser,
  persistUserSwipesCache,
} from './lib/swipeLoader'
import {
  applyAppUpdate,
  applyingUpdate,
  dismissUpdateBanner,
  updateBannerVisible,
} from './lib/pwa'
import {
  detectBrowserRegion,
  getRegionLabel,
  preferredRegion,
  setPreferredRegion,
  syncRegionFromUserMetadata,
} from './lib/region'
import {
  applySwipeToWeights,
  emptyWeights,
  normalizeDiscoveryFilters,
  normalizeWeights,
  rebuildWeightsFromSwipes,
} from './lib/recommender'
import { useToast } from './composables/useToast'
import {
  DEFAULT_FILTERS,
  useDiscoveryFilters,
  type ActiveFilterChip,
} from './composables/useDiscoveryFilters'
import { mediaKey, useCatalogDecks } from './composables/useCatalogDecks'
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
import AppHeader from './components/AppHeader.vue'
import BottomTabBar from './components/BottomTabBar.vue'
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
const PasswordResetModal = defineAsyncComponent(
  () => import('./components/PasswordResetModal.vue')
)

const session = ref<Session | null>(null)
const authReady = ref(false)
const activeTab = ref<AppTab>('discover')
const mediaFilter = ref<MediaFilter>('both')

const profiles = ref<Profile[]>([])
const activeProfileId = ref<string>('')
const members = ref<ProfileMember[]>([])
const showSwitcher = ref(false)

const loadingProfiles = ref(false)
const loadingProfileData = ref(false)
const loadedProfileId = ref('')

let profileLoadSeq = 0
let bootstrappedUserId: string | null = null

const allSwipes = ref<SwipeRecord[]>([])
const memberWeights = ref<TasteWeights[]>([])
const undoStack = ref<Array<{ item: MediaItem; action: SwipeAction; previousSwipe?: SwipeRecord }>>([])
const lastUndone = ref<{ key: string; action: SwipeAction } | null>(null)
const matchAlert = ref<MatchAlert | null>(null)
const showVibePicker = ref(false)
const showSearch = ref(false)
const showOnboarding = ref(false)
const showPasswordReset = ref(false)

const { toast, showToast, triggerToastAction } = useToast()
const {
  boostedGenres,
  discoveryFilters,
  hasActiveTune,
  activeFilterChips,
  loadFiltersForProfile,
  saveFiltersForProfile,
  getFiltersAfterRemovingChip,
  resetFilters,
} = useDiscoveryFilters()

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

const detectedRegion = detectBrowserRegion()
const savingRegion = ref(false)
const regionSavedAt = ref(0)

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

const anyModalOpen = computed(
  () =>
    showSearch.value ||
    showVibePicker.value ||
    showOnboarding.value ||
    showPasswordReset.value ||
    Boolean(matchAlert.value)
)

const sharedMatchCount = computed(() => {
  if (activeProfile.value?.type !== 'shared') return 0
  const byMedia = new Map<string, Set<string>>()
  for (const s of allSwipes.value) {
    if (s.action !== 'like' && s.action !== 'watchlist') continue
    const key = `${s.media_type}:${s.tmdb_id}`
    const set = byMedia.get(key)
    if (set) set.add(s.user_id)
    else byMedia.set(key, new Set([s.user_id]))
  }
  let count = 0
  for (const set of byMedia.values()) {
    if (set.size >= 2) count++
  }
  return count
})

const isProfileLoading = computed(
  () =>
    loadingProfiles.value ||
    loadingProfileData.value ||
    (Boolean(activeProfileId.value) && loadedProfileId.value !== activeProfileId.value)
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

const decks = useCatalogDecks({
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
})

const isDeckLoading = computed(
  () => isProfileLoading.value || decks.loadingDeck.value || !decks.deckInitialized.value
)

function removeFilterChip(chip: ActiveFilterChip) {
  const { genres, filters } = getFiltersAfterRemovingChip(chip)
  void applyVibeBoost(genres, filters)
}

function clearAllFilters() {
  void applyVibeBoost([], { ...DEFAULT_FILTERS })
}

async function applyVibeBoost(selected: string[], nextFilters: DiscoveryFilters) {
  boostedGenres.value = selected
  discoveryFilters.value = normalizeDiscoveryFilters(nextFilters)
  showVibePicker.value = false

  const profile = activeProfile.value
  const targetId = personalProfile.value?.id ?? profile?.id
  const uid = currentUserId.value
  if (profile && targetId && uid) {
    saveFiltersForProfile(profile.id, selected, discoveryFilters.value)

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

  await decks.reloadForFilters()
  if (activeTab.value === 'picks' && mySwipes.value.length >= 20) {
    void decks.fetchForYouPool(true)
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
  if (!uid || !decks.deckInitialized.value) return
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
  decks.loadingDeck.value = true
  decks.deckInitialized.value = false
  try {
    const joinedId = await tryAutoJoinPendingInvite()
    if (bootstrappedUserId !== uid) return
    await loadProfiles(joinedId)
  } finally {
    if (bootstrappedUserId === uid) {
      loadingProfiles.value = false
      if (!activeProfileId.value) {
        decks.loadingDeck.value = false
        decks.deckInitialized.value = true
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
          allSwipes.value = allSwipes.value.map((s, i) => (i === idx ? row : s))
        } else {
          allSwipes.value = [row, ...allSwipes.value]
        }
        void writeCachedUserSwipes(
          row.user_id,
          allSwipes.value.filter((s) => s.user_id === row.user_id)
        )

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

async function loadProfileData(profileId: string, seq: number): Promise<boolean> {
  if (!profileId || !session.value) return false
  localStorage.setItem('swiper:activeProfileId', profileId)
  loadFiltersForProfile(profileId)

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
    const [perUserSwipes, weightsRes] = await Promise.all([
      Promise.all(
        memberUserIds.map((uid) =>
          loadSwipesForUser(uid, uid === currentUserId.value ? myPersonalId : undefined)
        )
      ),
      supabase
        .from('taste_weights')
        .select('profile_id, user_id, genres, keywords, decades, people, languages, updated_at')
        .in('user_id', memberUserIds),
    ])

    const swipesList = perUserSwipes
      .flat()
      .sort((a, b) => getSwipeTimeMs(b) - getSwipeTimeMs(a))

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
      loadSwipesForUser(currentUserId.value, myPersonalId),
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
  const dSeq = decks.resetForProfileSwitch()

  loadingProfileData.value = true
  undoStack.value = []
  lastUndone.value = null
  members.value = []
  allSwipes.value = []
  memberWeights.value = []
  unsubscribeRealtime()

  const ok = await loadProfileData(id, seq)
  if (seq === profileLoadSeq) {
    loadingProfileData.value = false
  }
  if (!ok || seq !== profileLoadSeq) return

  await decks.loadCatalog(dSeq)
  if (seq !== profileLoadSeq) return

  maybeShowOnboarding()
  if (activeTab.value === 'picks' && mySwipes.value.length >= 20) {
    void decks.fetchForYouPool(true)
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
  const prevCount = mySwipes.value.length
  const prevWeights = memberWeights.value.map((w) => ({ ...w }))
  const previousSwipe = allSwipes.value.find(
    (s) =>
      s.user_id === uid &&
      s.media_type === item.media_type &&
      s.tmdb_id === item.tmdb_id
  )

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
    undoStack.value.push({ item: snapshot, action, previousSwipe })
  }

  if (prevCount === 19 && mySwipes.value.length === 20) {
    hapticSuccess()
    showToast('For You unlocked! Personalized picks are ready.', 'ok', {
      label: 'Explore',
      handler: () => {
        activeTab.value = 'picks'
      },
    })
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
  persistUserSwipesCache(uid, allSwipes.value)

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

  void decks.ensureDeckDepth(12, 2)
}

async function handleUpdateSwipeAction(item: MediaItem, action: SwipeAction) {
  const existing = mySwipes.value.find(
    (s) => s.media_type === item.media_type && s.tmdb_id === item.tmdb_id
  )
  if (existing?.action === action) return
  const prevSwipe = existing ? { ...existing } : undefined
  await handleSwipe(item, action, { recordUndo: false })
  const undoAction = {
    label: 'Undo',
    handler: () => {
      if (prevSwipe) {
        void handleSwipe(prevSwipe.media_snapshot, prevSwipe.action, { recordUndo: false })
      } else {
        void handleRemoveMedia(item)
      }
    },
  }
  if (action === 'like') showToast(`Added "${item.title}" to Liked`, 'ok', undoAction)
  else if (action === 'watchlist') showToast(`Saved "${item.title}" to Watchlist`, 'ok', undoAction)
  else if (action === 'dislike') showToast(`Marked "${item.title}" as Nope`, 'ok', undoAction)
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

  hapticUndo()
  const prevSwipes = allSwipes.value
  const prevWeights = memberWeights.value.map((w) => ({ ...w }))
  lastUndone.value = { key: mediaKey(last.item), action: last.action }
  decks.pinUndoneCard(mediaKey(last.item))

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

  persistUserSwipesCache(uid, allSwipes.value)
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
  decks.clearPinnedCards()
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
    persistUserSwipesCache(uid, allSwipes.value)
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

  persistUserSwipesCache(uid, allSwipes.value)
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

  showToast(`Removed "${swipe.media_snapshot?.title ?? 'title'}"`, 'ok', {
    label: 'Undo',
    handler: () => {
      void handleSwipe(swipe.media_snapshot, swipe.action, { recordUndo: false })
    },
  })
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

async function handleUpdateRegion(nextRegion: string | null) {
  const normalized = setPreferredRegion(nextRegion)
  const label = normalized
    ? getRegionLabel(normalized)
    : `Auto (${detectedRegion})`
  savingRegion.value = true
  try {
    const { error } = await supabase.auth.updateUser({
      data: { region: normalized },
    })
    if (error) {
      showToast(`Saved locally, but couldn't sync region: ${error.message}`, 'err')
    } else {
      regionSavedAt.value = Date.now()
      showToast(`Streaming region set to ${label}`, 'ok')
    }
  } catch (e) {
    showToast(
      e instanceof Error
        ? `Saved locally, but couldn't sync region: ${e.message}`
        : "Saved locally, but couldn't sync region.",
      'err'
    )
  } finally {
    savingRegion.value = false
  }

  if ((discoveryFilters.value.watchProviders?.length ?? 0) > 0) {
    await decks.reloadForFilters()
    if (decks.forYouLoadedForProfile.value === activeProfileId.value) {
      void decks.fetchForYouPool(true)
    }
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

async function handleSignOut() {
  profileLoadSeq++
  bootstrappedUserId = null
  unsubscribeRealtime()
  void clearAllCachedSwipes()
  await supabase.auth.signOut()
  profiles.value = []
  activeProfileId.value = ''
  loadedProfileId.value = ''
  loadingProfiles.value = false
  loadingProfileData.value = false
  allSwipes.value = []
  memberWeights.value = []
  members.value = []
  resetFilters()
  undoStack.value = []
  lastUndone.value = null
  decks.resetForSignOut()
  activeTab.value = 'discover'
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
    decks.forYouLoadedForProfile.value !== activeProfileId.value
  ) {
    void decks.fetchForYouPool(true)
  }
})

watch(mediaFilter, () => {
  if (!session.value || isDeckLoading.value) return
  decks.clearPinnedCards()
  decks.syncPinnedCards(decks.rankedDeck.value, true)
  void decks.ensureDeckDepth(10, 3)
})

onMounted(async () => {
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
  syncRegionFromUserMetadata(data.session?.user.user_metadata)
  authReady.value = true

  supabase.auth.onAuthStateChange((event, nextSession) => {
    session.value = nextSession
    if (nextSession) {
      syncRegionFromUserMetadata(nextSession.user.user_metadata)
    }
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
})
</script>

<template>
  <div v-if="!authReady" class="relative flex h-full flex-col items-center justify-center overflow-hidden bg-zinc-950">
    <div
      class="pointer-events-none absolute h-64 w-64 rounded-full bg-amber-500/15 blur-3xl"
    />
    <img
      src="/icon.svg"
      alt="Swiper"
      class="relative h-16 w-16 animate-pulse rounded-2xl shadow-2xl shadow-amber-500/20"
    />
  </div>

  <AuthView v-else-if="!session" @authenticated="handleAuthenticated" />

  <div v-else class="flex h-full flex-col overflow-hidden bg-zinc-950">
    <AppHeader
      v-model:media-filter="mediaFilter"
      :profiles="profiles"
      :active-profile="activeProfile"
      :active-profile-id="activeProfileId"
      :loading-profiles="loadingProfiles"
      :show-switcher="showSwitcher"
      :active-tab="activeTab"
      :has-active-tune="hasActiveTune"
      :active-filter-chips="activeFilterChips"
      @toggle-switcher="showSwitcher = !showSwitcher"
      @close-switcher="showSwitcher = false"
      @select-profile="selectProfile"
      @manage-profiles="showSwitcher = false; activeTab = 'profiles'"
      @open-search="showSearch = true"
      @open-vibe-picker="showVibePicker = true"
      @remove-chip="removeFilterChip"
      @clear-all-filters="clearAllFilters"
    />

    <!-- Main View -->
    <main class="min-h-0 flex-1 overflow-hidden">
      <SwipeDeck
        v-if="activeTab === 'discover'"
        :deck="decks.displayedDeck.value"
        :can-undo="undoStack.length > 0"
        :catalog-mode="decks.catalogMode.value"
        :loading="isDeckLoading"
        :loading-more="decks.loadingMore.value"
        :has-more-pages="decks.hasMorePages.value"
        :initialized="decks.deckInitialized.value"
        :media-filter="mediaFilter"
        :shortcuts-disabled="anyModalOpen"
        :swipe-count="mySwipes.length"
        :undo-entry="lastUndone"
        @swipe="handleSwipe"
        @undo="handleUndo"
        @undo-consumed="lastUndone = null"
        @reset-skips="handleResetSkips"
        @load-more="decks.ensureDeckDepth(12, 4)"
      />

      <RecommendationsView
        v-else-if="activeTab === 'picks'"
        :active-profile="activeProfile"
        :deck="decks.forYouDeck.value"
        :all-swipes="allSwipes"
        :member-weights="memberWeights"
        :swipe-count="mySwipes.length"
        :loading="isProfileLoading"
        :loading-more="decks.loadingForYou.value"
        :has-more-pages="decks.hasMoreForYou.value"
        @swipe="handleSwipe"
        @load-more="decks.fetchForYouPool(false)"
        @refresh="decks.fetchForYouPool(true)"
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
        :region="preferredRegion"
        :detected-region="detectedRegion"
        :saving-region="savingRegion"
        :region-saved-at="regionSavedAt"
        :current-user-id="currentUserId"
        :active-weights="myWeights"
        :all-swipes="allSwipes"
        :swipe-count="mySwipes.length"
        :loading="isProfileLoading"
        @select="selectProfile"
        @update-display-name="handleUpdateDisplayName"
        @update-region="handleUpdateRegion"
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
    <AnimatePresence>
      <motion.div
        v-if="toast"
        :initial="{ opacity: 0, y: -12, scale: 0.96 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :exit="{ opacity: 0, y: -10, scale: 0.96 }"
        :transition="{ duration: 0.18 }"
        class="pointer-events-auto fixed left-1/2 top-16 z-50 flex max-w-[90vw] -translate-x-1/2 items-center gap-2.5 rounded-full border px-4 py-2 text-xs font-semibold shadow-2xl backdrop-blur-md"
        :class="
          toast.kind === 'err'
            ? 'border-rose-400/40 bg-rose-950/95 text-rose-200'
            : 'border-emerald-400/40 bg-zinc-900/95 text-emerald-200'
        "
      >
        <span class="truncate">{{ toast.text }}</span>
        <button
          v-if="toast.actionLabel && toast.onAction"
          type="button"
          class="shrink-0 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-bold text-white transition hover:bg-white/25 active:scale-95"
          @click="triggerToastAction"
        >
          {{ toast.actionLabel }}
        </button>
      </motion.div>
    </AnimatePresence>

    <BottomTabBar
      v-model:active-tab="activeTab"
      :active-profile="activeProfile"
      :my-swipe-count="mySwipes.length"
      :is-profile-loading="isProfileLoading"
      :shared-match-count="sharedMatchCount"
      :show-swipe-progress-badge="Boolean(session)"
    />

    <!-- Search Modal -->
    <AnimatePresence>
      <SearchModal
        v-if="showSearch"
        :my-swipes="mySwipes"
        @close="showSearch = false"
        @action="handleUpdateSwipeAction"
        @remove="handleRemoveMedia"
      />
    </AnimatePresence>

    <!-- Vibe / Genre & Filter Picker Modal -->
    <AnimatePresence>
      <VibePickerModal
        v-if="showVibePicker"
        :active-genres="boostedGenres"
        :active-filters="discoveryFilters"
        @close="showVibePicker = false"
        @apply="applyVibeBoost"
      />
    </AnimatePresence>

    <!-- Onboarding Modal -->
    <AnimatePresence>
      <OnboardingModal
        v-if="showOnboarding"
        :initial-display-name="currentDisplayName"
        @complete="handleCompleteOnboarding"
        @skip="handleSkipOnboarding"
      />
    </AnimatePresence>

    <!-- Password Recovery Modal -->
    <AnimatePresence>
      <PasswordResetModal
        v-if="showPasswordReset"
        @close="showPasswordReset = false"
        @updated="showToast('Password updated!')"
      />
    </AnimatePresence>

    <!-- Realtime Match Modal -->
    <AnimatePresence>
      <MatchModal
        v-if="matchAlert"
        :match="matchAlert"
        @close="matchAlert = null"
        @view-matches="matchAlert = null; activeTab = 'library'"
      />
    </AnimatePresence>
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
