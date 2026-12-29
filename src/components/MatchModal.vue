<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { motion } from 'motion-v'
import { Heart, Sparkles, Star, Film, Tv } from 'lucide-vue-next'
import type { MatchAlert } from '../types'
import { posterUrl } from '../lib/tmdb'
import { hapticSuccess } from '../lib/haptics'

const props = defineProps<{
  match: MatchAlert
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'viewMatches'): void
}>()

const poster = computed(() => posterUrl(props.match.media.poster_path))
const sparks = Array.from({ length: 12 }, (_, i) => {
  const angle = (i / 12) * Math.PI * 2
  const dist = i % 2 === 0 ? 112 : 84
  return {
    id: i,
    x: Math.round(Math.cos(angle) * dist),
    y: Math.round(Math.sin(angle) * dist),
    color: i % 3 === 0 ? '#6ee7b7' : i % 3 === 1 ? '#fcd34d' : '#f4f4f5',
    size: i % 2 === 0 ? 7 : 5,
  }
})

function onKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('close')
  }
}

onMounted(() => {
  hapticSuccess()
  window.addEventListener('keydown', onKeyDown)
})
onUnmounted(() => window.removeEventListener('keydown', onKeyDown))
</script>

<template>
  <motion.div
    :initial="{ opacity: 0 }"
    :animate="{ opacity: 1 }"
    :exit="{ opacity: 0 }"
    :transition="{ duration: 0.2 }"
    class="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black/85 px-5 backdrop-blur-md"
    @click="emit('close')"
  >
    <!-- Ambient poster glow -->
    <img
      v-if="poster"
      :src="poster"
      alt=""
      aria-hidden="true"
      referrerpolicy="no-referrer"
      class="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-30 blur-3xl"
    />
    <div
      class="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/50 via-black/60 to-black/85"
    />

    <motion.div
      :initial="{ scale: 0.84, opacity: 0, y: 24 }"
      :animate="{ scale: 1, opacity: 1, y: 0 }"
      :exit="{ scale: 0.9, opacity: 0, y: 16 }"
      :transition="{ type: 'spring', stiffness: 300, damping: 23 }"
      class="surface-glass relative z-10 w-full max-w-xs overflow-hidden rounded-[32px] border border-emerald-400/35 bg-zinc-900/90 p-6 text-center shadow-2xl shadow-emerald-500/20"
      @click.stop
    >
      <motion.p
        :initial="{ opacity: 0, y: -8, scale: 0.92 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :transition="{ type: 'spring', stiffness: 420, damping: 24, delay: 0.02 }"
        class="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 text-[11px] font-bold uppercase tracking-widest text-emerald-300"
      >
        <Sparkles class="h-3.5 w-3.5" />
        It's a Match!
      </motion.p>

      <!-- Poster centerpiece with subtle burst & Marquee Gold sheen -->
      <motion.div
        :initial="{ scale: 0.86, opacity: 0, y: 12 }"
        :animate="{ scale: 1, opacity: 1, y: 0 }"
        :transition="{ type: 'spring', stiffness: 360, damping: 22, delay: 0.06 }"
        class="relative mx-auto my-5 flex h-44 w-32 items-center justify-center"
      >
        <motion.span
          v-for="s in sparks"
          :key="s.id"
          :initial="{ x: 0, y: 0, scale: 0, opacity: 1 }"
          :animate="{ x: s.x, y: s.y, scale: 1, opacity: 0 }"
          :transition="{ duration: 0.75, ease: 'easeOut', delay: 0.08 }"
          class="pointer-events-none absolute rounded-full"
          :style="{
            width: `${s.size}px`,
            height: `${s.size}px`,
            backgroundColor: s.color,
          }"
        />
        <div
          class="relative h-full w-full overflow-hidden rounded-2xl border border-amber-300/40 shadow-[0_0_32px_rgba(16,185,129,0.35)]"
          :style="{
            background: `linear-gradient(155deg, ${match.media.accent ?? '#10b981'}, #09090b)`,
          }"
        >
          <img
            v-if="poster"
            :src="poster"
            :alt="match.media.title"
            referrerpolicy="no-referrer"
            class="h-full w-full object-cover"
          />
          <div
            v-else
            class="flex h-full w-full items-center justify-center text-white/60"
          >
            <Tv v-if="match.media.media_type === 'tv'" class="h-9 w-9" />
            <Film v-else class="h-9 w-9" />
          </div>
          <!-- Marquee Gold diagonal light sweep -->
          <div class="marquee-sweep pointer-events-none absolute inset-0" />
          <span
            v-if="match.media.vote_average"
            class="absolute bottom-1.5 right-1.5 inline-flex items-center gap-0.5 rounded-full bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-amber-300 backdrop-blur-xs"
          >
            <Star class="h-2.5 w-2.5 fill-amber-300" />
            {{ Number(match.media.vote_average).toFixed(1) }}
          </span>
        </div>
        <div
          class="absolute -bottom-3 -right-3 flex h-10 w-10 items-center justify-center rounded-full border-2 border-zinc-900 bg-gradient-to-br from-emerald-400 to-teal-500 text-zinc-950 shadow-lg shadow-emerald-500/40"
        >
          <Heart class="h-5 w-5 fill-zinc-950" />
        </div>
      </motion.div>

      <motion.div
        :initial="{ opacity: 0, y: 10 }"
        :animate="{ opacity: 1, y: 0 }"
        :transition="{ type: 'spring', stiffness: 360, damping: 26, delay: 0.12 }"
      >
        <h3 class="text-xl font-bold leading-tight text-white">
          {{ match.media.title }}
        </h3>
        <p class="mt-1 text-xs tabular-nums text-zinc-400">
          {{ match.media.release_year }} ·
          {{ match.media.media_type === 'tv' ? 'Series' : 'Movie' }}
        </p>
        <p class="mt-2.5 text-sm text-zinc-300">
          You and
          <strong class="text-white">{{
            match.partnerNames.join(', ') || 'your group'
          }}</strong>
          both picked this in <strong>{{ match.profileName }}</strong>.
        </p>
      </motion.div>

      <motion.div
        :initial="{ opacity: 0, y: 10 }"
        :animate="{ opacity: 1, y: 0 }"
        :transition="{ type: 'spring', stiffness: 360, damping: 26, delay: 0.18 }"
        class="mt-5 flex flex-col gap-2"
      >
        <button
          type="button"
          class="w-full rounded-xl bg-gradient-to-r from-emerald-400 to-teal-400 py-3 text-sm font-bold text-zinc-950 shadow-lg shadow-emerald-500/20 transition hover:brightness-110 active:scale-[0.98]"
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
      </motion.div>
    </motion.div>
  </motion.div>
</template>
