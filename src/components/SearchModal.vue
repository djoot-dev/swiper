<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { AnimatePresence, motion } from 'motion-v'
import {
  Search,
  X,
  Star,
  Heart,
  Bookmark,
  Loader2,
  Film,
  Tv,
} from 'lucide-vue-next'
import type { MediaFilter, MediaItem, SwipeAction, SwipeRecord } from '../types'
import { posterUrl, searchMediaCatalog } from '../lib/tmdb'
import MediaDetailModal from './MediaDetailModal.vue'

const props = defineProps<{
  mySwipes: SwipeRecord[]
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'action', item: MediaItem, action: SwipeAction): void
  (e: 'remove', item: MediaItem): void
}>()

const query = ref('')
const mediaFilter = ref<MediaFilter>('both')
const results = ref<MediaItem[]>([])
const loading = ref(false)
const searched = ref(false)
const selectedItem = ref<MediaItem | null>(null)

let debounceTimer: ReturnType<typeof setTimeout> | null = null

const swipeByKey = computed(() => {
  const map = new Map<string, SwipeAction>()
  for (const s of props.mySwipes) {
    map.set(`${s.media_type}:${s.tmdb_id}`, s.action)
  }
  return map
})

function actionFor(item: MediaItem): SwipeAction | null {
  return swipeByKey.value.get(`${item.media_type}:${item.tmdb_id}`) ?? null
}

async function runSearch() {
  const q = query.value.trim()
  if (q.length < 2) {
    results.value = []
    searched.value = false
    loading.value = false
    return
  }
  loading.value = true
  try {
    const res = await searchMediaCatalog(q, mediaFilter.value)
    results.value = res.items
    searched.value = true
  } finally {
    loading.value = false
  }
}

watch([query, mediaFilter], () => {
  if (debounceTimer) clearTimeout(debounceTimer)
  if (query.value.trim().length < 2) {
    results.value = []
    searched.value = false
    loading.value = false
    return
  }
  loading.value = true
  debounceTimer = setTimeout(() => {
    void runSearch()
  }, 300)
})

const sheetDragY = ref(0)
const sheetDragging = ref(false)
let sheetStartY = 0

function onSheetTouchStart(e: TouchEvent) {
  const t = e.touches.item(0)
  if (!t) return
  sheetStartY = t.clientY
  sheetDragging.value = true
}
function onSheetTouchMove(e: TouchEvent) {
  if (!sheetDragging.value) return
  const t = e.touches.item(0)
  if (!t) return
  const dy = t.clientY - sheetStartY
  sheetDragY.value = dy > 0 ? dy : 0
}
function onSheetTouchEnd() {
  if (!sheetDragging.value) return
  sheetDragging.value = false
  if (sheetDragY.value > 85) {
    emit('close')
  }
  sheetDragY.value = 0
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape' && !selectedItem.value) {
    e.preventDefault()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown))
onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown)
  if (debounceTimer) clearTimeout(debounceTimer)
})

function onAction(item: MediaItem, action: SwipeAction) {
  emit('action', item, action)
}

function onRemove(item: MediaItem) {
  emit('remove', item)
  if (
    selectedItem.value &&
    selectedItem.value.media_type === item.media_type &&
    selectedItem.value.tmdb_id === item.tmdb_id
  ) {
    selectedItem.value = null
  }
}
</script>

