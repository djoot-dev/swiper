<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { motion } from 'motion-v'
import { Sparkles, Check, ArrowRight } from 'lucide-vue-next'

const VIBES = [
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
]

const props = defineProps<{
  initialDisplayName?: string
}>()

const emit = defineEmits<{
  (e: 'complete', payload: { displayName: string; genres: string[] }): void
  (e: 'skip'): void
}>()

const displayName = ref(props.initialDisplayName ?? '')
const selected = ref<Set<string>>(new Set())

function toggle(vibe: string) {
  const next = new Set(selected.value)
  if (next.has(vibe)) next.delete(vibe)
  else next.add(vibe)
  selected.value = next
}

function submit() {
  emit('complete', {
    displayName: displayName.value.trim(),
    genres: [...selected.value],
  })
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('skip')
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
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/85 px-4 backdrop-blur-md"
  >
    <motion.div
      :initial="{ scale: 0.92, opacity: 0, y: 18 }"
      :animate="{ scale: 1, opacity: 1, y: 0 }"
      :exit="{ scale: 0.94, opacity: 0, y: 12 }"
      :transition="{ type: 'spring', stiffness: 300, damping: 26 }"
      class="surface-glass w-full max-w-sm rounded-[28px] border border-amber-400/20 bg-zinc-900 p-6 shadow-2xl"
    >
      <div class="mb-4 flex items-center gap-2 text-amber-400">
        <Sparkles class="h-5 w-5" />
        <span class="text-xs font-semibold uppercase tracking-widest">Quick Setup</span>
      </div>

      <h2 class="text-2xl font-bold tracking-tight text-white">
        Tune your first deck
      </h2>
      <p class="mt-1.5 text-sm text-zinc-400">
        Pick a few vibes you love so your very first cards match your mood.
      </p>

      <div class="mt-5">
        <label
          for="onboarding-name"
          class="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-zinc-500"
        >
          Your name <span class="text-zinc-600">(optional)</span>
        </label>
        <input
          id="onboarding-name"
          v-model="displayName"
          type="text"
          maxlength="40"
          placeholder="How friends see you in shared spaces"
          class="w-full rounded-xl border border-white/10 bg-zinc-950/70 px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 outline-none focus:border-amber-400/60"
        />
      </div>

      <div class="mt-5">
        <p class="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
          Pick favorite genres ({{ selected.size }})
        </p>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="vibe in VIBES"
            :key="vibe"
            type="button"
            class="inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-semibold transition active:scale-95"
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

      <div class="mt-6 flex flex-col gap-2">
        <button
          type="button"
          class="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 py-3 text-sm font-semibold text-zinc-950 shadow-lg shadow-amber-500/20 transition hover:brightness-110 active:scale-[0.98]"
          @click="submit"
        >
          <span>Start swiping</span>
          <ArrowRight class="h-4 w-4" />
        </button>
        <button
          type="button"
          class="w-full rounded-xl py-2 text-xs font-medium text-zinc-400 transition hover:text-zinc-200"
          @click="emit('skip')"
        >
          Skip for now
        </button>
      </div>
    </motion.div>
  </motion.div>
</template>
