<script setup lang="ts">
import { motion } from 'motion-v'
import { Shuffle, Sparkles } from 'lucide-vue-next'
import type { MediaItem, ProfileMember } from '../../types'
import type { SparkParticle } from '../../composables/useMovieNightQuickSpin'
import { posterUrl } from '../../lib/tmdb'
import { REEL_CARD_GAP, REEL_CARD_WIDTH, mediaKey } from '../../lib/movieNight'

defineProps<{
  spinWinner: MediaItem | null
  spinReel: MediaItem[]
  spinActiveIndex: number
  spinTickPulse: boolean
  spinBurstKey: number
  spinPoolSize: number
  startingQuickSpin: boolean
  quickSpinning: boolean
  spinSettled: boolean
  spinSparks: SparkParticle[]
  spinDisplayItem: MediaItem | null
  reelTrackTransform: string
  quickSpinTriggerName: string | null
  isPersonal: boolean
  members: ProfileMember[]
  memberNameById: Map<string, string>
  spaceOnlineUserIds: Set<string>
}>()

const emit = defineEmits<{
  (e: 'selectDetail', item: MediaItem): void
  (e: 'back'): void
  (e: 'spinAgain'): void
}>()
</script>

<template>
  <div class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center overflow-hidden py-6">
    <template v-if="spinWinner">
      <!-- Header pill -->
      <motion.p
        :key="quickSpinning ? 'spinning-label' : `winner-label-${spinBurstKey}`"
        :initial="{ opacity: 0, y: -6, scale: 0.94 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :transition="{ type: 'spring', stiffness: 380, damping: 24 }"
        class="mb-2 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-widest transition-colors"
        :class="
          quickSpinning
            ? 'border-amber-400/25 bg-amber-400/10 text-amber-300'
            : 'border-amber-300/60 bg-amber-400/20 text-amber-200 shadow-[0_0_24px_rgba(251,191,36,0.28)]'
        "
      >
        <Shuffle v-if="quickSpinning" class="h-3.5 w-3.5 animate-spin" />
        <Sparkles v-else class="h-3.5 w-3.5 text-amber-300" />
        {{ quickSpinning ? `Spinning ${spinPoolSize} titles…` : "Tonight's Pick" }}
      </motion.p>

      <div
        v-if="!isPersonal && (quickSpinTriggerName || members.length > 1)"
        class="mb-3 flex flex-wrap items-center justify-center gap-2 px-4 text-[10px] text-zinc-400"
      >
        <span v-if="quickSpinTriggerName">Spun by {{ quickSpinTriggerName }}</span>
        <div v-if="members.length > 1" class="inline-flex items-center gap-1">
          <span
            v-for="m in members"
            :key="m.user_id"
            class="h-2 w-2 rounded-full"
            :title="memberNameById.get(m.user_id) ?? 'Member'"
            :class="spaceOnlineUserIds.has(m.user_id) ? 'bg-emerald-400' : 'bg-zinc-600'"
          />
        </div>
      </div>

      <!-- Horizontal Poster Reel -->
      <div class="relative flex w-full items-center justify-center py-4">
        <!-- Radial winner spotlight halo -->
        <div
          class="pointer-events-none absolute h-64 w-64 rounded-full transition-all duration-500"
          :class="
            spinSettled
              ? 'scale-110 bg-[radial-gradient(circle,rgba(251,191,36,0.34)_0%,rgba(251,191,36,0.08)_45%,transparent_72%)] opacity-100'
              : 'scale-90 bg-[radial-gradient(circle,rgba(251,191,36,0.16)_0%,transparent_70%)] opacity-70'
          "
        />

        <!-- Expanding pulse ring on winner lock-in -->
        <div
          v-if="spinSettled"
          :key="`ring-${spinBurstKey}`"
          class="spin-winner-ring pointer-events-none absolute h-[214px] w-[148px] rounded-[22px] border-2 border-amber-300/80"
        />

        <!-- Confetti / spark burst on winner reveal -->
        <div
          v-if="spinSettled"
          :key="`sparks-${spinBurstKey}`"
          class="pointer-events-none absolute left-1/2 top-1/2 z-30 h-0 w-0"
        >
          <span
            v-for="spark in spinSparks"
            :key="spark.id"
            class="spin-spark absolute left-0 top-0 block"
            :class="spark.round ? 'rounded-full' : 'rounded-[2px]'"
            :style="{
              width: spark.size,
              height: spark.size,
              backgroundColor: spark.color,
              boxShadow: `0 0 8px ${spark.color}`,
              '--dx': spark.dx,
              '--dy': spark.dy,
              '--rot': spark.rot,
              '--delay': spark.delay,
            }"
          />
        </div>

        <!-- Top & bottom marquee gold selector chevrons -->
        <div
          class="pointer-events-none absolute top-0 left-1/2 z-20 -translate-x-1/2 transition-transform duration-75"
          :class="[
            spinTickPulse ? 'scale-125' : 'scale-100',
            spinSettled ? 'text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.9)]' : 'text-amber-400/90',
          ]"
        >
          <svg width="16" height="10" viewBox="0 0 16 10" fill="currentColor" aria-hidden="true">
            <path d="M8 10L0 0h16L8 10z" />
          </svg>
        </div>
        <div
          class="pointer-events-none absolute bottom-0 left-1/2 z-20 -translate-x-1/2 transition-transform duration-75"
          :class="[
            spinTickPulse ? 'scale-125' : 'scale-100',
            spinSettled ? 'text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.9)]' : 'text-amber-400/90',
          ]"
        >
          <svg width="16" height="10" viewBox="0 0 16 10" fill="currentColor" aria-hidden="true">
            <path d="M8 0l8 10H0L8 0z" />
          </svg>
        </div>

        <!-- Edge-masked track viewport -->
        <div class="spin-reel-mask relative h-[222px] w-full overflow-hidden">
          <div class="absolute left-1/2 top-1/2 -translate-y-1/2">
            <div
              class="flex items-center will-change-transform"
              :style="{
                gap: `${REEL_CARD_GAP}px`,
                transform: reelTrackTransform,
              }"
            >
              <div
                v-for="(item, idx) in spinReel"
                :key="`${idx}-${mediaKey(item)}`"
                class="relative shrink-0 overflow-hidden rounded-2xl border bg-zinc-800 transition-all duration-200"
                :class="[
                  idx === spinActiveIndex && spinSettled
                    ? 'z-10 scale-[1.08] border-amber-300 shadow-[0_0_36px_rgba(251,191,36,0.45)]'
                    : idx === spinActiveIndex
                      ? 'z-10 scale-[1.03] border-amber-400/60 shadow-xl'
                      : spinSettled
                        ? 'scale-90 border-white/5 opacity-25 blur-[1.5px]'
                        : 'scale-[0.94] border-white/10 opacity-55',
                ]"
                :style="{
                  width: `${REEL_CARD_WIDTH}px`,
                  aspectRatio: '2 / 3',
                }"
                @click="spinSettled && idx === spinActiveIndex ? emit('selectDetail', spinWinner) : undefined"
              >
                <img
                  v-if="posterUrl(item.poster_path)"
                  :src="posterUrl(item.poster_path)!"
                  :alt="item.title"
                  referrerpolicy="no-referrer"
                  class="h-full w-full object-cover"
                  :class="spinSettled && idx === spinActiveIndex ? 'cursor-pointer' : ''"
                />
                <div
                  v-else
                  class="flex h-full w-full items-center justify-center bg-gradient-to-br from-zinc-800 to-zinc-950 p-3 text-center text-xs font-bold text-zinc-300"
                >
                  {{ item.title }}
                </div>

                <!-- Diagonal marquee-gold shimmer sweep on winner -->
                <div
                  v-if="spinSettled && idx === spinActiveIndex"
                  :key="`shimmer-${spinBurstKey}`"
                  class="spin-shimmer pointer-events-none absolute inset-0"
                />
              </div>
            </div>
          </div>
        </div>

        <!-- Center reticle frame overlay -->
        <div
          class="pointer-events-none absolute left-1/2 top-1/2 z-10 h-[206px] w-[140px] -translate-x-1/2 -translate-y-1/2 rounded-[18px] border-2 transition-all duration-150"
          :class="
            spinSettled
              ? 'border-amber-300/0'
              : spinTickPulse
                ? 'scale-[1.02] border-amber-300/90 shadow-[0_0_24px_rgba(251,191,36,0.45)]'
                : 'border-amber-400/50 shadow-[0_0_14px_rgba(251,191,36,0.18)]'
          "
        />
      </div>

      <!-- Live flashing title / settled winner details -->
      <motion.div
        v-if="spinDisplayItem"
        :key="spinSettled ? `meta-win-${spinBurstKey}` : `meta-spin`"
        :initial="spinSettled ? { opacity: 0, y: 10, scale: 0.96 } : false"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :transition="{ type: 'spring', stiffness: 360, damping: 24 }"
        class="mt-3 w-full max-w-xs px-4 text-center"
      >
        <h3 class="truncate text-xl font-bold text-white">
          {{ spinDisplayItem.title }}
        </h3>
        <p class="mt-0.5 text-xs text-zinc-400">
          {{ spinDisplayItem.release_year }}
          <span v-if="spinDisplayItem.runtime"> · {{ spinDisplayItem.runtime }}m</span>
          · ★ {{ Number(spinDisplayItem.vote_average ?? 0).toFixed(1) }}
        </p>
        <p
          v-if="spinSettled && spinDisplayItem.genres?.length"
          class="mt-1.5 truncate text-[11px] font-medium text-amber-300/80"
        >
          {{ spinDisplayItem.genres.slice(0, 3).join(' · ') }}
        </p>
      </motion.div>

      <!-- Actions -->
      <div class="mt-6 flex w-full max-w-xs flex-col gap-2 px-4">
        <button
          type="button"
          :disabled="quickSpinning"
          class="w-full rounded-xl bg-gradient-to-r from-amber-300 to-amber-500 py-3 text-xs font-bold text-zinc-950 shadow-lg shadow-amber-500/20 transition hover:from-amber-200 hover:to-amber-400 active:scale-[0.98] disabled:opacity-40"
          @click="emit('selectDetail', spinWinner)"
        >
          Details & Where to Watch
        </button>
        <div class="flex gap-2">
          <button
            type="button"
            class="flex-1 rounded-xl border border-white/10 bg-white/5 py-2.5 text-xs font-semibold text-zinc-200 transition hover:bg-white/10 active:scale-[0.98]"
            @click="emit('back')"
          >
            ← Back
          </button>
          <button
            type="button"
            :disabled="quickSpinning || startingQuickSpin"
            class="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-400/15 py-2.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-400/25 active:scale-[0.98] disabled:opacity-40"
            @click="emit('spinAgain')"
          >
            <Shuffle class="h-3.5 w-3.5" :class="quickSpinning || startingQuickSpin ? 'animate-spin' : ''" />
            {{ startingQuickSpin ? 'Starting…' : 'Spin again' }}
          </button>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.spin-reel-mask {
  -webkit-mask-image: linear-gradient(to right, transparent 0%, black 18%, black 82%, transparent 100%);
  mask-image: linear-gradient(to right, transparent 0%, black 18%, black 82%, transparent 100%);
}

