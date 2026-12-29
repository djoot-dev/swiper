<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { AnimatePresence, motion } from 'motion-v'
import {
  X,
  Star,
  Clock,
  Bookmark,
  Heart,
  EyeOff,
  Play,
  ExternalLink,
  Trash2,
  Loader2,
  Tv,
  Film,
  Sparkles,
} from 'lucide-vue-next'
import type { MediaDetails, MediaItem, SwipeAction } from '../types'
import { fetchMediaDetails, posterUrl, providerLogoUrl } from '../lib/tmdb'
import { effectiveRegion } from '../lib/region'
import TrailerPlayerModal from './TrailerPlayerModal.vue'

const props = defineProps<{
  item: MediaItem & { reason?: string; match_percent?: number }
  currentAction?: SwipeAction | null
  showRemove?: boolean
  showSkip?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'action', item: MediaItem, action: SwipeAction): void
  (e: 'remove', item: MediaItem): void
}>()

const details = ref<MediaDetails | null>(null)
const loadingDetails = ref(false)
const showTrailer = ref(false)

const sheetDragY = ref(0)
const sheetDragging = ref(false)
let sheetStartY = 0
let sheetLastY = 0
let sheetLastTime = 0
let sheetVy = 0

const backdropOpacity = computed(() =>
  Math.max(0.25, 1 - Math.max(0, sheetDragY.value) / 360)
)

function onSheetTouchStart(e: TouchEvent) {
  const t = e.touches.item(0)
  if (!t) return
  sheetStartY = t.clientY
  sheetLastY = t.clientY
  sheetLastTime = performance.now()
  sheetVy = 0
  sheetDragging.value = true
}
function onSheetTouchMove(e: TouchEvent) {
  if (!sheetDragging.value) return
  const t = e.touches.item(0)
  if (!t) return
  const now = performance.now()
  const dt = now - sheetLastTime
  if (dt > 8) {
    sheetVy = ((t.clientY - sheetLastY) / dt) * 1000
    sheetLastY = t.clientY
    sheetLastTime = now
  }
  const dy = t.clientY - sheetStartY
  sheetDragY.value = dy >= 0 ? dy : Math.max(-28, dy * 0.18)
}
function onSheetTouchEnd() {
  if (!sheetDragging.value) return
  sheetDragging.value = false
  const stale = performance.now() - sheetLastTime > 90
  const releaseVy = stale ? 0 : sheetVy
  if (sheetDragY.value > 85 || (releaseVy > 550 && sheetDragY.value > 24)) {
    emit('close')
  }
  sheetDragY.value = 0
  sheetVy = 0
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape' && !showTrailer.value) {
    e.preventDefault()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown))
onUnmounted(() => window.removeEventListener('keydown', onKeyDown))

watch(
  () => `${props.item.media_type}:${props.item.tmdb_id}:${effectiveRegion.value}`,
  async () => {
    details.value = null
    if (props.item.source === 'mock') return
    loadingDetails.value = true
    try {
      details.value = await fetchMediaDetails(
        props.item.media_type,
        props.item.tmdb_id,
        effectiveRegion.value
      )
    } finally {
      loadingDetails.value = false
    }
  },
  { immediate: true }
)

const displayDirectors = computed(() =>
  details.value?.directors?.length ? details.value.directors : props.item.directors ?? []
)
const displayWriters = computed(() =>
  details.value?.writers?.length ? details.value.writers : props.item.writers ?? []
)
const displayCast = computed(() =>
  details.value?.cast?.length ? details.value.cast : props.item.cast ?? []
)
const displayStudios = computed(() =>
  details.value?.studios?.length ? details.value.studios : props.item.studios ?? []
)
const displayKeywords = computed(() =>
  details.value?.keywords?.length ? details.value.keywords : props.item.keywords ?? []
)
const displayRuntime = computed(() => details.value?.runtime ?? props.item.runtime ?? null)
const displayVoteCount = computed(() => details.value?.vote_count ?? props.item.vote_count ?? null)
const displayOverview = computed(() => props.item.overview || details.value?.overview || '')
const displayGenres = computed(() =>
  props.item.genres?.length ? props.item.genres : details.value?.genres ?? []
)

const tmdbUrl = computed(
  () => `https://www.themoviedb.org/${props.item.media_type}/${props.item.tmdb_id}`
)
const imdbUrl = computed(() =>
  details.value?.imdbId ? `https://www.imdb.com/title/${details.value.imdbId}` : null
)
const trailerKey = computed(() => details.value?.trailerKey ?? null)

