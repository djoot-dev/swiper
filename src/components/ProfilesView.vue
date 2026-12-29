<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { AnimatePresence } from 'motion-v'
import {
  User,
  Users,
  Plus,
  Copy,
  Check,
  KeyRound,
  LogOut,
  Sparkles,
  Loader2,
  Trash2,
  Pencil,
  X,
  Share2,
  RefreshCw,
  Globe,
  ChevronDown,
} from 'lucide-vue-next'
import type { Profile, ProfileMember, SwipeRecord, TasteWeights } from '../types'
import { getTasteSummary } from '../lib/recommender'
import { getRegionName, regionCodeToFlag } from '../lib/region'
import RegionPickerModal from './RegionPickerModal.vue'
import {
  APP_BUILD_TIME,
  APP_FULL_VERSION_TEXT,
  APP_SEMVER,
  APP_VERSION_LABEL,
  formatBuildTime,
} from '../lib/version'
import { applyAppUpdate, applyingUpdate, hasPendingUpdate } from '../lib/pwa'

const props = defineProps<{
  profiles: Profile[]
  activeProfileId: string
  members: ProfileMember[]
  userEmail: string
  displayName: string
  savingDisplayName?: boolean
  displayNameError?: string | null
  displayNameSavedAt?: number
  region?: string | null
  detectedRegion?: string
  savingRegion?: boolean
  regionSavedAt?: number
  currentUserId: string
  activeWeights: TasteWeights | null
  allSwipes: SwipeRecord[]
  swipeCount: number
  loading?: boolean
}>()

const emit = defineEmits<{
  (e: 'select', profileId: string): void
  (e: 'updateDisplayName', name: string): void
  (e: 'updateRegion', region: string | null): void
  (e: 'createShared', name: string): Promise<void>
  (e: 'joinShared', code: string): Promise<void>
  (e: 'renameShared', profileId: string, name: string): Promise<void>
  (e: 'regenerateInvite', profileId: string): Promise<string>
  (e: 'removeMember', profileId: string, userId: string): Promise<void>
  (e: 'leaveShared', profileId: string): Promise<void>
  (e: 'deleteShared', profileId: string): Promise<void>
  (e: 'signOut'): void
}>()

const editingName = ref(false)
const nameInput = ref('')
const nameSavedFlash = ref(false)
const regionSavedFlash = ref(false)
const showRegionPicker = ref(false)

const effectiveRegionCode = computed(
  () => props.region ?? props.detectedRegion ?? 'US'
)
const regionTriggerLabel = computed(() =>
  props.region
    ? getRegionName(props.region)
    : `Auto (${props.detectedRegion || 'US'})`
)
const regionTriggerFlag = computed(() =>
  regionCodeToFlag(effectiveRegionCode.value)
)

watch(
  () => props.displayNameSavedAt,
  (ts) => {
    if (!ts) return
    editingName.value = false
    nameSavedFlash.value = true
    setTimeout(() => {
      nameSavedFlash.value = false
    }, 2000)
  }
)

watch(
  () => props.regionSavedAt,
  (ts) => {
    if (!ts) return
    regionSavedFlash.value = true
    setTimeout(() => {
      regionSavedFlash.value = false
    }, 2000)
  }
)

function handleSelectRegion(code: string | null) {
  showRegionPicker.value = false
  emit('updateRegion', code)
}

function startEditName() {
  nameInput.value = props.displayName || ''
  editingName.value = true
}

function cancelEditName() {
  editingName.value = false
  nameInput.value = props.displayName || ''
}

function submitDisplayName() {
  const cleaned = nameInput.value.trim()
  if (!cleaned) return
  emit('updateDisplayName', cleaned)
}

const newName = ref('')
const inviteInput = ref('')
const creating = ref(false)
const joining = ref(false)
const confirmAction = ref<'leave' | 'delete' | null>(null)
const actionBusy = ref(false)
const feedback = ref<{ type: 'ok' | 'err'; text: string } | null>(null)
const copiedCode = ref<string | null>(null)
const versionCopied = ref(false)
const buildTooltip = computed(
  () => `Built ${formatBuildTime(APP_BUILD_TIME)} · v${APP_SEMVER} (tap to copy)`
)

