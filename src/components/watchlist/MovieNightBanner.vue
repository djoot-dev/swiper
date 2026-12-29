<script setup lang="ts">
import { Clapperboard, Shuffle, Trophy, X } from 'lucide-vue-next'
import type { MediaItem, MovieNightSession } from '../../types'
import { posterUrl } from '../../lib/tmdb'
import { formatRelativeMovieNightTime } from '../../lib/movieNight'

defineProps<{
  activeMovieNight: MovieNightSession | null
  visibleRecentFinished: MovieNightSession | null
  isRecentLiveSpin: boolean
  nowTick: number
  isShared?: boolean
  memberCount?: number
  poolCount?: number
  subTab?: 'watchlist' | 'liked' | 'matches'
}>()

const emit = defineEmits<{
  (e: 'openActiveOrNew'): void
  (e: 'openFinished'): void
  (e: 'openFresh'): void
  (e: 'dismissFinished'): void
  (e: 'selectMedia', media: MediaItem): void
}>()
</script>

<template>
  <div class="mb-2.5">
    <div
      v-if="visibleRecentFinished && visibleRecentFinished.winner"
      class="rounded-2xl border p-2.5 transition"
      :class="
        isRecentLiveSpin
          ? 'border-emerald-400/50 bg-emerald-500/15'
          : 'border-amber-400/35 bg-gradient-to-br from-amber-400/15 via-zinc-900/90 to-zinc-900'
      "
    >
      <div class="mb-2 flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-1.5">
          <span
            v-if="isRecentLiveSpin"
            class="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-200"
          >
            <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
            Quick Spin live…
          </span>
          <span
            v-else
            class="inline-flex shrink-0 items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-amber-300"
          >
            <Trophy class="h-3 w-3" />
            Tonight's Pick
          </span>
          <span class="truncate text-[10px] text-zinc-400">
            · {{ visibleRecentFinished.mode === 'spin' ? 'Quick Spin' : 'Runoff' }}
            <template v-if="formatRelativeMovieNightTime(visibleRecentFinished.updated_at, nowTick)">
              · {{ formatRelativeMovieNightTime(visibleRecentFinished.updated_at, nowTick) }}
            </template>
          </span>
        </div>
        <button
          type="button"
          class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white"
          aria-label="Dismiss pick"
          @click="emit('dismissFinished')"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>

      <div class="flex items-center gap-2.5">
        <button
          type="button"
          class="h-14 w-10 shrink-0 overflow-hidden rounded-lg bg-zinc-800"
          @click="emit('selectMedia', visibleRecentFinished.winner)"
        >
          <img
            v-if="posterUrl(visibleRecentFinished.winner.poster_path)"
            :src="posterUrl(visibleRecentFinished.winner.poster_path)!"
            :alt="visibleRecentFinished.winner.title"
            class="h-full w-full object-cover"
          />
        </button>
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-bold text-white">
            {{ visibleRecentFinished.winner.title }}
          </p>
          <p class="truncate text-[11px] text-zinc-400">
            {{ visibleRecentFinished.winner.release_year }}
            <span v-if="visibleRecentFinished.winner.runtime">
              · {{ visibleRecentFinished.winner.runtime }}m
            </span>
            · ★ {{ Number(visibleRecentFinished.winner.vote_average ?? 0).toFixed(1) }}
          </p>
        </div>
      </div>

      <div class="mt-2.5 grid grid-cols-3 gap-1.5">
        <button
          type="button"
          class="rounded-xl bg-amber-400 py-1.5 text-[11px] font-bold text-zinc-950 transition hover:bg-amber-300"
          @click="emit('selectMedia', visibleRecentFinished.winner)"
        >
          Details
        </button>
        <button
          type="button"
          class="inline-flex items-center justify-center gap-1 rounded-xl border border-amber-400/35 bg-amber-400/15 py-1.5 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-400/25"
          @click="emit('openFinished')"
        >
          <Shuffle v-if="visibleRecentFinished.mode === 'spin'" class="h-3 w-3" />
          <Trophy v-else class="h-3 w-3" />
          {{
            visibleRecentFinished.mode === 'spin'
              ? isRecentLiveSpin
                ? 'Watch spin'
                : 'Spin again'
              : 'Results'
          }}
        </button>
        <button
          type="button"
          class="rounded-xl border border-white/10 bg-white/5 py-1.5 text-[11px] font-semibold text-zinc-200 transition hover:bg-white/10"
          @click="emit('openFresh')"
        >
          New
        </button>
      </div>
    </div>

    <button
      v-else
      type="button"
      class="inline-flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition"
      :class="
        activeMovieNight
          ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
          : 'border-amber-400/40 bg-gradient-to-r from-amber-400/20 to-amber-500/15 text-amber-200 hover:from-amber-400/30 hover:to-amber-500/25'
      "
      @click="emit('openActiveOrNew')"
    >
      <Clapperboard class="h-3.5 w-3.5 shrink-0" />
      <span class="truncate">
        {{ activeMovieNight ? 'Join live Movie Night' : 'Movie Night' }}
      </span>
      <span
        v-if="activeMovieNight"
        class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-400"
      />
    </button>
  </div>
</template>
