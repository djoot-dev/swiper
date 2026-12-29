<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, toRef, watch } from 'vue'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { Clapperboard, X } from 'lucide-vue-next'
import type {
  MediaItem,
  MovieNightFilters,
  MovieNightSession,
  MovieNightVote,
  MovieNightVoteValue,
  Profile,
  ProfileMember,
  ScoredMediaItem,
  SwipeAction,
} from '../types'
import { supabase } from '../lib/supabase'
import {
  buildRunoffDeck,
  getAvailableMovieNightGenres,
  getTopTieCandidates,
  getUnanimousMatches,
  mediaKey,
  rankMovieNightResults,
  type RankedMovieNightItem,
  type RunoffEntry,
} from '../lib/movieNight'
import { useMovieNightQuickSpin } from '../composables/useMovieNightQuickSpin'
import { useMovieNightTieBreak } from '../composables/useMovieNightTieBreak'
import MediaDetailModal from './MediaDetailModal.vue'
import MovieNightSetupPhase from './movie-night/MovieNightSetupPhase.vue'
import MovieNightSpinPhase from './movie-night/MovieNightSpinPhase.vue'
import MovieNightLobbyPhase from './movie-night/MovieNightLobbyPhase.vue'
import MovieNightRunoffPhase from './movie-night/MovieNightRunoffPhase.vue'
import MovieNightResultsPhase from './movie-night/MovieNightResultsPhase.vue'

const props = defineProps<{
  profile: Profile
  members: ProfileMember[]
  currentUserId: string
  matchEntries: RunoffEntry[]
  myActions?: Map<string, SwipeAction>
  initialSession?: MovieNightSession | null
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'sessionChanged', session: MovieNightSession | null): void
  (e: 'updateSwipe', item: MediaItem, action: SwipeAction): void
  (e: 'removeSwipe', item: MediaItem): void
}>()

// Setup state
const setupMode = ref<'runoff' | 'spin'>('runoff')
const setupFilters = ref<MovieNightFilters>({
  pool: 'watch_together',
  mediaType: 'both',
  maxRuntime: null,
  deckSize: 15,
  genres: [],
})

function applySessionFilters(filters?: Partial<MovieNightFilters> | null) {
  if (!filters) return
  setupFilters.value = {
    ...setupFilters.value,
    ...filters,
    genres: Array.isArray(filters.genres) ? [...filters.genres] : [],
  }
}

const creating = ref(false)
const actionBusy = ref(false)
const errorMsg = ref('')

// Active session state
const session = ref<MovieNightSession | null>(props.initialSession ?? null)
const votes = ref<MovieNightVote[]>([])
const onlineUserIds = ref<Set<string>>(new Set([props.currentUserId]))
const viewingResults = ref(props.initialSession?.status === 'finished')
const selectedDetail = ref<MediaItem | null>(null)
const serverClockOffsetMs = ref<number | null>(null)

let channel: RealtimeChannel | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null

const isHost = computed(() => session.value?.created_by === props.currentUserId)
const isPersonal = computed(() => props.profile.type === 'personal')

const selectedDetailAction = computed<SwipeAction | null>(() => {
  if (!selectedDetail.value || !props.myActions) return null
  return props.myActions.get(mediaKey(selectedDetail.value)) ?? null
})

function onDetailAction(item: MediaItem, action: SwipeAction) {
  emit('updateSwipe', item, action)
  selectedDetail.value = null
}

function onDetailRemove(item: MediaItem) {
  emit('removeSwipe', item)
  selectedDetail.value = null
}

const memberNameById = computed(() => {
  const map = new Map<string, string>()
  for (const m of props.members) {
    map.set(
      m.user_id,
      m.user_id === props.currentUserId ? 'You' : m.display_name?.trim() || 'Member'
    )
  }
  return map
})

const availableGenres = computed(() =>
  getAvailableMovieNightGenres(props.matchEntries, setupFilters.value)
)

const selectedGenres = computed(() => setupFilters.value.genres ?? [])

function toggleGenre(name: string) {
  const current = setupFilters.value.genres ?? []
  const exists = current.some((g) => g.toLowerCase() === name.toLowerCase())
  setupFilters.value.genres = exists
    ? current.filter((g) => g.toLowerCase() !== name.toLowerCase())
    : [...current, name]
}

