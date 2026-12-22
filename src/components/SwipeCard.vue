<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { motion } from 'motion-v'
import {
  Star,
  Clock,
  Sparkles,
  Tv,
  Film,
  Users,
  Info,
  X,
  Play,
  ExternalLink,
  Loader2,
} from 'lucide-vue-next'
import type { MediaDetails, ScoredMediaItem, SwipeAction } from '../types'
import { fetchMediaDetails, posterUrl, providerLogoUrl } from '../lib/tmdb'

const props = defineProps<{
  item: ScoredMediaItem
  isTop: boolean
  stackIndex: number
}>()

const emit = defineEmits<{
  (e: 'swipe', action: SwipeAction): void
}>()

const showDetails = ref(false)
const details = ref<MediaDetails | null>(null)
const loadingDetails = ref(false)
const dragOffset = ref({ x: 0, y: 0 })
const isDragging = ref(false)

watch(showDetails, async (open) => {
  if (!open || details.value || props.item.source === 'mock') return
  loadingDetails.value = true
  try {
    details.value = await fetchMediaDetails(props.item.media_type, props.item.tmdb_id)
  } finally {
    loadingDetails.value = false
  }
})

const displayWriters = computed(() =>
  details.value?.writers?.length ? details.value.writers : props.item.writers ?? []
)
const displayStudios = computed(() =>
  details.value?.studios?.length ? details.value.studios : props.item.studios ?? []
)
const displayDirectors = computed(() =>
  details.value?.directors?.length ? details.value.directors : props.item.directors ?? []
)
const displayCast = computed(() =>
  details.value?.cast?.length ? details.value.cast : props.item.cast ?? []
)
const displayKeywords = computed(() =>
  details.value?.keywords?.length ? details.value.keywords : props.item.keywords ?? []
)
const trailerUrl = computed(() =>
  details.value?.trailerKey ? `https://www.youtube.com/watch?v=${details.value.trailerKey}` : null
)
const tmdbUrl = computed(
  () => `https://www.themoviedb.org/${props.item.media_type}/${props.item.tmdb_id}`
)
const flatrateProviders = computed(() => details.value?.providers?.flatrate ?? [])

const imageSrc = computed(() => posterUrl(props.item.poster_path))

const activeIntent = computed<SwipeAction | null>(() => {
  const { x, y } = dragOffset.value
  if (Math.abs(x) < 36 && Math.abs(y) < 36) return null
  if (Math.abs(x) >= Math.abs(y)) {
    return x > 0 ? 'like' : 'dislike'
  }
  return y < 0 ? 'watchlist' : 'skip'
})

const stampOpacity = computed(() => {
  const dist = Math.max(Math.abs(dragOffset.value.x), Math.abs(dragOffset.value.y))
  return Math.min(1, Math.max(0, (dist - 28) / 90))
})

const rotation = computed(() => {
  if (!props.isTop) return 0
  return Math.max(-16, Math.min(16, dragOffset.value.x * 0.045))
})

const cardStyle = computed(() => {
  const accent = props.item.accent ?? '#4f46e5'
  if (imageSrc.value) return {}
  return {
    backgroundImage: `radial-gradient(circle at 20% 15%, ${accent}cc 0%, transparent 55%), radial-gradient(circle at 85% 80%, ${accent}66 0%, transparent 50%), linear-gradient(160deg, #18181b 0%, #09090b 65%, #0c0a09 100%)`,
  }
})

let startX = 0
let startY = 0
let moved = false
let activePointerId: number | null = null
let activeTouchId: number | null = null
let lastTouchTime = 0
let swipeCommitted = false
let commitTimer: number | null = null
const isExiting = ref(false)
const exitOffset = ref({ x: 0, y: 0 })

function cleanupPointerListeners() {
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointerup', onWindowPointerUp)
  window.removeEventListener('pointercancel', onWindowPointerCancel)
  activePointerId = null
}

function cleanupTouchListeners() {
  window.removeEventListener('touchmove', onWindowTouchMove)
  window.removeEventListener('touchend', onWindowTouchEnd)
  window.removeEventListener('touchcancel', onWindowTouchCancel)
  activeTouchId = null
}

