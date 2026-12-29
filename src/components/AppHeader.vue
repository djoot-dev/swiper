<script setup lang="ts">
import { AnimatePresence, motion } from 'motion-v'
import {
  ChevronDown,
  Film,
  Layers,
  Search,
  SlidersHorizontal,
  Tv,
  User,
  Users,
  X,
} from 'lucide-vue-next'
import type { AppTab, MediaFilter, Profile } from '../types'
import type { ActiveFilterChip } from '../composables/useDiscoveryFilters'

defineProps<{
  profiles: Profile[]
  activeProfile: Profile | null
  activeProfileId: string
  loadingProfiles: boolean
  showSwitcher: boolean
  activeTab: AppTab
  mediaFilter: MediaFilter
  hasActiveTune: boolean
  activeFilterChips: ActiveFilterChip[]
}>()

const emit = defineEmits<{
  (e: 'toggleSwitcher'): void
  (e: 'closeSwitcher'): void
  (e: 'selectProfile', id: string): void
  (e: 'manageProfiles'): void
  (e: 'openSearch'): void
  (e: 'openVibePicker'): void
  (e: 'update:mediaFilter', filter: MediaFilter): void
  (e: 'removeChip', chip: ActiveFilterChip): void
  (e: 'clearAllFilters'): void
}>()
</script>