function clearGenres() {
  if ((setupFilters.value.genres ?? []).length > 0) {
    setupFilters.value.genres = []
  }
}

watch(availableGenres, (options) => {
  const current = setupFilters.value.genres ?? []
  if (current.length === 0) return
  const validLower = new Set(options.map((o) => o.name.toLowerCase()))
  const next = current.filter((g) => validLower.has(g.toLowerCase()))
  if (next.length !== current.length) {
    setupFilters.value.genres = next
  }
})

const setupPreviewCount = computed(
  () => buildRunoffDeck(props.matchEntries, { ...setupFilters.value, deckSize: null }, () => 0.5).length
)

const setupEffectiveCount = computed(() => {
  const max = setupFilters.value.deckSize
  if (!max || max <= 0) return setupPreviewCount.value
  return Math.min(setupPreviewCount.value, max)
})

const myVotesByKey = computed(() => {
  const map = new Map<string, MovieNightVoteValue>()
  for (const v of votes.value) {
    if (v.user_id === props.currentUserId) {
      map.set(`${v.media_type}:${v.tmdb_id}`, v.vote)
    }
  }
  return map
})

const deck = computed<MediaItem[]>(() => session.value?.deck ?? [])

const nextUnvotedIndex = computed(() => {
  return deck.value.findIndex((item) => !myVotesByKey.value.has(mediaKey(item)))
})

const myVotedCount = computed(() => {
  let count = 0
  for (const item of deck.value) {
    if (myVotesByKey.value.has(mediaKey(item))) count += 1
  }
  return count
})

const currentCard = computed<MediaItem | null>(() => {
  if (nextUnvotedIndex.value === -1) return null
  return deck.value[nextUnvotedIndex.value] ?? null
})

const visibleRunoffCards = computed<ScoredMediaItem[]>(() => {
  const remaining = deck.value.filter((item) => !myVotesByKey.value.has(mediaKey(item)))
  return remaining.slice(0, 3).map((item) => ({
    ...item,
    score: 0,
    reason: isPersonal.value ? 'From your list' : 'Mutual match',
  }))
})

function onRunoffSwipe(item: ScoredMediaItem, action: SwipeAction) {
  const vote: MovieNightVoteValue =
    action === 'like' || action === 'watchlist'
      ? 'yes'
      : action === 'skip'
        ? 'maybe'
        : 'no'
  void castVote(vote, item)
}

const participantIds = computed<string[]>(() => {
  const ids = new Set<string>()
  for (const uid of onlineUserIds.value) ids.add(uid)
  for (const v of votes.value) ids.add(v.user_id)
  if (props.members.length > 0 && ids.size < 2) {
    for (const m of props.members) ids.add(m.user_id)
  }
  return [...ids]
})

const progressByUser = computed(() => {
  const counts = new Map<string, number>()
  const deckKeys = new Set(deck.value.map((d) => mediaKey(d)))
  for (const v of votes.value) {
    if (!deckKeys.has(`${v.media_type}:${v.tmdb_id}`)) continue
    counts.set(v.user_id, (counts.get(v.user_id) ?? 0) + 1)
  }
  return participantIds.value.map((uid) => ({
    userId: uid,
    name: memberNameById.value.get(uid) ?? 'Member',
    count: counts.get(uid) ?? 0,
    online: onlineUserIds.value.has(uid),
  }))
})

const unanimousMatches = computed(() => {
  if (!session.value) return []
  return getUnanimousMatches(deck.value, votes.value, participantIds.value.length)
})

const rankedResults = computed<RankedMovieNightItem[]>(() => {
  if (!session.value) return []
  return rankMovieNightResults(deck.value, votes.value, participantIds.value.length)
})

const topTies = computed(() => getTopTieCandidates(rankedResults.value))
const topTieKeys = computed(() => new Set(topTies.value.map((t) => t.key)))

const deckByKey = computed(() => {
  const map = new Map<string, MediaItem>()
  for (const item of deck.value) {
    map.set(mediaKey(item), item)
  }
  return map
})

