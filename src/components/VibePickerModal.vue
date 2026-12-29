<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { motion } from 'motion-v'
import { SlidersHorizontal, X, Sparkles, Check } from 'lucide-vue-next'
import type { DiscoveryFilters, EraFilter } from '../types'
import { normalizeDiscoveryFilters } from '../lib/recommender'

const AVAILABLE_VIBES = [
  'Rom-Com',
  'Romance',
  'Comedy',
  'Drama',
  'Sci-Fi',
  'Thriller',
  'Horror',
  'Action',
  'Animation',
  'Mystery',
  'Fantasy',
  'Documentary',
  'Crime',
  'Adventure',
  'Music',
]

const ERA_OPTIONS: Array<{ id: EraFilter; label: string }> = [
  { id: '2020s', label: '2020s' },
  { id: '2010s', label: '2010s' },
  { id: '2000s', label: '2000s' },
  { id: 'classics', label: 'Classics' },
]

const RUNTIME_OPTIONS: Array<{ value: number | null; label: string }> = [
  { value: null, label: 'Any' },
  { value: 100, label: '≤ 100m' },
  { value: 125, label: '≤ 125m' },
  { value: 150, label: '≤ 150m' },
]

const LANGUAGE_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'en', label: 'English' },
  { id: 'non-en', label: 'Non-English' },
  { id: 'ko', label: 'Korean' },
  { id: 'ja', label: 'Japanese' },
  { id: 'es', label: 'Spanish' },
  { id: 'fr', label: 'French' },
]

const PROVIDER_OPTIONS: Array<{ id: number; label: string }> = [
  { id: 8, label: 'Netflix' },
  { id: 9, label: 'Prime Video' },
  { id: 337, label: 'Disney+' },
  { id: 350, label: 'Apple TV+' },
  { id: 1899, label: 'Max' },
  { id: 15, label: 'Hulu' },
]

const props = defineProps<{
  activeGenres: string[]
  activeFilters: DiscoveryFilters
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'apply', selected: string[], filters: DiscoveryFilters): void
}>()

const initialFilters = normalizeDiscoveryFilters(props.activeFilters)

const selected = ref<Set<string>>(new Set(props.activeGenres))
const eras = ref<Set<EraFilter>>(new Set(initialFilters.eras))
const maxRuntime = ref<number | null>(initialFilters.maxRuntime)
const languages = ref<Set<string>>(new Set(initialFilters.languages))
const watchProviders = ref<Set<number>>(new Set(initialFilters.watchProviders))

const activeCount = computed(
  () =>
    selected.value.size +
    eras.value.size +
    (maxRuntime.value !== null ? 1 : 0) +
    languages.value.size +
    watchProviders.value.size
)

function toggleSet<T>(target: { value: Set<T> }, item: T) {
  const next = new Set(target.value)
  if (next.has(item)) next.delete(item)
  else next.add(item)
  target.value = next
}

function toggle(vibe: string) {
  toggleSet(selected, vibe)
}

function toggleEra(id: EraFilter) {
  toggleSet(eras, id)
}

function toggleLanguage(id: string) {
  toggleSet(languages, id)
}

function toggleProvider(id: number) {
  toggleSet(watchProviders, id)
}

function clearAll() {
  selected.value = new Set()
  eras.value = new Set()
  maxRuntime.value = null
  languages.value = new Set()
  watchProviders.value = new Set()
}