<template>
  <motion.div
    :initial="{ opacity: 0 }"
    :animate="{ opacity: 1 }"
    :exit="{ opacity: 0 }"
    :transition="{ duration: 0.18 }"
    class="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center sm:p-4"
    @click="emit('close')"
  >
    <motion.div
      :initial="{ y: 36, opacity: 0 }"
      :animate="{ y: sheetDragY, opacity: 1 }"
      :exit="{ y: 40, opacity: 0 }"
      :transition="sheetDragging ? { type: 'tween', duration: 0 } : { type: 'spring', stiffness: 320, damping: 28 }"
      class="surface-glass flex h-[82dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[28px] border border-white/10 bg-zinc-900 shadow-2xl sm:h-[620px] sm:rounded-[28px]"
      @click.stop
    >
      <!-- Header -->
      <div
        class="shrink-0 space-y-3 border-b border-white/10 px-4 pb-4 pt-2.5 sm:pt-4"
        @touchstart="onSheetTouchStart"
        @touchmove="onSheetTouchMove"
        @touchend="onSheetTouchEnd"
        @touchcancel="onSheetTouchEnd"
      >
        <div class="mx-auto h-1 w-10 rounded-full bg-white/20 sm:hidden" />
        <div class="flex items-center justify-between gap-2">
          <div>
            <p class="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
              Log a Title
            </p>
            <h3 class="text-base font-bold text-white">
              Search Movies &amp; Series
            </h3>
          </div>
          <button
            type="button"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-zinc-300 transition hover:bg-white/15"
            aria-label="Close search"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <div class="flex items-center gap-2 rounded-xl border border-white/10 bg-zinc-950/80 px-3 py-2">
          <Search class="h-4 w-4 shrink-0 text-zinc-500" />
          <input
            v-model="query"
            type="search"
            placeholder="Search titles to like, dislike, or save…"
            class="min-w-0 flex-1 bg-transparent text-sm text-white placeholder-zinc-500 outline-none"
            autofocus
          />
          <button
            v-if="query"
            type="button"
            class="text-zinc-500 hover:text-zinc-300"
            @click="query = ''"
          >
            <X class="h-3.5 w-3.5" />
          </button>
        </div>

        <div class="flex gap-1.5">
          <button
            v-for="opt in [
              { id: 'both', label: 'All' },
              { id: 'movie', label: 'Film' },
              { id: 'tv', label: 'TV' },
            ]"
            :key="opt.id"
            type="button"
            class="rounded-full border px-3 py-1 text-[11px] font-semibold transition"
            :class="
              mediaFilter === opt.id
                ? 'border-amber-400/50 bg-amber-400/20 text-amber-200'
                : 'border-white/10 bg-zinc-950/50 text-zinc-400 hover:text-zinc-200'
            "
            @click="mediaFilter = opt.id as MediaFilter"
          >
            {{ opt.label }}
          </button>
        </div>
      </div>

      <!-- Results -->
      <div class="min-h-0 flex-1 overflow-y-auto p-4 pb-safe no-scrollbar">
        <div
          v-if="loading"
          class="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400"
        >
          <Loader2 class="h-4 w-4 animate-spin text-amber-400" />
          Searching TMDB…
        </div>

        <div
          v-else-if="!searched"
          class="py-12 text-center text-xs text-zinc-500"
        >
          Type at least 2 characters to find and log movies or series you've
          already seen.
        </div>

        <div
          v-else-if="results.length === 0"
          class="py-12 text-center text-xs text-zinc-400"
        >
          No titles matched "{{ query.trim() }}".
        </div>

        <div v-else class="space-y-2.5">
          <div
            v-for="item in results"
            :key="`${item.media_type}:${item.tmdb_id}`"
            class="flex items-center gap-3 rounded-2xl border border-white/10 bg-zinc-950/50 p-2.5 transition hover:border-white/20"
          >
            <button
              type="button"
              class="flex min-w-0 flex-1 items-center gap-3 text-left"
              @click="selectedItem = item"
            >
              <div
                class="relative flex h-16 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg text-white/60"
                :style="{
                  background: `linear-gradient(145deg, ${item.accent ?? '#4f46e5'}, #09090b)`,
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
                <template v-else>
                  <Tv v-if="item.media_type === 'tv'" class="h-4 w-4" />
                  <Film v-else class="h-4 w-4" />
                </template>
              </div>
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-400">
                  <span class="uppercase">{{ item.media_type === 'tv' ? 'TV' : 'Film' }}</span>
                  <span>·</span>
                  <span>{{ item.release_year }}</span>
                  <span>·</span>
                  <span class="inline-flex items-center gap-0.5 text-amber-300">
                    <Star class="h-2.5 w-2.5 fill-amber-300" />
                    {{ Number(item.vote_average ?? 0).toFixed(1) }}
                  </span>
                </div>
                <h4 class="mt-0.5 truncate text-sm font-semibold text-white">
                  {{ item.title }}
                </h4>
                <p class="truncate text-[11px] text-zinc-400">
                  {{ item.genres?.join(' · ') || 'Tap for details' }}
                </p>
              </div>
            </button>

            <div class="flex shrink-0 items-center gap-1">
              <button
                type="button"
                class="flex h-8 w-8 items-center justify-center rounded-lg border transition"
                :class="
                  actionFor(item) === 'dislike'
                    ? 'border-rose-400/60 bg-rose-500/25 text-rose-200'
                    : 'border-white/10 bg-white/5 text-zinc-400 hover:text-rose-300'
                "
                title="Dislike"
                aria-label="Dislike"
                @click="onAction(item, 'dislike')"
              >
                <X class="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                class="flex h-8 w-8 items-center justify-center rounded-lg border transition"
                :class="
                  actionFor(item) === 'watchlist'
                    ? 'border-sky-400/60 bg-sky-500/25 text-sky-200'
                    : 'border-white/10 bg-white/5 text-zinc-400 hover:text-sky-300'
                "
                title="Watchlist"
                aria-label="Watchlist"
                @click="onAction(item, 'watchlist')"
              >
                <Bookmark class="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                class="flex h-8 w-8 items-center justify-center rounded-lg border transition"
                :class="
                  actionFor(item) === 'like'
                    ? 'border-emerald-400/60 bg-emerald-500/25 text-emerald-200'
                    : 'border-white/10 bg-white/5 text-zinc-400 hover:text-emerald-300'
                "
                title="Like"
                aria-label="Like"
                @click="onAction(item, 'like')"
              >
                <Heart class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </motion.div>

    <AnimatePresence>
      <MediaDetailModal
        v-if="selectedItem"
        :item="selectedItem"
        :current-action="actionFor(selectedItem)"
        :show-remove="true"
        @close="selectedItem = null"
        @action="onAction"
        @remove="onRemove"
      />
    </AnimatePresence>
  </motion.div>
</template>
