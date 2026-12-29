<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  AnimatePresence,
  animate,
  motion,
  useMotionTemplate,
  useMotionValue,
  useTransform,
  type AnimationPlaybackControls,
  type MotionValue,
} from 'motion-v'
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
import { hapticArmed, hapticSwipe, hapticTick } from '../lib/haptics'
import MediaDetailModal from './MediaDetailModal.vue'

const props = withDefaults(
  defineProps<{
    item: ScoredMediaItem
    isTop: boolean
    stackIndex: number
    topDragProgressMv?: MotionValue<number>
    isStackSyncSuppressed?: () => boolean
    programmaticAction?: SwipeAction | null
    undoAction?: SwipeAction | null
  }>(),
  {
    topDragProgressMv: undefined,
    isStackSyncSuppressed: undefined,
    programmaticAction: null,
    undoAction: null,
  }
)

const fallbackProgressMv = useMotionValue(0)
const sharedProgressMv = computed(() => props.topDragProgressMv ?? fallbackProgressMv)

const emit = defineEmits<{
  (e: 'swipe', action: SwipeAction): void
  (e: 'dragState', state: { intent: SwipeAction | null; armed: boolean }): void
  (e: 'detailsChange', open: boolean): void
  (e: 'undoConsumed'): void
}>()

const cardElRef = ref<HTMLElement | null>(null)
const showDetails = ref(false)
const isDragging = ref(false)
const posterLoaded = ref(false)
const posterImgRef = ref<HTMLImageElement | null>(null)
const activeIntent = ref<SwipeAction | null>(null)
const isArmed = ref(false)

// Per-card MotionValues: updated directly on touchmove/pointermove (zero Vue re-renders per frame)
const motionX = useMotionValue(0)
const motionY = useMotionValue(0)
const motionRotate = useMotionValue(0)
const motionScale = useMotionValue(1)
const motionOpacity = useMotionValue(1)
const stampOpacityMV = useMotionValue(0)

// Derived poster counter-parallax (subtle depth on drag)
const posterX = useTransform(motionX, (v) => clamp(-v * 0.05, -8, 8))
const posterY = useTransform(motionY, (v) => clamp(-v * 0.05, -8, 8))
const posterTransform = useMotionTemplate`translate3d(${posterX}px, ${posterY}px, 0) scale(1.06)`

// Derived 3D specular sheen highlight
const sheenCx = useTransform(motionX, (v) => 50 + clamp(v / 180, -1, 1) * 38)
const sheenCy = useTransform(motionY, (v) => 35 + clamp(v / 180, -1, 1) * 30)
const sheenOpacity = useTransform([motionX, motionY], (values: number[]) => {
  const nx = clamp((values[0] ?? 0) / 180, -1, 1)
  const ny = clamp((values[1] ?? 0) / 180, -1, 1)
  return Math.min(0.18, Math.hypot(nx, ny) * 0.22)
})
const sheenBackground = useMotionTemplate`radial-gradient(circle at ${sheenCx}% ${sheenCy}%, rgba(254, 243, 199, 0.9), rgba(255, 255, 255, 0.12) 42%, transparent 72%)`

let activeAnims: AnimationPlaybackControls[] = []
function stopActiveAnims() {
  for (const ctrl of activeAnims) ctrl.stop()
  activeAnims = []
}

function getStackRestTarget(idx: number, p: number) {
  const clampedP = clamp(p, 0, 1)
  if (idx === 0) {
    return { x: 0, y: 0, rotate: 0, scale: 1, opacity: 1 }
  }
  if (idx === 1) {
    return {
      x: 0,
      y: 10 * (1 - clampedP),
      rotate: -1.5 * (1 - clampedP),
      scale: 0.955 + 0.045 * clampedP,
      opacity: 0.75 + 0.25 * clampedP,
    }
  }
  return {
    x: 0,
    y: 20 - 10 * clampedP,
    rotate: 1.5 - 3 * clampedP,
    scale: 0.91 + 0.045 * clampedP,
    opacity: 0.5 + 0.25 * clampedP,
  }
}

function applyStackInstant(idx: number, p: number) {
  if (isDragging.value || swipeCommitted) return
  const t = getStackRestTarget(idx, p)
  motionX.set(t.x)
  motionY.set(t.y)
  motionRotate.set(t.rotate)
  motionScale.set(t.scale)
  motionOpacity.set(t.opacity)
}