function cleanupAllListeners() {
  cleanupPointerListeners()
  cleanupTouchListeners()
  if (commitTimer !== null) {
    window.clearTimeout(commitTimer)
    commitTimer = null
  }
}

function resolveSwipeAction(x: number, y: number): SwipeAction | null {
  const thresholdX = 95
  const thresholdY = 95
  if (Math.abs(x) >= Math.abs(y) && Math.abs(x) > thresholdX) {
    return x > 0 ? 'like' : 'dislike'
  }
  if (Math.abs(y) > Math.abs(x) && Math.abs(y) > thresholdY) {
    return y < 0 ? 'watchlist' : 'skip'
  }
  return null
}

function commitSwipe(action: SwipeAction) {
  if (swipeCommitted) return
  swipeCommitted = true
  // Defer pointer-events-none and unmount until after WebKit finishes
  // dispatching the current touchend/pointerup turn, preventing stuck
  // touch-to-click state that forces a double tap on subsequent UI presses.
  commitTimer = window.setTimeout(() => {
    commitTimer = null
    isExiting.value = true
    exitOffset.value = {
      x: action === 'like' ? 420 : action === 'dislike' ? -420 : 0,
      y: action === 'watchlist' ? -460 : action === 'skip' ? 420 : 0,
    }
    emit('swipe', action)
  }, 0)
}

function findTouch(list: TouchList, id: number): Touch | null {
  for (let i = 0; i < list.length; i++) {
    const t = list.item(i)
    if (t && t.identifier === id) return t
  }
  return null
}

function onTouchStart(e: TouchEvent) {
  if (!props.isTop || showDetails.value || isExiting.value || swipeCommitted) return
  if (e.touches.length !== 1) return
  const touch = e.touches.item(0)
  if (!touch) return
  lastTouchTime = Date.now()
  cleanupPointerListeners()
  cleanupTouchListeners()
  activeTouchId = touch.identifier
  startX = touch.clientX
  startY = touch.clientY
  moved = false
  isDragging.value = true
  window.addEventListener('touchmove', onWindowTouchMove, { passive: false })
  window.addEventListener('touchend', onWindowTouchEnd, { passive: false })
  window.addEventListener('touchcancel', onWindowTouchCancel)
}

function onWindowTouchMove(e: TouchEvent) {
  if (activeTouchId === null || !isDragging.value) return
  const touch = findTouch(e.touches, activeTouchId)
  if (!touch) return
  e.preventDefault()
  const dx = touch.clientX - startX
  const dy = touch.clientY - startY
  if (Math.abs(dx) > 6 || Math.abs(dy) > 6) moved = true
  dragOffset.value = { x: dx, y: dy }
}

function onWindowTouchCancel(e: TouchEvent) {
  if (activeTouchId === null) return
  if (!findTouch(e.changedTouches, activeTouchId)) return
  lastTouchTime = Date.now()
  cleanupTouchListeners()
  isDragging.value = false
  dragOffset.value = { x: 0, y: 0 }
}

function onWindowTouchEnd(e: TouchEvent) {
  if (activeTouchId === null) return
  if (!findTouch(e.changedTouches, activeTouchId)) return
  lastTouchTime = Date.now()
  cleanupTouchListeners()
  isDragging.value = false

  const { x, y } = dragOffset.value
  const action = resolveSwipeAction(x, y)

  if (action) {
    e.preventDefault()
    commitSwipe(action)
    return
  }

  if (moved) {
    e.preventDefault()
  } else {
    e.preventDefault()
    showDetails.value = true
  }

  dragOffset.value = { x: 0, y: 0 }
}

function onPointerDown(e: PointerEvent) {
  if (e.pointerType === 'touch') return
  if (Date.now() - lastTouchTime < 500) return
  if (!props.isTop || showDetails.value || isExiting.value || swipeCommitted) return
  if (e.pointerType === 'mouse' && e.button !== 0) return
  cleanupPointerListeners()
  activePointerId = e.pointerId
  startX = e.clientX
  startY = e.clientY
  moved = false
  isDragging.value = true
  window.addEventListener('pointermove', onWindowPointerMove)
  window.addEventListener('pointerup', onWindowPointerUp)
  window.addEventListener('pointercancel', onWindowPointerCancel)
}

