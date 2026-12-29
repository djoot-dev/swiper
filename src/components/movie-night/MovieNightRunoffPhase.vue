<script setup lang="ts">
import { AnimatePresence } from 'motion-v'
import { Check, Minus, RotateCcw, Sparkles, Trophy, X } from 'lucide-vue-next'
import type { MediaItem, MovieNightVoteValue, ScoredMediaItem, SwipeAction } from '../../types'
import { mediaKey } from '../../lib/movieNight'
import SwipeCard from '../SwipeCard.vue'

defineProps<{
  progressByUser: Array<{ userId: string; name: string; count: number; online: boolean }>
  deckLength: number
  isPersonal: boolean
  unanimousMatchCount: number
  visibleRunoffCards: ScoredMediaItem[]
  currentCard: MediaItem | null
  canUndoLastVote: boolean
}>()

const emit = defineEmits<{
  (e: 'viewResults'): void
  (e: 'runoffSwipe', item: ScoredMediaItem, action: SwipeAction): void
  (e: 'castVote', vote: MovieNightVoteValue): void
  (e: 'undoLastVote'): void
}>()
</script>

<template>
  <div class="mx-auto flex w-full max-w-md flex-1 flex-col px-4 py-3 overflow-hidden">
    <!-- Live participant progress -->
    <div class="mb-2 flex items-center gap-2 overflow-x-auto no-scrollbar">
      <div
        v-for="p in progressByUser"
        :key="p.userId"
        class="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-zinc-900/90 px-2.5 py-1 text-[11px] font-medium text-zinc-300"
      >
        <span
          class="h-1.5 w-1.5 rounded-full"
          :class="p.online ? 'bg-emerald-400' : 'bg-zinc-600'"
        />
        <span>{{ p.name }}:</span>
        <strong class="text-white">{{ p.count }}/{{ deckLength }}</strong>
      </div>
    </div>

    <!-- Optional early finish pill when unanimous match exists -->
    <button
      v-if="!isPersonal && unanimousMatchCount > 0"
      type="button"
      class="mb-2 flex w-full items-center justify-between rounded-2xl border border-emerald-400/40 bg-emerald-500/15 px-3.5 py-2 text-left transition hover:bg-emerald-500/20"
      @click="emit('viewResults')"
    >
      <span class="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-200">
        <Sparkles class="h-3.5 w-3.5" />
        {{ unanimousMatchCount }} match{{ unanimousMatchCount === 1 ? '' : 'es' }} found!
      </span>
      <span class="text-[11px] font-bold text-emerald-300">Finish now →</span>
    </button>

    <!-- Card area (reusing SwipeCard stack with full drag/swipe physics) -->
    <div class="relative mx-auto flex w-full max-w-[390px] flex-1 min-h-0 items-center justify-center py-2">
      <template v-if="visibleRunoffCards.length > 0">
        <div class="relative h-full w-full">
          <AnimatePresence>
            <SwipeCard
              v-for="(item, idx) in [...visibleRunoffCards].reverse()"
              :key="mediaKey(item)"
              :item="item"
              :is-top="idx === visibleRunoffCards.length - 1"
              :stack-index="visibleRunoffCards.length - 1 - idx"
              @swipe="(action) => emit('runoffSwipe', item, action)"
            />
          </AnimatePresence>
        </div>
      </template>

      <!-- Waiting state when current user finished their deck -->
      <div
        v-else
        class="w-full rounded-3xl border border-white/10 bg-zinc-900/80 p-6 text-center"
      >
        <Sparkles class="mx-auto mb-3 h-7 w-7 text-amber-300" />
        <h3 class="text-lg font-bold text-white">You're all done!</h3>
        <p class="mt-1 text-xs text-zinc-400">
          Waiting for everyone else to finish voting, or peek at the current standings.
        </p>
        <button
          type="button"
          class="mt-5 w-full rounded-2xl bg-amber-400 py-3 text-sm font-bold text-zinc-950 transition hover:bg-amber-300"
          @click="emit('viewResults')"
        >
          View Standings
        </button>
      </div>
    </div>

    <!-- 3-way Vote Controls -->
    <div v-if="currentCard" class="mt-2 flex items-center justify-center gap-4 pb-2">
      <button
        type="button"
        class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-zinc-900 text-zinc-400 transition hover:text-white disabled:opacity-30"
        :disabled="!canUndoLastVote"
        aria-label="Undo last vote"
        @click="emit('undoLastVote')"
      >
        <RotateCcw class="h-4 w-4" />
      </button>

      <button
        type="button"
        class="flex h-14 w-14 items-center justify-center rounded-full border border-rose-400/40 bg-rose-500/15 text-rose-300 shadow-lg transition active:scale-95 hover:bg-rose-500/25"
        aria-label="Not tonight"
        @click="emit('castVote', 'no')"
      >
        <X class="h-7 w-7" />
      </button>

      <button
        type="button"
        class="flex h-12 w-12 items-center justify-center rounded-full border border-amber-400/40 bg-amber-500/15 text-amber-200 shadow-lg transition active:scale-95 hover:bg-amber-500/25"
        aria-label="Maybe"
        @click="emit('castVote', 'maybe')"
      >
        <Minus class="h-6 w-6" />
      </button>

      <button
        type="button"
        class="flex h-14 w-14 items-center justify-center rounded-full border border-emerald-400/40 bg-emerald-500/20 text-emerald-300 shadow-lg transition active:scale-95 hover:bg-emerald-500/30"
        aria-label="Yes tonight"
        @click="emit('castVote', 'yes')"
      >
        <Check class="h-7 w-7" />
      </button>

      <button
        type="button"
        class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-zinc-900 text-zinc-400 transition hover:text-white"
        aria-label="View standings"
        @click="emit('viewResults')"
      >
        <Trophy class="h-4 w-4" />
      </button>
    </div>
  </div>
</template>
