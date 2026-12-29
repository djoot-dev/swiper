<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { AnimatePresence, motion } from 'motion-v'
import {
  Star,
  Clock,
  Sparkles,
  Tv,
  Film,
  Users,
  Info,
} from 'lucide-vue-next'
import type { MediaItem, ScoredMediaItem, SwipeAction } from '../types'
import { posterUrl } from '../lib/tmdb'
import { hapticConfirm, hapticTick } from '../lib/haptics'
import MediaDetailModal from './MediaDetailModal.vue'

const props = withDefaults(
  defineProps<{
    item: ScoredMediaItem
    isTop: boolean
    stackIndex: number
    topDragProgress?: number
    programmaticAction?: SwipeAction | null
  }>(),
  {
    topDragProgress: 0,
    programmaticAction: null,
  }
)

const emit = defineEmits<{
  (e: 'swipe', action: SwipeAction): void
  (e: 'dragState', state: { progress: number; intent: SwipeAction | null }): void
  (e: 'detailsChange', open: boolean): void
}>()

const showDetails = ref(false)
const dragOffset = ref({ x: 0, y: 0 })
const isDragging = ref(false)
const posterLoaded = ref(false)
const posterImgRef = ref<HTMLImageElement | null>(null)

watch(showDetails, (open) => {
  emit('detailsChange', open)
})

function onDetailAction(_item: MediaItem, action: SwipeAction) {
  showDetails.value = false
  nextTick(() => {
    commitSwipe(action, 0, 0)
  })
}

const imageSrc = computed(() => posterUrl(props.item.poster_path))

watch(
  imageSrc,
  () => {
    posterLoaded.value = Boolean(posterImgRef.value?.complete && posterImgRef.value?.naturalWidth > 0)
  },
  { immediate: true }
)

const activeIntent = computed<SwipeAction | null>(() => {
  const { x, y } = dragOffset.value
  if (Math.abs(x) < 36 && Math.abs(y) < 36) return null
  if (Math.abs(x) >= Math.abs(y)) {
    return x > 0 ? 'like' : 'dislike'
  }
  return y < 0 ? 'watchlist' : 'skip'
})

watch(activeIntent, (next, prev) => {
  if (props.isTop && next && next !== prev && isDragging.value) {
    hapticTick()
  }
})

const stampOpacity = computed(() => {
  const dist = Math.max(Math.abs(dragOffset.value.x), Math.abs(dragOffset.value.y))
  return Math.min(1, Math.max(0, (dist - 28) / 90))
})

const edgeGlowClass = computed(() => {
  if (!props.isTop || !activeIntent.value) return ''
  if (activeIntent.value === 'like') return 'ring-2 ring-emerald-400/70 shadow-[0_0_32px_rgba(52,211,153,0.35)]'
  if (activeIntent.value === 'dislike') return 'ring-2 ring-rose-400/70 shadow-[0_0_32px_rgba(251,113,133,0.35)]'
  if (activeIntent.value === 'watchlist') return 'ring-2 ring-sky-400/70 shadow-[0_0_32px_rgba(56,189,248,0.35)]'
  return 'ring-2 ring-amber-400/70 shadow-[0_0_32px_rgba(251,191,36,0.35)]'
})

const visibleGenres = computed(() => props.item.genres.slice(0, 3))
const extraGenreCount = computed(() => Math.max(0, props.item.genres.length - 3))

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
let lastMoveX = 0
let lastMoveY = 0
let lastMoveTime = 0
let vx = 0
let vy = 0
let moved = false
let activePointerId: number | null = null
let activeTouchId: number | null = null
let lastTouchTime = 0
let swipeCommitted = false
let commitTimer: number | null = null
const isExiting = ref(false)
const exitOffset = ref({ x: 0, y: 0 })

function emitDragState(x: number, y: number) {
  if (!props.isTop) return
  const progress = Math.min(1, Math.hypot(x, y) / 140)
  let intent: SwipeAction | null = null
  if (Math.abs(x) >= 36 || Math.abs(y) >= 36) {
    if (Math.abs(x) >= Math.abs(y)) intent = x > 0 ? 'like' : 'dislike'
    else intent = y < 0 ? 'watchlist' : 'skip'
  }
  emit('dragState', { progress, intent })
}

