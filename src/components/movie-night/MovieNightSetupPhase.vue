<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { ChevronDown, Clapperboard, Shuffle } from 'lucide-vue-next'
import type { MediaFilter, MovieNightFilters, ProfileMember } from '../../types'

const props = defineProps<{
  setupMode: 'runoff' | 'spin'
  setupFilters: MovieNightFilters
  isPersonal: boolean
  members: ProfileMember[]
  memberNameById: Map<string, string>
  spaceOnlineUserIds: Set<string>
  availableGenres: Array<{ name: string; count: number }>
  selectedGenres: string[]
  setupPreviewCount: number
  setupEffectiveCount: number
  creating: boolean
  startingQuickSpin: boolean
  quickSpinning: boolean
}>()

const emit = defineEmits<{
  (e: 'update:setupMode', mode: 'runoff' | 'spin'): void
  (e: 'clearError'): void
  (e: 'toggleGenre', name: string): void
  (e: 'clearGenres'): void
  (e: 'createSession'): void
  (e: 'runQuickSpin'): void
}>()

const setupScrollEl = ref<HTMLElement | null>(null)
const hasMoreSetupScroll = ref(false)

function updateSetupScrollHint() {
  const el = setupScrollEl.value
  if (!el) {
    hasMoreSetupScroll.value = false
    return
  }
  hasMoreSetupScroll.value = el.scrollHeight - el.scrollTop - el.clientHeight > 6
}

function scrollSetupDown() {
  const el = setupScrollEl.value
  if (!el) return
  el.scrollBy({ top: Math.max(160, Math.round(el.clientHeight * 0.6)), behavior: 'smooth' })
}

watch(setupScrollEl, (el, _prev, onCleanup) => {
  if (!el || typeof ResizeObserver === 'undefined') return
  const observer = new ResizeObserver(() => updateSetupScrollHint())
  observer.observe(el)
  if (el.firstElementChild) observer.observe(el.firstElementChild)
  onCleanup(() => observer.disconnect())
})

watch(
  [setupScrollEl, () => props.setupMode, () => props.availableGenres],
  () => {
    void nextTick(updateSetupScrollHint)
  },
  { immediate: true }
)
</script>

