<script setup lang="ts">
import { computed, ref } from 'vue'
import { AnimatePresence } from 'motion-v'
import {
  Sparkles,
  Star,
  Film,
  Tv,
  Users,
  Lock,
  Flame,
  Loader2,
  RefreshCw,
  Bookmark,
  Heart,
} from 'lucide-vue-next'
import type {
  MediaItem,
  Profile,
  ScoredMediaItem,
  SwipeAction,
  SwipeRecord,
  TasteWeights,
} from '../types'
import { posterUrl } from '../lib/tmdb'
import { getEffectiveRating, getTopAffinityGenres, matchesGenreAlias } from '../lib/recommender'
import MediaDetailModal from './MediaDetailModal.vue'

const UNLOCK_THRESHOLD = 20

const props = defineProps<{
  activeProfile: Profile | null
  deck: ScoredMediaItem[]
  allSwipes: SwipeRecord[]
  memberWeights: TasteWeights[]
  swipeCount: number
  loading?: boolean
  loadingMore: boolean
  hasMorePages: boolean
}>()

const emit = defineEmits<{
  (e: 'swipe', item: ScoredMediaItem, action: SwipeAction): void
  (e: 'loadMore'): void
  (e: 'refresh'): void
  (e: 'goDiscover'): void
}>()

const selected = ref<ScoredMediaItem | null>(null)

const isUnlocked = computed(() => props.swipeCount >= UNLOCK_THRESHOLD)
const remainingToUnlock = computed(() =>
  Math.max(0, UNLOCK_THRESHOLD - props.swipeCount)
)
const progressPct = computed(() =>
  Math.min(100, Math.round((props.swipeCount / UNLOCK_THRESHOLD) * 100))
)

function matchPercent(item: ScoredMediaItem): number {
  if (typeof item.match_percent === 'number' && Number.isFinite(item.match_percent)) {
    return item.match_percent
  }
  const sigmoid = 1 / (1 + Math.exp(-(item.score - 0.85) * 0.62))
  return Math.round(Math.max(32, Math.min(98, sigmoid * 100)))
}

const topPicks = computed(() =>
  props.deck
    .filter((i) => !i.isExplore)
    .slice(0, 10)
)

const spotlightPick = computed(() => topPicks.value[0] ?? null)
const gridPicks = computed(() => topPicks.value.slice(1))

const consensusPicks = computed(() => {
  const topIds = new Set(
    topPicks.value.map((i) => `${i.media_type}:${i.tmdb_id}`)
  )
  return props.deck
    .filter(
      (i) =>
        (i.consensus_count ?? 0) >= 1 &&
        !topIds.has(`${i.media_type}:${i.tmdb_id}`)
    )
    .sort((a, b) => (b.consensus_count ?? 0) - (a.consensus_count ?? 0) || b.score - a.score)
    .slice(0, 10)
})

const wildcardPicks = computed(() => {
  const usedIds = new Set([
    ...topPicks.value.map((i) => `${i.media_type}:${i.tmdb_id}`),
    ...consensusPicks.value.map((i) => `${i.media_type}:${i.tmdb_id}`),
  ])
  const explicitExplore = props.deck.filter(
    (i) => i.isExplore && !usedIds.has(`${i.media_type}:${i.tmdb_id}`)
  )
  if (explicitExplore.length >= 3) return explicitExplore.slice(0, 10)
  return props.deck
    .filter(
      (i) =>
        !usedIds.has(`${i.media_type}:${i.tmdb_id}`) &&
        getEffectiveRating(i) >= 7.0 &&
        i.score >= -0.3
    )
    .sort((a, b) => getEffectiveRating(b) - getEffectiveRating(a) || b.score - a.score)
    .slice(0, 10)
})

const blendedTopGenres = computed(() =>
  getTopAffinityGenres(props.allSwipes, 3)
)

const genreShelves = computed(() => {
  const usedIds = new Set([
    ...topPicks.value.map((i) => `${i.media_type}:${i.tmdb_id}`),
    ...consensusPicks.value.map((i) => `${i.media_type}:${i.tmdb_id}`),
  ])
  return blendedTopGenres.value
    .map((genre) => {
      const items = props.deck
        .filter(
          (item) =>
            matchesGenreAlias(item.genres, genre) &&
            !usedIds.has(`${item.media_type}:${item.tmdb_id}`)
        )
        .slice(0, 10)
      return { genre, items }
    })
    .filter((shelf) => shelf.items.length >= 2)
})

