<script setup lang="ts">
import { motion } from 'motion-v'
import { Bookmark, Flame, Sparkles, Users } from 'lucide-vue-next'
import type { AppTab, Profile } from '../types'

defineProps<{
  activeTab: AppTab
  activeProfile: Profile | null
  mySwipeCount: number
  isProfileLoading: boolean
  sharedMatchCount: number
  showSwipeProgressBadge: boolean
}>()

const emit = defineEmits<{
  (e: 'update:activeTab', tab: AppTab): void
}>()
</script>

<template>
  <nav
    class="grid grid-cols-4 border-t border-white/[0.06] bg-zinc-950/95 px-2 pt-1.5 backdrop-blur-md pb-safe"
  >
    <button
      type="button"
      class="relative flex flex-col items-center gap-1 py-1.5 text-[11px] font-medium transition-transform active:scale-90"
      :class="
        activeTab === 'discover' ? 'text-amber-400' : 'text-zinc-500 hover:text-zinc-300'
      "
      @click="emit('update:activeTab', 'discover')"
    >
      <motion.span
        v-if="activeTab === 'discover'"
        layout-id="bottom-nav-pill"
        :transition="{ type: 'spring', stiffness: 460, damping: 34 }"
        class="absolute -top-1.5 h-0.5 w-8 rounded-full bg-amber-400"
      />
      <Flame class="h-5 w-5" />
      <span>Discover</span>
    </button>

    <button
      type="button"
      class="relative flex flex-col items-center gap-1 py-1.5 text-[11px] font-medium transition-transform active:scale-90"
      :class="
        activeTab === 'picks' ? 'text-amber-400' : 'text-zinc-500 hover:text-zinc-300'
      "
      @click="emit('update:activeTab', 'picks')"
    >
      <motion.span
        v-if="activeTab === 'picks'"
        layout-id="bottom-nav-pill"
        :transition="{ type: 'spring', stiffness: 460, damping: 34 }"
        class="absolute -top-1.5 h-0.5 w-8 rounded-full bg-amber-400"
      />
      <span class="relative">
        <Sparkles class="h-5 w-5" />
        <motion.span
          v-if="showSwipeProgressBadge && mySwipeCount < 20 && !isProfileLoading"
          :key="mySwipeCount"
          :initial="{ scale: 1.45 }"
          :animate="{ scale: 1 }"
          :transition="{ type: 'spring', stiffness: 520, damping: 20 }"
          class="absolute -right-4 -top-1 rounded-full bg-zinc-800 px-1 py-px text-[8px] font-bold tabular-nums text-amber-300 ring-1 ring-white/10"
        >
          {{ mySwipeCount }}
        </motion.span>
      </span>
      <span>For You</span>
    </button>

    <button
      type="button"
      class="relative flex flex-col items-center gap-1 py-1.5 text-[11px] font-medium transition-transform active:scale-90"
      :class="
        activeTab === 'library' ? 'text-amber-400' : 'text-zinc-500 hover:text-zinc-300'
      "
      @click="emit('update:activeTab', 'library')"
    >
      <motion.span
        v-if="activeTab === 'library'"
        layout-id="bottom-nav-pill"
        :transition="{ type: 'spring', stiffness: 460, damping: 34 }"
        class="absolute -top-1.5 h-0.5 w-8 rounded-full bg-amber-400"
      />
      <span class="relative">
        <Bookmark class="h-5 w-5" />
        <motion.span
          v-if="activeProfile?.type === 'shared' && sharedMatchCount > 0"
          :key="sharedMatchCount"
          :initial="{ scale: 1.45 }"
          :animate="{ scale: 1 }"
          :transition="{ type: 'spring', stiffness: 520, damping: 20 }"
          class="absolute -right-3.5 -top-1 inline-flex min-w-[16px] items-center justify-center rounded-full bg-emerald-500 px-1 py-px text-[8px] font-bold tabular-nums text-zinc-950"
        >
          {{ sharedMatchCount > 99 ? '99+' : sharedMatchCount }}
        </motion.span>
      </span>
      <span>{{ activeProfile?.type === 'shared' ? 'Matches' : 'Watchlist' }}</span>
    </button>

    <button
      type="button"
      class="relative flex flex-col items-center gap-1 py-1.5 text-[11px] font-medium transition-transform active:scale-90"
      :class="
        activeTab === 'profiles' ? 'text-amber-400' : 'text-zinc-500 hover:text-zinc-300'
      "
      @click="emit('update:activeTab', 'profiles')"
    >
      <motion.span
        v-if="activeTab === 'profiles'"
        layout-id="bottom-nav-pill"
        :transition="{ type: 'spring', stiffness: 460, damping: 34 }"
        class="absolute -top-1.5 h-0.5 w-8 rounded-full bg-amber-400"
      />
      <Users class="h-5 w-5" />
      <span>Profiles</span>
    </button>
  </nav>
</template>