<template>
  <div class="mx-auto flex w-full max-w-md flex-1 min-h-0 flex-col overflow-hidden">
    <div class="relative flex-1 min-h-0">
      <div
        ref="setupScrollEl"
        class="h-full overflow-y-auto px-4 pt-5 pb-7 no-scrollbar"
        @scroll="updateSetupScrollHint"
      >
        <!-- Mode Switcher -->
        <div class="mb-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            class="flex flex-col items-start rounded-2xl border p-3 text-left transition"
            :class="
              setupMode === 'runoff'
                ? 'border-amber-400/50 bg-amber-400/15 text-white'
                : 'border-white/10 bg-zinc-900/70 text-zinc-400 hover:text-zinc-200'
            "
            @click="emit('update:setupMode', 'runoff'); emit('clearError')"
          >
            <span
              class="inline-flex items-center gap-1.5 text-xs font-bold"
              :class="setupMode === 'runoff' ? 'text-amber-300' : 'text-zinc-200'"
            >
              <Clapperboard class="h-3.5 w-3.5" />
              {{ isPersonal ? 'Shortlist Runoff' : 'Live Runoff' }}
            </span>
            <span class="mt-1 text-[10px] leading-snug text-zinc-400">
              {{ isPersonal ? 'Narrow down your list' : 'Vote on a shortlist together' }}
            </span>
          </button>

          <button
            type="button"
            class="flex flex-col items-start rounded-2xl border p-3 text-left transition"
            :class="
              setupMode === 'spin'
                ? 'border-amber-400/50 bg-amber-400/15 text-white'
                : 'border-white/10 bg-zinc-900/70 text-zinc-400 hover:text-zinc-200'
            "
            @click="emit('update:setupMode', 'spin'); emit('clearError')"
          >
            <span
              class="inline-flex items-center gap-1.5 text-xs font-bold"
              :class="setupMode === 'spin' ? 'text-amber-300' : 'text-zinc-200'"
            >
              <Shuffle class="h-3.5 w-3.5" />
              Quick Spin
            </span>
            <span class="mt-1 text-[10px] leading-snug text-zinc-400">
              {{ isPersonal ? 'Randomly pick a title now' : 'Randomly pick one match now' }}
            </span>
          </button>
        </div>

        <p class="text-xs leading-relaxed text-zinc-400">
          {{
            setupMode === 'runoff'
              ? isPersonal
                ? "Swipe a shuffled shortlist from your watchlist to decide what to watch tonight. Votes stay isolated and won't change your saved library."
                : "Swipe a shared shortlist of your mutual matches to pick tonight's watch. Votes stay isolated to this session and won't change your personal swipes."
              : isPersonal
                ? 'Let roulette pick a random title from your library using the filters below.'
                : 'Let roulette pick a random match from the filters below.'
          }}
        </p>

        <div class="mt-5 space-y-5">
          <!-- Pool -->
          <div>
            <label class="mb-2 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              {{ isPersonal ? 'Source List' : 'Match Pool' }}
            </label>
            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                class="rounded-xl border px-3 py-2.5 text-xs font-semibold transition"
                :class="
                  setupFilters.pool === 'watch_together'
                    ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                    : 'border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                "
                @click="setupFilters.pool = 'watch_together'"
              >
                {{ isPersonal ? 'Watchlist' : 'Watch together' }}
              </button>
              <button
                type="button"
                class="rounded-xl border px-3 py-2.5 text-xs font-semibold transition"
                :class="
                  setupFilters.pool === 'all'
                    ? 'border-amber-400/40 bg-amber-400/15 text-amber-200'
                    : 'border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                "
                @click="setupFilters.pool = 'all'"
              >
                {{ isPersonal ? 'Watchlist + Liked' : 'All matches' }}
              </button>
            </div>
          </div>

          <!-- Media type -->
          <div>
            <label class="mb-2 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Format
            </label>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="opt in [
                  { id: 'both', label: 'Both' },
                  { id: 'movie', label: 'Movies' },
                  { id: 'tv', label: 'TV' },
                ]"
                :key="opt.id"
                type="button"
                class="rounded-xl border px-3 py-2 text-xs font-semibold transition"
                :class="
                  setupFilters.mediaType === opt.id
                    ? 'border-white/30 bg-white text-zinc-950'
                    : 'border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                "
                @click="setupFilters.mediaType = opt.id as MediaFilter"
              >
                {{ opt.label }}
              </button>
            </div>
          </div>

          <!-- Max runtime -->
          <div>
            <label class="mb-2 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Max Runtime
            </label>
            <div class="grid grid-cols-4 gap-1.5">
              <button
                v-for="opt in [
                  { value: null, label: 'Any' },
                  { value: 100, label: '≤100m' },
                  { value: 125, label: '≤125m' },
                  { value: 150, label: '≤150m' },
                ]"
                :key="String(opt.value)"
                type="button"
                class="rounded-xl border px-2 py-2 text-xs font-semibold transition"
                :class="
                  setupFilters.maxRuntime === opt.value
                    ? 'border-amber-400/40 bg-amber-400/15 text-amber-200'
                    : 'border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                "
                @click="setupFilters.maxRuntime = opt.value"
              >
                {{ opt.label }}
              </button>
            </div>
          </div>

          <!-- Deck size (Runoff only) -->
          <div v-if="setupMode === 'runoff'">
            <label class="mb-2 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Deck Size
            </label>
            <div class="grid grid-cols-4 gap-1.5">
              <button
                v-for="opt in [
                  { value: 10, label: '10' },
                  { value: 15, label: '15' },
                  { value: 20, label: '20' },
                  { value: null, label: 'All' },
                ]"
                :key="String(opt.value)"
                type="button"
                class="rounded-xl border px-2 py-2 text-xs font-semibold transition"
                :class="
                  setupFilters.deckSize === opt.value
                    ? 'border-amber-400/40 bg-amber-400/15 text-amber-200'
                    : 'border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                "
                @click="setupFilters.deckSize = opt.value"
              >
                {{ opt.label }}
              </button>
            </div>
          </div>

          <!-- Genre -->
          <div v-if="availableGenres.length > 0">
            <div class="mb-2 flex items-center justify-between">
              <label class="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Genre
              </label>
              <button
                v-if="selectedGenres.length > 0"
                type="button"
                class="text-[11px] font-semibold text-amber-300 transition hover:text-amber-200"
                @click="emit('clearGenres')"
              >
                Clear
              </button>
            </div>
            <div class="flex flex-wrap gap-1.5">
              <button
                type="button"
                class="rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition"
                :class="
                  selectedGenres.length === 0
                    ? 'border-amber-400/40 bg-amber-400/15 text-amber-200'
                    : 'border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                "
                @click="emit('clearGenres')"
              >
                Any
              </button>
              <button
                v-for="genre in availableGenres"
                :key="genre.name"
                type="button"
                class="inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition"
                :class="
                  selectedGenres.some((g) => g.toLowerCase() === genre.name.toLowerCase())
                    ? 'border-amber-400/40 bg-amber-400/15 text-amber-200'
                    : 'border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                "
                @click="emit('toggleGenre', genre.name)"
              >
                <span>{{ genre.name }}</span>
                <span class="text-[10px] opacity-65 tabular-nums">{{ genre.count }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Bottom scroll fade -->
      <div
        class="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-zinc-950 via-zinc-950/80 to-transparent transition-opacity duration-200"
        :class="hasMoreSetupScroll ? 'opacity-100' : 'opacity-0'"
      />

      <!-- Floating scroll-down pill -->
      <button
        type="button"
        :tabindex="hasMoreSetupScroll ? 0 : -1"
        aria-label="Scroll down for more options"
        class="absolute bottom-2 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/15 bg-zinc-900/90 px-2.5 py-0.5 text-[10px] font-semibold text-zinc-300 shadow-lg backdrop-blur-md transition-all duration-200 hover:border-amber-400/40 hover:text-amber-200"
        :class="
          hasMoreSetupScroll
            ? 'translate-y-0 opacity-100'
            : 'pointer-events-none translate-y-1 opacity-0'
        "
        @click="scrollSetupDown"
      >
        <span>More</span>
        <ChevronDown class="h-3 w-3 text-amber-300" />
      </button>
    </div>

    <div class="shrink-0 border-t border-white/10 bg-zinc-950/90 px-4 pt-3 pb-4 backdrop-blur-md">
      <div
        v-if="!isPersonal && setupMode === 'spin' && members.length > 1"
        class="mb-3 flex flex-wrap items-center justify-center gap-1.5"
      >
        <span
          v-for="m in members"
          :key="m.user_id"
          class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-medium"
          :class="
            spaceOnlineUserIds.has(m.user_id)
              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
              : 'border-white/10 bg-white/5 text-zinc-500'
          "
        >
          <span
            class="h-1.5 w-1.5 rounded-full"
            :class="spaceOnlineUserIds.has(m.user_id) ? 'bg-emerald-400' : 'bg-zinc-600'"
          />
          {{ memberNameById.get(m.user_id) ?? 'Member' }}
        </span>
      </div>

      <div class="mb-3 rounded-2xl border border-white/10 bg-zinc-900/70 px-4 py-3 text-center">
        <p v-if="setupMode === 'runoff'" class="text-xs text-zinc-300">
          <strong class="text-white">{{ setupEffectiveCount }}</strong>
          title{{ setupEffectiveCount === 1 ? '' : 's' }} in this runoff
          <span v-if="setupPreviewCount > setupEffectiveCount" class="text-zinc-500">
            (shuffled from {{ setupPreviewCount }})
          </span>
        </p>
        <p v-else class="text-xs text-zinc-300">
          Spinning from
          <strong class="text-white">{{ setupPreviewCount }}</strong>
          matching title{{ setupPreviewCount === 1 ? '' : 's' }}
        </p>
      </div>

      <button
        v-if="setupMode === 'runoff'"
        type="button"
        :disabled="creating || setupEffectiveCount < 2"
        class="w-full rounded-2xl bg-gradient-to-r from-amber-300 to-amber-500 py-3.5 text-sm font-bold text-zinc-950 shadow-lg shadow-amber-500/20 transition hover:from-amber-200 hover:to-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
        @click="emit('createSession')"
      >
        {{
          creating
            ? 'Starting…'
            : setupEffectiveCount < 2
              ? 'Need at least 2 titles'
              : isPersonal
                ? 'Start Runoff'
                : 'Start Lobby'
        }}
      </button>

      <button
        v-else
        type="button"
        :disabled="setupPreviewCount < 1 || startingQuickSpin || quickSpinning"
        class="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-amber-300 to-amber-500 py-3.5 text-sm font-bold text-zinc-950 shadow-lg shadow-amber-500/20 transition hover:from-amber-200 hover:to-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
        @click="emit('runQuickSpin')"
      >
        <Shuffle class="h-4 w-4" :class="startingQuickSpin || quickSpinning ? 'animate-spin' : ''" />
        {{
          startingQuickSpin
            ? 'Starting…'
            : setupPreviewCount < 1
              ? 'No matches in filter'
              : 'Spin Now'
        }}
      </button>
    </div>
  </div>
</template>
