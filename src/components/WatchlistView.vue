<script setup lang="ts">
import { computed, defineAsyncComponent, onUnmounted, ref, watch } from 'vue'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { AnimatePresence, motion } from 'motion-v'
import {
  Bookmark,
  Clapperboard,
  Heart,
  Users,
  Trash2,
  Star,
  Film,
  Tv,
  Sparkles,
  Search,
  Check,
  Shuffle,
  Trophy,
  X,
  ArrowUpDown,
} from 'lucide-vue-next'
import type {
  MediaFilter,
  MediaItem,
  MovieNightSession,
  Profile,
  ProfileMember,
  SwipeAction,
  SwipeRecord,
} from '../types'
import { supabase } from '../lib/supabase'
import { posterUrl } from '../lib/tmdb'
import {
  formatRelativeMovieNightTime,
  isLiveSpinInProgress,
  isRecentFinishedSession,
  pickBannerSessions,
} from '../lib/movieNight'
import MediaDetailModal from './MediaDetailModal.vue'

const MovieNightModal = defineAsyncComponent(
  () => import('./MovieNightModal.vue')
)

const props = defineProps<{
  activeProfile: Profile | null
  mySwipes: SwipeRecord[]
  allSwipes: SwipeRecord[]
  currentUserId: string
  memberCount: number
  members: ProfileMember[]
  loading?: boolean
}>()

const emit = defineEmits<{
  (e: 'removeSwipe', swipe: SwipeRecord): void
  (e: 'updateSwipe', item: MediaItem, action: SwipeAction): void
}>()

const subTab = ref<'watchlist' | 'liked' | 'matches'>(
  props.activeProfile?.type === 'shared' ? 'matches' : 'watchlist'
)

watch(
  () => props.activeProfile?.type,
  (type) => {
    if (type !== 'shared' && subTab.value === 'matches') {
      subTab.value = 'watchlist'
    } else if (type === 'shared') {
      subTab.value = 'matches'
    }
  }
)

const matchFilter = ref<'all' | 'watch_together' | 'both_loved'>('all')
const searchQuery = ref('')
const mediaFilter = ref<MediaFilter>('both')
const sortBy = ref<'recent' | 'rating' | 'year' | 'title'>('recent')
const showSortMenu = ref(false)

const SORT_OPTIONS: Array<{ value: 'recent' | 'rating' | 'year' | 'title'; label: string }> = [
  { value: 'recent', label: 'Recent' },
  { value: 'rating', label: 'Rating' },
  { value: 'year', label: 'Year' },
  { value: 'title', label: 'A–Z' },
]

const sortLabel = computed(
  () => SORT_OPTIONS.find((o) => o.value === sortBy.value)?.label ?? 'Recent'
)

function clearLibraryFilters() {
  searchQuery.value = ''
  mediaFilter.value = 'both'
  matchFilter.value = 'all'
}

const selectedMedia = ref<MediaItem | null>(null)

const DISMISSED_MOVIE_NIGHT_KEY = 'swiper_dismissed_movie_night_key'

function readDismissedKey(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(DISMISSED_MOVIE_NIGHT_KEY) : null
  } catch {
    return null
  }
}

const showMovieNight = ref(false)
const activeMovieNight = ref<MovieNightSession | null>(null)
const recentFinishedMovieNight = ref<MovieNightSession | null>(null)
const dismissedFinishedKey = ref<string | null>(readDismissedKey())
const movieNightInitial = ref<MovieNightSession | null>(null)
const nowTick = ref(Date.now())
let movieNightChannel: RealtimeChannel | null = null
let nowTickTimer: ReturnType<typeof setInterval> | null = null
let liveSpinEndTimer: ReturnType<typeof setTimeout> | null = null

function scheduleLiveSpinFlip(session: MovieNightSession | null) {
  if (liveSpinEndTimer) {
    clearTimeout(liveSpinEndTimer)
    liveSpinEndTimer = null
  }
  if (!session || !isLiveSpinInProgress(session, Date.now()) || !session.spin?.ends_at) return
  const remainingMs = Date.parse(session.spin.ends_at) - Date.now()
  if (remainingMs > 0) {
    liveSpinEndTimer = setTimeout(() => {
      liveSpinEndTimer = null
      nowTick.value = Date.now()
    }, remainingMs + 100)
  }
}

function cleanupMovieNightChannel() {
  if (movieNightChannel) {
    supabase.removeChannel(movieNightChannel)
    movieNightChannel = null
  }
  if (liveSpinEndTimer) {
    clearTimeout(liveSpinEndTimer)
    liveSpinEndTimer = null
  }
}