function onWindowPointerMove(e: PointerEvent) {
  if (e.pointerId !== activePointerId || !isDragging.value) return
  const dx = e.clientX - startX
  const dy = e.clientY - startY
  if (Math.abs(dx) > 6 || Math.abs(dy) > 6) moved = true
  dragOffset.value = { x: dx, y: dy }
}

function onWindowPointerCancel(e: PointerEvent) {
  if (e.pointerId !== activePointerId) return
  cleanupPointerListeners()
  isDragging.value = false
  dragOffset.value = { x: 0, y: 0 }
}

function onWindowPointerUp(e: PointerEvent) {
  if (e.pointerId !== activePointerId) return
  cleanupPointerListeners()
  isDragging.value = false

  const { x, y } = dragOffset.value
  const action = resolveSwipeAction(x, y)

  if (action) {
    commitSwipe(action)
    return
  }

  if (!moved) {
    // Clean tap toggles details
    showDetails.value = true
  }

  dragOffset.value = { x: 0, y: 0 }
}

onUnmounted(cleanupAllListeners)

const animateState = computed(() => {
  if (props.isTop) {
    return {
      x: dragOffset.value.x,
      y: dragOffset.value.y,
      rotate: rotation.value,
      scale: 1,
      opacity: 1,
    }
  }
  return {
    x: 0,
    y: props.stackIndex * 10,
    rotate: props.stackIndex === 1 ? -1.5 : 1.5,
    scale: 1 - props.stackIndex * 0.045,
    opacity: Math.max(0.45, 1 - props.stackIndex * 0.25),
  }
})
</script>

