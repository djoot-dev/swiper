<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Bookmark,
  Heart,
  Users,
  Trash2,
  Star,
  Film,
  Tv,
  Sparkles,
} from 'lucide-vue-next'
import type { MediaItem, Profile, SwipeRecord } from '../types'
import { posterUrl } from '../lib/tmdb'

const props = defineProps<{
  activeProfile: Profile
  mySwipes: SwipeRecord[]
  allSwipes: SwipeRecord[]
  currentUserId: string
}>()

const emit = defineEmits<{
  (e: 'removeSwipe', swipe: SwipeRecord): void
}>()

const subTab = ref<'watchlist' | 'liked' | 'matches'>(
  props.activeProfile.type === 'shared' ? 'matches' : 'watchlist'
)

const watchlist = computed(() =>
  props.mySwipes.filter((s) => s.action === 'watchlist')
)

const liked = computed(() => props.mySwipes.filter((s) => s.action === 'like'))

const matches = computed(() => {
  if (props.activeProfile.type !== 'shared') return []
  const byMedia = new Map<
    string,
    { media: MediaItem; userIds: Set<string>; latestAt: string }
  >()

  for (const s of props.allSwipes) {
    if (s.action !== 'like' && s.action !== 'watchlist') continue
    const key = `${s.media_type}:${s.tmdb_id}`
    const existing = byMedia.get(key)
    if (existing) {
      existing.userIds.add(s.user_id)
      if (s.updated_at > existing.latestAt) existing.latestAt = s.updated_at
    } else {
      byMedia.set(key, {
        media: s.media_snapshot,
        userIds: new Set([s.user_id]),
        latestAt: s.updated_at,
      })
    }
  }

  return [...byMedia.values()]
    .filter((entry) => entry.userIds.size >= 2)
    .sort((a, b) => b.latestAt.localeCompare(a.latestAt))
})

const currentList = computed(() =>
  subTab.value === 'liked' ? liked.value : watchlist.value
)
</script>