function submit() {
  emit('apply', [...selected.value], {
    eras: [...eras.value],
    maxRuntime: maxRuntime.value,
    languages: [...languages.value],
    watchProviders: [...watchProviders.value],
  })
}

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
      :transition="sheetDragging ? { type: 'tween', duration: 0 } : { type: 'spring', stiffness: 320, damping: 28 }"
      class="surface-glass flex max-h-[86dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[28px] border border-white/10 bg-zinc-900 shadow-2xl sm:rounded-[28px]"
      @click.stop
    >
      <div
        class="shrink-0 touch-pan-x border-b border-white/10 px-5 pb-4 pt-2.5 sm:pt-5"
        @touchstart="onSheetTouchStart"
        @touchmove="onSheetTouchMove"
        @touchend="onSheetTouchEnd"
        @touchcancel="onSheetTouchEnd"
      >
        <div class="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20 sm:hidden" />
        <div class="flex items-start justify-between gap-3">
          <div>
            <p class="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-400">
              <SlidersHorizontal class="h-3.5 w-3.5" />
              Tune Your Deck
            </p>
            <h3 class="mt-0.5 text-lg font-bold text-white">
              Vibes &amp; Filters
            </h3>
            <p class="mt-1 text-xs text-zinc-400">
              Boost genres and narrow by era, runtime, language, or streaming service.
            </p>
          </div>
          <button
            type="button"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-zinc-300"
            aria-label="Close filters"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>
      </div>

      <div class="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 no-scrollbar">
        <!-- Genres / Vibes -->
        <div>
          <p class="mb-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Boost Genres
          </p>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="vibe in AVAILABLE_VIBES"
              :key="vibe"
              type="button"
              class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition active:scale-95"
              :class="
                selected.has(vibe)
                  ? 'border-amber-400/60 bg-amber-400/20 text-amber-200'
                  : 'border-white/10 bg-zinc-950/60 text-zinc-300 hover:bg-zinc-800'
              "
              @click="toggle(vibe)"
            >
              <Check v-if="selected.has(vibe)" class="h-3 w-3 text-amber-300" />
              {{ vibe }}
            </button>
          </div>
        </div>

        <!-- Era -->
        <div>
          <div class="mb-2 flex items-center justify-between">
            <p class="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Era
            </p>
            <span class="text-[10px] font-medium text-zinc-500">
              {{ eras.size === 0 ? 'Any' : `${eras.size} selected` }}
            </span>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="opt in ERA_OPTIONS"
              :key="opt.id"
              type="button"
              class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition active:scale-95"
              :class="
                eras.has(opt.id)
                  ? 'border-white/30 bg-white text-zinc-950'
                  : 'border-white/10 bg-zinc-950/60 text-zinc-300 hover:bg-zinc-800'
              "
              @click="toggleEra(opt.id)"
            >
              <Check v-if="eras.has(opt.id)" class="h-3 w-3 text-zinc-950" />
              {{ opt.label }}
            </button>
          </div>
        </div>

        <!-- Max Runtime -->
        <div>
          <p class="mb-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Max Runtime
          </p>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="opt in RUNTIME_OPTIONS"
              :key="String(opt.value)"
              type="button"
              class="rounded-full border px-3 py-1 text-xs font-semibold transition active:scale-95"
              :class="
                maxRuntime === opt.value
                  ? 'border-white/30 bg-white text-zinc-950'
                  : 'border-white/10 bg-zinc-950/60 text-zinc-300 hover:bg-zinc-800'
              "
              @click="maxRuntime = opt.value"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>

        <!-- Language -->
        <div>
          <div class="mb-2 flex items-center justify-between">
            <p class="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Original Language
            </p>
            <span class="text-[10px] font-medium text-zinc-500">
              {{ languages.size === 0 ? 'Any' : `${languages.size} selected` }}
            </span>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="opt in LANGUAGE_OPTIONS"
              :key="opt.id"
              type="button"
              class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition active:scale-95"
              :class="
                languages.has(opt.id)
                  ? 'border-white/30 bg-white text-zinc-950'
                  : 'border-white/10 bg-zinc-950/60 text-zinc-300 hover:bg-zinc-800'
              "
              @click="toggleLanguage(opt.id)"
            >
              <Check v-if="languages.has(opt.id)" class="h-3 w-3 text-zinc-950" />
              {{ opt.label }}
            </button>
          </div>
        </div>

        <!-- Streaming Services -->
        <div>
          <div class="mb-2 flex items-center justify-between">
            <p class="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Streaming On
            </p>
            <span class="text-[10px] font-medium text-zinc-500">
              {{ watchProviders.size === 0 ? 'Any' : `${watchProviders.size} selected` }}
            </span>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="opt in PROVIDER_OPTIONS"
              :key="opt.id"
              type="button"
              class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition active:scale-95"
              :class="
                watchProviders.has(opt.id)
                  ? 'border-white/30 bg-white text-zinc-950'
                  : 'border-white/10 bg-zinc-950/60 text-zinc-300 hover:bg-zinc-800'
              "
              @click="toggleProvider(opt.id)"
            >
              <Check v-if="watchProviders.has(opt.id)" class="h-3 w-3 text-zinc-950" />
              {{ opt.label }}
            </button>
          </div>
        </div>
      </div>

      <div class="shrink-0 flex gap-2 border-t border-white/10 bg-zinc-900 p-4 pb-safe">
        <button
          type="button"
          class="rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-xs font-semibold text-zinc-300 transition hover:bg-white/10"
          @click="clearAll"
        >
          Clear
        </button>
        <button
          type="button"
          class="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 shadow-lg shadow-amber-500/20 transition hover:brightness-110 active:scale-[0.98]"
          @click="submit"
        >
          <Sparkles class="h-4 w-4" />
          Apply{{ activeCount > 0 ? ` (${activeCount})` : '' }}
        </button>
      </div>
    </motion.div>
  </motion.div>
</template>