<template>
  <!-- Header -->
  <header
    class="sticky top-0 z-30 flex items-center justify-between gap-1.5 border-b border-white/[0.06] bg-zinc-950 px-3 pb-2.5 pt-safe sm:gap-2 sm:px-4"
  >
    <!-- Profile Switcher Pill -->
    <div class="relative min-w-0">
      <button
        type="button"
        :disabled="loadingProfiles && !activeProfile"
        class="flex items-center gap-1.5 rounded-full border border-white/10 bg-zinc-900 py-1.5 pl-2.5 pr-2.5 text-xs font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-80"
        @click="emit('toggleSwitcher')"
      >
        <template v-if="loadingProfiles && !activeProfile">
          <span class="h-3.5 w-3.5 shrink-0 animate-pulse rounded-full bg-white/10" />
          <span class="h-3.5 w-16 animate-pulse rounded-full bg-white/10" />
        </template>
        <template v-else>
          <Users
            v-if="activeProfile?.type === 'shared'"
            class="h-3.5 w-3.5 shrink-0 text-emerald-400"
          />
          <User v-else class="h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span class="max-w-[84px] truncate sm:max-w-[130px]">{{
            activeProfile?.name ?? 'Profile'
          }}</span>
        </template>
        <ChevronDown class="h-3.5 w-3.5 shrink-0 text-zinc-400" />
      </button>

      <!-- Dropdown -->
      <AnimatePresence>
        <motion.div
          v-if="showSwitcher"
          :initial="{ opacity: 0, y: -6, scale: 0.96 }"
          :animate="{ opacity: 1, y: 0, scale: 1 }"
          :exit="{ opacity: 0, y: -6, scale: 0.96 }"
          :transition="{ duration: 0.14 }"
          class="surface-glass absolute left-0 top-11 z-40 w-56 origin-top-left rounded-2xl border border-white/10 bg-zinc-900/95 p-1.5 shadow-2xl backdrop-blur-xl"
        >
          <button
            v-for="p in profiles"
            :key="p.id"
            type="button"
            class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition"
            :class="
              p.id === activeProfileId
                ? 'bg-white/10 text-white'
                : 'text-zinc-300 hover:bg-white/5'
            "
            @click="emit('selectProfile', p.id)"
          >
            <Users
              v-if="p.type === 'shared'"
              class="h-3.5 w-3.5 shrink-0 text-emerald-400"
            />
            <User v-else class="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span class="truncate">{{ p.name }}</span>
          </button>
          <div class="my-1 border-t border-white/10" />
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-amber-300 transition hover:bg-white/5"
            @click="emit('manageProfiles')"
          >
            Manage or join spaces…
          </button>
        </motion.div>
      </AnimatePresence>
    </div>

    <!-- Search + Vibes + Movies | Series | Both Toggle -->
    <div class="flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 bg-zinc-900 text-zinc-200 transition hover:bg-zinc-800"
        title="Search & log titles"
        aria-label="Search and log titles"
        @click="emit('openSearch')"
      >
        <Search class="h-3.5 w-3.5" />
      </button>

      <template v-if="activeTab === 'discover' || activeTab === 'picks'">
        <button
          type="button"
          class="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition"
          :class="
            hasActiveTune
              ? 'border-amber-400/50 bg-amber-400/20 text-amber-300'
              : 'border-white/15 bg-zinc-900 text-zinc-200 hover:bg-zinc-800'
          "
          title="Tune genres & filters"
          aria-label="Tune genres and filters"
          @click="emit('openVibePicker')"
        >
          <SlidersHorizontal class="h-3.5 w-3.5" />
          <span
            v-if="hasActiveTune"
            class="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-400"
          />
        </button>

        <div
          class="flex shrink-0 items-center rounded-full border border-white/10 bg-zinc-900 p-0.5 text-[11px] font-semibold"
        >
          <button
            type="button"
            class="relative flex items-center gap-1 rounded-full px-2 py-1 transition sm:px-2.5"
            :class="mediaFilter === 'both' ? 'text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'"
            @click="emit('update:mediaFilter', 'both')"
          >
            <motion.span
              v-if="mediaFilter === 'both'"
              layout-id="header-media-pill"
              :transition="{ type: 'spring', stiffness: 460, damping: 34 }"
              class="absolute inset-0 rounded-full bg-white shadow"
            />
            <Layers class="relative z-10 hidden h-3 w-3 sm:block" />
            <span class="relative z-10">All</span>
          </button>
          <button
            type="button"
            class="relative flex items-center gap-1 rounded-full px-2 py-1 transition sm:px-2.5"
            :class="mediaFilter === 'movie' ? 'text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'"
            @click="emit('update:mediaFilter', 'movie')"
          >
            <motion.span
              v-if="mediaFilter === 'movie'"
              layout-id="header-media-pill"
              :transition="{ type: 'spring', stiffness: 460, damping: 34 }"
              class="absolute inset-0 rounded-full bg-white shadow"
            />
            <Film class="relative z-10 hidden h-3 w-3 sm:block" />
            <span class="relative z-10">Film</span>
          </button>
          <button
            type="button"
            class="relative flex items-center gap-1 rounded-full px-2 py-1 transition sm:px-2.5"
            :class="mediaFilter === 'tv' ? 'text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'"
            @click="emit('update:mediaFilter', 'tv')"
          >
            <motion.span
              v-if="mediaFilter === 'tv'"
              layout-id="header-media-pill"
              :transition="{ type: 'spring', stiffness: 460, damping: 34 }"
              class="absolute inset-0 rounded-full bg-white shadow"
            />
            <Tv class="relative z-10 hidden h-3 w-3 sm:block" />
            <span class="relative z-10">TV</span>
          </button>
        </div>
      </template>
    </div>
  </header>

  <!-- Active Filter Chips -->
  <div
    v-if="(activeTab === 'discover' || activeTab === 'picks') && activeFilterChips.length > 0"
    class="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-white/[0.05] bg-zinc-950/90 px-3 py-1.5 no-scrollbar sm:px-4"
  >
    <button
      v-for="chip in activeFilterChips"
      :key="chip.key"
      type="button"
      class="inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition hover:brightness-110 active:scale-95"
      :class="
        chip.kind === 'genre'
          ? 'border-amber-400/35 bg-amber-400/15 text-amber-200'
          : 'border-white/15 bg-zinc-900 text-zinc-200'
      "
      @click="emit('removeChip', chip)"
    >
      <span>{{ chip.label }}</span>
      <X class="h-3 w-3 opacity-75" />
    </button>
    <button
      v-if="activeFilterChips.length >= 2"
      type="button"
      class="shrink-0 px-2 py-0.5 text-[11px] font-medium text-zinc-400 transition hover:text-white"
      @click="emit('clearAllFilters')"
    >
      Clear all
    </button>
  </div>

  <!-- Backdrop for closing switcher -->
  <div
    v-if="showSwitcher"
    class="fixed inset-0 z-20"
    @click="emit('closeSwitcher')"
  />
</template>