<template>
  <div class="mx-auto flex h-full w-full max-w-md flex-col px-4 pt-3">
    <!-- Segmented control -->
    <div
      class="mb-4 grid rounded-2xl border border-white/10 bg-zinc-900/80 p-1 text-xs font-semibold"
      :class="activeProfile.type === 'shared' ? 'grid-cols-3' : 'grid-cols-2'"
    >
      <button
        v-if="activeProfile.type === 'shared'"
        type="button"
        class="flex items-center justify-center gap-1.5 rounded-xl py-2 transition"
        :class="
          subTab === 'matches'
            ? 'bg-emerald-500/20 text-emerald-200'
            : 'text-zinc-400 hover:text-zinc-200'
        "
        @click="subTab = 'matches'"
      >
        <Users class="h-3.5 w-3.5" />
        Matches ({{ matches.length }})
      </button>

      <button
        type="button"
        class="flex items-center justify-center gap-1.5 rounded-xl py-2 transition"
        :class="
          subTab === 'watchlist'
            ? 'bg-sky-500/20 text-sky-200'
            : 'text-zinc-400 hover:text-zinc-200'
        "
        @click="subTab = 'watchlist'"
      >
        <Bookmark class="h-3.5 w-3.5" />
        Watchlist ({{ watchlist.length }})
      </button>

      <button
        type="button"
        class="flex items-center justify-center gap-1.5 rounded-xl py-2 transition"
        :class="
          subTab === 'liked'
            ? 'bg-rose-500/20 text-rose-200'
            : 'text-zinc-400 hover:text-zinc-200'
        "
        @click="subTab = 'liked'"
      >
        <Heart class="h-3.5 w-3.5" />
        Liked ({{ liked.length }})
      </button>
    </div>

    <div class="flex-1 overflow-y-auto pb-6 no-scrollbar">
      <!-- Matches list -->
      <template v-if="subTab === 'matches' && activeProfile.type === 'shared'">
        <div
          v-if="matches.length === 0"
          class="mt-10 flex flex-col items-center rounded-3xl border border-dashed border-white/10 bg-zinc-900/40 px-6 py-10 text-center"
        >
          <Sparkles class="mb-3 h-7 w-7 text-emerald-400" />
          <p class="text-sm font-semibold text-white">No mutual matches yet</p>
          <p class="mt-1 text-xs text-zinc-400">
            Keep swiping in <strong>{{ activeProfile.name }}</strong>. When two
            or more members Like or Watchlist the same title, it shows up here
            instantly.
          </p>
        </div>

        <div v-else class="space-y-3">
          <div
            v-for="entry in matches"
            :key="`${entry.media.media_type}:${entry.media.tmdb_id}`"
            class="flex items-center gap-3.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3.5"
          >
            <div
              class="relative flex h-16 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl text-white shadow"
              :style="{
                background: `linear-gradient(145deg, ${entry.media.accent ?? '#10b981'}, #09090b)`,
              }"
            >
              <img
                v-if="posterUrl(entry.media.poster_path)"
                :src="posterUrl(entry.media.poster_path)!"
                :alt="entry.media.title"
                referrerpolicy="no-referrer"
                class="h-full w-full object-cover"
              />
              <template v-else>
                <Tv v-if="entry.media.media_type === 'tv'" class="h-5 w-5" />
                <Film v-else class="h-5 w-5" />
              </template>
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                <span
                  class="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300"
                >
                  {{ entry.userIds.size }} matched
                </span>
                <span class="text-[11px] text-zinc-400">{{
                  entry.media.release_year
                }}</span>
              </div>
              <h4 class="mt-0.5 truncate text-sm font-semibold text-white">
                {{ entry.media.title }}
              </h4>
              <p class="truncate text-xs text-zinc-400">
                {{ entry.media.genres?.join(' · ') }}
              </p>
            </div>
            <div class="flex items-center gap-1 text-xs font-semibold text-amber-300">
              <Star class="h-3.5 w-3.5 fill-amber-300" />
              {{ Number(entry.media.vote_average ?? 0).toFixed(1) }}
            </div>
          </div>
        </div>
      </template>

      <!-- Watchlist / Liked list -->
      <template v-else>
        <div
          v-if="currentList.length === 0"
          class="mt-10 flex flex-col items-center rounded-3xl border border-dashed border-white/10 bg-zinc-900/40 px-6 py-10 text-center"
        >
          <Bookmark
            v-if="subTab === 'watchlist'"
            class="mb-3 h-7 w-7 text-sky-400"
          />
          <Heart v-else class="mb-3 h-7 w-7 text-rose-400" />
          <p class="text-sm font-semibold text-white">
            {{
              subTab === 'watchlist'
                ? 'Your watchlist is empty'
                : 'No likes yet in this profile'
            }}
          </p>
          <p class="mt-1 text-xs text-zinc-400">
            {{
              subTab === 'watchlist'
                ? 'Swipe up on anything you want to watch later.'
                : 'Swipe right on favorites to teach your recommendation engine.'
            }}
          </p>
        </div>

        <div v-else class="space-y-3">
          <div
            v-for="swipe in currentList"
            :key="swipe.id"
            class="flex items-center gap-3.5 rounded-2xl border border-white/10 bg-zinc-900/70 p-3.5"
          >
            <div
              class="relative flex h-16 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl text-white shadow"
              :style="{
                background: `linear-gradient(145deg, ${swipe.media_snapshot?.accent ?? '#4f46e5'}, #09090b)`,
              }"
            >
              <img
                v-if="posterUrl(swipe.media_snapshot?.poster_path ?? null)"
                :src="posterUrl(swipe.media_snapshot?.poster_path ?? null)!"
                :alt="swipe.media_snapshot?.title"
                referrerpolicy="no-referrer"
                class="h-full w-full object-cover"
              />
              <template v-else>
                <Tv
                  v-if="swipe.media_type === 'tv'"
                  class="h-5 w-5 text-white/90"
                />
                <Film v-else class="h-5 w-5 text-white/90" />
              </template>
            </div>

            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2 text-[11px] text-zinc-400">
                <span class="uppercase">{{
                  swipe.media_type === 'tv' ? 'Series' : 'Movie'
                }}</span>
                <span>·</span>
                <span>{{ swipe.media_snapshot?.release_year }}</span>
                <span>·</span>
                <span class="inline-flex items-center gap-0.5 text-amber-300">
                  <Star class="h-3 w-3 fill-amber-300" />
                  {{ Number(swipe.media_snapshot?.vote_average ?? 0).toFixed(1) }}
                </span>
              </div>
              <h4 class="mt-0.5 truncate text-sm font-semibold text-white">
                {{ swipe.media_snapshot?.title }}
              </h4>
              <p class="truncate text-xs text-zinc-400">
                {{ swipe.media_snapshot?.genres?.join(' · ') }}
              </p>
            </div>

            <button
              v-if="swipe.user_id === currentUserId"
              type="button"
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-white/10 hover:text-rose-300"
              title="Remove"
              @click="emit('removeSwipe', swipe)"
            >
              <Trash2 class="h-4 w-4" />
            </button>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>
