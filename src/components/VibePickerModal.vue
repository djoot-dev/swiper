<script setup lang="ts">
import { ref } from 'vue'
import { motion } from 'motion-v'
import { SlidersHorizontal, X, Sparkles, Check } from 'lucide-vue-next'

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

const props = defineProps<{
  activeGenres: string[]
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'apply', selected: string[]): void
}>()

const selected = ref<Set<string>>(new Set(props.activeGenres))

function toggle(vibe: string) {
  const next = new Set(selected.value)
  if (next.has(vibe)) next.delete(vibe)
  else next.add(vibe)
  selected.value = next
}

function submit() {
  emit('apply', [...selected.value])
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
      class="w-full max-w-md rounded-t-[28px] border border-white/10 bg-zinc-900 p-5 shadow-2xl sm:rounded-[28px] pb-safe"
      @click.stop
    >
      <div class="mb-4 flex items-start justify-between gap-3">
        <div>
          <p class="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-400">
            <SlidersHorizontal class="h-3.5 w-3.5" />
            Tune Your Vibes
          </p>
          <h3 class="mt-0.5 text-lg font-bold text-white">
            Boost genres you want to see more of
          </h3>
          <p class="mt-1 text-xs text-zinc-400">
            Pick a few favorites (like <strong>Rom-Com</strong> or
            <strong>Romance</strong>) and we'll immediately pull fresh titles
            into your deck.
          </p>
        </div>
        <button
          type="button"
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-zinc-300"
          @click="emit('close')"
        >
          <X class="h-4 w-4" />
        </button>
      </div>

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

      <div class="mt-5 flex gap-2">
        <button
          type="button"
          class="rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-xs font-semibold text-zinc-300 transition hover:bg-white/10"
          @click="selected = new Set()"
        >
          Clear
        </button>
        <button
          type="button"
          class="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 shadow-lg shadow-amber-500/20 transition hover:brightness-110 active:scale-[0.98]"
          @click="submit"
        >
          <Sparkles class="h-4 w-4" />
          Boost Deck
        </button>
      </div>
    </motion.div>
  </div>
</template>