function resetDragState() {
  dragOffset.value = { x: 0, y: 0 }
  emitDragState(0, 0)
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

function computeExitOffset(action: SwipeAction, x: number, y: number): { x: number; y: number } {
  if (action === 'like') return { x: 460, y: clamp(y * 1.4, -180, 180) }
  if (action === 'dislike') return { x: -460, y: clamp(y * 1.4, -180, 180) }
  if (action === 'watchlist') return { x: clamp(x * 1.4, -180, 180), y: -500 }
  return { x: clamp(x * 1.4, -180, 180), y: 460 }
}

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
  if (props.isTop) {
    emit('dragState', { progress: 0, intent: null })
  }
}

function resolveSwipeAction(x: number, y: number, velX = 0, velY = 0): SwipeAction | null {
  const thresholdX = 95
  const thresholdY = 95
  const fastFlick = 550
  const minFlickDist = 42
  if (
    Math.abs(x) >= Math.abs(y) &&
    (Math.abs(x) > thresholdX || (Math.abs(velX) > fastFlick && Math.abs(x) > minFlickDist && Math.sign(velX) === Math.sign(x)))
  ) {
    return x > 0 ? 'like' : 'dislike'
  }
  if (
    Math.abs(y) > Math.abs(x) &&
    (Math.abs(y) > thresholdY || (Math.abs(velY) > fastFlick && Math.abs(y) > minFlickDist && Math.sign(velY) === Math.sign(y)))
  ) {
    return y < 0 ? 'watchlist' : 'skip'
  }
  return null
}

function commitSwipe(action: SwipeAction, releaseX = dragOffset.value.x, releaseY = dragOffset.value.y) {
  if (swipeCommitted) return
  swipeCommitted = true
  hapticConfirm()
  emit('dragState', { progress: 0, intent: null })
  const targetExit = computeExitOffset(action, releaseX, releaseY)
  // Defer pointer-events-none and unmount until after WebKit finishes
  // dispatching the current touchend/pointerup turn, preventing stuck
  // touch-to-click state that forces a double tap on subsequent UI presses.
  commitTimer = window.setTimeout(() => {
    commitTimer = null
    isExiting.value = true
    exitOffset.value = targetExit
    emit('swipe', action)
  }, 0)
}

watch(
  () => props.programmaticAction,
  (action) => {
    if (!props.isTop || !action || swipeCommitted || isExiting.value) return
    commitSwipe(action, 0, 0)
  }
)

function trackVelocity(clientX: number, clientY: number) {
  const now = performance.now()
  const dt = now - lastMoveTime
  if (dt > 8) {
    vx = ((clientX - lastMoveX) / dt) * 1000
    vy = ((clientY - lastMoveY) / dt) * 1000
    lastMoveX = clientX
    lastMoveY = clientY
    lastMoveTime = now
  }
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
  lastMoveX = touch.clientX
  lastMoveY = touch.clientY
  lastMoveTime = performance.now()
  vx = 0
  vy = 0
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
  trackVelocity(touch.clientX, touch.clientY)
  const dx = touch.clientX - startX
  const dy = touch.clientY - startY
  if (Math.abs(dx) > 6 || Math.abs(dy) > 6) moved = true
  dragOffset.value = { x: dx, y: dy }
  emitDragState(dx, dy)
}

function onWindowTouchCancel(e: TouchEvent) {
  if (activeTouchId === null) return
  if (!findTouch(e.changedTouches, activeTouchId)) return
  lastTouchTime = Date.now()
  cleanupTouchListeners()
  isDragging.value = false
  resetDragState()
}

function onWindowTouchEnd(e: TouchEvent) {
  if (activeTouchId === null) return
  if (!findTouch(e.changedTouches, activeTouchId)) return
  lastTouchTime = Date.now()
  cleanupTouchListeners()
  isDragging.value = false

  const { x, y } = dragOffset.value
  const stale = performance.now() - lastMoveTime > 90
  const action = resolveSwipeAction(x, y, stale ? 0 : vx, stale ? 0 : vy)

  if (action) {
    e.preventDefault()
    commitSwipe(action, x, y)
    return
  }

  if (moved) {
    e.preventDefault()
  } else {
    e.preventDefault()
    showDetails.value = true
  }

  resetDragState()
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
  lastMoveX = e.clientX
  lastMoveY = e.clientY
  lastMoveTime = performance.now()
  vx = 0
  vy = 0
  moved = false
  isDragging.value = true
  window.addEventListener('pointermove', onWindowPointerMove)
  window.addEventListener('pointerup', onWindowPointerUp)
  window.addEventListener('pointercancel', onWindowPointerCancel)
}