function animateStackTo(idx: number, p: number) {
  stopActiveAnims()
  const t = getStackRestTarget(idx, p)
  const spring = { type: 'spring' as const, stiffness: 360, damping: 28 }
  activeAnims = [
    animate(motionX, t.x, spring),
    animate(motionY, t.y, spring),
    animate(motionRotate, t.rotate, spring),
    animate(motionScale, t.scale, spring),
    animate(motionOpacity, t.opacity, spring),
  ]
}

// Apply initial stack depth immediately on mount so back cards never flash at scale 1
{
  const initialRest = getStackRestTarget(props.stackIndex, sharedProgressMv.value.get())
  motionY.set(initialRest.y)
  motionRotate.set(initialRest.rotate)
  motionScale.set(initialRest.scale)
  motionOpacity.set(initialRest.opacity)
}

const unsubProgress = sharedProgressMv.value.on('change', (p) => {
  if (!props.isTop && !swipeCommitted && !props.isStackSyncSuppressed?.()) {
    stopActiveAnims()
    applyStackInstant(props.stackIndex, p)
  }
})

watch(
  () => [props.stackIndex, props.isTop] as const,
  ([nextIdx, nextIsTop], [prevIdx]) => {
    if (swipeCommitted || isDragging.value) return
    if (nextIdx !== prevIdx || nextIsTop) {
      animateStackTo(nextIdx, nextIsTop ? 0 : sharedProgressMv.value.get())
    }
  }
)

// Capture the initial undo direction once on mount so the entering card
// flies back in from the edge it was originally swiped toward.
const initialUndoAction = props.undoAction
const initialState = (() => {
  if (initialUndoAction === 'like') {
    return { x: 380, y: -20, rotate: 14, opacity: 0.2, scale: 0.96 }
  }
  if (initialUndoAction === 'dislike') {
    return { x: -380, y: -20, rotate: -14, opacity: 0.2, scale: 0.96 }
  }
  if (initialUndoAction === 'watchlist') {
    return { x: 0, y: -420, rotate: 0, opacity: 0.2, scale: 0.96 }
  }
  if (initialUndoAction === 'skip') {
    return { x: 0, y: 380, rotate: 0, opacity: 0.2, scale: 0.96 }
  }
  return { scale: 0.92, opacity: 0, y: 24, x: 0, rotate: 0 }
})()

onMounted(() => {
  if (initialUndoAction) {
    emit('undoConsumed')
  }
})

watch(showDetails, (open) => {
  emit('detailsChange', open)
})

function onDetailAction(_item: MediaItem, action: SwipeAction) {
  showDetails.value = false
  nextTick(() => {
    commitSwipe(action, 0, 0, 0, 0, true)
  })
}

const imageSrc = computed(() => posterUrl(props.item.poster_path))

function resolveElement<T extends Element>(node: unknown): T | null {
  if (node instanceof Element) return node as T
  if (node && typeof node === 'object' && '$el' in node) {
    const el = (node as { $el?: unknown }).$el
    if (el instanceof Element) return el as T
  }
  return null
}

watch(
  imageSrc,
  () => {
    const img = resolveElement<HTMLImageElement>(posterImgRef.value)
    posterLoaded.value = Boolean(img?.complete && img?.naturalWidth > 0)
  },
  { immediate: true }
)

const edgeGlowClass = computed(() => {
  if (!props.isTop || !activeIntent.value) return ''
  const strong = isArmed.value
  if (activeIntent.value === 'like') {
    return strong
      ? 'ring-[3px] ring-emerald-400/95 shadow-[0_0_48px_rgba(52,211,153,0.55)]'
      : 'ring-2 ring-emerald-400/70 shadow-[0_0_32px_rgba(52,211,153,0.35)]'
  }
  if (activeIntent.value === 'dislike') {
    return strong
      ? 'ring-[3px] ring-rose-400/95 shadow-[0_0_48px_rgba(251,113,133,0.55)]'
      : 'ring-2 ring-rose-400/70 shadow-[0_0_32px_rgba(251,113,133,0.35)]'
  }
  if (activeIntent.value === 'watchlist') {
    return strong
      ? 'ring-[3px] ring-sky-400/95 shadow-[0_0_48px_rgba(56,189,248,0.55)]'
      : 'ring-2 ring-sky-400/70 shadow-[0_0_32px_rgba(56,189,248,0.35)]'
  }
  return strong
    ? 'ring-[3px] ring-amber-400/95 shadow-[0_0_48px_rgba(251,191,36,0.55)]'
    : 'ring-2 ring-amber-400/70 shadow-[0_0_32px_rgba(251,191,36,0.35)]'
})

