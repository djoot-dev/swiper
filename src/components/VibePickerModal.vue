<script setup lang="ts">
import { computed, ref } from 'vue'
import { motion } from 'motion-v'
import { SlidersHorizontal, X, Sparkles, Check } from 'lucide-vue-next'
import type { DiscoveryFilters } from '../types'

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

const ERA_OPTIONS: Array<{ id: NonNullable<DiscoveryFilters['era']>; label: string }> = [
  { id: 'any', label: 'Any' },
  { id: '2020s', label: '2020s' },
  { id: '2010s+', label: '2010s+' },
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
  { id: 'any', label: 'Any' },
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

const selected = ref<Set<string>>(new Set(props.activeGenres))
const era = ref<NonNullable<DiscoveryFilters['era']>>(props.activeFilters.era ?? 'any')
const maxRuntime = ref<number | null>(props.activeFilters.maxRuntime ?? null)
const language = ref<string>(props.activeFilters.language ?? 'any')
const watchProviders = ref<Set<number>>(new Set(props.activeFilters.watchProviders ?? []))

const activeCount = computed(() => {
  let count = selected.value.size
  if (era.value !== 'any') count += 1
  if (maxRuntime.value !== null) count += 1
  if (language.value !== 'any') count += 1
  count += watchProviders.value.size
  return count
})

function toggle(vibe: string) {
  const next = new Set(selected.value)
  if (next.has(vibe)) next.delete(vibe)
  else next.add(vibe)
  selected.value = next
}

function toggleProvider(id: number) {
  const next = new Set(watchProviders.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  watchProviders.value = next
}

function clearAll() {
  selected.value = new Set()
  era.value = 'any'
  maxRuntime.value = null
  language.value = 'any'
  watchProviders.value = new Set()
}

function submit() {
  emit('apply', [...selected.value], {
    era: era.value,
    maxRuntime: maxRuntime.value,
    language: language.value,
    watchProviders: [...watchProviders.value],
  })
}
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
    @click="emit('close')"
  >
    <motion.div
      :initial="{ y: 36, opacity: 0 }"
      :animate="{ y: 0, opacity: 1 }"
      :transition="{ type: 'spring', stiffness: 320, damping: 28 }"
      class="flex max-h-[86dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[28px] border border-white/10 bg-zinc-900 shadow-2xl sm:rounded-[28px]"
      @click.stop
    >
      <div class="shrink-0 flex items-start justify-between gap-3 border-b border-white/10 p-5 pb-4">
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
          <p class="mb-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Era
          </p>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="opt in ERA_OPTIONS"
              :key="opt.id"
              type="button"
              class="rounded-full border px-3 py-1 text-xs font-semibold transition"
              :class="
                era === opt.id
                  ? 'border-white/30 bg-white text-zinc-950'
                  : 'border-white/10 bg-zinc-950/60 text-zinc-300 hover:bg-zinc-800'
              "
              @click="era = opt.id"
            >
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
              class="rounded-full border px-3 py-1 text-xs font-semibold transition"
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
          <p class="mb-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Original Language
          </p>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="opt in LANGUAGE_OPTIONS"
              :key="opt.id"
              type="button"
              class="rounded-full border px-3 py-1 text-xs font-semibold transition"
              :class="
                language === opt.id
                  ? 'border-white/30 bg-white text-zinc-950'
                  : 'border-white/10 bg-zinc-950/60 text-zinc-300 hover:bg-zinc-800'
              "
              @click="language = opt.id"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>

        <!-- Streaming Services -->
        <div>
          <p class="mb-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Streaming On
          </p>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="opt in PROVIDER_OPTIONS"
              :key="opt.id"
              type="button"
              class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition"
              :class="
                watchProviders.has(opt.id)
                  ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                  : 'border-white/10 bg-zinc-950/60 text-zinc-300 hover:bg-zinc-800'
              "
              @click="toggleProvider(opt.id)"
            >
              <Check v-if="watchProviders.has(opt.id)" class="h-3 w-3 text-emerald-300" />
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
  </div>
</template>