function onWindowPointerMove(e: PointerEvent) {
  if (e.pointerId !== activePointerId || !isDragging.value) return
  trackVelocity(e.clientX, e.clientY)
  const dx = e.clientX - startX
  const dy = e.clientY - startY
  if (Math.abs(dx) > 6 || Math.abs(dy) > 6) moved = true
  dragOffset.value = { x: dx, y: dy }
  emitDragState(dx, dy)
}

function onWindowPointerCancel(e: PointerEvent) {
  if (e.pointerId !== activePointerId) return
  cleanupPointerListeners()
  isDragging.value = false
  resetDragState()
}

function onWindowPointerUp(e: PointerEvent) {
  if (e.pointerId !== activePointerId) return
  cleanupPointerListeners()
  isDragging.value = false

  const { x, y } = dragOffset.value
  const stale = performance.now() - lastMoveTime > 90
  const action = resolveSwipeAction(x, y, stale ? 0 : vx, stale ? 0 : vy)

  if (action) {
    commitSwipe(action, x, y)
    return
  }

  if (!moved) {
    // Clean tap toggles details
    showDetails.value = true
  }

  resetDragState()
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
  const p = Math.max(0, Math.min(1, props.topDragProgress ?? 0))
  if (props.stackIndex === 1) {
    return {
      x: 0,
      y: 10 * (1 - p),
      rotate: -1.5 * (1 - p),
      scale: 0.955 + 0.045 * p,
      opacity: 0.75 + 0.25 * p,
    }
  }
  return {
    x: 0,
    y: 20 - 10 * p,
    rotate: 1.5 - 3 * p,
    scale: 0.91 + 0.045 * p,
    opacity: 0.5 + 0.25 * p,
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
        : !isTop && (topDragProgress ?? 0) > 0
          ? { type: 'tween', duration: 0.06 }
          : { type: 'spring', stiffness: 320, damping: 28 }
    "
    @touchstart="onTouchStart"
    @pointerdown="onPointerDown"
  >
    <div
      class="relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[28px] border border-white/15 bg-zinc-900 shadow-2xl shadow-black/70 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.14)]"
      :style="cardStyle"
    >
      <!-- Directional edge glow overlay while dragging -->
      <div
        v-if="isTop && activeIntent"
        class="pointer-events-none absolute inset-0 z-20 rounded-[28px] transition-opacity duration-75"
        :class="edgeGlowClass"
        :style="{ opacity: stampOpacity }"
      />

      <!-- Optional TMDB poster background -->
      <img
        v-if="imageSrc"
        ref="posterImgRef"
        :src="imageSrc"
        :alt="item.title"
        referrerpolicy="no-referrer"
        draggable="false"
        class="pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-300"
        :class="posterLoaded ? 'opacity-100' : 'opacity-0'"
        @load="posterLoaded = true"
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
            class="inline-flex items-center gap-1 rounded-full bg-black/50 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-amber-300 backdrop-blur-md"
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
          <div class="mt-1 flex items-center gap-2.5 text-xs tabular-nums text-zinc-300">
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
            v-for="genre in visibleGenres"
            :key="genre"
            class="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-zinc-200 backdrop-blur-xs"
          >
            {{ genre }}
          </span>
          <span
            v-if="extraGenreCount > 0"
            class="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium text-zinc-300 tabular-nums backdrop-blur-xs"
          >
            +{{ extraGenreCount }}
          </span>
        </div>

        <p class="line-clamp-2 text-[13px] leading-relaxed text-zinc-300">
          {{ item.overview }}
        </p>
      </div>

      <Teleport to="body">
        <AnimatePresence>
          <MediaDetailModal
            v-if="showDetails"
            :item="item"
            :show-skip="true"
            @close="showDetails = false"
            @action="onDetailAction"
          />
        </AnimatePresence>
      </Teleport>
    </div>
  </motion.div>
</template>