const canUndoLastVote = computed(() => myVotedCount.value > 0 && session.value?.status === 'active')

function broadcastEvent(event: string, payload: Record<string, unknown>) {
  if (!channel) return
  return channel.send({
    type: 'broadcast',
    event,
    payload: {
      ...payload,
      _sender: props.currentUserId,
    },
  })
}

async function scrollToResult(key: string) {
  await nextTick()
  const el = document.querySelector(`[data-result-key="${key}"]`)
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

const tieBreak = useMovieNightTieBreak({
  session,
  viewingResults,
  isPersonal,
  topTies,
  deckByKey,
  memberNameById,
  errorMsg,
  serverClockOffsetMs,
  hasChannel: () => Boolean(channel),
  broadcastEvent,
  refreshSessionAndVotes: (sessionId) => refreshSessionAndVotes(sessionId),
  scrollToResult,
})

const showSpinResultRef = ref(props.initialSession?.mode === 'spin')

const phase = computed<'setup' | 'spin' | 'lobby' | 'runoff' | 'results'>(() => {
  if (!session.value) {
    return showSpinResultRef.value ? 'spin' : 'setup'
  }
  if (session.value.mode === 'spin') return 'spin'
  if (session.value.status === 'lobby') return 'lobby'
  if (session.value.status === 'finished' || viewingResults.value) return 'results'
  return 'runoff'
})

const quickSpin = useMovieNightQuickSpin({
  profile: toRef(props, 'profile'),
  currentUserId: toRef(props, 'currentUserId'),
  isPersonal,
  memberNameById,
  setupMode,
  setupFilters,
  matchEntries: toRef(props, 'matchEntries'),
  session,
  phase,
  errorMsg,
  initialIsSpin: props.initialSession?.mode === 'spin',
  serverClockOffsetMs,
  applySessionFilters,
  onSessionChanged: (s) => emit('sessionChanged', s),
})

watch(quickSpin.showSpinResult, (v) => {
  showSpinResultRef.value = v
})

const allFinishedSwiping = computed(() => {
  if (deck.value.length === 0) return false
  return (
    progressByUser.value.length > 0 &&
    progressByUser.value.every((p) => p.count >= deck.value.length)
  )
})

watch(allFinishedSwiping, (done) => {
  if (done && session.value?.status === 'active') {
    viewingResults.value = true
  }
})

watch(viewingResults, (show) => {
  if (show && session.value) {
    void refreshSessionAndVotes(session.value.id)
  }
})

watch(
  () => props.initialSession,
  (next) => {
    if (next && next.id !== session.value?.id) {
      cleanupChannel()
      tieBreak.resetTieBreakState()
      session.value = next
      if (next.mode === 'spin') {
        setupMode.value = 'spin'
        applySessionFilters(next.filters)
        quickSpin.showSpinResult.value = true
        viewingResults.value = false
        quickSpin.syncQuickSpinFromSession(next, 'init')
      } else {
        quickSpin.showSpinResult.value = false
        viewingResults.value = next.status === 'finished'
        void loadVotesAndSubscribe(next.id)
      }
    }
  }
)

function upsertVoteLocal(incoming: MovieNightVote) {
  const idx = votes.value.findIndex(
    (v) =>
      v.user_id === incoming.user_id &&
      v.media_type === incoming.media_type &&
      v.tmdb_id === incoming.tmdb_id
  )
  if (idx >= 0) {
    const copy = [...votes.value]
    copy[idx] = incoming
    votes.value = copy
  } else {
    votes.value = [...votes.value, incoming]
  }
}

function deleteVoteLocal(target: Partial<MovieNightVote>) {
  votes.value = votes.value.filter(
    (v) =>
      !(
        v.user_id === target.user_id &&
        v.media_type === target.media_type &&
        v.tmdb_id === target.tmdb_id
      )
  )
}

function stripSender(payload: Record<string, unknown>): {
  isSelf: boolean
  data: Record<string, unknown>
} {
  const { _sender, ...data } = payload
  return {
    isSelf: _sender === props.currentUserId,
    data,
  }
}

function applySessionUpdate(
  updated: MovieNightSession,
  source: 'session' | 'postgres' | 'poll' | 'init' = 'session'
) {
  session.value = updated
  emit('sessionChanged', updated.status === 'cancelled' ? null : updated)
  if (updated.status === 'finished') {
    tieBreak.cancelTieBreakAnimation()
    tieBreak.spinningWinner.value = false
    tieBreak.startingTieBreak.value = false
    viewingResults.value = true
    if (session.value) {
      void refreshSessionAndVotes(updated.id)
    }
    return
  }
  if (updated.status === 'cancelled') {
    tieBreak.resetTieBreakState()
    emit('close')
    return
  }
  tieBreak.syncTieBreakFromSession(updated.tiebreak, source)
}

async function refreshSessionAndVotes(sessionId: string, isInitial = false) {
  const [sessionRes, votesRes] = await Promise.all([
    supabase.from('movie_night_sessions').select('*').eq('id', sessionId).maybeSingle(),
    supabase.from('movie_night_votes').select('*').eq('session_id', sessionId),
  ])

  if (votesRes.data) {
    votes.value = votesRes.data as MovieNightVote[]
  }
  if (sessionRes.data && session.value?.id === sessionId) {
    const latest = sessionRes.data as MovieNightSession
    const changed =
      latest.status !== session.value.status ||
      latest.updated_at !== session.value.updated_at ||
      Boolean(latest.winner) !== Boolean(session.value.winner) ||
      (latest.tiebreak?.id ?? null) !== (session.value.tiebreak?.id ?? null)
    const source = isInitial ? 'init' : 'poll'
    if (changed) {
      applySessionUpdate(latest, source)
    } else {
      tieBreak.syncTieBreakFromSession(latest.tiebreak, source)
    }
  }
}

function startPolling(sessionId: string) {
  if (pollTimer) clearInterval(pollTimer)
  if (isPersonal.value) return
  pollTimer = setInterval(() => {
    if (!session.value || session.value.id !== sessionId) return
    if (session.value.status === 'finished' || session.value.status === 'cancelled') return
    void refreshSessionAndVotes(sessionId)
  }, 2500)
}

function startNewMovieNight(mode?: 'runoff' | 'spin') {
  cleanupChannel()
  tieBreak.resetTieBreakState()
  quickSpin.resetQuickSpinState()
  session.value = null
  votes.value = []
  viewingResults.value = false
  if (mode) setupMode.value = mode
}

function closeQuickSpin() {
  startNewMovieNight('spin')
}

function cleanupChannel() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  tieBreak.cancelTieBreakAnimation()
  quickSpin.cancelQuickSpin()
  if (channel) {
    supabase.removeChannel(channel)
    channel = null
  }
}

