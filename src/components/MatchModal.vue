<script setup lang="ts">
import { motion } from 'motion-v'
import { Heart, Sparkles } from 'lucide-vue-next'
import type { MatchAlert } from '../types'

defineProps<{
  match: MatchAlert
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'viewMatches'): void
}>()
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-5 backdrop-blur-md"
    @click="emit('close')"
  >
    <motion.div
      :initial="{ scale: 0.8, opacity: 0, y: 20 }"
      :animate="{ scale: 1, opacity: 1, y: 0 }"
      :transition="{ type: 'spring', stiffness: 320, damping: 22 }"
      class="relative w-full max-w-xs overflow-hidden rounded-[32px] border border-emerald-400/30 bg-zinc-900 p-6 text-center shadow-2xl shadow-emerald-500/20"
      @click.stop
    >
      <div
        class="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-teal-500 text-zinc-950 shadow-lg shadow-emerald-500/40"
      >
        <Heart class="h-8 w-8 fill-zinc-950" />
      </div>

      <p class="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-widest text-emerald-300">
        <Sparkles class="h-3.5 w-3.5" />
        It's a Match!
      </p>

      <h3 class="mt-2 text-2xl font-bold text-white">
        {{ match.media.title }}
      </h3>
      <p class="mt-1.5 text-sm text-zinc-300">
        You and
        <strong class="text-white">{{
          match.partnerNames.join(', ') || 'your group'
        }}</strong>
        both picked this in <strong>{{ match.profileName }}</strong>.
      </p>

      <div class="mt-6 flex flex-col gap-2">
        <button
          type="button"
          class="w-full rounded-xl bg-emerald-500 py-3 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400"
          @click="emit('viewMatches')"
        >
          View Matches
        </button>
        <button
          type="button"
          class="w-full rounded-xl bg-white/10 py-2.5 text-sm font-medium text-zinc-200 transition hover:bg-white/15"
          @click="emit('close')"
        >
          Keep Swiping
        </button>
      </div>
    </motion.div>
  </div>
</template>