@keyframes spin-spark-burst {
  0% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.3) rotate(0deg);
  }
  18% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    transform: translate(calc(-50% + var(--dx)), calc(-50% + var(--dy))) scale(1.05) rotate(var(--rot));
  }
}

.spin-spark {
  animation: spin-spark-burst 820ms cubic-bezier(0.16, 1, 0.3, 1) var(--delay, 0ms) both;
}

@keyframes spin-winner-ring-pop {
  0% {
    opacity: 0.95;
    transform: scale(0.95);
  }
  100% {
    opacity: 0;
    transform: scale(1.28);
  }
}

.spin-winner-ring {
  animation: spin-winner-ring-pop 680ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

@keyframes spin-shimmer-sweep {
  0% {
    transform: translateX(-130%) skewX(-20deg);
    opacity: 0;
  }
  20% {
    opacity: 1;
  }
  100% {
    transform: translateX(160%) skewX(-20deg);
    opacity: 0;
  }
}

.spin-shimmer {
  background: linear-gradient(
    90deg,
    transparent 0%,
    rgba(254, 243, 199, 0.08) 35%,
    rgba(253, 224, 71, 0.45) 50%,
    rgba(254, 243, 199, 0.08) 65%,
    transparent 100%
  );
  animation: spin-shimmer-sweep 760ms ease-out 80ms both;
}
</style>