const flatrateProviders = computed(() => details.value?.providers?.flatrate ?? [])
const rentProviders = computed(() => details.value?.providers?.rent ?? [])
const hasAnyProvider = computed(
  () => flatrateProviders.value.length > 0 || rentProviders.value.length > 0
)

function mergedItem(): MediaItem {
  return {
    ...props.item,
    overview: displayOverview.value,
    genres: displayGenres.value,
    keywords: displayKeywords.value,
    cast: displayCast.value,
    directors: displayDirectors.value,
    writers: displayWriters.value,
    studios: displayStudios.value,
    runtime: displayRuntime.value,
    vote_count: displayVoteCount.value,
  }
}

function choose(action: SwipeAction) {
  if (props.currentAction === action) {
    if (props.showRemove) emit('remove', mergedItem())
    return
  }
  emit('action', mergedItem(), action)
}
</script>

<template>
  <motion.div
    :initial="{ opacity: 0 }"
    :animate="{ opacity: backdropOpacity }"
    :exit="{ opacity: 0 }"
    :transition="sheetDragging ? { type: 'tween', duration: 0 } : { duration: 0.18 }"
    class="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center sm:p-4"
    @click="emit('close')"
  >
    <motion.div
      :initial="{ y: 40, opacity: 0 }"
      :animate="{ y: sheetDragY, opacity: 1 }"
      :exit="{ y: 44, opacity: 0 }"
      :transition="sheetDragging ? { type: 'tween', duration: 0 } : { type: 'spring', stiffness: 320, damping: 28 }"
      class="surface-glass flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[28px] border border-white/10 bg-zinc-900 shadow-2xl sm:rounded-[28px]"
      @click.stop
    >
      <!-- Hero backdrop -->
      <div
        class="relative h-48 shrink-0 w-full overflow-hidden touch-pan-x"
        :style="{
          background: `linear-gradient(155deg, ${item.accent ?? '#4f46e5'}, #09090b)`,
        }"
        @touchstart="onSheetTouchStart"
        @touchmove="onSheetTouchMove"
        @touchend="onSheetTouchEnd"
        @touchcancel="onSheetTouchEnd"
      >
        <div
          class="pointer-events-none absolute left-1/2 top-2.5 z-20 h-1 w-10 -translate-x-1/2 rounded-full bg-white/35 shadow sm:hidden"
        />
        <img
          v-if="posterUrl(item.backdrop_path ?? item.poster_path)"
          :src="posterUrl(item.backdrop_path ?? item.poster_path)!"
          :alt="item.title"
          referrerpolicy="no-referrer"
          class="h-full w-full object-cover"
        />
        <div
          v-else
          class="flex h-full w-full items-center justify-center text-white/30"
        >
          <Tv v-if="item.media_type === 'tv'" class="h-12 w-12" />
          <Film v-else class="h-12 w-12" />
        </div>
        <div
          class="pointer-events-none absolute inset-0 bg-gradient-to-t from-zinc-900 via-zinc-900/40 to-black/20"
        />

        <button
          type="button"
          class="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-md transition hover:bg-black/80"
          aria-label="Close"
          @click="emit('close')"
        >
          <X class="h-4 w-4" />
        </button>

        <div class="absolute bottom-3 left-5 right-5 flex items-end justify-between gap-2">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span
                v-if="typeof item.match_percent === 'number'"
                class="rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold text-amber-200 backdrop-blur-md"
              >
                {{ item.match_percent }}% match
              </span>
              <span
                v-if="currentAction === 'like'"
                class="rounded-full bg-emerald-500/25 px-2 py-0.5 text-[10px] font-bold text-emerald-200 backdrop-blur-md"
              >
                Liked
              </span>
              <span
                v-else-if="currentAction === 'watchlist'"
                class="rounded-full bg-sky-500/25 px-2 py-0.5 text-[10px] font-bold text-sky-200 backdrop-blur-md"
              >
                Watchlist
              </span>
              <span
                v-else-if="currentAction === 'dislike'"
                class="rounded-full bg-rose-500/25 px-2 py-0.5 text-[10px] font-bold text-rose-200 backdrop-blur-md"
              >
                Disliked
              </span>
            </div>
            <h3 class="mt-1 line-clamp-2 text-xl font-bold leading-tight text-white">
              {{ item.title }}
            </h3>
          </div>
          <span
            class="inline-flex shrink-0 items-center gap-1 rounded-full bg-black/60 px-2 py-1 text-xs font-semibold tabular-nums text-amber-300 backdrop-blur-md"
          >
            <Star class="h-3.5 w-3.5 fill-amber-300" />
            {{ Number(item.vote_average ?? 0).toFixed(1) }}
          </span>
        </div>
      </div>

      <!-- Scrollable body -->
      <motion.div
        :initial="{ opacity: 0, y: 10 }"
        :animate="{ opacity: 1, y: 0 }"
        :transition="{ delay: 0.06, duration: 0.22, ease: 'easeOut' }"
        class="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 no-scrollbar"
      >
        <div class="flex flex-wrap items-center gap-2 text-xs tabular-nums text-zinc-400">
          <span class="uppercase">{{
            item.media_type === 'tv' ? 'Series' : 'Movie'
          }}</span>
          <span>·</span>
          <span>{{ item.release_year }}</span>
          <template v-if="displayRuntime">
            <span>·</span>
            <span class="inline-flex items-center gap-1">
              <Clock class="h-3 w-3" />
              {{
                item.media_type === 'tv'
                  ? `${displayRuntime}m / ep`
                  : `${displayRuntime}m`
              }}
            </span>
          </template>
          <span class="rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase text-zinc-300">
            {{ item.original_language }}
          </span>
          <span v-if="displayVoteCount" class="text-zinc-500">
            {{ displayVoteCount.toLocaleString() }} votes
          </span>
        </div>

        <div
          v-if="item.reason"
          class="inline-flex items-center gap-1.5 rounded-full border border-amber-400/20 bg-amber-400/10 px-2.5 py-1 text-[11px] font-medium text-amber-200"
        >
          <Sparkles class="h-3 w-3" />
          {{ item.reason }}
        </div>

        <p class="text-sm leading-relaxed text-zinc-200">
          {{ displayOverview || 'No synopsis available yet.' }}
        </p>

        <!-- External quick links -->
        <div v-if="item.source !== 'mock'" class="flex flex-wrap gap-2">
          <button
            v-if="trailerKey"
            type="button"
            class="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-amber-300 active:scale-95"
            @click="showTrailer = true"
          >
            <Play class="h-3.5 w-3.5 fill-zinc-950" />
            Watch Trailer
          </button>
          <a
            :href="tmdbUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/10"
          >
            TMDB
            <ExternalLink class="h-3 w-3" />
          </a>
          <a
            v-if="imdbUrl"
            :href="imdbUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/10"
          >
            IMDb
            <ExternalLink class="h-3 w-3" />
          </a>
        </div>

        <!-- Streaming availability -->
        <div v-if="loadingDetails" class="flex items-center gap-2 text-xs text-zinc-500">
          <Loader2 class="h-3.5 w-3.5 animate-spin" />
          Loading trailer, cast &amp; streaming availability…
        </div>

        <div v-else-if="hasAnyProvider" class="space-y-2 rounded-2xl border border-white/10 bg-zinc-950/50 p-3">
          <div class="flex items-center justify-between">
            <p class="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Where to Watch · {{ effectiveRegion }}
            </p>
            <a
              v-if="details?.providers?.link"
              :href="details.providers.link"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1 text-[10px] font-medium text-amber-300 hover:underline"
            >
              All options
              <ExternalLink class="h-2.5 w-2.5" />
            </a>
          </div>
          <div v-if="flatrateProviders.length > 0" class="flex flex-wrap items-center gap-2">
            <span class="text-[10px] font-medium text-emerald-300">Stream:</span>
            <div
              v-for="p in flatrateProviders"
              :key="`stream-${p.id}`"
              class="inline-flex items-center gap-1.5 rounded-lg bg-white/10 py-1 pl-1 pr-2 text-[11px] font-medium text-zinc-100"
              :title="p.name"
            >
              <img
                v-if="providerLogoUrl(p.logo_path)"
                :src="providerLogoUrl(p.logo_path)!"
                :alt="p.name"
                class="h-4 w-4 rounded"
              />
              <span>{{ p.name }}</span>
            </div>
          </div>
          <div v-if="rentProviders.length > 0" class="flex flex-wrap items-center gap-2">
            <span class="text-[10px] font-medium text-zinc-400">Rent:</span>
            <div
              v-for="p in rentProviders.slice(0, 4)"
              :key="`rent-${p.id}`"
              class="inline-flex items-center gap-1.5 rounded-lg bg-white/5 py-1 pl-1 pr-2 text-[11px] text-zinc-300"
              :title="p.name"
            >
              <img
                v-if="providerLogoUrl(p.logo_path)"
                :src="providerLogoUrl(p.logo_path)!"
                :alt="p.name"
                class="h-4 w-4 rounded"
              />
              <span>{{ p.name }}</span>
            </div>
          </div>
        </div>

        <div v-if="displayGenres.length > 0" class="flex flex-wrap gap-1.5">
          <span
            v-for="g in displayGenres"
            :key="g"
            class="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-zinc-200"
          >
            {{ g }}
          </span>
        </div>

        <div v-if="displayDirectors.length > 0">
          <p class="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            {{ item.media_type === 'tv' ? 'Created by' : 'Directed by' }}
          </p>
          <p class="text-xs text-zinc-200">{{ displayDirectors.join(', ') }}</p>
        </div>

        <div v-if="displayWriters.length > 0">
          <p class="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Written by
          </p>
          <p class="text-xs text-zinc-300">{{ displayWriters.join(', ') }}</p>
        </div>

        <div v-if="displayCast.length > 0">
          <p class="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Cast
          </p>
          <p class="text-xs text-zinc-300">{{ displayCast.join(' · ') }}</p>
        </div>

        <div v-if="displayStudios.length > 0">
          <p class="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            {{ item.media_type === 'tv' ? 'Network & Studio' : 'Studio' }}
          </p>
          <p class="text-xs text-zinc-300">{{ displayStudios.join(' · ') }}</p>
        </div>

        <div v-if="displayKeywords.length > 0">
          <p class="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Vibe &amp; Themes
          </p>
          <div class="flex flex-wrap gap-1.5">
            <span
              v-for="k in displayKeywords"
              :key="k"
              class="rounded-full border border-white/10 px-2 py-0.5 text-[10px] text-zinc-300"
            >
              #{{ k }}
            </span>
          </div>
        </div>
      </motion.div>

      <!-- Actions footer -->
      <div class="shrink-0 border-t border-white/10 bg-zinc-900/95 p-4 pb-safe">
        <div class="flex gap-2">
          <button
            type="button"
            :aria-pressed="currentAction === 'dislike'"
            class="flex flex-1 items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-semibold transition"
            :class="
              currentAction === 'dislike'
                ? 'border-rose-400/70 bg-rose-500/30 text-rose-100 ring-1 ring-inset ring-rose-300/50 hover:bg-rose-500/20'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
            "
            :title="currentAction === 'dislike' && showRemove ? 'Remove Nope' : undefined"
            @click="choose('dislike')"
          >
            <X class="h-4 w-4" />
            {{ currentAction === 'dislike' ? 'Passed' : 'Nope' }}
          </button>
          <button
            v-if="showSkip"
            type="button"
            class="flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/20"
            title="Haven't seen (snooze 30 days)"
            aria-label="Haven't seen"
            @click="choose('skip')"
          >
            <EyeOff class="h-4 w-4" />
            <span class="sr-only sm:not-sr-only">Unseen</span>
          </button>
          <button
            type="button"
            :aria-pressed="currentAction === 'watchlist'"
            class="flex flex-1 items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-semibold transition"
            :class="
              currentAction === 'watchlist'
                ? 'border-sky-400/70 bg-sky-500/35 text-sky-50 ring-1 ring-inset ring-sky-300/50 hover:bg-sky-500/25'
                : 'border-sky-500/30 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25'
            "
            :title="currentAction === 'watchlist' && showRemove ? 'Remove from Watchlist' : undefined"
            @click="choose('watchlist')"
          >
            <Bookmark class="h-4 w-4" :class="currentAction === 'watchlist' ? 'fill-current' : ''" />
            {{ currentAction === 'watchlist' ? 'Watchlisted' : 'Watchlist' }}
          </button>
          <button
            type="button"
            :aria-pressed="currentAction === 'like'"
            class="flex flex-1 items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-semibold transition"
            :class="
              currentAction === 'like'
                ? 'border-emerald-400/70 bg-emerald-500/35 text-emerald-50 ring-1 ring-inset ring-emerald-300/50 hover:bg-emerald-500/25'
                : 'border-emerald-500/30 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
            "
            :title="currentAction === 'like' && showRemove ? 'Remove Like' : undefined"
            @click="choose('like')"
          >
            <Heart class="h-4 w-4" :class="currentAction === 'like' ? 'fill-current' : ''" />
            {{ currentAction === 'like' ? 'Liked' : 'Like' }}
          </button>
          <button
            v-if="showRemove && currentAction"
            type="button"
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 transition hover:bg-rose-500/15 hover:text-rose-300"
            title="Remove from library"
            aria-label="Remove from library"
            @click="emit('remove', mergedItem())"
          >
            <Trash2 class="h-4 w-4" />
          </button>
        </div>
      </div>
    </motion.div>

    <AnimatePresence>
      <TrailerPlayerModal
        v-if="showTrailer && trailerKey"
        :trailer-key="trailerKey"
        :title="item.title"
        @close="showTrailer = false"
      />
    </AnimatePresence>
  </motion.div>
</template>
