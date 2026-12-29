<script setup lang="ts">
import { Shuffle, Sparkles, Trophy } from 'lucide-vue-next'
import type {
  MediaItem,
  MovieNightSession,
  MovieNightTieBreak,
  MovieNightVoteValue,
} from '../../types'
import { posterUrl } from '../../lib/tmdb'
import type { RankedMovieNightItem } from '../../lib/movieNight'

const props = defineProps<{
  session: MovieNightSession
  currentCard: MediaItem | null
  rankedResults: RankedMovieNightItem[]
  topTies: RankedMovieNightItem[]
  topTieKeys: Set<string>
  participantIds: string[]
  memberNameById: Map<string, string>
  actionBusy: boolean
  startingTieBreak: boolean
  spinningWinner: boolean
  tieBreakDone: boolean
  isTieBreakRelevant: boolean
  activeTieBreak: MovieNightTieBreak | null
  activeTieBreakMedia: MediaItem | null
  tieBreakTriggerName: string | null
  tieBreakProgress: number
  tieBreakBurstKey: number
  highlightedKey: string | null
}>()

const emit = defineEmits<{
  (e: 'selectDetail', item: MediaItem): void
  (e: 'startNew'): void
  (e: 'keepSwiping'): void
  (e: 'spinTieBreaker'): void
  (e: 'lockWinner', item: MediaItem): void
}>()

function isTieBreakPicked(key: string): boolean {
  return props.isTieBreakRelevant && props.tieBreakDone && props.highlightedKey === key
}

function isTieBreakHighlighted(key: string): boolean {
  return (props.spinningWinner || props.isTieBreakRelevant) && props.highlightedKey === key
}

function voteChipClass(vote?: MovieNightVoteValue): string {
  if (vote === 'yes') return 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30'
  if (vote === 'maybe') return 'bg-amber-500/20 text-amber-200 border-amber-400/30'
  if (vote === 'no') return 'bg-rose-500/20 text-rose-300 border-rose-400/30'
  return 'bg-white/5 text-zinc-500 border-white/10'
}

function voteSymbol(vote?: MovieNightVoteValue): string {
  if (vote === 'yes') return '✓'
  if (vote === 'maybe') return '~'
  if (vote === 'no') return '✕'
  return '·'
}
</script>

