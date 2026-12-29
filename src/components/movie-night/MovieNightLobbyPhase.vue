<script setup lang="ts">
import { Users } from 'lucide-vue-next'
import type { MovieNightSession, Profile, ProfileMember } from '../../types'

defineProps<{
  session: MovieNightSession
  profile: Profile
  members: ProfileMember[]
  memberNameById: Map<string, string>
  onlineUserIds: Set<string>
  deckLength: number
  isHost: boolean
  actionBusy: boolean
}>()

const emit = defineEmits<{
  (e: 'startRound'): void
  (e: 'cancelSession'): void
}>()
</script>

<template>
  <div class="mx-auto flex w-full max-w-md flex-1 flex-col px-4 py-6">
    <div class="rounded-3xl border border-amber-400/25 bg-zinc-900/80 p-5 text-center">
      <div class="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-400/15 text-amber-300">
        <Users class="h-6 w-6" />
      </div>
      <h3 class="text-lg font-bold text-white">Ready to pick tonight's watch</h3>
      <p class="mt-1 text-xs text-zinc-400">
        {{ deckLength }} titles queued
        <span v-if="session.filters?.maxRuntime"> · ≤ {{ session.filters.maxRuntime }}m</span>
        <span v-if="session.filters?.genres?.length"> · {{ session.filters.genres.join(', ') }}</span>
        · {{ session.filters?.pool === 'watch_together' ? 'Watch together' : 'All matches' }}
      </p>

      <div class="mt-5 flex flex-wrap justify-center gap-2">
        <div
          v-for="m in members"
          :key="m.user_id"
          class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium"
          :class="
            onlineUserIds.has(m.user_id)
              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
              : 'border-white/10 bg-white/5 text-zinc-400'
          "
        >
          <span
            class="h-2 w-2 rounded-full"
            :class="onlineUserIds.has(m.user_id) ? 'bg-emerald-400' : 'bg-zinc-600'"
          />
          {{ memberNameById.get(m.user_id) ?? 'Member' }}
        </div>
      </div>

      <p class="mt-4 text-[11px] text-zinc-500">
        Everyone in <strong class="text-zinc-300">{{ profile.name }}</strong> will see a live join banner in Matches. You can also start now and others can catch up.
      </p>
    </div>

    <div class="mt-auto flex flex-col gap-2 pt-6">
      <button
        type="button"
        :disabled="actionBusy"
        class="w-full rounded-2xl bg-gradient-to-r from-amber-300 to-amber-500 py-3.5 text-sm font-bold text-zinc-950 transition hover:from-amber-200 hover:to-amber-400 disabled:opacity-50"
        @click="emit('startRound')"
      >
        {{ actionBusy ? 'Starting…' : 'Start Round' }}
      </button>
      <button
        v-if="isHost"
        type="button"
        :disabled="actionBusy"
        class="w-full rounded-2xl border border-white/10 bg-white/5 py-2.5 text-xs font-semibold text-zinc-300 transition hover:bg-white/10"
        @click="emit('cancelSession')"
      >
        Cancel Session
      </button>
    </div>
  </div>
</template>
