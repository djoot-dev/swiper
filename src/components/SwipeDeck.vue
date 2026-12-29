<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { AnimatePresence } from 'motion-v'
import {
  X,
  Heart,
  Bookmark,
  EyeOff,
  RotateCcw,
  Sparkles,
} from 'lucide-vue-next'
import type { MediaFilter, ScoredMediaItem, SwipeAction } from '../types'
import { posterUrl } from '../lib/tmdb'
import SwipeCard from './SwipeCard.vue'

const props = withDefaults(
  defineProps<{
    deck: ScoredMediaItem[]
    canUndo: boolean
    catalogMode: 'tmdb' | 'mock'
    loading: boolean
    loadingMore: boolean
    hasMorePages: boolean
    initialized: boolean
    mediaFilter: MediaFilter
    shortcutsDisabled?: boolean
    swipeCount?: number
  }>(),
  {
    shortcutsDisabled: false,
    swipeCount: 99,
  }
)

const emit = defineEmits<{
  (e: 'swipe', item: ScoredMediaItem, action: SwipeAction): void
  (e: 'undo'): void
  (e: 'resetSkips'): void
  (e: 'loadMore'): void
}>()

const visibleCards = computed(() => props.deck.slice(0, 3))
const topCard = computed(() => visibleCards.value[0] ?? null)
const topCardKey = computed(() =>
  topCard.value ? `${topCard.value.media_type}:${topCard.value.tmdb_id}` : ''
)

const dragState = ref<{ progress: number; intent: SwipeAction | null }>({
  progress: 0,
  intent: null,
})
const pendingAction = ref<{ key: string; action: SwipeAction } | null>(null)
const cardDetailsOpen = ref(false)
const preloadedUrls = new Set<string>()

const showGestureLabels = computed(
  () => props.initialized && !props.loading && (props.swipeCount ?? 99) < 8
)
const ambientPoster = computed(() =>
  topCard.value ? posterUrl(topCard.value.poster_path) : null
)
const ambientAccent = computed(() => topCard.value?.accent ?? '#4f46e5')

watch(
  () => props.deck.slice(0, 4),
  (items) => {
    if (typeof Image === 'undefined') return
    for (const item of items) {
      const url = posterUrl(item.poster_path)
      if (!url || preloadedUrls.has(url)) continue
      preloadedUrls.add(url)
      const img = new Image()
      img.referrerPolicy = 'no-referrer'
      img.src = url
    }
  },
  { immediate: true }
)

watch(topCardKey, () => {
  dragState.value = { progress: 0, intent: null }
  pendingAction.value = null
  cardDetailsOpen.value = false
})

const showSkeleton = computed(
  () =>
    !props.initialized ||
    props.loading ||
    (visibleCards.value.length === 0 && props.loadingMore)
)

const loadingLabel = computed(() => {
  if (!props.initialized || props.loading) return 'Tuning your deck…'
  if (props.mediaFilter === 'movie') return 'Finding more movies…'
  if (props.mediaFilter === 'tv') return 'Finding more series…'
  return 'Finding more titles…'
})

function triggerAction(action: SwipeAction) {
  if (showSkeleton.value || !topCard.value || pendingAction.value) return
  pendingAction.value = { key: topCardKey.value, action }
}

function handleCardSwipe(item: ScoredMediaItem, action: SwipeAction) {
  const key = `${item.media_type}:${item.tmdb_id}`
  if (pendingAction.value?.key === key) {
    pendingAction.value = null
  }
  dragState.value = { progress: 0, intent: null }
  emit('swipe', item, action)
}

function handleDragState(state: { progress: number; intent: SwipeAction | null }) {
  dragState.value = state
}