<template>
  <div class="mx-auto flex w-full max-w-md flex-1 flex-col overflow-y-auto px-4 py-4 no-scrollbar">
    <!-- Locked-in Winner Banner -->
    <div
      v-if="session.winner"
      class="mb-4 rounded-3xl border border-amber-400/40 bg-gradient-to-br from-amber-400/15 via-zinc-900 to-zinc-900 p-4 text-center"
    >
      <p class="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-amber-300">
        <Trophy class="h-3.5 w-3.5" />
        Tonight's Pick
      </p>
      <div class="mt-2.5 flex items-center gap-3 text-left">
        <img
          v-if="posterUrl(session.winner.poster_path)"
          :src="posterUrl(session.winner.poster_path)!"
          :alt="session.winner.title"
          class="h-20 w-14 shrink-0 rounded-xl object-cover"
        />
        <div class="min-w-0 flex-1">
          <h3 class="truncate text-base font-bold text-white">{{ session.winner.title }}</h3>
          <p class="text-[11px] text-zinc-400">
            {{ session.winner.release_year }}
            <span v-if="session.winner.runtime"> · {{ session.winner.runtime }}m</span>
            · ★ {{ Number(session.winner.vote_average ?? 0).toFixed(1) }}
          </p>
          <button
            type="button"
            class="mt-2 rounded-lg bg-amber-400 px-3 py-1.5 text-[11px] font-bold text-zinc-950 transition hover:bg-amber-300"
            @click="emit('selectDetail', session.winner)"
          >
            Details & Where to Watch
          </button>
        </div>
      </div>
    </div>

    <!-- Actions row -->
    <div class="mb-3 flex items-center gap-2">
      <button
        v-if="session.status === 'finished'"
        type="button"
        class="flex-1 rounded-xl border border-white/10 bg-zinc-900 py-2 text-xs font-semibold text-zinc-200 transition hover:bg-white/10"
        @click="emit('startNew')"
      >
        Start new Movie Night
      </button>
      <button
        v-if="session.status === 'active' && currentCard"
        type="button"
        class="flex-1 rounded-xl border border-white/10 bg-zinc-900 py-2 text-xs font-semibold text-zinc-200 transition hover:bg-white/10"
        @click="emit('keepSwiping')"
      >
        ← Keep swiping
      </button>
      <button
        v-if="!session.winner && topTies.length >= 2"
        type="button"
        class="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-400/15 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-400/25 disabled:opacity-50"
        :disabled="spinningWinner || startingTieBreak"
        @click="emit('spinTieBreaker')"
      >
        <Shuffle class="h-3.5 w-3.5" :class="spinningWinner || startingTieBreak ? 'animate-spin' : ''" />
        {{
          startingTieBreak
            ? 'Starting…'
            : spinningWinner
              ? 'Spinning…'
              : isTieBreakRelevant && tieBreakDone
                ? `Break tie again (${topTies.length})`
                : `Break tie (${topTies.length})`
        }}
      </button>
    </div>

    <!-- Live Tie-Break Spotlight Card -->
    <div
      v-if="!session.winner && (spinningWinner || isTieBreakRelevant) && activeTieBreak && activeTieBreakMedia"
      class="relative mb-3 overflow-hidden rounded-2xl border p-3 transition-colors duration-200"
      :class="
        spinningWinner
          ? 'border-amber-400/50 bg-gradient-to-br from-amber-400/15 via-zinc-900/95 to-zinc-950 shadow-lg shadow-amber-500/15'
          : 'border-amber-300/60 bg-gradient-to-br from-amber-400/20 via-zinc-900 to-zinc-950 shadow-xl shadow-amber-500/25'
      "
    >
      <div class="mb-2 flex items-center justify-between gap-2">
        <span
          class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider"
          :class="
            spinningWinner
              ? 'bg-amber-400/20 text-amber-200'
              : 'bg-amber-400 text-zinc-950'
          "
        >
          <Shuffle v-if="spinningWinner" class="h-3 w-3 animate-spin" />
          <Sparkles v-else class="h-3 w-3" />
          {{
            spinningWinner
              ? `Breaking ${activeTieBreak.candidate_keys.length}-way tie…`
              : 'Tie-break pick'
          }}
        </span>
        <span v-if="tieBreakTriggerName" class="truncate text-[10px] text-zinc-400">
          Started by {{ tieBreakTriggerName }}
        </span>
      </div>

      <div class="flex items-center gap-3">
        <div class="relative h-16 w-11 shrink-0 overflow-hidden rounded-lg border border-amber-300/30 bg-zinc-800">
          <img
            v-if="posterUrl(activeTieBreakMedia.poster_path)"
            :src="posterUrl(activeTieBreakMedia.poster_path)!"
            :alt="activeTieBreakMedia.title"
            class="h-full w-full object-cover"
          />
          <div
            v-if="tieBreakDone && !spinningWinner"
            :key="`tb-shimmer-${tieBreakBurstKey}`"
            class="spin-shimmer pointer-events-none absolute inset-0"
          />
        </div>

        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-bold text-white">{{ activeTieBreakMedia.title }}</p>
          <p class="mt-0.5 text-[11px] text-zinc-400">
            {{ activeTieBreakMedia.release_year }}
            <span v-if="activeTieBreakMedia.runtime"> · {{ activeTieBreakMedia.runtime }}m</span>
            · ★ {{ Number(activeTieBreakMedia.vote_average ?? 0).toFixed(1) }}
          </p>
          <div v-if="spinningWinner" class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              class="h-full rounded-full bg-gradient-to-r from-amber-300 to-amber-500 transition-[width] duration-75 ease-linear"
              :style="{ width: `${Math.round(tieBreakProgress * 100)}%` }"
            />
          </div>
        </div>

        <button
          v-if="tieBreakDone && !spinningWinner"
          type="button"
          :disabled="actionBusy"
          class="shrink-0 rounded-xl bg-amber-400 px-3 py-1.5 text-[11px] font-bold text-zinc-950 shadow-md shadow-amber-500/30 transition hover:bg-amber-300 disabled:opacity-40"
          @click="emit('lockWinner', activeTieBreakMedia)"
        >
          Lock in
        </button>
      </div>
    </div>

    <!-- Ranked List -->
    <div class="space-y-2 pb-6">
      <div
        v-for="(entry, idx) in rankedResults"
        :key="entry.key"
        :data-result-key="entry.key"
        class="flex items-center gap-3 rounded-2xl border p-2.5 transition-all duration-150"
        :class="
          isTieBreakHighlighted(entry.key)
            ? 'scale-[1.02] border-amber-300 bg-amber-400/25 ring-2 ring-amber-400 shadow-xl shadow-amber-500/30'
            : entry.isUnanimousYes
              ? 'border-emerald-400/35 bg-emerald-500/10'
              : entry.noCount > 0
                ? 'border-white/5 bg-zinc-900/40 opacity-65'
                : 'border-white/10 bg-zinc-900/80'
        "
      >
        <button
          type="button"
          class="h-16 w-11 shrink-0 overflow-hidden rounded-lg bg-zinc-800"
          @click="emit('selectDetail', entry.media)"
        >
          <img
            v-if="posterUrl(entry.media.poster_path)"
            :src="posterUrl(entry.media.poster_path)!"
            :alt="entry.media.title"
            class="h-full w-full object-cover"
          />
        </button>

        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-[10px] font-bold text-zinc-500">#{{ idx + 1 }}</span>
            <span
              v-if="isTieBreakPicked(entry.key)"
              class="rounded-full bg-amber-400 px-1.5 py-0.5 text-[9px] font-bold uppercase text-zinc-950"
            >
              Tie-break pick
            </span>
            <span
              v-else-if="entry.isUnanimousYes"
              class="rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-300"
            >
              Unanimous
            </span>
            <span
              v-else-if="entry.noCount > 0"
              class="rounded-full bg-rose-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-rose-300"
            >
              Vetoed
            </span>
            <span
              v-if="!session.winner && topTies.length >= 2 && topTieKeys.has(entry.key) && !isTieBreakPicked(entry.key)"
              class="rounded-full border border-amber-400/40 bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200"
            >
              Tied
            </span>
          </div>
          <p class="truncate text-sm font-semibold text-white">{{ entry.media.title }}</p>
          <div class="mt-1 flex flex-wrap gap-1">
            <span
              v-for="uid in participantIds"
              :key="uid"
              class="inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium"
              :class="voteChipClass(entry.votesByUser[uid])"
            >
              {{ memberNameById.get(uid) ?? 'Member' }} {{ voteSymbol(entry.votesByUser[uid]) }}
            </span>
          </div>
        </div>

        <button
          v-if="!session.winner"
          type="button"
          :disabled="actionBusy"
          class="shrink-0 rounded-xl px-2.5 py-1.5 text-[11px] font-bold transition disabled:opacity-40"
          :class="
            isTieBreakPicked(entry.key)
              ? 'bg-amber-400 text-zinc-950 shadow-md shadow-amber-500/30 hover:bg-amber-300'
              : 'bg-amber-400/20 text-amber-200 hover:bg-amber-400 hover:text-zinc-950'
          "
          @click="emit('lockWinner', entry.media)"
        >
          {{ isTieBreakPicked(entry.key) ? 'Lock in' : 'Pick' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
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