const visibleGenres = computed(() => props.item.genres.slice(0, 3))
const extraGenreCount = computed(() => Math.max(0, props.item.genres.length - 3))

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
let grabTorque = 0.55
let lastEmittedIntent: SwipeAction | null = null
let lastEmittedArmed = false
let activePointerId: number | null = null
let activeTouchId: number | null = null
let lastTouchTime = 0
let swipeCommitted = false
let commitTimer: number | null = null
let anticipationTimer: number | null = null
const isExiting = ref(false)
const exitDelta = ref({ x: 0, y: 0, rotate: 0, duration: 0.22 })

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

function updateGrabTorque(clientY: number, target?: EventTarget | null) {
  const el =
    target instanceof HTMLElement
      ? target
      : resolveElement<HTMLElement>(cardElRef.value)
  if (!el || typeof el.getBoundingClientRect !== 'function') {
    grabTorque = 0.55
    return
  }
  const rect = el.getBoundingClientRect()
  if (rect.height <= 0) {
    grabTorque = 0.55
    return
  }
  const grabYRatio = clamp((clientY - rect.top) / rect.height, 0, 1)
  grabTorque = 1 - grabYRatio * 1.4
}

function getIntentForOffset(x: number, y: number): SwipeAction | null {
  if (Math.abs(x) < 36 && Math.abs(y) < 36) return null
  if (Math.abs(x) >= Math.abs(y)) return x > 0 ? 'like' : 'dislike'
  return y < 0 ? 'watchlist' : 'skip'
}

function applyDragFrame(dx: number, dy: number) {
  if (!props.isTop) return
  motionX.set(dx)
  motionY.set(dy)
  motionRotate.set(clamp(dx * 0.055 * grabTorque, -18, 18))

  const dist = Math.max(Math.abs(dx), Math.abs(dy))
  stampOpacityMV.set(clamp((dist - 28) / 90, 0, 1))
  sharedProgressMv.value.set(clamp(Math.hypot(dx, dy) / 140, 0, 1))

  const intent = getIntentForOffset(dx, dy)
  const armed = Math.abs(dx) > 95 || Math.abs(dy) > 95

  if (intent !== lastEmittedIntent || armed !== lastEmittedArmed) {
    if (isDragging.value) {
      if (intent && intent !== lastEmittedIntent) {
        hapticTick()
      } else if (armed && !lastEmittedArmed) {
        hapticArmed()
      }
    }
    lastEmittedIntent = intent
    lastEmittedArmed = armed
    activeIntent.value = intent
    isArmed.value = armed
    emit('dragState', { intent, armed })
  }
}

function setDiscreteDragState(intent: SwipeAction | null, armed: boolean) {
  if (intent !== lastEmittedIntent || armed !== lastEmittedArmed) {
    lastEmittedIntent = intent
    lastEmittedArmed = armed
    activeIntent.value = intent
    isArmed.value = armed
    emit('dragState', { intent, armed })
  }
}

function resetDragState() {
  stopActiveAnims()
  const spring = { type: 'spring' as const, stiffness: 380, damping: 28 }
  activeAnims = [
    animate(motionX, 0, spring),
    animate(motionY, 0, spring),
    animate(motionRotate, 0, spring),
    animate(stampOpacityMV, 0, { duration: 0.16 }),
    animate(sharedProgressMv.value, 0, spring),
  ]
  setDiscreteDragState(null, false)
}