function handleVisibilityChange() {
  if (document.visibilityState !== 'visible') return
  if (session.value && session.value.mode !== 'spin') {
    void refreshSessionAndVotes(session.value.id)
  } else if (!isPersonal.value) {
    void quickSpin.refreshLatestQuickSpin(true)
  }
}

onMounted(() => {
  document.addEventListener('visibilitychange', handleVisibilityChange)
  if (!isPersonal.value) {
    quickSpin.setupSpaceChannel()
  }
})

async function loadVotesAndSubscribe(sessionId: string) {
  cleanupChannel()
  await refreshSessionAndVotes(sessionId, true)
  startPolling(sessionId)

  channel = supabase
    .channel(`movie-night:${sessionId}`, {
      config: {
        presence: { key: props.currentUserId },
        broadcast: { self: true },
      },
    })
    .on('presence', { event: 'sync' }, () => {
      if (!channel) return
      const state = channel.presenceState()
      const ids = new Set<string>(Object.keys(state))
      ids.add(props.currentUserId)
      onlineUserIds.value = ids
    })
    .on('broadcast', { event: 'vote_upsert' }, ({ payload }) => {
      if (!payload || typeof payload !== 'object') return
      const { isSelf, data } = stripSender(payload as Record<string, unknown>)
      if (isSelf) return
      upsertVoteLocal(data as unknown as MovieNightVote)
    })
    .on('broadcast', { event: 'vote_delete' }, ({ payload }) => {
      if (!payload || typeof payload !== 'object') return
      const { isSelf, data } = stripSender(payload as Record<string, unknown>)
      if (isSelf) return
      deleteVoteLocal(data as Partial<MovieNightVote>)
    })
    .on('broadcast', { event: 'session_update' }, ({ payload }) => {
      if (!payload || typeof payload !== 'object') return
      const { isSelf, data } = stripSender(payload as Record<string, unknown>)
      if (isSelf) return
      applySessionUpdate(data as unknown as MovieNightSession, 'session')
    })
    .on('broadcast', { event: 'tiebreak_start' }, ({ payload }) => {
      if (!payload || typeof payload !== 'object') return
      tieBreak.handleTieBreakBroadcast((payload as { tiebreak?: unknown }).tiebreak)
    })
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'movie_night_sessions',
        filter: `id=eq.${sessionId}`,
      },
      (payload) => {
        if (payload.new && typeof payload.new === 'object') {
          applySessionUpdate(payload.new as MovieNightSession, 'postgres')
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'movie_night_votes',
        filter: `session_id=eq.${sessionId}`,
      },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          deleteVoteLocal(payload.old as Partial<MovieNightVote>)
          return
        }
        upsertVoteLocal(payload.new as MovieNightVote)
      }
    )
    .subscribe(async (status) => {
      if (status === 'SUBSCRIBED' && channel) {
        await channel.track({ user_id: props.currentUserId, online_at: new Date().toISOString() })
        await refreshSessionAndVotes(sessionId)
      }
    })
}

