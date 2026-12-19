<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { AnimatePresence } from 'motion-v'
import {
  X,
  Heart,
  Bookmark,
  EyeOff,
  RotateCcw,
  Sparkles,
} from 'lucide-vue-next'
import type { ScoredMediaItem, SwipeAction } from '../types'
import SwipeCard from './SwipeCard.vue'

const props = defineProps<{
  deck: ScoredMediaItem[]
  canUndo: boolean
  catalogMode: 'tmdb' | 'mock'
  loading: boolean
}>()

const emit = defineEmits<{
  (e: 'swipe', item: ScoredMediaItem, action: SwipeAction): void
  (e: 'undo'): void
  (e: 'resetSkips'): void
}>()

const visibleCards = computed(() => props.deck.slice(0, 3))
const topCard = computed(() => visibleCards.value[0] ?? null)

function triggerAction(action: SwipeAction) {
  if (!topCard.value) return
  emit('swipe', topCard.value, action)
}

function onKeyDown(e: KeyboardEvent) {
  if (
    e.target instanceof HTMLInputElement ||
    e.target instanceof HTMLTextAreaElement
  ) {
    return
  }
  if (!topCard.value) return
  if (e.key === 'ArrowRight') {
    e.preventDefault()
    triggerAction('like')
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault()
    triggerAction('dislike')
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    triggerAction('watchlist')
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    triggerAction('skip')
  } else if ((e.key === 'z' || e.key === 'Z') && props.canUndo) {
    e.preventDefault()
    emit('undo')
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown))
onUnmounted(() => window.removeEventListener('keydown', onKeyDown))
</script>

<template>
  <div class="flex h-full flex-col items-center justify-between px-4 pb-2 pt-2">
    <!-- Card stack container -->
    <div class="relative w-full max-w-[390px] flex-1 min-h-0">
      <div
        v-if="loading"
        class="flex h-full w-full items-center justify-center rounded-[28px] border border-white/10 bg-zinc-900/60"
      >
        <div class="flex flex-col items-center gap-3 text-zinc-400">
          <Sparkles class="h-7 w-7 animate-pulse text-amber-400" />
          <p class="text-sm font-medium">Tuning your deck…</p>
        </div>
      </div>

      <template v-else-if="visibleCards.length > 0">
        <AnimatePresence>
          <SwipeCard
            v-for="(item, idx) in [...visibleCards].reverse()"
            :key="`${item.media_type}:${item.tmdb_id}`"
            :item="item"
            :is-top="idx === visibleCards.length - 1"
            :stack-index="visibleCards.length - 1 - idx"
            @swipe="(action) => emit('swipe', item, action)"
          />
        </AnimatePresence>
      </template>

      <div
        v-else
        class="flex h-full w-full flex-col items-center justify-center rounded-[28px] border border-dashed border-white/15 bg-zinc-900/40 px-6 text-center"
      >
        <div
          class="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-300"
        >
          <Sparkles class="h-7 w-7" />
        </div>
        <h3 class="text-lg font-semibold text-white">You're all caught up!</h3>
        <p class="mt-1.5 text-sm text-zinc-400">
          You've swiped everything in this filter. Reset unseen skips or switch
          between Movies, Series &amp; Both.
        </p>
        <button
          type="button"
          class="mt-5 rounded-xl bg-white/10 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/15 active:scale-95"
          @click="emit('resetSkips')"
        >
          Bring back unseen skips
        </button>
      </div>
    </div>

    <!-- Action Bar -->
    <div class="mt-4 flex w-full max-w-[390px] flex-col items-center gap-2">
      <div class="flex items-center justify-center gap-3.5 sm:gap-4">
        <button
          type="button"
          :disabled="!canUndo"
          class="flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-zinc-900 text-zinc-300 shadow-lg transition hover:bg-zinc-800 active:scale-90 disabled:opacity-30"
          aria-label="Undo last swipe"
          title="Undo (Z)"
          @click="emit('undo')"
        >
          <RotateCcw class="h-4 w-4" />
        </button>

        <button
          type="button"
          :disabled="!topCard"
          class="flex h-14 w-14 items-center justify-center rounded-full border border-rose-500/30 bg-rose-500/10 text-rose-400 shadow-lg transition hover:bg-rose-500/20 active:scale-90 disabled:opacity-30"
          aria-label="Dislike"
          title="Seen & Disliked (←)"
          @click="triggerAction('dislike')"
        >
          <X class="h-6 w-6" />
        </button>

        <button
          type="button"
          :disabled="!topCard"
          class="flex h-12 w-12 items-center justify-center rounded-full border border-amber-500/30 bg-amber-500/10 text-amber-300 shadow-lg transition hover:bg-amber-500/20 active:scale-90 disabled:opacity-30"
          aria-label="Haven't seen (snooze 30 days)"
          title="Haven't Seen · Snooze 30 days (↓)"
          @click="triggerAction('skip')"
        >
          <EyeOff class="h-5 w-5" />
        </button>

        <button
          type="button"
          :disabled="!topCard"
          class="flex h-12 w-12 items-center justify-center rounded-full border border-sky-500/30 bg-sky-500/10 text-sky-300 shadow-lg transition hover:bg-sky-500/20 active:scale-90 disabled:opacity-30"
          aria-label="Want to watch"
          title="Want to Watch (↑)"
          @click="triggerAction('watchlist')"
        >
          <Bookmark class="h-5 w-5" />
        </button>

        <button
          type="button"
          :disabled="!topCard"
          class="flex h-14 w-14 items-center justify-center rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 shadow-lg transition hover:bg-emerald-500/20 active:scale-90 disabled:opacity-30"
          aria-label="Like"
          title="Seen & Liked (→)"
          @click="triggerAction('like')"
        >
          <Heart class="h-6 w-6" />
        </button>
      </div>

      <p class="text-[11px] text-zinc-500">
        ← Dislike · ↓ Unseen · ↑ Watchlist · → Like
        <span
          v-if="catalogMode === 'mock'"
          class="ml-1.5 rounded bg-zinc-800/80 px-1.5 py-0.5 text-[10px] text-zinc-400"
        >
          Mock catalog
        </span>
      </p>
    </div>
  </div>
</template>