async function copyVersion() {
  try {
    await navigator.clipboard.writeText(APP_FULL_VERSION_TEXT)
    versionCopied.value = true
    setTimeout(() => {
      versionCopied.value = false
    }, 1800)
  } catch {
    // ignore clipboard failures in restricted contexts
  }
}

const tasteSummary = computed(() => getTasteSummary(props.allSwipes))
const topGenres = computed(() => tasteSummary.value.genres)
const maxGenreScore = computed(() =>
  Math.max(0.5, ...topGenres.value.map((g) => g.score))
)
const topKeywords = computed(() => tasteSummary.value.keywords)
const topPeople = computed(() => tasteSummary.value.people)
const topStudios = computed(() => tasteSummary.value.studios)

const editingSpaceName = ref(false)
const spaceNameInput = ref('')
const spaceBusy = ref(false)
const sharedToast = ref<string | null>(null)
const pendingRemoveMemberId = ref<string | null>(null)

function flashSharedToast(msg: string) {
  sharedToast.value = msg
  setTimeout(() => {
    if (sharedToast.value === msg) sharedToast.value = null
  }, 2200)
}

function startRenameSpace() {
  if (!activeProfile.value) return
  spaceNameInput.value = activeProfile.value.name
  editingSpaceName.value = true
}

async function submitRenameSpace() {
  const cleaned = spaceNameInput.value.trim()
  if (!cleaned || !activeProfile.value) return
  spaceBusy.value = true
  try {
    await emit('renameShared', activeProfile.value.id, cleaned)
    editingSpaceName.value = false
    flashSharedToast('Space renamed')
  } catch (e) {
    feedback.value = {
      type: 'err',
      text: e instanceof Error ? e.message : 'Could not rename space.',
    }
  } finally {
    spaceBusy.value = false
  }
}

async function handleRegenerateCode() {
  if (!activeProfile.value) return
  spaceBusy.value = true
  try {
    await emit('regenerateInvite', activeProfile.value.id)
    flashSharedToast('Invite code regenerated')
  } catch (e) {
    feedback.value = {
      type: 'err',
      text: e instanceof Error ? e.message : 'Could not regenerate invite code.',
    }
  } finally {
    spaceBusy.value = false
  }
}

async function handleRemoveMember(userId: string) {
  if (!activeProfile.value) return
  spaceBusy.value = true
  try {
    await emit('removeMember', activeProfile.value.id, userId)
    pendingRemoveMemberId.value = null
    flashSharedToast('Member removed')
  } catch (e) {
    feedback.value = {
      type: 'err',
      text: e instanceof Error ? e.message : 'Could not remove member.',
    }
  } finally {
    spaceBusy.value = false
  }
}

async function shareInviteLink(profile: Profile) {
  if (!profile.invite_code) return
  const link = `${window.location.origin}/?join=${profile.invite_code}`
  const text = `Join "${profile.name}" on Swiper to find movies & series to watch together:`
  if (typeof navigator !== 'undefined' && navigator.share) {
    try {
      await navigator.share({ title: `Join ${profile.name} on Swiper`, text, url: link })
      return
    } catch {
      // User cancelled or share failed — fall through to copy
    }
  }
  try {
    await navigator.clipboard.writeText(link)
    flashSharedToast('Invite link copied!')
  } catch {
    // ignore
  }
}

const activeProfile = computed(() =>
  props.profiles.find((p) => p.id === props.activeProfileId)
)

const isOwnerOfActive = computed(() => {
  const me = props.members.find((m) => m.user_id === props.currentUserId)
  return me?.role === 'owner'
})

async function handleLeaveOrDelete() {
  if (!activeProfile.value || !confirmAction.value) return
  feedback.value = null
  actionBusy.value = true
  try {
    if (confirmAction.value === 'delete') {
      await emit('deleteShared', activeProfile.value.id)
      feedback.value = { type: 'ok', text: 'Shared space deleted.' }
    } else {
      await emit('leaveShared', activeProfile.value.id)
      feedback.value = { type: 'ok', text: 'Left shared space.' }
    }
    confirmAction.value = null
  } catch (e) {
    feedback.value = {
      type: 'err',
      text: e instanceof Error ? e.message : 'Action failed.',
    }
  } finally {
    actionBusy.value = false
  }
}