if (session.value) {
  if (session.value.mode === 'spin') {
    setupMode.value = 'spin'
    applySessionFilters(session.value.filters)
    quickSpin.showSpinResult.value = true
    quickSpin.syncQuickSpinFromSession(session.value, 'init')
  } else {
    void loadVotesAndSubscribe(session.value.id)
  }
}

onUnmounted(() => {
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  cleanupChannel()
  quickSpin.cleanupSpaceChannel()
})

async function createSession() {
  if (creating.value) return
  const builtDeck = buildRunoffDeck(props.matchEntries, setupFilters.value)
  if (builtDeck.length < 2) {
    errorMsg.value = 'Need at least 2 matches for a runoff.'
    return
  }

  creating.value = true
  errorMsg.value = ''
  const initialStatus = isPersonal.value ? 'active' : 'lobby'
  const { data, error } = await supabase
    .from('movie_night_sessions')
    .insert({
      profile_id: props.profile.id,
      created_by: props.currentUserId,
      mode: 'runoff',
      status: initialStatus,
      filters: setupFilters.value,
      deck: builtDeck,
    })
    .select('*')
    .single()

  creating.value = false
  if (error || !data) {
    errorMsg.value = error?.message || 'Could not start Movie Night session.'
    return
  }

  const created = data as MovieNightSession
  tieBreak.resetTieBreakState()
  session.value = created
  viewingResults.value = false
  emit('sessionChanged', created)
  await loadVotesAndSubscribe(created.id)
}

async function startRound() {
  if (!session.value || actionBusy.value) return
  actionBusy.value = true
  errorMsg.value = ''
  const { data, error } = await supabase
    .from('movie_night_sessions')
    .update({ status: 'active', updated_at: new Date().toISOString() })
    .eq('id', session.value.id)
    .select('*')
    .single()
  actionBusy.value = false
  if (error || !data) {
    errorMsg.value = error?.message || 'Could not start round.'
    return
  }
  const updated = data as MovieNightSession
  session.value = updated
  emit('sessionChanged', updated)
  broadcastEvent('session_update', updated as unknown as Record<string, unknown>)
}

async function cancelSession() {
  if (!session.value || actionBusy.value) return
  actionBusy.value = true
  const { data } = await supabase
    .from('movie_night_sessions')
    .update({ status: 'cancelled', updated_at: new Date().toISOString() })
    .eq('id', session.value.id)
    .select('*')
    .maybeSingle()
  actionBusy.value = false
  if (data) {
    broadcastEvent('session_update', data as unknown as Record<string, unknown>)
  }
  emit('sessionChanged', null)
  emit('close')
}