<template>
  <motion.div
    class="absolute inset-0 select-none touch-none"
    :class="isExiting ? 'pointer-events-none' : ''"
    :style="{ zIndex: 20 - stackIndex }"
    :initial="{ scale: 0.92, opacity: 0, y: 24 }"
    :animate="animateState"
    :exit="{
      x: exitOffset.x,
      y: exitOffset.y,
      opacity: 0,
      scale: 0.92,
      transition: { duration: 0.22 },
    }"
    :transition="
      isDragging
        ? { type: 'tween', duration: 0 }
        : { type: 'spring', stiffness: 320, damping: 28 }
    "
    @touchstart="onTouchStart"
    @pointerdown="onPointerDown"
  >
    <div
      class="relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[28px] border border-white/15 bg-zinc-900 shadow-2xl shadow-black/70"
      :style="cardStyle"
    >
      <!-- Optional TMDB poster background -->
      <img
        v-if="imageSrc"
        :src="imageSrc"
        :alt="item.title"
        referrerpolicy="no-referrer"
        draggable="false"
        class="pointer-events-none absolute inset-0 h-full w-full object-cover"
      />
      <div
        v-if="imageSrc"
        class="pointer-events-none absolute inset-0 bg-gradient-to-t from-zinc-950 via-zinc-950/35 to-black/30"
      />

      <!-- Stylized monogram watermark for mock cards -->
      <div
        v-else
        class="pointer-events-none absolute -right-8 top-16 select-none text-[180px] font-black leading-none tracking-tighter text-white/[0.04]"
      >
        {{ item.release_year.toString().slice(2) }}
      </div>

      <!-- Subtle bottom vignette -->
      <div
        class="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-zinc-950 via-zinc-950/80 to-transparent"
      />

      <!-- 4-way Swipe Stamps -->
      <div
        v-if="isTop && activeIntent === 'like'"
        :style="{ opacity: stampOpacity }"
        class="pointer-events-none absolute left-5 top-16 z-30 -rotate-12 rounded-xl border-4 border-emerald-400 bg-emerald-500/20 px-4 py-1 text-2xl font-black tracking-widest text-emerald-300 backdrop-blur-xs"
      >
        LIKE
      </div>
      <div
        v-if="isTop && activeIntent === 'dislike'"
        :style="{ opacity: stampOpacity }"
        class="pointer-events-none absolute right-5 top-16 z-30 rotate-12 rounded-xl border-4 border-rose-400 bg-rose-500/20 px-4 py-1 text-2xl font-black tracking-widest text-rose-300 backdrop-blur-xs"
      >
        NOPE
      </div>
      <div
        v-if="isTop && activeIntent === 'watchlist'"
        :style="{ opacity: stampOpacity }"
        class="pointer-events-none absolute bottom-32 left-1/2 z-30 -translate-x-1/2 rounded-xl border-4 border-sky-400 bg-sky-500/20 px-5 py-1 text-2xl font-black tracking-widest text-sky-300 backdrop-blur-xs"
      >
        WATCH
      </div>
      <div
        v-if="isTop && activeIntent === 'skip'"
        :style="{ opacity: stampOpacity }"
        class="pointer-events-none absolute left-1/2 top-24 z-30 -translate-x-1/2 rounded-xl border-4 border-amber-400 bg-amber-500/20 px-5 py-1 text-2xl font-black tracking-widest text-amber-200 backdrop-blur-xs"
      >
        UNSEEN
      </div>

      <!-- Top pills -->
      <div class="relative z-10 flex items-start justify-between gap-2 p-4">
        <div class="flex flex-wrap items-center gap-1.5">
          <span
            class="inline-flex items-center gap-1 rounded-full bg-black/50 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-100 backdrop-blur-md"
          >
            <Tv v-if="item.media_type === 'tv'" class="h-3 w-3 text-amber-300" />
            <Film v-else class="h-3 w-3 text-rose-300" />
            {{ item.media_type === 'tv' ? 'Series' : 'Movie' }}
          </span>
          <span
            class="inline-flex items-center gap-1 rounded-full bg-black/50 px-2.5 py-1 text-[11px] font-semibold text-amber-300 backdrop-blur-md"
          >
            <Star class="h-3 w-3 fill-amber-300" />
            {{ item.vote_average.toFixed(1) }}
          </span>
        </div>

        <button
          type="button"
          class="flex h-8 w-8 items-center justify-center rounded-full bg-black/50 text-zinc-200 backdrop-blur-md transition hover:bg-black/70"
          aria-label="Details"
          @touchstart.stop
          @pointerdown.stop
          @click.stop="showDetails = true"
        >
          <Info class="h-4 w-4" />
        </button>
      </div>

      <!-- Bottom metadata -->
      <div class="relative z-10 space-y-2.5 p-5">
        <!-- Reason badge -->
        <div class="flex flex-wrap items-center gap-1.5">
          <span
            class="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-2.5 py-1 text-[11px] font-medium backdrop-blur-md"
            :class="
              item.matchPartnerCount && item.matchPartnerCount > 0
                ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30'
                : 'bg-white/10 text-zinc-100'
            "
          >
            <Users
              v-if="item.matchPartnerCount && item.matchPartnerCount > 0"
              class="h-3 w-3"
            />
            <Sparkles v-else class="h-3 w-3 text-amber-300" />
            {{ item.reason }}
          </span>
        </div>

        <div>
          <h2
            class="text-2xl font-bold leading-tight tracking-tight text-white sm:text-[26px]"
          >
            {{ item.title }}
          </h2>
          <div class="mt-1 flex items-center gap-2.5 text-xs text-zinc-300">
            <span>{{ item.release_year }}</span>
            <span v-if="item.runtime" class="inline-flex items-center gap-1">
              <Clock class="h-3 w-3 text-zinc-400" />
              {{
                item.media_type === 'tv'
                  ? `${item.runtime}m / ep`
                  : `${item.runtime}m`
              }}
            </span>
            <span class="uppercase text-zinc-400">{{
              item.original_language
            }}</span>
          </div>
        </div>

        <div class="flex flex-wrap gap-1.5">
          <span
            v-for="genre in item.genres"
            :key="genre"
            class="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-zinc-200"
          >
            {{ genre }}
          </span>
        </div>

        <p class="line-clamp-3 text-[13px] leading-relaxed text-zinc-300">
          {{ item.overview }}
        </p>
      </div>

      <!-- Details drawer overlay -->
      <div
        v-if="showDetails"
        class="absolute inset-0 z-40 flex flex-col justify-between bg-zinc-950/95 p-5 backdrop-blur-lg"
        @touchstart.stop
        @pointerdown.stop
      >
        <div class="space-y-4 overflow-y-auto no-scrollbar">
          <div class="flex items-start justify-between gap-3">
            <div>
              <p class="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
                {{ item.media_type === 'tv' ? 'TV Series' : 'Movie' }} ·
                {{ item.release_year }}
              </p>
              <h3 class="mt-1 text-2xl font-bold text-white">
                {{ item.title }}
              </h3>
            </div>
            <button
              type="button"
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-zinc-200"
              @click="showDetails = false"
            >
              <X class="h-4 w-4" />
            </button>
          </div>

          <div class="flex items-center gap-3 text-sm text-zinc-300">
            <span class="inline-flex items-center gap-1 font-semibold text-amber-300">
              <Star class="h-4 w-4 fill-amber-300" />
              {{ item.vote_average.toFixed(1) }}
            </span>
            <span v-if="item.runtime" class="text-zinc-400">
              {{
                item.media_type === 'tv'
                  ? `${item.runtime} min episodes`
                  : `${item.runtime} min`
              }}
            </span>
            <span class="rounded bg-white/10 px-1.5 py-0.5 text-xs uppercase">
              {{ item.original_language }}
            </span>
          </div>

          <p class="text-sm leading-relaxed text-zinc-200">
            {{ item.overview }}
          </p>

          <div v-if="item.source !== 'mock'" class="flex flex-wrap gap-2">
            <a
              v-if="trailerUrl"
              :href="trailerUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-amber-300"
            >
              <Play class="h-3.5 w-3.5 fill-zinc-950" />
              Watch Trailer
            </a>
            <a
              :href="tmdbUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/10"
            >
              TMDB
              <ExternalLink class="h-3 w-3" />
            </a>
          </div>

          <div v-if="loadingDetails" class="flex items-center gap-2 text-xs text-zinc-500">
            <Loader2 class="h-3.5 w-3.5 animate-spin" />
            Loading trailer &amp; streaming info…
          </div>
          <div v-else-if="flatrateProviders.length > 0" class="space-y-1.5">
            <p class="text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Streaming On
            </p>
            <div class="flex flex-wrap gap-1.5">
              <div
                v-for="p in flatrateProviders"
                :key="p.id"
                class="inline-flex items-center gap-1.5 rounded-lg bg-white/10 py-1 pl-1 pr-2 text-[11px] font-medium text-zinc-100"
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

          <div>
            <p class="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Genres
            </p>
            <div class="flex flex-wrap gap-1.5">
              <span
                v-for="g in item.genres"
                :key="g"
                class="rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-white"
              >
                {{ g }}
              </span>
            </div>
          </div>

          <div v-if="displayDirectors.length">
            <p class="mb-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-500">
              {{ item.media_type === 'tv' ? 'Created by' : 'Directed by' }}
            </p>
            <p class="text-sm text-zinc-200">
              {{ displayDirectors.join(', ') }}
            </p>
          </div>

          <div v-if="displayWriters.length">
            <p class="mb-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Written by
            </p>
            <p class="text-sm text-zinc-300">
              {{ displayWriters.join(', ') }}
            </p>
          </div>

          <div v-if="displayCast.length">
            <p class="mb-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Cast
            </p>
            <p class="text-sm text-zinc-300">
              {{ displayCast.join(' · ') }}
            </p>
          </div>

          <div v-if="displayStudios.length">
            <p class="mb-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-500">
              {{ item.media_type === 'tv' ? 'Network & Studio' : 'Studio' }}
            </p>
            <p class="text-sm text-zinc-300">
              {{ displayStudios.join(' · ') }}
            </p>
          </div>

          <div v-if="displayKeywords.length">
            <p class="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Vibe &amp; Themes
            </p>
            <div class="flex flex-wrap gap-1.5">
              <span
                v-for="k in displayKeywords"
                :key="k"
                class="rounded-full border border-white/10 px-2.5 py-0.5 text-xs text-zinc-300"
              >
                #{{ k }}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          class="mt-4 w-full rounded-xl bg-white/10 py-2.5 text-sm font-semibold text-white transition hover:bg-white/15"
          @click="showDetails = false"
        >
          Back to card
        </button>
      </div>
    </div>
  </motion.div>
</template>
