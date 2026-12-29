<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { motion } from 'motion-v'
import { Globe, Search, X, Check } from 'lucide-vue-next'
import { REGION_OPTIONS, getRegionName, regionCodeToFlag } from '../lib/region'

const props = defineProps<{
  selectedRegion: string | null
  detectedRegion: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select', region: string | null): void
}>()

const query = ref('')

const detectedCode = computed(() => props.detectedRegion || 'US')
const detectedName = computed(() => getRegionName(detectedCode.value))
const detectedFlag = computed(() => regionCodeToFlag(detectedCode.value))

const normalizedQuery = computed(() => query.value.trim().toLowerCase())

const showAutoOption = computed(() => {
  const q = normalizedQuery.value
  if (!q) return true
  return (
    'auto'.includes(q) ||
    'detected'.includes(q) ||
    detectedName.value.toLowerCase().includes(q) ||
    detectedCode.value.toLowerCase().includes(q)
  )
})

const filteredRegions = computed(() => {
  const q = normalizedQuery.value
  if (!q) return REGION_OPTIONS
  return REGION_OPTIONS.filter(
    (opt) =>
      opt.name.toLowerCase().includes(q) || opt.code.toLowerCase().includes(q)
  )
})

const hasAnyMatch = computed(
  () => showAutoOption.value || filteredRegions.value.length > 0
)

const sheetDragY = ref(0)
const sheetDragging = ref(false)
let sheetStartY = 0

function onSheetTouchStart(e: TouchEvent) {
  const t = e.touches.item(0)
  if (!t) return
  sheetStartY = t.clientY
  sheetDragging.value = true
}

function onSheetTouchMove(e: TouchEvent) {
  if (!sheetDragging.value) return
  const t = e.touches.item(0)
  if (!t) return
  const dy = t.clientY - sheetStartY
  sheetDragY.value = dy > 0 ? dy : 0
}

function onSheetTouchEnd() {
  if (!sheetDragging.value) return
  sheetDragging.value = false
  if (sheetDragY.value > 85) {
    emit('close')
  }
  sheetDragY.value = 0
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown))
onUnmounted(() => window.removeEventListener('keydown', onKeyDown))
</script>

<template>
  <motion.div
    :initial="{ opacity: 0 }"
    :animate="{ opacity: 1 }"
    :exit="{ opacity: 0 }"
    :transition="{ duration: 0.18 }"
    class="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
    @click="emit('close')"
  >
    <motion.div
      :initial="{ y: 36, opacity: 0 }"
      :animate="{ y: sheetDragY, opacity: 1 }"
      :exit="{ y: 40, opacity: 0 }"
      :transition="
        sheetDragging
          ? { type: 'tween', duration: 0 }
          : { type: 'spring', stiffness: 320, damping: 28 }
      "
      class="surface-glass flex max-h-[82dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[28px] border border-white/10 bg-zinc-900 shadow-2xl sm:rounded-[28px]"
      @click.stop
    >
      <div
        class="shrink-0 touch-pan-x border-b border-white/10 px-5 pb-3.5 pt-2.5 sm:pt-5"
        @touchstart="onSheetTouchStart"
        @touchmove="onSheetTouchMove"
        @touchend="onSheetTouchEnd"
        @touchcancel="onSheetTouchEnd"
      >
        <div class="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20 sm:hidden" />
        <div class="flex items-start justify-between gap-3">
          <div>
            <p
              class="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-400"
            >
              <Globe class="h-3.5 w-3.5" />
              Preferences
            </p>
            <h3 class="mt-0.5 text-lg font-bold text-white">
              Streaming Region
            </h3>
            <p class="mt-1 text-xs text-zinc-400">
              Used for Where to Watch &amp; streaming filters.
            </p>
          </div>
          <button
            type="button"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-zinc-300 transition hover:bg-white/15"
            aria-label="Close region picker"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <div class="relative mt-3.5">
          <Search
            class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500"
          />
          <input
            v-model="query"
            type="text"
            placeholder="Search country or code…"
            class="w-full rounded-xl border border-white/10 bg-zinc-950/80 py-2 pl-9 pr-9 text-sm text-white placeholder-zinc-500 outline-none transition focus:border-amber-400/60"
            autocomplete="off"
          />
          <button
            v-if="query"
            type="button"
            class="absolute right-2.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-zinc-300 transition hover:bg-white/20"
            aria-label="Clear search"
            @click="query = ''"
          >
            <X class="h-3 w-3" />
          </button>
        </div>
      </div>

      <div
        class="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-4 pb-safe pt-3 no-scrollbar"
      >
        <button
          v-if="showAutoOption"
          type="button"
          class="flex w-full items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition active:scale-[0.99]"
          :class="
            selectedRegion === null
              ? 'border-amber-400/45 bg-amber-500/12 text-white'
              : 'border-white/10 bg-zinc-950/50 text-zinc-200 hover:bg-white/5'
          "
          @click="emit('select', null)"
        >
          <div class="flex min-w-0 items-center gap-3">
            <span class="shrink-0 text-base leading-none">{{ detectedFlag }}</span>
            <div class="min-w-0">
              <p class="truncate text-sm font-semibold">Auto</p>
              <p class="truncate text-[11px] text-zinc-400">
                Detected · {{ detectedName }} ({{ detectedCode }})
              </p>
            </div>
          </div>
          <Check
            v-if="selectedRegion === null"
            class="h-4 w-4 shrink-0 text-amber-400"
          />
        </button>

        <p
          v-if="showAutoOption && filteredRegions.length > 0"
          class="px-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500"
        >
          All Regions
        </p>

        <button
          v-for="opt in filteredRegions"
          :key="opt.code"
          type="button"
          class="flex w-full items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition active:scale-[0.99]"
          :class="
            selectedRegion === opt.code
              ? 'border-amber-400/45 bg-amber-500/12 text-white'
              : 'border-white/5 bg-zinc-950/35 text-zinc-200 hover:bg-white/5'
          "
          @click="emit('select', opt.code)"
        >
          <div class="flex min-w-0 items-center gap-3">
            <span class="shrink-0 text-base leading-none">{{
              regionCodeToFlag(opt.code)
            }}</span>
            <span class="truncate text-sm font-medium">{{ opt.name }}</span>
            <span
              class="shrink-0 rounded-md bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400"
            >
              {{ opt.code }}
            </span>
          </div>
          <Check
            v-if="selectedRegion === opt.code"
            class="h-4 w-4 shrink-0 text-amber-400"
          />
        </button>

        <p
          v-if="!hasAnyMatch"
          class="py-8 text-center text-xs text-zinc-400"
        >
          No regions match "{{ query.trim() }}"
        </p>

        <div class="h-3" />
      </div>
    </motion.div>
  </motion.div>
</template>