async function castVote(vote: MovieNightVoteValue, targetItem?: MediaItem) {
  const item = targetItem ?? currentCard.value
  if (!session.value || !item) return
  const optimistic: MovieNightVote = {
    session_id: session.value.id,
    user_id: props.currentUserId,
    media_type: item.media_type,
    tmdb_id: item.tmdb_id,
    vote,
    created_at: new Date().toISOString(),
  }

  upsertVoteLocal(optimistic)
  broadcastEvent('vote_upsert', optimistic as unknown as Record<string, unknown>)

  const { error } = await supabase.from('movie_night_votes').upsert(
    {
      session_id: session.value.id,
      user_id: props.currentUserId,
      media_type: item.media_type,
      tmdb_id: item.tmdb_id,
      vote,
    },
    { onConflict: 'session_id,user_id,media_type,tmdb_id' }
  )
  if (error) {
    errorMsg.value = error.message
  }
}

async function undoLastVote() {
  if (!session.value || !canUndoLastVote.value) return
  let lastItem: MediaItem | null = null
  for (let i = deck.value.length - 1; i >= 0; i--) {
    const candidate = deck.value[i]
    if (myVotesByKey.value.has(mediaKey(candidate))) {
      lastItem = candidate
      break
    }
  }
  if (!lastItem) return

  const payload = {
    session_id: session.value.id,
    user_id: props.currentUserId,
    media_type: lastItem.media_type,
    tmdb_id: lastItem.tmdb_id,
  }
  deleteVoteLocal(payload)
  broadcastEvent('vote_delete', payload)

  await supabase
    .from('movie_night_votes')
    .delete()
    .eq('session_id', session.value.id)
    .eq('user_id', props.currentUserId)
    .eq('media_type', lastItem.media_type)
    .eq('tmdb_id', lastItem.tmdb_id)
}