async function syncMovieNightSession() {
  cleanupMovieNightChannel()
  const profile = props.activeProfile
  if (!profile) {
    activeMovieNight.value = null
    recentFinishedMovieNight.value = null
    return
  }

  nowTick.value = Date.now()

  const { data } = await supabase
    .from('movie_night_sessions')
    .select('*')
    .eq('profile_id', profile.id)
    .in('status', ['lobby', 'active', 'finished'])
    .order('updated_at', { ascending: false })
    .limit(5)

  const rows = (data as MovieNightSession[] | null) ?? []
  const picked = pickBannerSessions(rows, nowTick.value)
  activeMovieNight.value = picked.active
  recentFinishedMovieNight.value = picked.recentFinished
  scheduleLiveSpinFlip(picked.recentFinished)

  movieNightChannel = supabase
    .channel(`movie-night-banner:${profile.id}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'movie_night_sessions',
        filter: `profile_id=eq.${profile.id}`,
      },
      (payload) => {
        nowTick.value = Date.now()
        if (payload.eventType === 'DELETE') {
          const oldId = (payload.old as Partial<MovieNightSession>)?.id
          if (oldId && activeMovieNight.value?.id === oldId) {
            activeMovieNight.value = null
          }
          if (oldId && recentFinishedMovieNight.value?.id === oldId) {
            recentFinishedMovieNight.value = null
          }
          return
        }
        const row = payload.new as MovieNightSession
        if (row.status === 'lobby' || row.status === 'active') {
          activeMovieNight.value = row
        } else if (row.status === 'finished') {
          if (activeMovieNight.value?.id === row.id) {
            activeMovieNight.value = null
          }
          if (isRecentFinishedSession(row, nowTick.value)) {
            recentFinishedMovieNight.value = row
            scheduleLiveSpinFlip(row)
          }
        } else {
          if (activeMovieNight.value?.id === row.id) {
            activeMovieNight.value = null
          }
          if (recentFinishedMovieNight.value?.id === row.id) {
            recentFinishedMovieNight.value = null
          }
        }
      }
    )
    .subscribe()
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible') {
    nowTick.value = Date.now()
    void syncMovieNightSession()
  }
}

document.addEventListener('visibilitychange', handleVisibilityChange)
nowTickTimer = setInterval(() => {
  nowTick.value = Date.now()
}, 60000)

watch(
  () => props.activeProfile?.id,
  () => {
    void syncMovieNightSession()
  },
  { immediate: true }
)

onUnmounted(() => {
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  if (nowTickTimer) {
    clearInterval(nowTickTimer)
    nowTickTimer = null
  }
  cleanupMovieNightChannel()
})

const visibleRecentFinished = computed<MovieNightSession | null>(() => {
  if (activeMovieNight.value) return null
  const recent = recentFinishedMovieNight.value
  if (!recent) return null
  if (!isRecentFinishedSession(recent, nowTick.value)) return null
  const key = `${recent.id}:${recent.updated_at}`
  if (key === dismissedFinishedKey.value) return null
  return recent
})

const isRecentLiveSpin = computed(() =>
  visibleRecentFinished.value ? isLiveSpinInProgress(visibleRecentFinished.value, nowTick.value) : false
)

function openMovieNight(initial: MovieNightSession | null) {
  movieNightInitial.value = initial
  showMovieNight.value = true
}

function openActiveOrNewMovieNight() {
  openMovieNight(activeMovieNight.value)
}

function openFinishedMovieNight() {
  openMovieNight(visibleRecentFinished.value)
}

function openFreshMovieNight() {
  openMovieNight(null)
}

function dismissRecentFinished() {
  const recent = visibleRecentFinished.value
  if (!recent) return
  const key = `${recent.id}:${recent.updated_at}`
  dismissedFinishedKey.value = key
  try {
    localStorage.setItem(DISMISSED_MOVIE_NIGHT_KEY, key)
  } catch {
    // localStorage unavailable
  }
}

function onMovieNightSessionChanged(next: MovieNightSession | null) {
  nowTick.value = Date.now()
  if (!next) {
    activeMovieNight.value = null
    return
  }
  if (next.status === 'lobby' || next.status === 'active') {
    activeMovieNight.value = next
    return
  }
  if (next.status === 'finished') {
    if (activeMovieNight.value?.id === next.id) {
      activeMovieNight.value = null
    }
    if (isRecentFinishedSession(next, nowTick.value)) {
      recentFinishedMovieNight.value = next
      scheduleLiveSpinFlip(next)
    }
    return
  }
  if (activeMovieNight.value?.id === next.id) {
    activeMovieNight.value = null
  }
  if (recentFinishedMovieNight.value?.id === next.id) {
    recentFinishedMovieNight.value = null
  }
}

const memberNameById = computed(() => {
  const map = new Map<string, string>()
  for (const m of props.members) {
    map.set(m.user_id, m.display_name?.trim() || 'Member')
  }
  return map
})

const myActionByKey = computed(() => {
  const map = new Map<string, SwipeAction>()
  for (const s of props.mySwipes) {
    map.set(`${s.media_type}:${s.tmdb_id}`, s.action)
  }
  return map
})

const watchlist = computed(() =>
  props.mySwipes.filter((s) => s.action === 'watchlist')
)

const liked = computed(() => props.mySwipes.filter((s) => s.action === 'like'))

type MatchKind = 'both_watchlist' | 'recommend' | 'both_loved'

interface MatchEntry {
  media: MediaItem
  matchCount: number
  kind: MatchKind
  latestAt: string
  participants: Array<{ name: string; action: 'like' | 'watchlist' }>
}

const matches = computed<MatchEntry[]>(() => {
  if (props.activeProfile?.type !== 'shared') return []
  const byMedia = new Map<
    string,
    {
      media: MediaItem
      actions: Map<string, 'like' | 'watchlist'>
      latestAt: string
    }
  >()

  for (const s of props.allSwipes) {
    if (s.action !== 'like' && s.action !== 'watchlist') continue
    const key = `${s.media_type}:${s.tmdb_id}`
    const existing = byMedia.get(key)
    if (existing) {
      existing.actions.set(s.user_id, s.action)
      if (s.updated_at > existing.latestAt) existing.latestAt = s.updated_at
    } else {
      byMedia.set(key, {
        media: s.media_snapshot,
        actions: new Map([[s.user_id, s.action]]),
        latestAt: s.updated_at,
      })
    }
  }

  return [...byMedia.values()]
    .filter((entry) => entry.actions.size >= 2)
    .map((entry) => {
      const vals = [...entry.actions.values()]
      const watchlistCount = vals.filter((a) => a === 'watchlist').length
      const likeCount = vals.filter((a) => a === 'like').length
      let kind: MatchKind = 'both_loved'
      if (watchlistCount === vals.length) kind = 'both_watchlist'
      else if (watchlistCount >= 1 && likeCount >= 1) kind = 'recommend'
      const participants = [...entry.actions.entries()].map(([uid, action]) => ({
        name: uid === props.currentUserId ? 'You' : memberNameById.value.get(uid) ?? 'Member',
        action,
      }))
      return {
        media: entry.media,
        matchCount: entry.actions.size,
        kind,
        latestAt: entry.latestAt,
        participants,
      }
    })
    .sort((a, b) => b.latestAt.localeCompare(a.latestAt))
})

function passesSearchAndMedia(media: MediaItem | undefined): boolean {
  if (!media) return false
  if (mediaFilter.value !== 'both' && media.media_type !== mediaFilter.value) return false
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return true
  return (
    (media.title ?? '').toLowerCase().includes(q) ||
    (media.genres ?? []).some((g) => g.toLowerCase().includes(q)) ||
    (media.directors ?? []).some((d) => d.toLowerCase().includes(q))
  )
}

function compareMedia(a: MediaItem, b: MediaItem, aDate: string, bDate: string): number {
  if (sortBy.value === 'rating') return (b.vote_average ?? 0) - (a.vote_average ?? 0)
  if (sortBy.value === 'year') return (b.release_year ?? 0) - (a.release_year ?? 0)
  if (sortBy.value === 'title') return (a.title ?? '').localeCompare(b.title ?? '')
  return bDate.localeCompare(aDate)
}

const filteredMatches = computed(() => {
  let list = matches.value
  if (matchFilter.value === 'watch_together') {
    list = list.filter((m) => m.kind === 'both_watchlist' || m.kind === 'recommend')
  } else if (matchFilter.value === 'both_loved') {
    list = list.filter((m) => m.kind === 'both_loved')
  }
  return list
    .filter((m) => passesSearchAndMedia(m.media))
    .sort((a, b) => compareMedia(a.media, b.media, a.latestAt, b.latestAt))
})

const currentList = computed(() => {
  const base = subTab.value === 'liked' ? liked.value : watchlist.value
  return base
    .filter((s) => passesSearchAndMedia(s.media_snapshot))
    .sort((a, b) => compareMedia(a.media_snapshot, b.media_snapshot, a.updated_at, b.updated_at))
})

const personalPoolEntries = computed(() => [
  ...watchlist.value.map((s) => ({ media: s.media_snapshot, kind: 'both_watchlist' as const })),
  ...liked.value.map((s) => ({ media: s.media_snapshot, kind: 'both_loved' as const })),
])

const movieNightEntries = computed(() =>
  props.activeProfile?.type === 'shared' ? matches.value : personalPoolEntries.value
)

const showMovieNightButton = computed(() => {
  if (!props.activeProfile) return false
  if (activeMovieNight.value) return true
  if (visibleRecentFinished.value) return true
  if (props.activeProfile.type === 'shared') {
    return subTab.value === 'matches' && matches.value.length >= 1
  }
  return movieNightEntries.value.length >= 1
})

function kindBadge(kind: MatchKind): { label: string; cls: string } {
  if (kind === 'both_watchlist') {
    return {
      label: 'Watch together',
      cls: 'bg-emerald-500/20 text-emerald-300',
    }
  }
  if (kind === 'recommend') {
    return {
      label: 'Partner loved it',
      cls: 'bg-sky-500/20 text-sky-300',
    }
  }
  return {
    label: 'Both loved',
    cls: 'bg-amber-400/20 text-amber-200',
  }
}

function markWatched(swipe: SwipeRecord) {
  emit('updateSwipe', swipe.media_snapshot, 'like')
}

function onDetailAction(item: MediaItem, action: SwipeAction) {
  emit('updateSwipe', item, action)
  selectedMedia.value = null
}

function onDetailRemove(item: MediaItem) {
  const match = props.mySwipes.find(
    (s) => s.media_type === item.media_type && s.tmdb_id === item.tmdb_id
  )
  if (match) emit('removeSwipe', match)
  selectedMedia.value = null
}
</script>

<template>
  <div class="mx-auto flex h-full w-full max-w-md flex-col px-4 pt-3">
    <!-- Loading Skeleton -->
    <template v-if="loading || !activeProfile">
      <div class="mb-2.5 grid grid-cols-2 gap-1 rounded-2xl border border-white/10 bg-zinc-900/80 p-1">
        <div class="skeleton-shimmer h-8 rounded-xl" />
        <div class="skeleton-shimmer h-8 rounded-xl opacity-40" />
      </div>
      <div class="mb-3 flex items-center gap-2">
        <div class="skeleton-shimmer h-8 flex-1 rounded-xl border border-white/10" />
        <div class="skeleton-shimmer h-8 w-20 rounded-xl border border-white/10" />
      </div>
      <div class="space-y-3">
        <div
          v-for="n in 5"
          :key="n"
          class="flex items-center gap-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-3"
        >
          <div class="skeleton-shimmer h-16 w-12 shrink-0 rounded-xl" />
          <div class="min-w-0 flex-1 space-y-2">
            <div class="skeleton-shimmer h-2.5 w-24 rounded" />
            <div class="skeleton-shimmer h-4 w-3/4 rounded" />
            <div class="skeleton-shimmer h-2.5 w-1/2 rounded" />
          </div>
        </div>
      </div>
    </template>

    <template v-else>
    <!-- Segmented control -->
    <div
      class="surface-glass mb-2.5 grid rounded-2xl border border-white/10 bg-zinc-900/80 p-1 text-xs font-semibold"
      :class="activeProfile?.type === 'shared' ? 'grid-cols-3' : 'grid-cols-2'"
    >
      <button
        v-if="activeProfile?.type === 'shared'"
        type="button"
        class="relative flex items-center justify-center gap-1.5 rounded-xl py-2 transition"
        :class="
          subTab === 'matches'
            ? 'text-emerald-200'
            : 'text-zinc-400 hover:text-zinc-200'
        "
        @click="subTab = 'matches'"
      >
        <motion.span
          v-if="subTab === 'matches'"
          layout-id="library-subtab-pill"
          :transition="{ type: 'spring', stiffness: 460, damping: 34 }"
          class="absolute inset-0 rounded-xl bg-emerald-500/20 ring-1 ring-inset ring-emerald-400/25"
        />
        <Users class="relative z-10 h-3.5 w-3.5" />
        <span class="relative z-10 tabular-nums">Matches ({{ matches.length }})</span>
      </button>

      <button
        type="button"
        class="relative flex items-center justify-center gap-1.5 rounded-xl py-2 transition"
        :class="
          subTab === 'watchlist'
            ? 'text-sky-200'
            : 'text-zinc-400 hover:text-zinc-200'
        "
        @click="subTab = 'watchlist'"
      >
        <motion.span
          v-if="subTab === 'watchlist'"
          layout-id="library-subtab-pill"
          :transition="{ type: 'spring', stiffness: 460, damping: 34 }"
          class="absolute inset-0 rounded-xl bg-sky-500/20 ring-1 ring-inset ring-sky-400/25"
        />
        <Bookmark class="relative z-10 h-3.5 w-3.5" />
        <span class="relative z-10 tabular-nums">Watchlist ({{ watchlist.length }})</span>
      </button>

      <button
        type="button"
        class="relative flex items-center justify-center gap-1.5 rounded-xl py-2 transition"
        :class="
          subTab === 'liked'
            ? 'text-rose-200'
            : 'text-zinc-400 hover:text-zinc-200'
        "
        @click="subTab = 'liked'"
      >
        <motion.span
          v-if="subTab === 'liked'"
          layout-id="library-subtab-pill"
          :transition="{ type: 'spring', stiffness: 460, damping: 34 }"
          class="absolute inset-0 rounded-xl bg-rose-500/20 ring-1 ring-inset ring-rose-400/25"
        />
        <Heart class="relative z-10 h-3.5 w-3.5" />
        <span class="relative z-10 tabular-nums">Liked ({{ liked.length }})</span>
      </button>
    </div>

    <!-- Search + Sort -->
    <div class="relative z-20 mb-2.5 flex items-center gap-2">
      <div class="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-white/10 bg-zinc-900/70 px-2.5 py-1.5">
        <Search class="h-3.5 w-3.5 shrink-0 text-zinc-500" />
        <input
          v-model="searchQuery"
          type="search"
          placeholder="Filter by title or genre…"
          class="min-w-0 flex-1 bg-transparent text-xs text-white placeholder-zinc-500 outline-none"
        />
        <button
          v-if="searchQuery"
          type="button"
          class="text-zinc-500 transition hover:text-zinc-200"
          aria-label="Clear search"
          @click="searchQuery = ''"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
      <div class="relative shrink-0">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-zinc-900/70 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:bg-zinc-800"
          aria-label="Sort list"
          @click="showSortMenu = !showSortMenu"
        >
          <ArrowUpDown class="h-3 w-3 text-amber-300" />
          <span>{{ sortLabel }}</span>
        </button>
        <div
          v-if="showSortMenu"
          class="fixed inset-0 z-10"
          @click="showSortMenu = false"
        />
        <AnimatePresence>
          <motion.div
            v-if="showSortMenu"
            :initial="{ opacity: 0, y: -6, scale: 0.96 }"
            :animate="{ opacity: 1, y: 0, scale: 1 }"
            :exit="{ opacity: 0, y: -6, scale: 0.96 }"
            :transition="{ duration: 0.14 }"
            class="surface-glass absolute right-0 top-9 z-20 w-32 origin-top-right rounded-xl border border-white/10 bg-zinc-900/95 p-1 shadow-2xl backdrop-blur-xl"
          >
            <button
              v-for="opt in SORT_OPTIONS"
              :key="opt.value"
              type="button"
              class="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition"
              :class="
                sortBy === opt.value
                  ? 'bg-amber-400/15 text-amber-200'
                  : 'text-zinc-300 hover:bg-white/5'
              "
              @click="sortBy = opt.value; showSortMenu = false"
            >
              <span>{{ opt.label }}</span>
              <Check v-if="sortBy === opt.value" class="h-3 w-3 text-amber-300" />
            </button>
          </motion.div>
        </AnimatePresence>
      </div>
    </div>

    <!-- Single Movie Night entry point (Matches in shared, Watchlist/Liked in personal) -->
    <div
      v-if="showMovieNightButton"
      class="mb-2.5"
    >
      <div
        v-if="visibleRecentFinished && visibleRecentFinished.winner"
        class="rounded-2xl border p-2.5 transition"
        :class="
          isRecentLiveSpin
            ? 'border-emerald-400/50 bg-emerald-500/15'
            : 'border-amber-400/35 bg-gradient-to-br from-amber-400/15 via-zinc-900/90 to-zinc-900'
        "
      >
        <div class="mb-2 flex items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-1.5">
            <span
              v-if="isRecentLiveSpin"
              class="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-200"
            >
              <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
              Quick Spin live…
            </span>
            <span
              v-else
              class="inline-flex shrink-0 items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-amber-300"
            >
              <Trophy class="h-3 w-3" />
              Tonight's Pick
            </span>
            <span class="truncate text-[10px] text-zinc-400">
              · {{ visibleRecentFinished.mode === 'spin' ? 'Quick Spin' : 'Runoff' }}
              <template v-if="formatRelativeMovieNightTime(visibleRecentFinished.updated_at, nowTick)">
                · {{ formatRelativeMovieNightTime(visibleRecentFinished.updated_at, nowTick) }}
              </template>
            </span>
          </div>
          <button
            type="button"
            class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white"
            aria-label="Dismiss pick"
            @click="dismissRecentFinished"
          >
            <X class="h-3.5 w-3.5" />
          </button>
        </div>

        <div class="flex items-center gap-2.5">
          <button
            type="button"
            class="h-14 w-10 shrink-0 overflow-hidden rounded-lg bg-zinc-800"
            @click="selectedMedia = visibleRecentFinished.winner"
          >
            <img
              v-if="posterUrl(visibleRecentFinished.winner.poster_path)"
              :src="posterUrl(visibleRecentFinished.winner.poster_path)!"
              :alt="visibleRecentFinished.winner.title"
              class="h-full w-full object-cover"
            />
          </button>
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-bold text-white">
              {{ visibleRecentFinished.winner.title }}
            </p>
            <p class="truncate text-[11px] text-zinc-400">
              {{ visibleRecentFinished.winner.release_year }}
              <span v-if="visibleRecentFinished.winner.runtime">
                · {{ visibleRecentFinished.winner.runtime }}m
              </span>
              · ★ {{ Number(visibleRecentFinished.winner.vote_average ?? 0).toFixed(1) }}
            </p>
          </div>
        </div>

        <div class="mt-2.5 grid grid-cols-3 gap-1.5">
          <button
            type="button"
            class="rounded-xl bg-amber-400 py-1.5 text-[11px] font-bold text-zinc-950 transition hover:bg-amber-300"
            @click="selectedMedia = visibleRecentFinished.winner"
          >
            Details
          </button>
          <button
            type="button"
            class="inline-flex items-center justify-center gap-1 rounded-xl border border-amber-400/35 bg-amber-400/15 py-1.5 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-400/25"
            @click="openFinishedMovieNight"
          >
            <Shuffle v-if="visibleRecentFinished.mode === 'spin'" class="h-3 w-3" />
            <Trophy v-else class="h-3 w-3" />
            {{
              visibleRecentFinished.mode === 'spin'
                ? isRecentLiveSpin
                  ? 'Watch spin'
                  : 'Spin again'
                : 'Results'
            }}
          </button>
          <button
            type="button"
            class="rounded-xl border border-white/10 bg-white/5 py-1.5 text-[11px] font-semibold text-zinc-200 transition hover:bg-white/10"
            @click="openFreshMovieNight"
          >
            New
          </button>
        </div>
      </div>

      <button
        v-else
        type="button"
        class="inline-flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition"
        :class="
          activeMovieNight
            ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
            : 'border-amber-400/40 bg-gradient-to-r from-amber-400/20 to-amber-500/15 text-amber-200 hover:from-amber-400/30 hover:to-amber-500/25'
        "
        @click="openActiveOrNewMovieNight"
      >
        <Clapperboard class="h-3.5 w-3.5 shrink-0" />
        <span class="truncate">
          {{ activeMovieNight ? 'Join live Movie Night' : 'Movie Night' }}
        </span>
        <span
          v-if="activeMovieNight"
          class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-400"
        />
      </button>
    </div>

    <!-- Film / TV + Match Rule Filter Chips -->
    <div class="mb-3 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
      <button
        v-for="opt in [
          { id: 'both', label: 'All' },
          { id: 'movie', label: 'Film' },
          { id: 'tv', label: 'TV' },
        ]"
        :key="opt.id"
        type="button"
        class="shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition"
        :class="
          mediaFilter === opt.id
            ? 'border-white/25 bg-white text-zinc-950'
            : 'border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
        "
        @click="mediaFilter = opt.id as MediaFilter"
      >
        {{ opt.label }}
      </button>

      <template v-if="subTab === 'matches' && activeProfile?.type === 'shared' && matches.length > 0">
        <span class="mx-0.5 h-4 w-px shrink-0 bg-white/10" />
        <button
          type="button"
          class="shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition"
          :class="
            matchFilter === 'watch_together'
              ? 'border-emerald-400/40 bg-emerald-500/20 text-emerald-200'
              : 'border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
          "
          @click="matchFilter = matchFilter === 'watch_together' ? 'all' : 'watch_together'"
        >
          Watch Together
        </button>
        <button
          type="button"
          class="shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition"
          :class="
            matchFilter === 'both_loved'
              ? 'border-amber-400/40 bg-amber-400/20 text-amber-200'
              : 'border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
          "
          @click="matchFilter = matchFilter === 'both_loved' ? 'all' : 'both_loved'"
        >
          Both Loved
        </button>
      </template>
    </div>

    <div class="flex-1 overflow-y-auto pb-6 no-scrollbar">
      <!-- Matches list -->
      <template v-if="subTab === 'matches' && activeProfile?.type === 'shared'">
        <div
          v-if="filteredMatches.length === 0"
          class="mt-10 flex flex-col items-center rounded-3xl border border-dashed border-white/10 bg-zinc-900/40 px-6 py-10 text-center"
        >
          <Sparkles class="mb-3 h-7 w-7 text-emerald-400" />
          <p class="text-sm font-semibold text-white">
            {{ matches.length === 0 ? 'No mutual matches yet' : 'No matches in this filter' }}
          </p>
          <p class="mt-1 text-xs text-zinc-400">
            Keep swiping — mutual <strong>Watchlist</strong> and
            <strong>Like</strong> picks across everyone's profiles show up here
            automatically.
          </p>
          <button
            v-if="matches.length > 0"
            type="button"
            class="mt-4 rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/15"
            @click="clearLibraryFilters"
          >
            Clear filters
          </button>
        </div>

        <div v-else class="space-y-3">
          <button
            v-for="entry in filteredMatches"
            :key="`${entry.media.media_type}:${entry.media.tmdb_id}`"
            type="button"
            class="flex w-full items-center gap-3.5 rounded-2xl border p-3.5 text-left transition active:scale-[0.99]"
            :class="
              entry.kind === 'both_watchlist'
                ? 'border-emerald-500/25 bg-emerald-500/[0.06] hover:bg-emerald-500/[0.1]'
                : entry.kind === 'recommend'
                  ? 'border-sky-500/25 bg-sky-500/[0.06] hover:bg-sky-500/[0.1]'
                  : 'border-amber-400/20 bg-amber-400/[0.05] hover:bg-amber-400/[0.09]'
            "
            @click="selectedMedia = entry.media"
          >
            <div
              class="relative flex h-16 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl text-white shadow"
              :style="{
                background: `linear-gradient(145deg, ${entry.media.accent ?? '#10b981'}, #09090b)`,
              }"
            >
              <img
                v-if="posterUrl(entry.media.poster_path)"
                :src="posterUrl(entry.media.poster_path)!"
                :alt="entry.media.title"
                referrerpolicy="no-referrer"
                class="h-full w-full object-cover"
              />
              <template v-else>
                <Tv v-if="entry.media.media_type === 'tv'" class="h-5 w-5" />
                <Film v-else class="h-5 w-5" />
              </template>
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <span
                  class="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                  :class="kindBadge(entry.kind).cls"
                >
                  {{ kindBadge(entry.kind).label }}
                </span>
                <span
                  v-if="memberCount >= 3"
                  class="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-zinc-200"
                >
                  {{ entry.matchCount }}/{{ memberCount }}
                </span>
                <span class="text-[11px] text-zinc-400">{{
                  entry.media.release_year
                }}</span>
              </div>
              <h4 class="mt-0.5 truncate text-sm font-semibold text-white">
                {{ entry.media.title }}
              </h4>
              <p class="truncate text-[11px] text-zinc-400">
                {{
                  entry.participants
                    .map((p) => `${p.name} ${p.action === 'like' ? '♥' : '★'}`)
                    .join(' · ')
                }}
              </p>
            </div>
            <div class="flex shrink-0 items-center gap-1 text-xs font-semibold text-amber-300">
              <Star class="h-3.5 w-3.5 fill-amber-300" />
              {{ Number(entry.media.vote_average ?? 0).toFixed(1) }}
            </div>
          </button>
        </div>
      </template>

      <!-- Watchlist / Liked list -->
      <template v-else>
        <div
          v-if="currentList.length === 0"
          class="mt-10 flex flex-col items-center rounded-3xl border border-dashed border-white/10 bg-zinc-900/40 px-6 py-10 text-center"
        >
          <Bookmark
            v-if="subTab === 'watchlist'"
            class="mb-3 h-7 w-7 text-sky-400"
          />
          <Heart v-else class="mb-3 h-7 w-7 text-rose-400" />
          <p class="text-sm font-semibold text-white">
            {{
              searchQuery.trim() || mediaFilter !== 'both'
                ? 'No items match this filter'
                : subTab === 'watchlist'
                  ? 'Your watchlist is empty'
                  : 'No likes yet'
            }}
          </p>
          <p class="mt-1 text-xs text-zinc-400">
            {{
              subTab === 'watchlist'
                ? 'Swipe up on anything you want to watch later.'
                : 'Swipe right on favorites to teach your recommendation engine.'
            }}
          </p>
          <button
            v-if="searchQuery.trim() || mediaFilter !== 'both'"
            type="button"
            class="mt-4 rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/15"
            @click="clearLibraryFilters"
          >
            Clear filters
          </button>
        </div>

        <div v-else class="space-y-3">
          <div
            v-for="swipe in currentList"
            :key="swipe.id"
            class="flex items-center gap-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-3 transition hover:border-white/20"
          >
            <button
              type="button"
              class="flex min-w-0 flex-1 items-center gap-3 text-left"
              @click="selectedMedia = swipe.media_snapshot"
            >
              <div
                class="relative flex h-16 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl text-white shadow"
                :style="{
                  background: `linear-gradient(145deg, ${swipe.media_snapshot?.accent ?? '#4f46e5'}, #09090b)`,
                }"
              >
                <img
                  v-if="posterUrl(swipe.media_snapshot?.poster_path ?? null)"
                  :src="posterUrl(swipe.media_snapshot?.poster_path ?? null)!"
                  :alt="swipe.media_snapshot?.title"
                  referrerpolicy="no-referrer"
                  class="h-full w-full object-cover"
                />
                <template v-else>
                  <Tv
                    v-if="swipe.media_type === 'tv'"
                    class="h-5 w-5 text-white/90"
                  />
                  <Film v-else class="h-5 w-5 text-white/90" />
                </template>
              </div>

              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2 text-[11px] text-zinc-400">
                  <span class="uppercase">{{
                    swipe.media_type === 'tv' ? 'Series' : 'Movie'
                  }}</span>
                  <span>·</span>
                  <span>{{ swipe.media_snapshot?.release_year }}</span>
                  <span>·</span>
                  <span class="inline-flex items-center gap-0.5 text-amber-300">
                    <Star class="h-3 w-3 fill-amber-300" />
                    {{ Number(swipe.media_snapshot?.vote_average ?? 0).toFixed(1) }}
                  </span>
                </div>
                <h4 class="mt-0.5 truncate text-sm font-semibold text-white">
                  {{ swipe.media_snapshot?.title }}
                </h4>
                <p class="truncate text-xs text-zinc-400">
                  {{ swipe.media_snapshot?.genres?.join(' · ') }}
                </p>
              </div>
            </button>

            <div v-if="swipe.user_id === currentUserId" class="flex shrink-0 items-center gap-1">
              <button
                v-if="subTab === 'watchlist'"
                type="button"
                class="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/25 bg-emerald-500/10 text-emerald-300 transition hover:bg-emerald-500/20"
                title="Mark as watched & liked"
                aria-label="Mark as watched and liked"
                @click="markWatched(swipe)"
              >
                <Check class="h-4 w-4" />
              </button>
              <button
                type="button"
                class="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-white/10 hover:text-rose-300"
                title="Remove"
                aria-label="Remove"
                @click="emit('removeSwipe', swipe)"
              >
                <Trash2 class="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </template>
    </div>
    </template>

    <!-- Detail Modal -->
    <AnimatePresence>
      <MediaDetailModal
        v-if="selectedMedia"
        :item="selectedMedia"
        :current-action="myActionByKey.get(`${selectedMedia.media_type}:${selectedMedia.tmdb_id}`) ?? null"
        :show-remove="true"
        @close="selectedMedia = null"
        @action="onDetailAction"
        @remove="onDetailRemove"
      />
    </AnimatePresence>

    <!-- Live Movie Night Modal -->
    <MovieNightModal
      v-if="showMovieNight && activeProfile"
      :profile="activeProfile"
      :members="members"
      :current-user-id="currentUserId"
      :match-entries="movieNightEntries"
      :my-actions="myActionByKey"
      :initial-session="movieNightInitial"
      @close="showMovieNight = false"
      @session-changed="onMovieNightSessionChanged"
      @update-swipe="(item, action) => emit('updateSwipe', item, action)"
      @remove-swipe="onDetailRemove"
    />
  </div>
</template>