function onKeyDown(e: KeyboardEvent) {
  if (
    e.target instanceof HTMLInputElement ||
    e.target instanceof HTMLTextAreaElement ||
    props.shortcutsDisabled ||
    cardDetailsOpen.value
  ) {
    return
  }
  if (showSkeleton.value) return
  if ((e.key === 'z' || e.key === 'Z') && props.canUndo) {
    e.preventDefault()
    emit('undo')
    return
  }
  if (!topCard.value) return
  if (e.key === 'ArrowRight') {
    e.preventDefault()
    triggerAction('like')
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault()
    triggerAction('dislike')
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    triggerAction('watchlist')
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    triggerAction('skip')
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown))
onUnmounted(() => window.removeEventListener('keydown', onKeyDown))
</script>

<template>
  <div class="relative flex h-full flex-col items-center justify-between overflow-hidden px-4 pb-2 pt-2">
    <!-- Ambient cinema poster backdrop -->
    <div
      v-if="!showSkeleton && topCard"
      class="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <img
        v-if="ambientPoster"
        :key="ambientPoster"
        :src="ambientPoster"
        alt=""
        aria-hidden="true"
        referrerpolicy="no-referrer"
        class="h-full w-full scale-125 object-cover opacity-25 blur-3xl transition-opacity duration-700"
      />
      <div
        v-else
        class="h-full w-full opacity-25 blur-3xl transition-colors duration-700"
        :style="{
          background: `radial-gradient(circle at 50% 35%, ${ambientAccent}, transparent 70%)`,
        }"
      />
      <div
        class="absolute inset-0 bg-gradient-to-b from-zinc-950/65 via-zinc-950/45 to-zinc-950"
      />
    </div>

    <!-- Card stack container -->
    <div class="relative z-10 w-full max-w-[390px] flex-1 min-h-0">
      <!-- Card-shaped skeleton while initializing, switching/tuning, or refilling an empty stack -->
      <div v-if="showSkeleton" class="relative h-full w-full">
        <!-- Back stack silhouettes -->
        <div
          class="absolute inset-0 translate-y-5 scale-[0.91] rotate-[1.5deg] rounded-[28px] border border-white/[0.06] bg-zinc-900/40"
        />
        <div
          class="absolute inset-0 translate-y-2.5 scale-[0.955] -rotate-[1.5deg] rounded-[28px] border border-white/[0.08] bg-zinc-900/65"
        />
        <!-- Front skeleton card -->
        <div
          class="relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[28px] border border-white/10 bg-zinc-900 shadow-2xl shadow-black/70"
        >
          <div
            class="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/[0.04] via-transparent to-zinc-950/90"
          />
          <!-- Top pills skeleton -->
          <div class="relative z-10 flex items-start justify-between p-4">
            <div class="flex items-center gap-1.5">
              <div class="skeleton-shimmer h-6 w-16 rounded-full" />
              <div class="skeleton-shimmer h-6 w-12 rounded-full" />
            </div>
            <div class="skeleton-shimmer h-8 w-8 rounded-full" />
          </div>

          <!-- Center subtle status pill -->
          <div class="relative z-10 flex justify-center">
            <div
              class="inline-flex items-center gap-2 rounded-full border border-amber-400/20 bg-zinc-950/70 px-3.5 py-1.5 text-xs font-medium text-amber-200/90 backdrop-blur-md"
            >
              <Sparkles class="h-3.5 w-3.5 animate-pulse text-amber-400" />
              <span>{{ loadingLabel }}</span>
            </div>
          </div>

          <!-- Bottom metadata skeleton -->
          <div class="relative z-10 space-y-3 p-5">
            <div class="skeleton-shimmer h-6 w-36 rounded-full" />
            <div class="space-y-2">
              <div class="skeleton-shimmer h-7 w-3/4 rounded-lg" />
              <div class="flex items-center gap-2">
                <div class="skeleton-shimmer h-3.5 w-10 rounded" />
                <div class="skeleton-shimmer h-3.5 w-14 rounded" />
                <div class="skeleton-shimmer h-3.5 w-8 rounded" />
              </div>
            </div>
            <div class="flex gap-1.5">
              <div class="skeleton-shimmer h-5 w-16 rounded-full" />
              <div class="skeleton-shimmer h-5 w-20 rounded-full" />
              <div class="skeleton-shimmer h-5 w-14 rounded-full" />
            </div>
            <div class="space-y-1.5 pt-0.5">
              <div class="skeleton-shimmer h-3 w-full rounded" />
              <div class="skeleton-shimmer h-3 w-5/6 rounded" />
            </div>
          </div>
        </div>
      </div>

      <template v-else-if="visibleCards.length > 0">
        <!-- Non-intrusive top-up indicator while cards are on screen -->
        <div
          v-if="loadingMore"
          class="pointer-events-none absolute left-1/2 top-3 z-30 -translate-x-1/2"
        >
          <div
            class="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-zinc-950/75 px-2.5 py-1 text-[10px] font-medium text-amber-200/90 shadow-lg backdrop-blur-md"
          >
            <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
            <span>Finding more…</span>
          </div>
        </div>

        <AnimatePresence>
          <SwipeCard
            v-for="(item, idx) in [...visibleCards].reverse()"
            :key="`${item.media_type}:${item.tmdb_id}`"
            :item="item"
            :is-top="idx === visibleCards.length - 1"
            :stack-index="visibleCards.length - 1 - idx"
            :top-drag-progress="dragState.progress"
            :programmatic-action="
              pendingAction &&
              pendingAction.key === `${item.media_type}:${item.tmdb_id}`
                ? pendingAction.action
                : null
            "
            @swipe="(action) => handleCardSwipe(item, action)"
            @drag-state="handleDragState"
            @details-change="(open) => { cardDetailsOpen = open }"
          />
        </AnimatePresence>
      </template>

      <div
        v-else-if="hasMorePages"
        class="flex h-full w-full flex-col items-center justify-center rounded-[28px] border border-dashed border-amber-400/20 bg-zinc-900/40 px-6 text-center"
      >
        <div
          class="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-300"
        >
          <Sparkles class="h-7 w-7" />
        </div>
        <h3 class="text-lg font-semibold text-white">No matches in this batch</h3>
        <p class="mt-1.5 text-sm text-zinc-400">
          There are more pages left to search for this filter.
        </p>
        <button
          type="button"
          class="mt-5 rounded-xl bg-amber-400/15 px-4 py-2.5 text-sm font-semibold text-amber-200 transition hover:bg-amber-400/25 active:scale-95"
          @click="emit('loadMore')"
        >
          Keep digging
        </button>
      </div>

      <div
        v-else
        class="flex h-full w-full flex-col items-center justify-center rounded-[28px] border border-dashed border-white/15 bg-zinc-900/40 px-6 text-center"
      >
        <div
          class="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-300"
        >
          <Sparkles class="h-7 w-7" />
        </div>
        <h3 class="text-lg font-semibold text-white">You're all caught up!</h3>
        <p class="mt-1.5 text-sm text-zinc-400">
          You've swiped everything in this filter. Reset unseen skips or switch
          between Movies, Series &amp; Both.
        </p>
        <button
          type="button"
          class="mt-5 rounded-xl bg-white/10 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/15 active:scale-95"
          @click="emit('resetSkips')"
        >
          Bring back unseen skips
        </button>
      </div>
    </div>

    <!-- Action Bar -->
    <div class="relative z-10 mt-4 flex w-full max-w-[390px] flex-col items-center gap-2">
      <div class="flex items-start justify-center gap-3.5 sm:gap-4">
        <div class="flex flex-col items-center gap-1">
          <button
            type="button"
            :disabled="showSkeleton || !canUndo"
            class="mt-1.5 flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-zinc-900/90 text-zinc-300 shadow-lg transition hover:bg-zinc-800 active:scale-90 disabled:opacity-30"
            aria-label="Undo last swipe"
            title="Undo (Z)"
            @click="emit('undo')"
          >
            <RotateCcw class="h-4 w-4" />
          </button>
          <span v-if="showGestureLabels" class="text-[9px] font-semibold uppercase tracking-wide text-zinc-500">
            Undo
          </span>
        </div>

        <div class="flex flex-col items-center gap-1">
          <button
            type="button"
            :disabled="showSkeleton || !topCard"
            class="flex h-14 w-14 items-center justify-center rounded-full border shadow-lg transition duration-150 active:scale-90 disabled:opacity-30"
            :class="
              dragState.intent === 'dislike'
                ? 'scale-110 border-rose-400 bg-rose-500/30 text-rose-200 ring-2 ring-rose-400/50 shadow-[0_0_24px_rgba(251,113,133,0.4)]'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20'
            "
            aria-label="Dislike"
            title="Seen & Disliked (←)"
            @click="triggerAction('dislike')"
          >
            <X class="h-6 w-6" />
          </button>
          <span v-if="showGestureLabels" class="text-[9px] font-semibold uppercase tracking-wide text-rose-400/90">
            Nope
          </span>
        </div>

        <div class="flex flex-col items-center gap-1">
          <button
            type="button"
            :disabled="showSkeleton || !topCard"
            class="mt-1 flex h-12 w-12 items-center justify-center rounded-full border shadow-lg transition duration-150 active:scale-90 disabled:opacity-30"
            :class="
              dragState.intent === 'skip'
                ? 'scale-110 border-amber-300 bg-amber-500/30 text-amber-100 ring-2 ring-amber-400/50 shadow-[0_0_22px_rgba(251,191,36,0.38)]'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
            "
            aria-label="Haven't seen (snooze 30 days)"
            title="Haven't Seen · Snooze 30 days (↓)"
            @click="triggerAction('skip')"
          >
            <EyeOff class="h-5 w-5" />
          </button>
          <span v-if="showGestureLabels" class="text-[9px] font-semibold uppercase tracking-wide text-amber-300/90">
            Unseen
          </span>
        </div>

        <div class="flex flex-col items-center gap-1">
          <button
            type="button"
            :disabled="showSkeleton || !topCard"
            class="mt-1 flex h-12 w-12 items-center justify-center rounded-full border shadow-lg transition duration-150 active:scale-90 disabled:opacity-30"
            :class="
              dragState.intent === 'watchlist'
                ? 'scale-110 border-sky-300 bg-sky-500/30 text-sky-100 ring-2 ring-sky-400/50 shadow-[0_0_22px_rgba(56,189,248,0.38)]'
                : 'border-sky-500/30 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20'
            "
            aria-label="Want to watch"
            title="Want to Watch (↑)"
            @click="triggerAction('watchlist')"
          >
            <Bookmark class="h-5 w-5" />
          </button>
          <span v-if="showGestureLabels" class="text-[9px] font-semibold uppercase tracking-wide text-sky-300/90">
            Watch
          </span>
        </div>

        <div class="flex flex-col items-center gap-1">
          <button
            type="button"
            :disabled="showSkeleton || !topCard"
            class="flex h-14 w-14 items-center justify-center rounded-full border shadow-lg transition duration-150 active:scale-90 disabled:opacity-30"
            :class="
              dragState.intent === 'like'
                ? 'scale-110 border-emerald-300 bg-emerald-500/30 text-emerald-100 ring-2 ring-emerald-400/50 shadow-[0_0_24px_rgba(52,211,153,0.4)]'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20'
            "
            aria-label="Like"
            title="Seen & Liked (→)"
            @click="triggerAction('like')"
          >
            <Heart class="h-6 w-6" />
          </button>
          <span v-if="showGestureLabels" class="text-[9px] font-semibold uppercase tracking-wide text-emerald-400/90">
            Like
          </span>
        </div>
      </div>

      <p class="text-[11px] text-zinc-500">
        ← Dislike · ↓ Unseen · ↑ Watchlist · → Like
        <span
          v-if="initialized && !loading && catalogMode === 'mock'"
          class="ml-1.5 rounded bg-zinc-800/80 px-1.5 py-0.5 text-[10px] text-zinc-400"
        >
          Mock catalog
        </span>
      </p>
    </div>
  </div>
</template>