function act(item: MediaItem, action: SwipeAction) {
  emit('swipe', selected.value ?? (item as ScoredMediaItem), action)
  if (
    selected.value &&
    selected.value.media_type === item.media_type &&
    selected.value.tmdb_id === item.tmdb_id
  ) {
    selected.value = null
  }
}
</script>

<template>
  <div class="mx-auto h-full w-full max-w-md overflow-y-auto px-4 pb-8 pt-3 no-scrollbar">
    <!-- Loading Skeleton -->
    <div v-if="loading || !activeProfile" class="space-y-6">
      <div class="flex items-end justify-between">
        <div class="space-y-2">
          <div class="skeleton-shimmer h-3 w-28 rounded" />
          <div class="skeleton-shimmer h-6 w-36 rounded-lg" />
        </div>
        <div class="skeleton-shimmer h-7 w-7 rounded-full" />
      </div>
      <div class="skeleton-shimmer aspect-[16/10] w-full rounded-3xl" />
      <div class="grid grid-cols-2 gap-3">
        <div
          v-for="n in 4"
          :key="n"
          class="overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/80"
        >
          <div class="skeleton-shimmer aspect-[2/3] w-full" />
          <div class="p-2.5">
            <div class="skeleton-shimmer h-2.5 w-3/4 rounded" />
          </div>
        </div>
      </div>
    </div>

    <!-- Locked State -->
    <div
      v-else-if="!isUnlocked"
      class="mt-10 flex flex-col items-center rounded-3xl border border-white/10 bg-zinc-900/70 px-6 py-10 text-center"
    >
      <div
        class="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400/20 to-rose-500/15 text-amber-300"
      >
        <Lock class="h-6 w-6" />
      </div>
      <h2 class="text-xl font-bold text-white">Unlock For You</h2>
      <p class="mt-2 max-w-[260px] text-sm text-zinc-400">
        Swipe <strong class="text-white">{{ remainingToUnlock }} more</strong>
        {{ remainingToUnlock === 1 ? 'title' : 'titles' }} to unlock your
        personalized recommendations grid.
      </p>

      <div class="mt-6 w-full max-w-[240px]">
        <div class="mb-1.5 flex items-center justify-between text-[11px] font-medium text-zinc-400">
          <span>{{ swipeCount }} / {{ UNLOCK_THRESHOLD }} swipes</span>
          <span class="text-amber-300">{{ progressPct }}%</span>
        </div>
        <div class="h-2 overflow-hidden rounded-full bg-zinc-800">
          <div
            class="h-full rounded-full bg-gradient-to-r from-amber-300 to-amber-500 transition-all duration-300"
            :style="{ width: `${progressPct}%` }"
          />
        </div>
      </div>

      <button
        type="button"
        class="mt-6 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 shadow-lg shadow-amber-500/20 transition hover:brightness-110 active:scale-95"
        @click="emit('goDiscover')"
      >
        <Flame class="h-4 w-4" />
        Back to Swiping
      </button>
    </div>

    <!-- Unlocked Recommendations -->
    <div v-else class="space-y-6">
      <!-- Intro -->
      <div class="flex items-end justify-between">
        <div>
          <p class="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-amber-400">
            <Sparkles class="h-3.5 w-3.5" />
            {{
              activeProfile?.type === 'shared'
                ? `Best for ${activeProfile.name}`
                : 'Curated For You'
            }}
          </p>
          <h2 class="mt-0.5 text-xl font-bold text-white">Top Matches</h2>
        </div>
        <div class="flex items-center gap-2">
          <span class="text-[11px] text-zinc-500">
            {{ deck.length }} picks
          </span>
          <button
            type="button"
            class="flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-zinc-900 text-zinc-300 transition hover:bg-zinc-800 hover:text-amber-300 disabled:opacity-50"
            :disabled="loadingMore"
            aria-label="Refresh recommendations"
            title="Refresh recommendations"
            @click="emit('refresh')"
          >
            <RefreshCw class="h-3.5 w-3.5" :class="loadingMore ? 'animate-spin' : ''" />
          </button>
        </div>
      </div>

      <!-- Initial picks skeleton -->
      <div v-if="deck.length === 0 && loadingMore" class="space-y-3">
        <div class="skeleton-shimmer aspect-[16/10] w-full rounded-3xl" />
        <div class="grid grid-cols-2 gap-3">
          <div
            v-for="n in 4"
            :key="n"
            class="overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/80"
          >
            <div class="skeleton-shimmer aspect-[2/3] w-full" />
            <div class="p-2.5">
              <div class="skeleton-shimmer h-2.5 w-3/4 rounded" />
            </div>
          </div>
        </div>
      </div>

      <!-- Empty state -->
      <div
        v-else-if="deck.length === 0"
        class="rounded-3xl border border-dashed border-white/15 bg-zinc-900/40 px-6 py-10 text-center"
      >
        <p class="text-sm font-semibold text-white">No unswiped matches right now</p>
        <p class="mt-1 text-xs text-zinc-400">
          Pull more titles from TMDB or switch the All / Film / TV filter.
        </p>
        <button
          v-if="hasMorePages"
          type="button"
          class="mt-4 inline-flex items-center gap-2 rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/15"
          :disabled="loadingMore"
          @click="emit('loadMore')"
        >
          <Loader2 v-if="loadingMore" class="h-3.5 w-3.5 animate-spin" />
          Load more picks
        </button>
      </div>

      <!-- Spotlight Hero + 2-column grid -->
      <div v-else class="space-y-3">
        <div
          v-if="spotlightPick"
          class="surface-glass group relative overflow-hidden rounded-3xl border border-amber-400/25 bg-zinc-900/90 shadow-xl shadow-black/50"
        >
          <button
            type="button"
            class="block w-full text-left"
            @click="selected = spotlightPick"
          >
            <div
              class="relative aspect-[16/10] w-full overflow-hidden"
              :style="{
                background: `linear-gradient(155deg, ${spotlightPick.accent ?? '#4f46e5'}, #09090b)`,
              }"
            >
              <img
                v-if="posterUrl(spotlightPick.backdrop_path ?? spotlightPick.poster_path)"
                :src="posterUrl(spotlightPick.backdrop_path ?? spotlightPick.poster_path)!"
                :alt="spotlightPick.title"
                referrerpolicy="no-referrer"
                class="h-full w-full object-cover transition duration-500 group-hover:scale-105"
              />
              <div
                class="pointer-events-none absolute inset-0 bg-gradient-to-t from-zinc-950 via-zinc-950/50 to-black/25"
              />

              <div class="absolute left-3 right-3 top-3 flex items-center justify-between gap-2">
                <div class="flex items-center gap-1.5">
                  <span
                    class="inline-flex items-center gap-1 rounded-full bg-amber-400 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-zinc-950 shadow"
                  >
                    <Sparkles class="h-2.5 w-2.5" />
                    #1 Pick
                  </span>
                  <span
                    class="inline-flex items-center gap-1 rounded-full bg-zinc-950/80 px-2 py-0.5 text-[10px] font-bold tabular-nums backdrop-blur-md"
                    :class="
                      spotlightPick.matchPartnerCount && spotlightPick.matchPartnerCount > 0
                        ? 'text-emerald-300'
                        : 'text-amber-300'
                    "
                  >
                    <Users
                      v-if="spotlightPick.matchPartnerCount && spotlightPick.matchPartnerCount > 0"
                      class="h-2.5 w-2.5"
                    />
                    {{ matchPercent(spotlightPick) }}% match
                  </span>
                </div>
                <span
                  class="inline-flex items-center gap-0.5 rounded-full bg-zinc-950/80 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-amber-300 backdrop-blur-md"
                >
                  <Star class="h-2.5 w-2.5 fill-amber-300" />
                  {{ spotlightPick.vote_average.toFixed(1) }}
                </span>
              </div>

              <div class="absolute inset-x-0 bottom-0 p-3.5">
                <h3 class="line-clamp-1 text-lg font-bold leading-tight text-white">
                  {{ spotlightPick.title }}
                </h3>
                <p class="mt-0.5 flex items-center gap-1.5 text-[11px] tabular-nums text-zinc-300">
                  <span>{{ spotlightPick.release_year }}</span>
                  <span>·</span>
                  <span>{{ spotlightPick.media_type === 'tv' ? 'Series' : 'Movie' }}</span>
                  <template v-if="spotlightPick.runtime">
                    <span>·</span>
                    <span>{{ spotlightPick.runtime }}m</span>
                  </template>
                </p>
                <p class="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-zinc-300/90">
                  {{ spotlightPick.overview }}
                </p>
              </div>
            </div>
          </button>

          <div class="flex items-center justify-between gap-2 border-t border-white/[0.06] bg-zinc-950/70 px-3.5 py-2.5">
            <span class="min-w-0 truncate text-[11px] font-medium text-amber-200/90">
              {{ spotlightPick.reason }}
            </span>
            <div class="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/25 active:scale-95"
                @click="act(spotlightPick, 'watchlist')"
              >
                <Bookmark class="h-3 w-3" />
                Save
              </button>
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/25 active:scale-95"
                @click="act(spotlightPick, 'like')"
              >
                <Heart class="h-3 w-3" />
                Like
              </button>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-3">
          <button
            v-for="item in gridPicks"
            :key="`${item.media_type}:${item.tmdb_id}`"
            type="button"
            class="surface-glass group relative flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/80 text-left transition active:scale-[0.98]"
            @click="selected = item"
          >
            <div
              class="relative aspect-[2/3] w-full overflow-hidden"
              :style="{
                background: `linear-gradient(155deg, ${item.accent ?? '#4f46e5'}, #09090b)`,
              }"
            >
              <img
                v-if="posterUrl(item.poster_path)"
                :src="posterUrl(item.poster_path)!"
                :alt="item.title"
                referrerpolicy="no-referrer"
                loading="lazy"
                class="h-full w-full object-cover transition duration-300 group-hover:scale-105"
              />
              <div
                v-else
                class="flex h-full w-full items-center justify-center text-white/40"
              >
                <Tv v-if="item.media_type === 'tv'" class="h-8 w-8" />
                <Film v-else class="h-8 w-8" />
              </div>

              <div
                class="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-zinc-950 via-zinc-950/60 to-transparent"
              />

              <!-- Match % badge -->
              <span
                class="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-zinc-950/80 px-2 py-0.5 text-[10px] font-bold tabular-nums backdrop-blur-md"
                :class="
                  item.matchPartnerCount && item.matchPartnerCount > 0
                    ? 'text-emerald-300'
                    : 'text-amber-300'
                "
              >
                <Users
                  v-if="item.matchPartnerCount && item.matchPartnerCount > 0"
                  class="h-2.5 w-2.5"
                />
                {{ matchPercent(item) }}% match
              </span>

              <!-- Rating badge -->
              <span
                class="absolute right-2 top-2 inline-flex items-center gap-0.5 rounded-full bg-zinc-950/80 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-amber-300 backdrop-blur-md"
              >
                <Star class="h-2.5 w-2.5 fill-amber-300" />
                {{ item.vote_average.toFixed(1) }}
              </span>

              <!-- Title overlay -->
              <div class="absolute inset-x-0 bottom-0 p-2.5">
                <h3 class="line-clamp-2 text-[13px] font-bold leading-tight text-white">
                  {{ item.title }}
                </h3>
                <p class="mt-0.5 truncate text-[10px] tabular-nums text-zinc-300">
                  {{ item.release_year }} ·
                  {{ item.media_type === 'tv' ? 'TV' : 'Film' }}
                </p>
              </div>
            </div>

            <div class="flex items-center justify-between gap-1 px-2.5 py-2">
              <span class="truncate text-[10px] text-zinc-400">
                {{ item.reason }}
              </span>
            </div>
          </button>
        </div>
      </div>

      <!-- Seed Consensus Shelf -->
      <section v-if="consensusPicks.length >= 2" class="space-y-2.5">
        <h3 class="text-sm font-bold text-white">
          Picked from <span class="text-amber-400">your favorites</span>
        </h3>
        <div class="edge-fade-r -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 no-scrollbar">
          <button
            v-for="item in consensusPicks"
            :key="`${item.media_type}:${item.tmdb_id}`"
            type="button"
            class="surface-glass w-[128px] shrink-0 snap-start overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/70 text-left transition active:scale-[0.97]"
            @click="selected = item"
          >
            <div
              class="relative aspect-[2/3] w-full overflow-hidden"
              :style="{
                background: `linear-gradient(155deg, ${item.accent ?? '#4f46e5'}, #09090b)`,
              }"
            >
              <img
                v-if="posterUrl(item.poster_path)"
                :src="posterUrl(item.poster_path)!"
                :alt="item.title"
                referrerpolicy="no-referrer"
                loading="lazy"
                class="h-full w-full object-cover"
              />
              <span
                class="absolute left-1.5 top-1.5 rounded-full bg-zinc-950/80 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 backdrop-blur-md"
              >
                {{ matchPercent(item) }}%
              </span>
            </div>
            <div class="p-2">
              <p class="truncate text-xs font-semibold text-white">
                {{ item.title }}
              </p>
              <p class="mt-0.5 truncate text-[10px] text-zinc-400">
                {{ item.reason }}
              </p>
            </div>
          </button>
        </div>
      </section>

      <!-- Genre Shelves -->
      <section
        v-for="shelf in genreShelves"
        :key="shelf.genre"
        class="space-y-2.5"
      >
        <h3 class="text-sm font-bold text-white">
          Because you like <span class="text-amber-400">{{ shelf.genre }}</span>
        </h3>
        <div class="edge-fade-r -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 no-scrollbar">
          <button
            v-for="item in shelf.items"
            :key="`${item.media_type}:${item.tmdb_id}`"
            type="button"
            class="surface-glass w-[128px] shrink-0 snap-start overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/70 text-left transition active:scale-[0.97]"
            @click="selected = item"
          >
            <div
              class="relative aspect-[2/3] w-full overflow-hidden"
              :style="{
                background: `linear-gradient(155deg, ${item.accent ?? '#4f46e5'}, #09090b)`,
              }"
            >
              <img
                v-if="posterUrl(item.poster_path)"
                :src="posterUrl(item.poster_path)!"
                :alt="item.title"
                referrerpolicy="no-referrer"
                loading="lazy"
                class="h-full w-full object-cover"
              />
              <span
                class="absolute left-1.5 top-1.5 rounded-full bg-zinc-950/80 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 backdrop-blur-md"
              >
                {{ matchPercent(item) }}%
              </span>
            </div>
            <div class="p-2">
              <p class="truncate text-xs font-semibold text-white">
                {{ item.title }}
              </p>
              <p class="mt-0.5 text-[10px] text-zinc-400">
                {{ item.release_year }} · ★ {{ item.vote_average.toFixed(1) }}
              </p>
            </div>
          </button>
        </div>
      </section>

      <!-- Wildcard Gems -->
      <section v-if="wildcardPicks.length > 0" class="space-y-2.5">
        <h3 class="text-sm font-bold text-white">Wildcard Gems</h3>
        <div class="edge-fade-r -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 no-scrollbar">
          <button
            v-for="item in wildcardPicks"
            :key="`${item.media_type}:${item.tmdb_id}`"
            type="button"
            class="surface-glass w-[128px] shrink-0 snap-start overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/70 text-left transition active:scale-[0.97]"
            @click="selected = item"
          >
            <div
              class="relative aspect-[2/3] w-full overflow-hidden"
              :style="{
                background: `linear-gradient(155deg, ${item.accent ?? '#7c3aed'}, #09090b)`,
              }"
            >
              <img
                v-if="posterUrl(item.poster_path)"
                :src="posterUrl(item.poster_path)!"
                :alt="item.title"
                referrerpolicy="no-referrer"
                loading="lazy"
                class="h-full w-full object-cover"
              />
              <span
                class="absolute left-1.5 top-1.5 rounded-full bg-zinc-950/80 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 backdrop-blur-md"
              >
                ★ {{ item.vote_average.toFixed(1) }}
              </span>
            </div>
            <div class="p-2">
              <p class="truncate text-xs font-semibold text-white">
                {{ item.title }}
              </p>
              <p class="mt-0.5 text-[10px] text-zinc-400">
                {{ item.release_year }} · {{ item.genres[0] ?? 'Discovery' }}
              </p>
            </div>
          </button>
        </div>
      </section>

      <!-- Load More -->
      <button
        v-if="hasMorePages"
        type="button"
        :disabled="loadingMore"
        class="flex w-full items-center justify-center gap-2 rounded-2xl border border-white/10 bg-zinc-900/80 py-3 text-xs font-semibold text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
        @click="emit('loadMore')"
      >
        <Loader2 v-if="loadingMore" class="h-4 w-4 animate-spin" />
        <Sparkles v-else class="h-4 w-4 text-amber-400" />
        {{ loadingMore ? 'Finding more titles…' : 'Load more recommendations' }}
      </button>
    </div>

    <!-- Detail & Quick Action Modal -->
    <AnimatePresence>
      <MediaDetailModal
        v-if="selected"
        :item="selected"
        @close="selected = null"
        @action="act"
      />
    </AnimatePresence>
  </div>
</template>