async function lockWinner(item: MediaItem) {
  if (!session.value || actionBusy.value) return
  actionBusy.value = true
  errorMsg.value = ''
  const { data, error } = await supabase
    .from('movie_night_sessions')
    .update({
      status: 'finished',
      winner: item,
      updated_at: new Date().toISOString(),
    })
    .eq('id', session.value.id)
    .select('*')
    .single()
  actionBusy.value = false
  if (error || !data) {
    errorMsg.value = error?.message || 'Could not lock in winner.'
    return
  }
  const updated = data as MovieNightSession
  session.value = updated
  viewingResults.value = true
  emit('sessionChanged', updated)
  broadcastEvent('session_update', updated as unknown as Record<string, unknown>)
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex flex-col bg-zinc-950/95 backdrop-blur-xl pt-safe pb-safe">
    <!-- Top Header -->
    <div class="mx-auto flex w-full max-w-md items-center justify-between px-4 py-3 border-b border-white/10">
      <div class="flex min-w-0 items-center gap-2">
        <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300">
          <Clapperboard class="h-4 w-4" />
        </div>
        <div class="min-w-0">
          <h2 class="truncate text-sm font-bold text-white">Movie Night</h2>
          <p class="truncate text-[10px] text-zinc-400">
            {{ profile.name }} ·
            {{ phase === 'spin' || (phase === 'setup' && setupMode === 'spin') ? 'Quick spin' : 'Isolated runoff' }}
          </p>
        </div>
      </div>

      <button
        type="button"
        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-zinc-300 transition hover:bg-white/10 hover:text-white"
        aria-label="Close Movie Night"
        @click="emit('close')"
      >
        <X class="h-4 w-4" />
      </button>
    </div>

    <p v-if="errorMsg" class="mx-auto mt-2 w-full max-w-md px-4 text-xs text-rose-300">
      {{ errorMsg }}
    </p>

    <MovieNightSetupPhase
      v-if="phase === 'setup'"
      v-model:setup-mode="setupMode"
      :setup-filters="setupFilters"
      :is-personal="isPersonal"
      :members="members"
      :member-name-by-id="memberNameById"
      :space-online-user-ids="quickSpin.spaceOnlineUserIds.value"
      :available-genres="availableGenres"
      :selected-genres="selectedGenres"
      :setup-preview-count="setupPreviewCount"
      :setup-effective-count="setupEffectiveCount"
      :creating="creating"
      :starting-quick-spin="quickSpin.startingQuickSpin.value"
      :quick-spinning="quickSpin.quickSpinning.value"
      @clear-error="errorMsg = ''"
      @toggle-genre="toggleGenre"
      @clear-genres="clearGenres"
      @create-session="createSession"
      @run-quick-spin="quickSpin.runQuickSpin"
    />

    <MovieNightSpinPhase
      v-else-if="phase === 'spin'"
      :spin-winner="quickSpin.spinWinner.value"
      :spin-reel="quickSpin.spinReel.value"
      :spin-active-index="quickSpin.spinActiveIndex.value"
      :spin-tick-pulse="quickSpin.spinTickPulse.value"
      :spin-burst-key="quickSpin.spinBurstKey.value"
      :spin-pool-size="quickSpin.spinPoolSize.value"
      :starting-quick-spin="quickSpin.startingQuickSpin.value"
      :quick-spinning="quickSpin.quickSpinning.value"
      :spin-settled="quickSpin.spinSettled.value"
      :spin-sparks="quickSpin.spinSparks.value"
      :spin-display-item="quickSpin.spinDisplayItem.value"
      :reel-track-transform="quickSpin.reelTrackTransform.value"
      :quick-spin-trigger-name="quickSpin.quickSpinTriggerName.value"
      :is-personal="isPersonal"
      :members="members"
      :member-name-by-id="memberNameById"
      :space-online-user-ids="quickSpin.spaceOnlineUserIds.value"
      @select-detail="(item) => (selectedDetail = item)"
      @back="closeQuickSpin"
      @spin-again="quickSpin.runQuickSpin"
    />

    <MovieNightLobbyPhase
      v-else-if="phase === 'lobby' && session"
      :session="session"
      :profile="profile"
      :members="members"
      :member-name-by-id="memberNameById"
      :online-user-ids="onlineUserIds"
      :deck-length="deck.length"
      :is-host="isHost"
      :action-busy="actionBusy"
      @start-round="startRound"
      @cancel-session="cancelSession"
    />

    <MovieNightRunoffPhase
      v-else-if="phase === 'runoff' && session"
      :progress-by-user="progressByUser"
      :deck-length="deck.length"
      :is-personal="isPersonal"
      :unanimous-match-count="unanimousMatches.length"
      :visible-runoff-cards="visibleRunoffCards"
      :current-card="currentCard"
      :can-undo-last-vote="canUndoLastVote"
      @view-results="viewingResults = true"
      @runoff-swipe="onRunoffSwipe"
      @cast-vote="castVote"
      @undo-last-vote="undoLastVote"
    />

    <MovieNightResultsPhase
      v-else-if="phase === 'results' && session"
      :session="session"
      :current-card="currentCard"
      :ranked-results="rankedResults"
      :top-ties="topTies"
      :top-tie-keys="topTieKeys"
      :participant-ids="participantIds"
      :member-name-by-id="memberNameById"
      :action-busy="actionBusy"
      :starting-tie-break="tieBreak.startingTieBreak.value"
      :spinning-winner="tieBreak.spinningWinner.value"
      :tie-break-done="tieBreak.tieBreakDone.value"
      :is-tie-break-relevant="tieBreak.isTieBreakRelevant.value"
      :active-tie-break="tieBreak.activeTieBreak.value"
      :active-tie-break-media="tieBreak.activeTieBreakMedia.value"
      :tie-break-trigger-name="tieBreak.tieBreakTriggerName.value"
      :tie-break-progress="tieBreak.tieBreakProgress.value"
      :tie-break-burst-key="tieBreak.tieBreakBurstKey.value"
      :highlighted-key="tieBreak.highlightedKey.value"
      @select-detail="(item) => (selectedDetail = item)"
      @start-new="startNewMovieNight('runoff')"
      @keep-swiping="viewingResults = false"
      @spin-tie-breaker="tieBreak.spinTieBreaker"
      @lock-winner="lockWinner"
    />

    <!-- Detail Modal -->
    <MediaDetailModal
      v-if="selectedDetail"
      :item="selectedDetail"
      :current-action="selectedDetailAction"
      :show-remove="true"
      @close="selectedDetail = null"
      @action="onDetailAction"
      @remove="onDetailRemove"
    />
  </div>
</template>