async function handleCreate() {
  if (!newName.value.trim()) return
  feedback.value = null
  creating.value = true
  try {
    await emit('createShared', newName.value.trim())
    feedback.value = { type: 'ok', text: `Created "${newName.value.trim()}"!` }
    newName.value = ''
  } catch (e) {
    feedback.value = {
      type: 'err',
      text: e instanceof Error ? e.message : 'Could not create profile.',
    }
  } finally {
    creating.value = false
  }
}

async function handleJoin() {
  if (!inviteInput.value.trim()) return
  feedback.value = null
  joining.value = true
  try {
    await emit('joinShared', inviteInput.value.trim())
    feedback.value = { type: 'ok', text: 'Joined shared profile!' }
    inviteInput.value = ''
  } catch (e) {
    feedback.value = {
      type: 'err',
      text: e instanceof Error ? e.message : 'Invalid invite code.',
    }
  } finally {
    joining.value = false
  }
}

async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code)
    copiedCode.value = code
    setTimeout(() => {
      if (copiedCode.value === code) copiedCode.value = null
    }, 1800)
  } catch {
    // ignore clipboard failures in restricted contexts
  }
}
</script>

<template>
  <div class="mx-auto h-full w-full max-w-md space-y-5 overflow-y-auto px-4 pb-8 pt-3 no-scrollbar">
    <!-- Active Taste Profile -->
    <section
      class="rounded-3xl border border-white/10 bg-zinc-900/80 p-5"
    >
      <div class="flex items-center justify-between">
        <div>
          <p class="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
            {{
              activeProfile?.type === 'shared'
                ? 'Blended Group Taste'
                : 'Active Taste Engine'
            }}
          </p>
          <h3 class="mt-0.5 text-lg font-bold text-white">
            {{ activeProfile?.name ?? 'My Taste' }}
          </h3>
        </div>
        <div
          v-if="!loading"
          class="rounded-full bg-white/5 px-3 py-1 text-xs font-medium text-zinc-300"
        >
          {{ swipeCount }} swipes
        </div>
        <div
          v-else
          class="skeleton-shimmer h-6 w-16 rounded-full"
        />
      </div>

      <div v-if="loading" class="mt-4 space-y-3">
        <div v-for="n in 3" :key="n" class="space-y-1.5">
          <div class="flex items-center justify-between">
            <div class="skeleton-shimmer h-3 w-20 rounded" />
            <div class="skeleton-shimmer h-3 w-8 rounded" />
          </div>
          <div class="skeleton-shimmer h-1.5 w-full rounded-full" />
        </div>
        <div class="flex flex-wrap gap-1.5 pt-1">
          <div class="skeleton-shimmer h-5 w-20 rounded-full" />
          <div class="skeleton-shimmer h-5 w-24 rounded-full" />
          <div class="skeleton-shimmer h-5 w-16 rounded-full" />
        </div>
      </div>

      <template v-else>
      <div v-if="topGenres.length > 0" class="mt-4 space-y-2.5">
        <div
          v-for="g in topGenres"
          :key="g.label"
          class="space-y-1"
        >
          <div class="flex items-center justify-between text-xs">
            <span class="font-medium text-zinc-200">{{ g.label }}</span>
            <span class="tabular-nums text-zinc-500">+{{ g.score.toFixed(2) }}</span>
          </div>
          <div class="h-1.5 overflow-hidden rounded-full bg-zinc-800">
            <div
              class="h-full rounded-full bg-gradient-to-r from-amber-300 to-amber-500 transition-all duration-300"
              :style="{ width: `${Math.min(100, (g.score / maxGenreScore) * 100)}%` }"
            />
          </div>
        </div>
      </div>
      <p
        v-else
        class="mt-3 flex items-center gap-2 text-xs text-zinc-400"
      >
        <Sparkles class="h-3.5 w-3.5 text-amber-400" />
        Swipe a few titles to unlock your top genres &amp; vibes.
      </p>

      <div v-if="topPeople.length > 0" class="mt-4">
        <p class="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
          Favorite Directors, Writers &amp; Cast
        </p>
        <div class="flex flex-wrap gap-1.5">
          <span
            v-for="p in topPeople"
            :key="p.label"
            class="rounded-full border border-amber-400/25 bg-amber-500/10 px-2.5 py-0.5 text-[11px] text-amber-200"
          >
            {{ p.label }}
          </span>
        </div>
      </div>

      <div v-if="topStudios.length > 0" class="mt-4">
        <p class="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
          Favorite Studios &amp; Networks
        </p>
        <div class="flex flex-wrap gap-1.5">
          <span
            v-for="st in topStudios"
            :key="st.label"
            class="rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] text-emerald-200"
          >
            {{ st.label }}
          </span>
        </div>
      </div>

      <div v-if="topKeywords.length > 0" class="mt-4 flex flex-wrap gap-1.5">
        <span
          v-for="k in topKeywords"
          :key="k.label"
          class="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[11px] text-zinc-300"
        >
          #{{ k.label }}
        </span>
      </div>
      </template>
    </section>

    <!-- Profiles list -->
    <section class="space-y-2.5">
      <h3 class="px-1 text-xs font-semibold uppercase tracking-wider text-zinc-500">
        Your Profile &amp; Shared Spaces
      </h3>

      <template v-if="loading && profiles.length === 0">
        <div
          v-for="n in 2"
          :key="n"
          class="flex items-center gap-3 rounded-2xl border border-white/10 bg-zinc-900/60 p-3.5"
        >
          <div class="skeleton-shimmer h-10 w-10 shrink-0 rounded-xl" />
          <div class="min-w-0 flex-1 space-y-1.5">
            <div class="skeleton-shimmer h-3.5 w-32 rounded" />
            <div class="skeleton-shimmer h-2.5 w-44 rounded" />
          </div>
        </div>
      </template>

      <button
        v-for="profile in profiles"
        :key="profile.id"
        type="button"
        class="flex w-full items-center justify-between rounded-2xl border p-3.5 text-left transition"
        :class="
          profile.id === activeProfileId
            ? 'border-amber-400/40 bg-amber-500/10'
            : 'border-white/10 bg-zinc-900/60 hover:bg-zinc-900'
        "
        @click="emit('select', profile.id)"
      >
        <div class="flex items-center gap-3 min-w-0">
          <div
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
            :class="
              profile.type === 'personal'
                ? 'bg-amber-500/20 text-amber-300'
                : 'bg-emerald-500/20 text-emerald-300'
            "
          >
            <User v-if="profile.type === 'personal'" class="h-5 w-5" />
            <Users v-else class="h-5 w-5" />
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <p class="truncate text-sm font-semibold text-white">
                {{ profile.name }}
              </p>
              <span
                class="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                :class="
                  profile.type === 'personal'
                    ? 'bg-amber-500/15 text-amber-300'
                    : 'bg-emerald-500/15 text-emerald-300'
                "
              >
                {{ profile.type === 'personal' ? 'Private' : 'Shared' }}
              </span>
            </div>
            <p
              v-if="profile.type === 'shared' && profile.invite_code"
              class="mt-0.5 font-mono text-[11px] text-zinc-400"
            >
              Invite: {{ profile.invite_code }}
            </p>
            <p v-else class="mt-0.5 text-[11px] text-zinc-400">
              Your single taste profile · powers all spaces
            </p>
          </div>
        </div>

        <div
          v-if="profile.type === 'shared' && profile.invite_code"
          class="flex shrink-0 items-center gap-1.5"
        >
          <button
            type="button"
            class="flex h-8 w-8 items-center justify-center rounded-lg bg-white/5 text-zinc-300 transition hover:bg-white/10"
            title="Share invite link"
            aria-label="Share invite link"
            @click.stop="shareInviteLink(profile)"
          >
            <Share2 class="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            class="flex h-8 w-8 items-center justify-center rounded-lg bg-white/5 text-zinc-300 transition hover:bg-white/10"
            title="Copy invite code"
            aria-label="Copy invite code"
            @click.stop="copyCode(profile.invite_code)"
          >
            <Check
              v-if="copiedCode === profile.invite_code"
              class="h-4 w-4 text-emerald-400"
            />
            <Copy v-else class="h-3.5 w-3.5" />
          </button>
        </div>
      </button>
    </section>

    <!-- Members in active shared profile -->
    <section
      v-if="activeProfile?.type === 'shared' && loading && members.length === 0"
      class="space-y-3 rounded-2xl border border-white/10 bg-zinc-900/60 p-4"
    >
      <div class="skeleton-shimmer h-3 w-36 rounded" />
      <div class="flex flex-wrap gap-2">
        <div class="skeleton-shimmer h-6 w-20 rounded-full" />
        <div class="skeleton-shimmer h-6 w-24 rounded-full" />
      </div>
    </section>
    <section
      v-else-if="activeProfile?.type === 'shared' && members.length > 0"
      class="space-y-3 rounded-2xl border border-white/10 bg-zinc-900/60 p-4"
    >
      <div class="flex items-center justify-between gap-2">
        <p class="text-xs font-semibold uppercase tracking-wider text-zinc-500">
          Members in {{ activeProfile.name }}
        </p>
        <div v-if="isOwnerOfActive && !editingSpaceName" class="flex items-center gap-1">
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-lg bg-white/5 px-2 py-1 text-[10px] font-medium text-zinc-300 transition hover:bg-white/10"
            title="Rename space"
            @click="startRenameSpace"
          >
            <Pencil class="h-3 w-3" />
            Rename
          </button>
          <button
            type="button"
            :disabled="spaceBusy"
            class="inline-flex items-center gap-1 rounded-lg bg-white/5 px-2 py-1 text-[10px] font-medium text-zinc-300 transition hover:bg-white/10 disabled:opacity-50"
            title="Regenerate invite code"
            @click="handleRegenerateCode"
          >
            <RefreshCw class="h-3 w-3" />
            New code
          </button>
        </div>
      </div>

      <form v-if="editingSpaceName" class="flex gap-1.5" @submit.prevent="submitRenameSpace">
        <input
          v-model="spaceNameInput"
          type="text"
          maxlength="40"
          placeholder="Space name"
          class="min-w-0 flex-1 rounded-xl border border-white/10 bg-zinc-950/70 px-3 py-1.5 text-xs text-white outline-none focus:border-amber-400/60"
        />
        <button
          type="submit"
          :disabled="spaceBusy || !spaceNameInput.trim()"
          class="rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-semibold text-zinc-950 disabled:opacity-40"
        >
          Save
        </button>
        <button
          type="button"
          class="rounded-xl bg-white/5 px-2.5 py-1.5 text-xs text-zinc-300"
          @click="editingSpaceName = false"
        >
          Cancel
        </button>
      </form>

      <p v-if="sharedToast" class="text-[11px] font-medium text-emerald-300">
        {{ sharedToast }}
      </p>

      <div class="flex flex-wrap gap-2">
        <span
          v-for="m in members"
          :key="m.user_id"
          class="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-zinc-200"
        >
          <span class="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          {{ m.display_name || 'Member' }}
          <span v-if="m.role === 'owner'" class="text-[10px] text-zinc-400"
            >· host</span
          >
          <template v-else-if="isOwnerOfActive && m.user_id !== currentUserId">
            <button
              v-if="pendingRemoveMemberId === m.user_id"
              type="button"
              :disabled="spaceBusy"
              class="ml-1 rounded bg-rose-500 px-1.5 py-0.5 text-[10px] font-semibold text-white"
              @click="handleRemoveMember(m.user_id)"
            >
              Confirm
            </button>
            <button
              v-else
              type="button"
              class="ml-0.5 text-zinc-400 transition hover:text-rose-300"
              title="Remove member"
              aria-label="Remove member"
              @click="pendingRemoveMemberId = m.user_id"
            >
              <X class="h-3 w-3" />
            </button>
          </template>
        </span>
      </div>

      <div class="border-t border-white/10 pt-3">
        <div
          v-if="confirmAction"
          class="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2"
        >
          <span class="text-xs text-rose-200">
            {{
              confirmAction === 'delete'
                ? 'Delete this space for everyone?'
                : 'Leave this shared space?'
            }}
          </span>
          <div class="flex shrink-0 gap-1.5">
            <button
              type="button"
              class="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-medium text-zinc-200"
              @click="confirmAction = null"
            >
              Cancel
            </button>
            <button
              type="button"
              :disabled="actionBusy"
              class="rounded-lg bg-rose-500 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50"
              @click="handleLeaveOrDelete"
            >
              {{ confirmAction === 'delete' ? 'Delete' : 'Leave' }}
            </button>
          </div>
        </div>

        <button
          v-else-if="isOwnerOfActive"
          type="button"
          class="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-rose-300 transition hover:bg-rose-500/10"
          @click="confirmAction = 'delete'"
        >
          <Trash2 class="h-3.5 w-3.5" />
          Delete shared space
        </button>

        <button
          v-else
          type="button"
          class="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-rose-300 transition hover:bg-rose-500/10"
          @click="confirmAction = 'leave'"
        >
          <LogOut class="h-3.5 w-3.5" />
          Leave shared space
        </button>
      </div>
    </section>

    <!-- Create / Join Shared Profile -->
    <section class="space-y-3 rounded-3xl border border-white/10 bg-zinc-900/70 p-4">
      <h3 class="text-xs font-semibold uppercase tracking-wider text-zinc-400">
        Shared Spaces
      </h3>

      <form class="flex gap-2" @submit.prevent="handleCreate">
        <input
          v-model="newName"
          type="text"
          maxlength="40"
          placeholder="New space (e.g. Movie Night)"
          class="min-w-0 flex-1 rounded-xl border border-white/10 bg-zinc-950/70 px-3 py-2.5 text-sm text-white placeholder-zinc-500 outline-none focus:border-emerald-500/50"
        />
        <button
          type="submit"
          :disabled="creating || !newName.trim()"
          class="flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-40"
        >
          <Loader2 v-if="creating" class="h-4 w-4 animate-spin" />
          <Plus v-else class="h-4 w-4" />
          Create
        </button>
      </form>

      <form class="flex gap-2" @submit.prevent="handleJoin">
        <input
          v-model="inviteInput"
          type="text"
          maxlength="12"
          placeholder="Enter invite code"
          class="min-w-0 flex-1 rounded-xl border border-white/10 bg-zinc-950/70 px-3 py-2.5 font-mono text-sm uppercase text-white placeholder-zinc-500 outline-none focus:border-amber-400/50"
        />
        <button
          type="submit"
          :disabled="joining || !inviteInput.trim()"
          class="flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-40"
        >
          <Loader2 v-if="joining" class="h-4 w-4 animate-spin" />
          <KeyRound v-else class="h-4 w-4" />
          Join
        </button>
      </form>

      <p
        v-if="feedback"
        class="rounded-xl px-3 py-2 text-xs"
        :class="
          feedback.type === 'ok'
            ? 'bg-emerald-500/15 text-emerald-200'
            : 'bg-rose-500/15 text-rose-200'
        "
      >
        {{ feedback.text }}
      </p>
    </section>

    <!-- Account footer -->
    <section
      class="space-y-3 rounded-2xl border border-white/10 bg-zinc-900/50 px-4 py-3"
    >
      <div v-if="!editingName" class="flex items-center justify-between gap-3">
        <div class="min-w-0">
          <div class="flex items-center gap-1.5">
            <p class="truncate text-sm font-semibold text-white">
              {{ displayName || 'Set your name' }}
            </p>
            <button
              type="button"
              class="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-white/10 hover:text-amber-300"
              title="Edit display name"
              aria-label="Edit display name"
              @click="startEditName"
            >
              <Pencil class="h-3 w-3" />
            </button>
            <span
              v-if="nameSavedFlash"
              class="inline-flex items-center gap-0.5 text-[10px] font-medium text-emerald-400"
            >
              <Check class="h-3 w-3" />
              Saved
            </span>
          </div>
          <p class="truncate text-[11px] text-zinc-400">{{ userEmail }}</p>
        </div>
        <button
          type="button"
          class="flex shrink-0 items-center gap-1.5 rounded-xl bg-white/5 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:bg-rose-500/15 hover:text-rose-200"
          @click="emit('signOut')"
        >
          <LogOut class="h-3.5 w-3.5" />
          Sign out
        </button>
      </div>

      <form v-else class="space-y-2" @submit.prevent="submitDisplayName">
        <label
          for="display-name-input"
          class="block text-[10px] font-semibold uppercase tracking-wider text-zinc-500"
        >
          Your name (shown in all spaces)
        </label>
        <div class="flex gap-1.5">
          <input
            id="display-name-input"
            v-model="nameInput"
            type="text"
            maxlength="40"
            placeholder="Your name"
            class="min-w-0 flex-1 rounded-xl border border-white/10 bg-zinc-950/70 px-3 py-2 text-sm text-white placeholder-zinc-500 outline-none focus:border-amber-400/60"
            autofocus
          />
          <button
            type="submit"
            :disabled="savingDisplayName || !nameInput.trim()"
            class="flex shrink-0 items-center justify-center rounded-xl bg-amber-400 px-3 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-40"
            aria-label="Save display name"
          >
            <Loader2 v-if="savingDisplayName" class="h-3.5 w-3.5 animate-spin" />
            <Check v-else class="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            class="flex shrink-0 items-center justify-center rounded-xl bg-white/5 px-2.5 py-2 text-zinc-400 transition hover:bg-white/10 hover:text-white"
            aria-label="Cancel editing name"
            @click="cancelEditName"
          >
            <X class="h-3.5 w-3.5" />
          </button>
        </div>
        <p
          v-if="displayNameError"
          class="text-xs text-rose-300"
        >
          {{ displayNameError }}
        </p>
      </form>

      <div class="flex items-center justify-between gap-3 border-t border-white/10 pt-3">
        <div class="min-w-0">
          <div class="flex items-center gap-1.5">
            <Globe class="h-3.5 w-3.5 shrink-0 text-zinc-400" />
            <span class="truncate text-xs font-semibold text-zinc-200">
              Streaming region
            </span>
            <Loader2
              v-if="savingRegion"
              class="h-3 w-3 shrink-0 animate-spin text-amber-400"
            />
            <span
              v-else-if="regionSavedFlash"
              class="inline-flex shrink-0 items-center gap-0.5 text-[10px] font-medium text-emerald-400"
            >
              <Check class="h-3 w-3" />
              Saved
            </span>
          </div>
          <p class="mt-0.5 truncate pl-5 text-[11px] text-zinc-400">
            Where to Watch &amp; streaming filters
          </p>
        </div>

        <button
          type="button"
          :disabled="savingRegion"
          class="inline-flex max-w-[175px] shrink-0 items-center gap-1.5 rounded-xl border border-white/10 bg-zinc-950/80 px-2.5 py-1.5 text-xs font-medium text-white transition hover:border-white/20 hover:bg-zinc-900 active:scale-95 disabled:opacity-60"
          aria-label="Choose streaming region"
          @click="showRegionPicker = true"
        >
          <span v-if="regionTriggerFlag" class="shrink-0 text-sm leading-none">{{
            regionTriggerFlag
          }}</span>
          <span class="truncate">{{ regionTriggerLabel }}</span>
          <ChevronDown class="h-3.5 w-3.5 shrink-0 text-zinc-400" />
        </button>
      </div>
    </section>

    <Teleport to="body">
      <AnimatePresence>
        <RegionPickerModal
          v-if="showRegionPicker"
          :selected-region="region ?? null"
          :detected-region="detectedRegion || 'US'"
          @close="showRegionPicker = false"
          @select="handleSelectRegion"
        />
      </AnimatePresence>
    </Teleport>

    <!-- Version & Build Footer -->
    <div class="flex flex-col items-center gap-2 pt-1 pb-2 text-center">
      <button
        type="button"
        class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-[11px] text-zinc-500 transition hover:bg-white/5 hover:text-zinc-300"
        :title="buildTooltip"
        aria-label="Copy app version"
        @click="copyVersion"
      >
        <Check v-if="versionCopied" class="h-3 w-3 text-emerald-400" />
        <span :class="versionCopied ? 'text-emerald-300' : ''">
          {{ versionCopied ? 'Copied' : `Swiper ${APP_VERSION_LABEL}` }}
        </span>
      </button>

      <button
        v-if="hasPendingUpdate"
        type="button"
        :disabled="applyingUpdate"
        class="inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-500/15 px-3 py-1 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-60"
        @click="applyAppUpdate"
      >
        <RefreshCw class="h-3 w-3" :class="applyingUpdate ? 'animate-spin' : ''" />
        {{ applyingUpdate ? 'Updating…' : 'Update ready' }}
      </button>
    </div>
  </div>
</template>
