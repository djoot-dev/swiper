<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { motion } from 'motion-v'
import {
  Bookmark,
  Heart,
  Users,
  Trash2,
  Star,
  Film,
  Tv,
  Sparkles,
  Search,
  Shuffle,
  Check,
  X,
} from 'lucide-vue-next'
import type {
  MediaFilter,
  MediaItem,
  Profile,
  ProfileMember,
  SwipeAction,
  SwipeRecord,
} from '../types'
import { posterUrl } from '../lib/tmdb'
import MediaDetailModal from './MediaDetailModal.vue'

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

const selectedMedia = ref<MediaItem | null>(null)
const showPicker = ref(false)
const pickerMaxRuntime = ref<number | null>(null)
const pickedWinner = ref<MediaItem | null>(null)
const spinning = ref(false)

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

const pickerPool = computed(() =>
  filteredMatches.value.filter((m) => {
    if (!pickerMaxRuntime.value) return true
    if (!m.media.runtime) return true
    return m.media.runtime <= pickerMaxRuntime.value
  })
)

function openPicker() {
  showPicker.value = true
  spinPicker()
}

function spinPicker() {
  const pool = pickerPool.value
  if (pool.length === 0) {
    pickedWinner.value = null
    return
  }
  spinning.value = true
  let ticks = 0
  const maxTicks = 10
  const step = () => {
    const pick = pool[Math.floor(Math.random() * pool.length)]
    pickedWinner.value = pick.media
    ticks += 1
    if (ticks < maxTicks) {
      setTimeout(step, 55 + ticks * 12)
    } else {
      spinning.value = false
    }
  }
  step()
}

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
        <div class="h-8 animate-pulse rounded-xl bg-white/10" />
        <div class="h-8 animate-pulse rounded-xl bg-white/[0.04]" />
      </div>
      <div class="mb-3 flex items-center gap-2">
        <div class="h-8 flex-1 animate-pulse rounded-xl border border-white/10 bg-zinc-900/70" />
        <div class="h-8 w-20 animate-pulse rounded-xl border border-white/10 bg-zinc-900/70" />
      </div>
      <div class="space-y-3">
        <div
          v-for="n in 5"
          :key="n"
          class="flex items-center gap-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-3"
        >
          <div class="h-16 w-12 shrink-0 animate-pulse rounded-xl bg-white/10" />
          <div class="min-w-0 flex-1 space-y-2">
            <div class="h-2.5 w-24 animate-pulse rounded bg-white/10" />
            <div class="h-4 w-3/4 animate-pulse rounded bg-white/12" />
            <div class="h-2.5 w-1/2 animate-pulse rounded bg-white/8" />
          </div>
        </div>
      </div>
    </template>

    <template v-else>
    <!-- Segmented control -->
    <div
      class="mb-2.5 grid rounded-2xl border border-white/10 bg-zinc-900/80 p-1 text-xs font-semibold"
      :class="activeProfile?.type === 'shared' ? 'grid-cols-3' : 'grid-cols-2'"
    >
      <button
        v-if="activeProfile?.type === 'shared'"
        type="button"
        class="flex items-center justify-center gap-1.5 rounded-xl py-2 transition"
        :class="
          subTab === 'matches'
            ? 'bg-emerald-500/20 text-emerald-200'
            : 'text-zinc-400 hover:text-zinc-200'
        "
        @click="subTab = 'matches'"
      >
        <Users class="h-3.5 w-3.5" />
        Matches ({{ matches.length }})
      </button>

      <button
        type="button"
        class="flex items-center justify-center gap-1.5 rounded-xl py-2 transition"
        :class="
          subTab === 'watchlist'
            ? 'bg-sky-500/20 text-sky-200'
            : 'text-zinc-400 hover:text-zinc-200'
        "
        @click="subTab = 'watchlist'"
      >
        <Bookmark class="h-3.5 w-3.5" />
        Watchlist ({{ watchlist.length }})
      </button>

      <button
        type="button"
        class="flex items-center justify-center gap-1.5 rounded-xl py-2 transition"
        :class="
          subTab === 'liked'
            ? 'bg-rose-500/20 text-rose-200'
            : 'text-zinc-400 hover:text-zinc-200'
        "
        @click="subTab = 'liked'"
      >
        <Heart class="h-3.5 w-3.5" />
        Liked ({{ liked.length }})
      </button>
    </div>

    <!-- Search + Sort -->
    <div class="mb-2.5 flex items-center gap-2">
      <div class="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-white/10 bg-zinc-900/70 px-2.5 py-1.5">
        <Search class="h-3.5 w-3.5 shrink-0 text-zinc-500" />
        <input
          v-model="searchQuery"
          type="search"
          placeholder="Filter by title or genre…"
          class="min-w-0 flex-1 bg-transparent text-xs text-white placeholder-zinc-500 outline-none"
        />
      </div>
      <select
        v-model="sortBy"
        aria-label="Sort list"
        class="shrink-0 rounded-xl border border-white/10 bg-zinc-900/70 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 outline-none"
      >
        <option value="recent">Recent</option>
        <option value="rating">Rating</option>
        <option value="year">Year</option>
        <option value="title">A–Z</option>
      </select>
    </div>

    <!-- Film / TV + Match Rule Filter Chips + Pick for Us -->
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
        <button
          v-if="filteredMatches.length >= 2"
          type="button"
          class="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-400/40 bg-amber-400/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-400/25"
          @click="openPicker"
        >
          <Shuffle class="h-3 w-3" />
          Pick for us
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

    <!-- Pick for Us Roulette Modal -->
    <div
      v-if="showPicker"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-5 backdrop-blur-md"
      @click="showPicker = false"
    >
      <motion.div
        :initial="{ scale: 0.9, opacity: 0 }"
        :animate="{ scale: 1, opacity: 1 }"
        :transition="{ type: 'spring', stiffness: 320, damping: 24 }"
        class="w-full max-w-xs rounded-[28px] border border-amber-400/30 bg-zinc-900 p-5 text-center shadow-2xl"
        @click.stop
      >
        <div class="mb-3 flex items-center justify-between">
          <span class="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-400">
            <Shuffle class="h-3.5 w-3.5" />
            Tonight's Pick
          </span>
          <button
            type="button"
            class="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-zinc-300"
            @click="showPicker = false"
          >
            <X class="h-3.5 w-3.5" />
          </button>
        </div>

        <div class="mb-4 flex justify-center gap-1.5">
          <button
            v-for="rt in [
              { val: null, label: 'Any length' },
              { val: 110, label: '≤ 110m' },
              { val: 130, label: '≤ 130m' },
            ]"
            :key="String(rt.val)"
            type="button"
            class="rounded-full border px-2.5 py-1 text-[10px] font-semibold transition"
            :class="
              pickerMaxRuntime === rt.val
                ? 'border-amber-400/50 bg-amber-400/20 text-amber-200'
                : 'border-white/10 bg-zinc-950/60 text-zinc-400'
            "
            @click="pickerMaxRuntime = rt.val; spinPicker()"
          >
            {{ rt.label }}
          </button>
        </div>

        <div v-if="pickedWinner" class="space-y-3">
          <div class="mx-auto h-52 w-36 overflow-hidden rounded-2xl border border-white/15 shadow-xl">
            <img
              v-if="posterUrl(pickedWinner.poster_path)"
              :src="posterUrl(pickedWinner.poster_path)!"
              :alt="pickedWinner.title"
              referrerpolicy="no-referrer"
              class="h-full w-full object-cover transition duration-150"
              :class="spinning ? 'scale-105 opacity-80' : 'scale-100 opacity-100'"
            />
          </div>
          <div>
            <h4 class="text-lg font-bold text-white">{{ pickedWinner.title }}</h4>
            <p class="mt-0.5 text-xs text-zinc-400">
              {{ pickedWinner.release_year }}
              <span v-if="pickedWinner.runtime"> · {{ pickedWinner.runtime }}m</span>
              · ★ {{ Number(pickedWinner.vote_average ?? 0).toFixed(1) }}
            </p>
          </div>
          <div class="flex gap-2 pt-1">
            <button
              type="button"
              class="flex-1 rounded-xl border border-white/10 bg-white/10 py-2.5 text-xs font-semibold text-white transition hover:bg-white/15"
              @click="spinPicker"
            >
              Spin again
            </button>
            <button
              type="button"
              class="flex-1 rounded-xl bg-amber-400 py-2.5 text-xs font-semibold text-zinc-950 transition hover:bg-amber-300"
              @click="selectedMedia = pickedWinner; showPicker = false"
            >
              Details
            </button>
          </div>
        </div>
        <p v-else class="py-8 text-xs text-zinc-400">
          No matches fit that runtime filter.
        </p>
      </motion.div>
    </div>

    <!-- Detail Modal -->
    <MediaDetailModal
      v-if="selectedMedia"
      :item="selectedMedia"
      :current-action="myActionByKey.get(`${selectedMedia.media_type}:${selectedMedia.tmdb_id}`) ?? null"
      :show-remove="true"
      @close="selectedMedia = null"
      @action="onDetailAction"
      @remove="onDetailRemove"
    />
  </div>
</template>