function computeExitPlan(
  action: SwipeAction,
  x: number,
  y: number,
  velX: number,
  velY: number,
  currentRotate: number
): { x: number; y: number; rotate: number; duration: number } {
  const speed = Math.hypot(velX, velY)
  const distBoost = clamp((speed - 300) / 1400, 0, 1)
  const dist = 480 + distBoost * 200
  const duration = clamp(0.24 - distBoost * 0.1, 0.14, 0.24)
  if (action === 'like') {
    return { x: dist, y: clamp(y * 1.4 + velY * 0.08, -220, 220), rotate: currentRotate + 14, duration }
  }
  if (action === 'dislike') {
    return { x: -dist, y: clamp(y * 1.4 + velY * 0.08, -220, 220), rotate: currentRotate - 14, duration }
  }
  if (action === 'watchlist') {
    return { x: clamp(x * 1.4 + velX * 0.08, -220, 220), y: -(dist + 40), rotate: currentRotate * 0.5, duration }
  }
  return { x: clamp(x * 1.4 + velX * 0.08, -220, 220), y: dist, rotate: currentRotate * 0.5, duration }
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
  unsubProgress()
  stopActiveAnims()
  cleanupPointerListeners()
  cleanupTouchListeners()
  if (commitTimer !== null) {
    window.clearTimeout(commitTimer)
    commitTimer = null
  }
  if (anticipationTimer !== null) {
    window.clearTimeout(anticipationTimer)
    anticipationTimer = null
  }
  if (props.isTop && !swipeCommitted) {
    sharedProgressMv.value.set(0)
    emit('dragState', { intent: null, armed: false })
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

function commitSwipe(
  action: SwipeAction,
  releaseX = motionX.get(),
  releaseY = motionY.get(),
  releaseVx = 0,
  releaseVy = 0,
  useAnticipation = false
) {
  if (swipeCommitted) return
  swipeCommitted = true
  hapticSwipe(action)

  const dispatchExit = (rx: number, ry: number, rot: number) => {
    stopActiveAnims()
    setDiscreteDragState(null, false)
    const plan = computeExitPlan(action, rx, ry, releaseVx, releaseVy, rot)
    // Subtract the inner MotionValue release offset so outer :exit animates to
    // the exact intended target coordinate without double-applying the offset.
    const delta = {
      x: plan.x - rx,
      y: plan.y - ry,
      rotate: plan.rotate - rot,
      duration: plan.duration,
    }
    // Defer pointer-events-none and unmount until after WebKit finishes
    // dispatching the current touchend/pointerup turn, preventing stuck
    // touch-to-click state that forces a double tap on subsequent UI presses.
    commitTimer = window.setTimeout(() => {
      commitTimer = null
      isExiting.value = true
      exitDelta.value = delta
      emit('swipe', action)
    }, 0)
  }

  if (useAnticipation) {
    const nudgeX = action === 'like' ? 32 : action === 'dislike' ? -32 : 0
    const nudgeY = action === 'watchlist' ? -32 : action === 'skip' ? 32 : 0
    const nudgeRot = action === 'like' ? 5 : action === 'dislike' ? -5 : 0
    stopActiveAnims()
    const quick = { duration: 0.085, ease: 'easeOut' as const }
    activeAnims = [
      animate(motionX, nudgeX, quick),
      animate(motionY, nudgeY, quick),
      animate(motionRotate, nudgeRot, quick),
      animate(stampOpacityMV, 1, quick),
      animate(sharedProgressMv.value, 0.72, quick),
    ]
    setDiscreteDragState(action, true)
    anticipationTimer = window.setTimeout(() => {
      anticipationTimer = null
      dispatchExit(motionX.get(), motionY.get(), motionRotate.get())
    }, 90)
    return
  }

  dispatchExit(releaseX, releaseY, motionRotate.get())
}

watch(
  () => props.programmaticAction,
  (action) => {
    if (!props.isTop || !action || swipeCommitted || isExiting.value) return
    commitSwipe(action, 0, 0, 0, 0, true)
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
  stopActiveAnims()
  cleanupPointerListeners()
  cleanupTouchListeners()
  activeTouchId = touch.identifier
  updateGrabTorque(touch.clientY, e.currentTarget)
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
  applyDragFrame(dx, dy)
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

  const x = motionX.get()
  const y = motionY.get()
  const stale = performance.now() - lastMoveTime > 90
  const action = resolveSwipeAction(x, y, stale ? 0 : vx, stale ? 0 : vy)

  if (action) {
    e.preventDefault()
    commitSwipe(action, x, y, stale ? 0 : vx, stale ? 0 : vy, false)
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
  stopActiveAnims()
  cleanupPointerListeners()
  activePointerId = e.pointerId
  updateGrabTorque(e.clientY, e.currentTarget)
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
  applyDragFrame(dx, dy)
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

  const x = motionX.get()
  const y = motionY.get()
  const stale = performance.now() - lastMoveTime > 90
  const action = resolveSwipeAction(x, y, stale ? 0 : vx, stale ? 0 : vy)

  if (action) {
    commitSwipe(action, x, y, stale ? 0 : vx, stale ? 0 : vy, false)
    return
  }

  if (!moved) {
    showDetails.value = true
  }

  resetDragState()
}

onUnmounted(cleanupAllListeners)
</script>

<template>
  <motion.div
    class="absolute inset-0 select-none touch-none"
    :class="isExiting ? 'pointer-events-none' : ''"
    :style="{ zIndex: 20 - stackIndex }"
    :initial="initialState"
    :animate="{ x: 0, y: 0, rotate: 0, scale: 1, opacity: 1 }"
    :exit="{
      x: exitDelta.x,
      y: exitDelta.y,
      rotate: exitDelta.rotate,
      opacity: 0,
      scale: 0.92,
      transition: { duration: exitDelta.duration, ease: 'easeIn' },
    }"
    :transition="{ type: 'spring', stiffness: 320, damping: 28 }"
    @touchstart="onTouchStart"
    @pointerdown="onPointerDown"
  >
    <motion.div
      ref="cardElRef"
      class="relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[28px] border border-white/15 bg-zinc-900 shadow-2xl shadow-black/70 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.14)]"
      :style="{
        ...cardStyle,
        x: motionX,
        y: motionY,
        rotate: motionRotate,
        scale: motionScale,
        opacity: motionOpacity,
      }"
    >
      <!-- Directional edge glow overlay while dragging -->
      <motion.div
        v-if="isTop && activeIntent"
        class="pointer-events-none absolute inset-0 z-20 rounded-[28px]"
        :class="edgeGlowClass"
        :style="{ opacity: stampOpacityMV }"
      />

      <!-- Subtle 3D specular sheen overlay -->
      <motion.div
        v-if="isTop"
        class="pointer-events-none absolute inset-0 z-10 rounded-[28px]"
        :style="{ opacity: sheenOpacity, background: sheenBackground }"
      />

      <!-- Optional TMDB poster background -->
      <motion.img
        v-if="imageSrc"
        ref="posterImgRef"
        :src="imageSrc"
        :alt="item.title"
        referrerpolicy="no-referrer"
        draggable="false"
        class="pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-300"
        :class="posterLoaded ? 'opacity-100' : 'opacity-0'"
        :style="isTop ? { transform: posterTransform } : { transform: 'translate3d(0px, 0px, 0) scale(1.06)' }"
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
      <motion.div
        v-if="isTop && activeIntent === 'like'"
        :style="{
          opacity: stampOpacityMV,
          transform: `rotate(-12deg) scale(${isArmed ? 1.08 : 0.94})`,
        }"
        class="pointer-events-none absolute left-5 top-16 z-30 rounded-xl border-4 border-emerald-400 bg-emerald-500/20 px-4 py-1 text-2xl font-black tracking-widest text-emerald-300 backdrop-blur-xs transition-transform duration-150 ease-[cubic-bezier(0.34,1.56,0.64,1)]"
      >
        LIKE
      </motion.div>
      <motion.div
        v-if="isTop && activeIntent === 'dislike'"
        :style="{
          opacity: stampOpacityMV,
          transform: `rotate(12deg) scale(${isArmed ? 1.08 : 0.94})`,
        }"
        class="pointer-events-none absolute right-5 top-16 z-30 rounded-xl border-4 border-rose-400 bg-rose-500/20 px-4 py-1 text-2xl font-black tracking-widest text-rose-300 backdrop-blur-xs transition-transform duration-150 ease-[cubic-bezier(0.34,1.56,0.64,1)]"
      >
        NOPE
      </motion.div>
      <motion.div
        v-if="isTop && activeIntent === 'watchlist'"
        :style="{
          opacity: stampOpacityMV,
          transform: `translateX(-50%) scale(${isArmed ? 1.08 : 0.94})`,
        }"
        class="pointer-events-none absolute bottom-32 left-1/2 z-30 rounded-xl border-4 border-sky-400 bg-sky-500/20 px-5 py-1 text-2xl font-black tracking-widest text-sky-300 backdrop-blur-xs transition-transform duration-150 ease-[cubic-bezier(0.34,1.56,0.64,1)]"
      >
        WATCH
      </motion.div>
      <motion.div
        v-if="isTop && activeIntent === 'skip'"
        :style="{
          opacity: stampOpacityMV,
          transform: `translateX(-50%) scale(${isArmed ? 1.08 : 0.94})`,
        }"
        class="pointer-events-none absolute left-1/2 top-24 z-30 rounded-xl border-4 border-amber-400 bg-amber-500/20 px-5 py-1 text-2xl font-black tracking-widest text-amber-200 backdrop-blur-xs transition-transform duration-150 ease-[cubic-bezier(0.34,1.56,0.64,1)]"
      >
        UNSEEN
      </motion.div>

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
    </motion.div>
  </motion.div>
</template>
