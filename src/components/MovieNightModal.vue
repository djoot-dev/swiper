<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { AnimatePresence, motion } from 'motion-v'
import {
  Check,
  ChevronDown,
  Clapperboard,
  Minus,
  RotateCcw,
  Shuffle,
  Sparkles,
  Trophy,
  Users,
  X,
} from 'lucide-vue-next'
import type {
  MediaFilter,
  MediaItem,
  MovieNightFilters,
  MovieNightSession,
  MovieNightSpin,
  MovieNightTieBreak,
  MovieNightVote,
  MovieNightVoteValue,
  Profile,
  ProfileMember,
  ScoredMediaItem,
  SwipeAction,
} from '../types'
import { supabase } from '../lib/supabase'
import { posterUrl } from '../lib/tmdb'
import {
  REEL_CARD_GAP,
  REEL_CARD_WIDTH,
  REEL_STEP,
  areSameTieCandidates,
  buildQuickSpinPlan,
  buildRunoffDeck,
  buildTieBreakPlan,
  getAvailableMovieNightGenres,
  getQuickSpinFrame,
  getTieBreakFrame,
  getTopTieCandidates,
  getUnanimousMatches,
  mediaKey,
  rankMovieNightResults,
  resolveSpinReel,
  type RankedMovieNightItem,
  type RunoffEntry,
} from '../lib/movieNight'
import MediaDetailModal from './MediaDetailModal.vue'
import SwipeCard from './SwipeCard.vue'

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

// Quick Spin state
const spinWinner = ref<MediaItem | null>(null)
const spinReel = ref<MediaItem[]>([])
const spinActiveIndex = ref(0)
const spinOffsetX = ref(0)
const spinTickPulse = ref(false)
const spinBurstKey = ref(0)
const spinPoolSize = ref(0)
const startingQuickSpin = ref(false)
const quickSpinning = ref(false)
const showSpinResult = ref(props.initialSession?.mode === 'spin')
const spinSettled = ref(false)
const activeQuickSpinId = ref<string | null>(null)
const activeQuickSpin = ref<MovieNightSpin | null>(null)
const spaceOnlineUserIds = ref<Set<string>>(new Set([props.currentUserId]))

interface SparkParticle {
  id: number
  dx: string
  dy: string
  rot: string
  delay: string
  color: string
  size: string
  round: boolean
}

const spinSparks = computed<SparkParticle[]>(() => {
  // Deterministic burst keyed on spinBurstKey so every spin feels fresh
  const palette = ['#fcd34d', '#fbbf24', '#f59e0b', '#fef3c7', '#fb7185', '#ffffff']
  const seedBase = spinBurstKey.value * 97 + 13
  const pseudo = (i: number) => {
    const x = Math.sin(seedBase + i * 12.9898) * 43758.5453
    return x - Math.floor(x)
  }
  return Array.from({ length: 24 }, (_, i) => {
    const angle = (i / 24) * Math.PI * 2 + (pseudo(i) - 0.5) * 0.28
    const dist = 78 + pseudo(i + 40) * 105
    const dx = Math.round(Math.cos(angle) * dist)
    const dy = Math.round(Math.sin(angle) * dist - 18)
    const rot = Math.round((pseudo(i + 80) - 0.5) * 420)
    const delay = Math.round(pseudo(i + 120) * 70)
    const color = palette[i % palette.length]
    const size = i % 3 === 0 ? '8px' : i % 3 === 1 ? '6px' : '5px'
    return {
      id: i,
      dx: `${dx}px`,
      dy: `${dy}px`,
      rot: `${rot}deg`,
      delay: `${delay}ms`,
      color,
      size,
      round: i % 2 === 0,
    }
  })
})

const spinDisplayItem = computed<MediaItem | null>(() => {
  if (spinReel.value.length > 0) {
    const clamped = Math.max(0, Math.min(spinReel.value.length - 1, spinActiveIndex.value))
    return spinReel.value[clamped] ?? spinWinner.value
  }
  return spinWinner.value
})

const reelTrackTransform = computed(() => {
  // Position the center of card 0 at x=0 inside a 50%-centered anchor, then shift left by offset
  const base = -(REEL_CARD_WIDTH / 2) - spinOffsetX.value
  return `translate3d(${base}px, 0, 0)`
})

// Active session state
const session = ref<MovieNightSession | null>(props.initialSession ?? null)
const votes = ref<MovieNightVote[]>([])
const onlineUserIds = ref<Set<string>>(new Set([props.currentUserId]))
const viewingResults = ref(props.initialSession?.status === 'finished')
const selectedDetail = ref<MediaItem | null>(null)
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
const startingTieBreak = ref(false)
const spinningWinner = ref(false)
const highlightedKey = ref<string | null>(null)
const tieBreakDone = ref(false)
const activeTieBreakId = ref<string | null>(null)
const activeTieBreak = ref<MovieNightTieBreak | null>(null)
const tieBreakProgress = ref(0)
const tieBreakBurstKey = ref(0)

let channel: RealtimeChannel | null = null
let spaceChannel: RealtimeChannel | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null
let spacePollTimer: ReturnType<typeof setInterval> | null = null
let serverClockOffsetMs: number | null = null
let tieBreakRaf: number | null = null
let tieBreakStartFallbackTimer: ReturnType<typeof setTimeout> | null = null
let tieBreakPendingDbTimer: ReturnType<typeof setTimeout> | null = null
let tieBreakReducedTimer: ReturnType<typeof setTimeout> | null = null
let quickSpinRaf: number | null = null
let quickSpinTickTimer: ReturnType<typeof setTimeout> | null = null
let quickSpinFallbackTimer: ReturnType<typeof setTimeout> | null = null
let quickSpinStartFallbackTimer: ReturnType<typeof setTimeout> | null = null
let quickSpinPendingDbTimer: ReturnType<typeof setTimeout> | null = null
const spaceMountMs = Date.now()

const memberNameById = computed(() => {
  const map = new Map<string, string>()
  for (const m of props.members) {
    map.set(m.user_id, m.user_id === props.currentUserId ? 'You' : m.display_name?.trim() || 'Member')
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
    // Include at least all current space members if only 1 has interacted so far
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

const isTieBreakRelevant = computed(() => {
  if (spinningWinner.value) return true
  if (!tieBreakDone.value || !activeTieBreak.value || session.value?.winner) return false
  if (topTies.value.length < 2) return false
  return areSameTieCandidates(
    activeTieBreak.value.candidate_keys,
    topTies.value.map((t) => t.key)
  )
})

const activeTieBreakMedia = computed<MediaItem | null>(() => {
  if (!highlightedKey.value) return null
  return deckByKey.value.get(highlightedKey.value) ?? null
})

const tieBreakTriggerName = computed<string | null>(() => {
  if (isPersonal.value || !activeTieBreak.value?.triggered_by) return null
  return memberNameById.value.get(activeTieBreak.value.triggered_by) ?? 'Member'
})

function isTieBreakPicked(key: string): boolean {
  return isTieBreakRelevant.value && tieBreakDone.value && highlightedKey.value === key
}

function isTieBreakHighlighted(key: string): boolean {
  return (spinningWinner.value || isTieBreakRelevant.value) && highlightedKey.value === key
}

const canUndoLastVote = computed(() => myVotedCount.value > 0 && session.value?.status === 'active')

const isHost = computed(() => session.value?.created_by === props.currentUserId)
const isPersonal = computed(() => props.profile.type === 'personal')

const quickSpinTriggerName = computed<string | null>(() => {
  if (isPersonal.value || !activeQuickSpin.value?.triggered_by) return null
  return memberNameById.value.get(activeQuickSpin.value.triggered_by) ?? 'Member'
})

const phase = computed<'setup' | 'spin' | 'lobby' | 'runoff' | 'results'>(() => {
  if (!session.value) {
    return showSpinResult.value ? 'spin' : 'setup'
  }
  if (session.value.mode === 'spin') return 'spin'
  if (session.value.status === 'lobby') return 'lobby'
  if (session.value.status === 'finished' || viewingResults.value) return 'results'
  return 'runoff'
})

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
  [setupScrollEl, setupMode, availableGenres, phase],
  () => {
    void nextTick(updateSetupScrollHint)
  },
  { immediate: true }
)

const allFinishedSwiping = computed(() => {
  if (deck.value.length === 0) return false
  return progressByUser.value.length > 0 && progressByUser.value.every((p) => p.count >= deck.value.length)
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
      resetTieBreakState()
      session.value = next
      if (next.mode === 'spin') {
        setupMode.value = 'spin'
        applySessionFilters(next.filters)
        showSpinResult.value = true
        viewingResults.value = false
        syncQuickSpinFromSession(next, 'init')
      } else {
        showSpinResult.value = false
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

function cancelTieBreakAnimation() {
  if (tieBreakRaf !== null) {
    cancelAnimationFrame(tieBreakRaf)
    tieBreakRaf = null
  }
  if (tieBreakStartFallbackTimer) {
    clearTimeout(tieBreakStartFallbackTimer)
    tieBreakStartFallbackTimer = null
  }
  if (tieBreakPendingDbTimer) {
    clearTimeout(tieBreakPendingDbTimer)
    tieBreakPendingDbTimer = null
  }
  if (tieBreakReducedTimer) {
    clearTimeout(tieBreakReducedTimer)
    tieBreakReducedTimer = null
  }
}

function resetTieBreakState() {
  cancelTieBreakAnimation()
  startingTieBreak.value = false
  spinningWinner.value = false
  highlightedKey.value = null
  tieBreakDone.value = false
  activeTieBreakId.value = null
  activeTieBreak.value = null
  tieBreakProgress.value = 0
}

function applyTieBreakSettled(tb: MovieNightTieBreak) {
  cancelTieBreakAnimation()
  activeTieBreakId.value = tb.id
  activeTieBreak.value = tb
  startingTieBreak.value = false
  highlightedKey.value = tb.winner_key
  tieBreakProgress.value = 1
  spinningWinner.value = false
  tieBreakDone.value = true
}

function isValidTieBreak(value: unknown): value is MovieNightTieBreak {
  if (!value || typeof value !== 'object') return false
  const tb = value as Partial<MovieNightTieBreak>
  return (
    typeof tb.id === 'string' &&
    Array.isArray(tb.candidate_keys) &&
    Array.isArray(tb.sequence) &&
    tb.sequence.length > 0 &&
    typeof tb.winner_key === 'string' &&
    typeof tb.duration_ms === 'number'
  )
}

function syncTieBreakFromSession(
  tb: MovieNightTieBreak | null | undefined,
  source: 'postgres' | 'poll' | 'init' | 'session'
) {
  if (
    !tb ||
    !isValidTieBreak(tb) ||
    !session.value ||
    session.value.winner ||
    session.value.status === 'finished' ||
    session.value.status === 'cancelled'
  ) {
    if (spinningWinner.value || startingTieBreak.value) {
      cancelTieBreakAnimation()
      spinningWinner.value = false
      startingTieBreak.value = false
    }
    return
  }

  if (tb.id === activeTieBreakId.value) return

  if (source === 'postgres') {
    if (!isPersonal.value) {
      if (tieBreakPendingDbTimer) clearTimeout(tieBreakPendingDbTimer)
      tieBreakPendingDbTimer = setTimeout(() => {
        tieBreakPendingDbTimer = null
        if (activeTieBreakId.value !== tb.id && !session.value?.winner) {
          playTieBreak(tb, 220)
        }
      }, 180)
      return
    }
    playTieBreak(tb, 0)
    return
  }

  const approxNow = Date.now() + (serverClockOffsetMs ?? 0)
  const startedMs = tb.started_at ? Date.parse(tb.started_at) : NaN
  const endsMs = tb.ends_at
    ? Date.parse(tb.ends_at)
    : Number.isFinite(startedMs)
      ? startedMs + tb.duration_ms
      : NaN

  if (Number.isFinite(endsMs) && approxNow >= endsMs) {
    applyTieBreakSettled(tb)
    return
  }

  const elapsed = Number.isFinite(startedMs)
    ? Math.max(0, Math.min(tb.duration_ms - 150, approxNow - startedMs))
    : 0
  playTieBreak(tb, elapsed)
}

function applySessionUpdate(
  updated: MovieNightSession,
  source: 'session' | 'postgres' | 'poll' | 'init' = 'session'
) {
  session.value = updated
  emit('sessionChanged', updated.status === 'cancelled' ? null : updated)
  if (updated.status === 'finished') {
    cancelTieBreakAnimation()
    spinningWinner.value = false
    startingTieBreak.value = false
    viewingResults.value = true
    if (session.value) {
      void refreshSessionAndVotes(updated.id)
    }
    return
  }
  if (updated.status === 'cancelled') {
    resetTieBreakState()
    emit('close')
    return
  }
  syncTieBreakFromSession(updated.tiebreak, source)
}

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
      syncTieBreakFromSession(latest.tiebreak, source)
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

function cancelQuickSpin() {
  if (quickSpinRaf !== null) {
    cancelAnimationFrame(quickSpinRaf)
    quickSpinRaf = null
  }
  if (quickSpinTickTimer) {
    clearTimeout(quickSpinTickTimer)
    quickSpinTickTimer = null
  }
  if (quickSpinFallbackTimer) {
    clearTimeout(quickSpinFallbackTimer)
    quickSpinFallbackTimer = null
  }
  if (quickSpinStartFallbackTimer) {
    clearTimeout(quickSpinStartFallbackTimer)
    quickSpinStartFallbackTimer = null
  }
  if (quickSpinPendingDbTimer) {
    clearTimeout(quickSpinPendingDbTimer)
    quickSpinPendingDbTimer = null
  }
  spinTickPulse.value = false
  quickSpinning.value = false
  startingQuickSpin.value = false
}

function startNewMovieNight(mode?: 'runoff' | 'spin') {
  cleanupChannel()
  resetTieBreakState()
  cancelQuickSpin()
  session.value = null
  votes.value = []
  viewingResults.value = false
  showSpinResult.value = false
  activeQuickSpinId.value = null
  activeQuickSpin.value = null
  spinWinner.value = null
  spinReel.value = []
  spinSettled.value = false
  spinActiveIndex.value = 0
  spinOffsetX.value = 0
  if (mode) setupMode.value = mode
}

function closeQuickSpin() {
  startNewMovieNight('spin')
}

function cleanupSpaceChannel() {
  if (spacePollTimer) {
    clearInterval(spacePollTimer)
    spacePollTimer = null
  }
  if (spaceChannel) {
    supabase.removeChannel(spaceChannel)
    spaceChannel = null
  }
}

function cleanupChannel() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  cancelTieBreakAnimation()
  cancelQuickSpin()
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
    void refreshLatestQuickSpin(true)
  }
}

onMounted(() => {
  document.addEventListener('visibilitychange', handleVisibilityChange)
  if (!isPersonal.value) {
    setupSpaceChannel()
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
      const tb = (payload as { tiebreak?: unknown }).tiebreak
      if (!isValidTieBreak(tb)) return
      if (tieBreakStartFallbackTimer) {
        clearTimeout(tieBreakStartFallbackTimer)
        tieBreakStartFallbackTimer = null
      }
      if (tieBreakPendingDbTimer) {
        clearTimeout(tieBreakPendingDbTimer)
        tieBreakPendingDbTimer = null
      }
      startingTieBreak.value = false
      if (activeTieBreakId.value === tb.id) return
      if (session.value) {
        session.value = { ...session.value, tiebreak: tb }
        if (
          !areSameTieCandidates(
            tb.candidate_keys,
            topTies.value.map((t) => t.key)
          )
        ) {
          void refreshSessionAndVotes(session.value.id)
        }
      }
      playTieBreak(tb, 0)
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
    showSpinResult.value = true
    syncQuickSpinFromSession(session.value, 'init')
  } else {
    void loadVotesAndSubscribe(session.value.id)
  }
}

onUnmounted(() => {
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  cleanupChannel()
  cleanupSpaceChannel()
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
  resetTieBreakState()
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

async function scrollToResult(key: string) {
  await nextTick()
  const el = document.querySelector(`[data-result-key="${key}"]`)
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

function playTieBreak(tb: MovieNightTieBreak, initialElapsedMs = 0) {
  cancelTieBreakAnimation()
  activeTieBreakId.value = tb.id
  activeTieBreak.value = tb
  startingTieBreak.value = false
  spinningWinner.value = true
  tieBreakDone.value = false
  viewingResults.value = true

  const settle = () => {
    tieBreakRaf = null
    tieBreakReducedTimer = null
    highlightedKey.value = tb.winner_key
    tieBreakProgress.value = 1
    spinningWinner.value = false
    tieBreakDone.value = true
    tieBreakBurstKey.value += 1
    try {
      navigator.vibrate?.([16, 28, 24])
    } catch {
      // Haptics not supported
    }
    void scrollToResult(tb.winner_key)
  }

  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  if (prefersReduced) {
    highlightedKey.value = tb.winner_key
    tieBreakProgress.value = Math.max(0, Math.min(1, initialElapsedMs / tb.duration_ms))
    const remaining = Math.max(150, tb.duration_ms - initialElapsedMs)
    tieBreakReducedTimer = setTimeout(settle, remaining)
    return
  }

  const startPerf = performance.now() - Math.max(0, initialElapsedMs)
  let lastStepIndex = -1

  const tick = (now: number) => {
    const elapsed = now - startPerf
    const frame = getTieBreakFrame(tb, elapsed)
    tieBreakProgress.value = frame.progress
    highlightedKey.value = frame.key

    if (frame.done) {
      settle()
      return
    }

    if (frame.index !== lastStepIndex) {
      lastStepIndex = frame.index
      try {
        navigator.vibrate?.(6)
      } catch {
        // Haptics not supported
      }
    }

    tieBreakRaf = requestAnimationFrame(tick)
  }

  tieBreakRaf = requestAnimationFrame(tick)
}

async function spinTieBreaker() {
  if (!session.value || session.value.winner) return
  const pool = topTies.value
  if (pool.length < 2 || spinningWinner.value || startingTieBreak.value) return

  const draft = buildTieBreakPlan(pool)
  if (!draft) return

  startingTieBreak.value = true
  errorMsg.value = ''

  const { data, error } = await supabase.rpc('start_movie_night_tiebreak', {
    p_session_id: session.value.id,
    p_tiebreak: draft,
  })

  if (error || !data || typeof data !== 'object') {
    startingTieBreak.value = false
    errorMsg.value = error?.message || 'Could not start tie-break.'
    return
  }

  const res = data as {
    tiebreak?: MovieNightTieBreak
    created?: boolean
    server_now?: string
  }

  if (!isValidTieBreak(res.tiebreak)) {
    startingTieBreak.value = false
    errorMsg.value = 'Received invalid tie-break response.'
    return
  }

  if (res.server_now) {
    const serverMs = Date.parse(res.server_now)
    if (Number.isFinite(serverMs)) {
      serverClockOffsetMs = serverMs - Date.now()
    }
  }

  const tb = res.tiebreak
  session.value = { ...session.value, tiebreak: tb }

  if (activeTieBreakId.value === tb.id) {
    startingTieBreak.value = false
    return
  }

  if (isPersonal.value || !channel) {
    startingTieBreak.value = false
    playTieBreak(tb, 0)
    return
  }

  if (tieBreakStartFallbackTimer) clearTimeout(tieBreakStartFallbackTimer)
  tieBreakStartFallbackTimer = setTimeout(() => {
    tieBreakStartFallbackTimer = null
    if (activeTieBreakId.value !== tb.id) {
      startingTieBreak.value = false
      const approxNow = Date.now() + (serverClockOffsetMs ?? 0)
      const startedMs = tb.started_at ? Date.parse(tb.started_at) : NaN
      const elapsed = Number.isFinite(startedMs)
        ? Math.max(0, Math.min(tb.duration_ms - 150, approxNow - startedMs))
        : 0
      playTieBreak(tb, elapsed)
    }
  }, 450)

  if (res.created) {
    void broadcastEvent('tiebreak_start', { tiebreak: tb })
  }
}

function isValidQuickSpin(value: unknown): value is MovieNightSpin {
  if (!value || typeof value !== 'object') return false
  const sp = value as Partial<MovieNightSpin>
  return (
    typeof sp.id === 'string' &&
    Array.isArray(sp.reel_keys) &&
    sp.reel_keys.length > 0 &&
    typeof sp.winner_index === 'number' &&
    typeof sp.winner_key === 'string' &&
    typeof sp.duration_ms === 'number'
  )
}

function preloadReelPosters(reel: MediaItem[]) {
  const seenUrls = new Set<string>()
  for (const item of reel) {
    const url = posterUrl(item.poster_path)
    if (url && !seenUrls.has(url)) {
      seenUrls.add(url)
      const img = new Image()
      img.src = url
    }
  }
}

function applyQuickSpinSettled(spin: MovieNightSpin, deckItems: MediaItem[]) {
  cancelQuickSpin()
  const reel = resolveSpinReel(spin, deckItems)
  if (reel.length === 0) return
  const clampedIdx = Math.max(0, Math.min(reel.length - 1, spin.winner_index))
  activeQuickSpinId.value = spin.id
  activeQuickSpin.value = spin
  spinReel.value = reel
  spinWinner.value = reel[clampedIdx] ?? null
  spinPoolSize.value = spin.pool_size || deckItems.length
  spinOffsetX.value = clampedIdx * REEL_STEP
  spinActiveIndex.value = clampedIdx
  quickSpinning.value = false
  spinSettled.value = true
  showSpinResult.value = true
}

function playQuickSpin(spin: MovieNightSpin, deckItems: MediaItem[], initialElapsedMs = 0) {
  cancelQuickSpin()
  const reel = resolveSpinReel(spin, deckItems)
  if (reel.length === 0) return
  const clampedIdx = Math.max(0, Math.min(reel.length - 1, spin.winner_index))

  errorMsg.value = ''
  activeQuickSpinId.value = spin.id
  activeQuickSpin.value = spin
  spinReel.value = reel
  spinWinner.value = reel[clampedIdx] ?? null
  spinPoolSize.value = spin.pool_size || deckItems.length
  spinSettled.value = false
  showSpinResult.value = true

  preloadReelPosters(reel)

  const finishSpin = () => {
    quickSpinRaf = null
    quickSpinFallbackTimer = null
    spinOffsetX.value = clampedIdx * REEL_STEP
    spinActiveIndex.value = clampedIdx
    quickSpinning.value = false
    spinSettled.value = true
    spinBurstKey.value += 1
    try {
      navigator.vibrate?.([16, 28, 24])
    } catch {
      // Haptics not supported
    }
  }

  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  if (reel.length === 1 || prefersReduced) {
    quickSpinning.value = true
    const remaining = Math.max(150, spin.duration_ms - initialElapsedMs)
    quickSpinFallbackTimer = setTimeout(finishSpin, prefersReduced ? Math.min(remaining, 150) : remaining)
    return
  }

  quickSpinning.value = true
  const startTime = performance.now() - Math.max(0, initialElapsedMs)
  let lastTickIndex = -1
  let lastTickAt = 0

  const animate = (now: number) => {
    const elapsed = now - startTime
    const frame = getQuickSpinFrame(spin, elapsed)
    spinOffsetX.value = frame.offsetX

    if (frame.done) {
      finishSpin()
      return
    }

    if (frame.activeIndex !== lastTickIndex) {
      lastTickIndex = frame.activeIndex
      spinActiveIndex.value = frame.activeIndex
      if (now - lastTickAt >= 42) {
        lastTickAt = now
        triggerTickPulse()
      }
    }

    quickSpinRaf = requestAnimationFrame(animate)
  }

  quickSpinRaf = requestAnimationFrame(animate)
}

function syncQuickSpinFromSession(
  incoming: MovieNightSession,
  source: 'postgres' | 'poll' | 'init' | 'broadcast'
) {
  if (incoming.mode !== 'spin' || !isValidQuickSpin(incoming.spin)) return
  // Never interrupt an active runoff
  if (session.value && session.value.mode !== 'spin' && session.value.status !== 'finished') {
    return
  }
  const spin = incoming.spin
  if (spin.id === activeQuickSpinId.value) return

  if (source === 'broadcast') {
    if (quickSpinStartFallbackTimer) {
      clearTimeout(quickSpinStartFallbackTimer)
      quickSpinStartFallbackTimer = null
    }
    if (quickSpinPendingDbTimer) {
      clearTimeout(quickSpinPendingDbTimer)
      quickSpinPendingDbTimer = null
    }
    startingQuickSpin.value = false
    session.value = incoming
    applySessionFilters(incoming.filters)
    emit('sessionChanged', incoming)
    playQuickSpin(spin, incoming.deck ?? [], 0)
    return
  }

  if (source === 'postgres') {
    if (!isPersonal.value) {
      if (quickSpinPendingDbTimer) clearTimeout(quickSpinPendingDbTimer)
      quickSpinPendingDbTimer = setTimeout(() => {
        quickSpinPendingDbTimer = null
        if (activeQuickSpinId.value !== spin.id) {
          session.value = incoming
          applySessionFilters(incoming.filters)
          emit('sessionChanged', incoming)
          playQuickSpin(spin, incoming.deck ?? [], 220)
        }
      }, 180)
      return
    }
    session.value = incoming
    emit('sessionChanged', incoming)
    playQuickSpin(spin, incoming.deck ?? [], 0)
    return
  }

  // init / poll
  const approxNow = Date.now() + (serverClockOffsetMs ?? 0)
  const startedMs = spin.started_at ? Date.parse(spin.started_at) : NaN
  const endsMs = spin.ends_at
    ? Date.parse(spin.ends_at)
    : Number.isFinite(startedMs)
      ? startedMs + spin.duration_ms
      : NaN

  session.value = incoming
  applySessionFilters(incoming.filters)
  emit('sessionChanged', incoming)

  if (Number.isFinite(endsMs) && approxNow >= endsMs) {
    applyQuickSpinSettled(spin, incoming.deck ?? [])
    return
  }

  const elapsed = Number.isFinite(startedMs)
    ? Math.max(0, Math.min(spin.duration_ms - 150, approxNow - startedMs))
    : 0
  playQuickSpin(spin, incoming.deck ?? [], elapsed)
}

async function refreshLatestQuickSpin(fromVisibility = false) {
  if (isPersonal.value) return
  if (session.value && session.value.mode !== 'spin' && session.value.status !== 'finished') {
    return
  }
  const { data } = await supabase
    .from('movie_night_sessions')
    .select('*')
    .eq('profile_id', props.profile.id)
    .eq('mode', 'spin')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!data) return
  const latest = data as MovieNightSession
  if (!isValidQuickSpin(latest.spin)) return
  if (latest.spin.id === activeQuickSpinId.value) return

  if (phase.value === 'setup') {
    if (fromVisibility) return
    const startedMs = latest.spin.started_at ? Date.parse(latest.spin.started_at) : NaN
    if (!Number.isFinite(startedMs) || startedMs < spaceMountMs - 3000) return
  } else if (phase.value !== 'spin') {
    return
  }

  syncQuickSpinFromSession(latest, 'poll')
}

function setupSpaceChannel() {
  cleanupSpaceChannel()
  if (isPersonal.value) return

  spaceChannel = supabase
    .channel(`movie-night-space:${props.profile.id}`, {
      config: {
        presence: { key: props.currentUserId },
        broadcast: { self: true },
      },
    })
    .on('presence', { event: 'sync' }, () => {
      if (!spaceChannel) return
      const state = spaceChannel.presenceState()
      const ids = new Set<string>(Object.keys(state))
      ids.add(props.currentUserId)
      spaceOnlineUserIds.value = ids
    })
    .on('broadcast', { event: 'quick_spin_start' }, ({ payload }) => {
      if (!payload || typeof payload !== 'object') return
      const incoming = (payload as { session?: unknown }).session as MovieNightSession | undefined
      if (!incoming || typeof incoming !== 'object') return
      syncQuickSpinFromSession(incoming, 'broadcast')
    })
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'movie_night_sessions',
        filter: `profile_id=eq.${props.profile.id}`,
      },
      (payload) => {
        if (!payload.new || typeof payload.new !== 'object') return
        const row = payload.new as MovieNightSession
        if (row.mode === 'spin' && isValidQuickSpin(row.spin)) {
          if (!session.value || session.value.mode === 'spin') {
            syncQuickSpinFromSession(row, 'postgres')
          }
        }
      }
    )
    .subscribe(async (status) => {
      if (status === 'SUBSCRIBED' && spaceChannel) {
        await spaceChannel.track({
          user_id: props.currentUserId,
          online_at: new Date().toISOString(),
        })
      }
    })

  spacePollTimer = setInterval(() => {
    if ((phase.value === 'setup' && setupMode.value === 'spin') || phase.value === 'spin') {
      void refreshLatestQuickSpin(false)
    }
  }, 3000)
}

function triggerTickPulse() {
  spinTickPulse.value = false
  if (quickSpinTickTimer) clearTimeout(quickSpinTickTimer)
  spinTickPulse.value = true
  quickSpinTickTimer = setTimeout(() => {
    spinTickPulse.value = false
  }, 90)
  try {
    navigator.vibrate?.(6)
  } catch {
    // Haptics not supported
  }
}

async function runQuickSpin() {
  if (startingQuickSpin.value || quickSpinning.value) return
  const pool = buildRunoffDeck(props.matchEntries, { ...setupFilters.value, deckSize: null })
  if (pool.length === 0) {
    errorMsg.value = 'No matches fit those filters.'
    return
  }

  const plan = buildQuickSpinPlan(pool)
  if (!plan) return

  startingQuickSpin.value = true
  errorMsg.value = ''

  const { data, error } = await supabase.rpc('start_movie_night_spin', {
    p_profile_id: props.profile.id,
    p_filters: setupFilters.value,
    p_deck: plan.deck,
    p_spin: plan.spin,
    p_winner: plan.winner,
    p_session_id: session.value?.mode === 'spin' ? session.value.id : null,
  })

  if (error || !data || typeof data !== 'object') {
    startingQuickSpin.value = false
    errorMsg.value = error?.message || 'Could not start Quick Spin.'
    return
  }

  const res = data as {
    session?: MovieNightSession
    created?: boolean
    server_now?: string
  }

  if (!res.session || !isValidQuickSpin(res.session.spin)) {
    startingQuickSpin.value = false
    errorMsg.value = 'Received invalid Quick Spin response.'
    return
  }

  if (res.server_now) {
    const serverMs = Date.parse(res.server_now)
    if (Number.isFinite(serverMs)) {
      serverClockOffsetMs = serverMs - Date.now()
    }
  }

  const nextSession = res.session
  const nextSpin = nextSession.spin!
  session.value = nextSession
  showSpinResult.value = true
  emit('sessionChanged', nextSession)

  if (activeQuickSpinId.value === nextSpin.id) {
    startingQuickSpin.value = false
    return
  }

  if (isPersonal.value || !spaceChannel) {
    startingQuickSpin.value = false
    playQuickSpin(nextSpin, nextSession.deck ?? plan.deck, 0)
    return
  }

  if (quickSpinStartFallbackTimer) clearTimeout(quickSpinStartFallbackTimer)
  quickSpinStartFallbackTimer = setTimeout(() => {
    quickSpinStartFallbackTimer = null
    if (activeQuickSpinId.value !== nextSpin.id) {
      startingQuickSpin.value = false
      const approxNow = Date.now() + (serverClockOffsetMs ?? 0)
      const startedMs = nextSpin.started_at ? Date.parse(nextSpin.started_at) : NaN
      const elapsed = Number.isFinite(startedMs)
        ? Math.max(0, Math.min(nextSpin.duration_ms - 150, approxNow - startedMs))
        : 0
      playQuickSpin(nextSpin, nextSession.deck ?? plan.deck, elapsed)
    }
  }, 450)

  if (res.created) {
    void spaceChannel.send({
      type: 'broadcast',
      event: 'quick_spin_start',
      payload: {
        session: nextSession,
        _sender: props.currentUserId,
      },
    })
  }
}

function voteChipClass(vote?: MovieNightVoteValue): string {
  if (vote === 'yes') return 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30'
  if (vote === 'maybe') return 'bg-amber-500/20 text-amber-200 border-amber-400/30'
  if (vote === 'no') return 'bg-rose-500/20 text-rose-300 border-rose-400/30'
  return 'bg-white/5 text-zinc-500 border-white/10'
}

function voteSymbol(vote?: MovieNightVoteValue): string {
  if (vote === 'yes') return '✓'
  if (vote === 'maybe') return '~'
  if (vote === 'no') return '✕'
  return '·'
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

    <!-- PHASE: SETUP -->
    <div v-if="phase === 'setup'" class="mx-auto flex w-full max-w-md flex-1 min-h-0 flex-col overflow-hidden">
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
          @click="setupMode = 'runoff'; errorMsg = ''"
        >
          <span class="inline-flex items-center gap-1.5 text-xs font-bold" :class="setupMode === 'runoff' ? 'text-amber-300' : 'text-zinc-200'">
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
          @click="setupMode = 'spin'; errorMsg = ''"
        >
          <span class="inline-flex items-center gap-1.5 text-xs font-bold" :class="setupMode === 'spin' ? 'text-amber-300' : 'text-zinc-200'">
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
              @click="clearGenres"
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
              @click="clearGenres"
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
              @click="toggleGenre(genre.name)"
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
          @click="createSession"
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
          @click="runQuickSpin"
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

    <!-- PHASE: QUICK SPIN RESULT -->
    <div v-else-if="phase === 'spin'" class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center overflow-hidden py-6">
      <template v-if="spinWinner">
        <!-- Header pill -->
        <motion.p
          :key="quickSpinning ? 'spinning-label' : `winner-label-${spinBurstKey}`"
          :initial="{ opacity: 0, y: -6, scale: 0.94 }"
          :animate="{ opacity: 1, y: 0, scale: 1 }"
          :transition="{ type: 'spring', stiffness: 380, damping: 24 }"
          class="mb-2 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-widest transition-colors"
          :class="
            quickSpinning
              ? 'border-amber-400/25 bg-amber-400/10 text-amber-300'
              : 'border-amber-300/60 bg-amber-400/20 text-amber-200 shadow-[0_0_24px_rgba(251,191,36,0.28)]'
          "
        >
          <Shuffle v-if="quickSpinning" class="h-3.5 w-3.5 animate-spin" />
          <Sparkles v-else class="h-3.5 w-3.5 text-amber-300" />
          {{ quickSpinning ? `Spinning ${spinPoolSize} titles…` : "Tonight's Pick" }}
        </motion.p>

        <div
          v-if="!isPersonal && (quickSpinTriggerName || members.length > 1)"
          class="mb-3 flex flex-wrap items-center justify-center gap-2 px-4 text-[10px] text-zinc-400"
        >
          <span v-if="quickSpinTriggerName">Spun by {{ quickSpinTriggerName }}</span>
          <div v-if="members.length > 1" class="inline-flex items-center gap-1">
            <span
              v-for="m in members"
              :key="m.user_id"
              class="h-2 w-2 rounded-full"
              :title="memberNameById.get(m.user_id) ?? 'Member'"
              :class="spaceOnlineUserIds.has(m.user_id) ? 'bg-emerald-400' : 'bg-zinc-600'"
            />
          </div>
        </div>

        <!-- Horizontal Poster Reel -->
        <div class="relative flex w-full items-center justify-center py-4">
          <!-- Radial winner spotlight halo -->
          <div
            class="pointer-events-none absolute h-64 w-64 rounded-full transition-all duration-500"
            :class="
              spinSettled
                ? 'scale-110 bg-[radial-gradient(circle,rgba(251,191,36,0.34)_0%,rgba(251,191,36,0.08)_45%,transparent_72%)] opacity-100'
                : 'scale-90 bg-[radial-gradient(circle,rgba(251,191,36,0.16)_0%,transparent_70%)] opacity-70'
            "
          />

          <!-- Expanding pulse ring on winner lock-in -->
          <div
            v-if="spinSettled"
            :key="`ring-${spinBurstKey}`"
            class="spin-winner-ring pointer-events-none absolute h-[214px] w-[148px] rounded-[22px] border-2 border-amber-300/80"
          />

          <!-- Confetti / spark burst on winner reveal -->
          <div
            v-if="spinSettled"
            :key="`sparks-${spinBurstKey}`"
            class="pointer-events-none absolute left-1/2 top-1/2 z-30 h-0 w-0"
          >
            <span
              v-for="spark in spinSparks"
              :key="spark.id"
              class="spin-spark absolute left-0 top-0 block"
              :class="spark.round ? 'rounded-full' : 'rounded-[2px]'"
              :style="{
                width: spark.size,
                height: spark.size,
                backgroundColor: spark.color,
                boxShadow: `0 0 8px ${spark.color}`,
                '--dx': spark.dx,
                '--dy': spark.dy,
                '--rot': spark.rot,
                '--delay': spark.delay,
              }"
            />
          </div>

          <!-- Top & bottom marquee gold selector chevrons -->
          <div
            class="pointer-events-none absolute top-0 left-1/2 z-20 -translate-x-1/2 transition-transform duration-75"
            :class="[
              spinTickPulse ? 'scale-125' : 'scale-100',
              spinSettled ? 'text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.9)]' : 'text-amber-400/90',
            ]"
          >
            <svg width="16" height="10" viewBox="0 0 16 10" fill="currentColor" aria-hidden="true">
              <path d="M8 10L0 0h16L8 10z" />
            </svg>
          </div>
          <div
            class="pointer-events-none absolute bottom-0 left-1/2 z-20 -translate-x-1/2 transition-transform duration-75"
            :class="[
              spinTickPulse ? 'scale-125' : 'scale-100',
              spinSettled ? 'text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.9)]' : 'text-amber-400/90',
            ]"
          >
            <svg width="16" height="10" viewBox="0 0 16 10" fill="currentColor" aria-hidden="true">
              <path d="M8 0l8 10H0L8 0z" />
            </svg>
          </div>

          <!-- Edge-masked track viewport -->
          <div
            class="spin-reel-mask relative h-[222px] w-full overflow-hidden"
          >
            <div class="absolute left-1/2 top-1/2 -translate-y-1/2">
              <div
                class="flex items-center will-change-transform"
                :style="{
                  gap: `${REEL_CARD_GAP}px`,
                  transform: reelTrackTransform,
                }"
              >
                <div
                  v-for="(item, idx) in spinReel"
                  :key="`${idx}-${mediaKey(item)}`"
                  class="relative shrink-0 overflow-hidden rounded-2xl border bg-zinc-800 transition-all duration-200"
                  :class="[
                    idx === spinActiveIndex && spinSettled
                      ? 'z-10 scale-[1.08] border-amber-300 shadow-[0_0_36px_rgba(251,191,36,0.45)]'
                      : idx === spinActiveIndex
                        ? 'z-10 scale-[1.03] border-amber-400/60 shadow-xl'
                        : spinSettled
                          ? 'scale-90 border-white/5 opacity-25 blur-[1.5px]'
                          : 'scale-[0.94] border-white/10 opacity-55',
                  ]"
                  :style="{
                    width: `${REEL_CARD_WIDTH}px`,
                    aspectRatio: '2 / 3',
                  }"
                  @click="spinSettled && idx === spinActiveIndex ? (selectedDetail = spinWinner) : undefined"
                >
                  <img
                    v-if="posterUrl(item.poster_path)"
                    :src="posterUrl(item.poster_path)!"
                    :alt="item.title"
                    referrerpolicy="no-referrer"
                    class="h-full w-full object-cover"
                    :class="spinSettled && idx === spinActiveIndex ? 'cursor-pointer' : ''"
                  />
                  <div
                    v-else
                    class="flex h-full w-full items-center justify-center bg-gradient-to-br from-zinc-800 to-zinc-950 p-3 text-center text-xs font-bold text-zinc-300"
                  >
                    {{ item.title }}
                  </div>

                  <!-- Diagonal marquee-gold shimmer sweep on winner -->
                  <div
                    v-if="spinSettled && idx === spinActiveIndex"
                    :key="`shimmer-${spinBurstKey}`"
                    class="spin-shimmer pointer-events-none absolute inset-0"
                  />
                </div>
              </div>
            </div>
          </div>

          <!-- Center reticle frame overlay -->
          <div
            class="pointer-events-none absolute left-1/2 top-1/2 z-10 h-[206px] w-[140px] -translate-x-1/2 -translate-y-1/2 rounded-[18px] border-2 transition-all duration-150"
            :class="
              spinSettled
                ? 'border-amber-300/0'
                : spinTickPulse
                  ? 'scale-[1.02] border-amber-300/90 shadow-[0_0_24px_rgba(251,191,36,0.45)]'
                  : 'border-amber-400/50 shadow-[0_0_14px_rgba(251,191,36,0.18)]'
            "
          />
        </div>

        <!-- Live flashing title / settled winner details -->
        <motion.div
          v-if="spinDisplayItem"
          :key="spinSettled ? `meta-win-${spinBurstKey}` : `meta-spin`"
          :initial="spinSettled ? { opacity: 0, y: 10, scale: 0.96 } : false"
          :animate="{ opacity: 1, y: 0, scale: 1 }"
          :transition="{ type: 'spring', stiffness: 360, damping: 24 }"
          class="mt-3 w-full max-w-xs px-4 text-center"
        >
          <h3 class="truncate text-xl font-bold text-white">
            {{ spinDisplayItem.title }}
          </h3>
          <p class="mt-0.5 text-xs text-zinc-400">
            {{ spinDisplayItem.release_year }}
            <span v-if="spinDisplayItem.runtime"> · {{ spinDisplayItem.runtime }}m</span>
            · ★ {{ Number(spinDisplayItem.vote_average ?? 0).toFixed(1) }}
          </p>
          <p
            v-if="spinSettled && spinDisplayItem.genres?.length"
            class="mt-1.5 truncate text-[11px] font-medium text-amber-300/80"
          >
            {{ spinDisplayItem.genres.slice(0, 3).join(' · ') }}
          </p>
        </motion.div>

        <!-- Actions -->
        <div class="mt-6 flex w-full max-w-xs flex-col gap-2 px-4">
          <button
            type="button"
            :disabled="quickSpinning"
            class="w-full rounded-xl bg-gradient-to-r from-amber-300 to-amber-500 py-3 text-xs font-bold text-zinc-950 shadow-lg shadow-amber-500/20 transition hover:from-amber-200 hover:to-amber-400 active:scale-[0.98] disabled:opacity-40"
            @click="selectedDetail = spinWinner"
          >
            Details & Where to Watch
          </button>
          <div class="flex gap-2">
            <button
              type="button"
              class="flex-1 rounded-xl border border-white/10 bg-white/5 py-2.5 text-xs font-semibold text-zinc-200 transition hover:bg-white/10 active:scale-[0.98]"
              @click="closeQuickSpin"
            >
              ← Back
            </button>
            <button
              type="button"
              :disabled="quickSpinning || startingQuickSpin"
              class="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-400/15 py-2.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-400/25 active:scale-[0.98] disabled:opacity-40"
              @click="runQuickSpin"
            >
              <Shuffle class="h-3.5 w-3.5" :class="quickSpinning || startingQuickSpin ? 'animate-spin' : ''" />
              {{ startingQuickSpin ? 'Starting…' : 'Spin again' }}
            </button>
          </div>
        </div>
      </template>
    </div>

    <!-- PHASE: LOBBY -->
    <div v-else-if="phase === 'lobby' && session" class="mx-auto flex w-full max-w-md flex-1 flex-col px-4 py-6">
      <div class="rounded-3xl border border-amber-400/25 bg-zinc-900/80 p-5 text-center">
        <div class="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-400/15 text-amber-300">
          <Users class="h-6 w-6" />
        </div>
        <h3 class="text-lg font-bold text-white">Ready to pick tonight's watch</h3>
        <p class="mt-1 text-xs text-zinc-400">
          {{ deck.length }} titles queued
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
          @click="startRound"
        >
          {{ actionBusy ? 'Starting…' : 'Start Round' }}
        </button>
        <button
          v-if="isHost"
          type="button"
          :disabled="actionBusy"
          class="w-full rounded-2xl border border-white/10 bg-white/5 py-2.5 text-xs font-semibold text-zinc-300 transition hover:bg-white/10"
          @click="cancelSession"
        >
          Cancel Session
        </button>
      </div>
    </div>

    <!-- PHASE: RUNOFF -->
    <div v-else-if="phase === 'runoff' && session" class="mx-auto flex w-full max-w-md flex-1 flex-col px-4 py-3 overflow-hidden">
      <!-- Live participant progress -->
      <div class="mb-2 flex items-center gap-2 overflow-x-auto no-scrollbar">
        <div
          v-for="p in progressByUser"
          :key="p.userId"
          class="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-zinc-900/90 px-2.5 py-1 text-[11px] font-medium text-zinc-300"
        >
          <span
            class="h-1.5 w-1.5 rounded-full"
            :class="p.online ? 'bg-emerald-400' : 'bg-zinc-600'"
          />
          <span>{{ p.name }}:</span>
          <strong class="text-white">{{ p.count }}/{{ deck.length }}</strong>
        </div>
      </div>

      <!-- Optional early finish pill when unanimous match exists -->
      <button
        v-if="!isPersonal && unanimousMatches.length > 0"
        type="button"
        class="mb-2 flex w-full items-center justify-between rounded-2xl border border-emerald-400/40 bg-emerald-500/15 px-3.5 py-2 text-left transition hover:bg-emerald-500/20"
        @click="viewingResults = true"
      >
        <span class="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-200">
          <Sparkles class="h-3.5 w-3.5" />
          {{ unanimousMatches.length }} match{{ unanimousMatches.length === 1 ? '' : 'es' }} found!
        </span>
        <span class="text-[11px] font-bold text-emerald-300">Finish now →</span>
      </button>

      <!-- Card area (reusing SwipeCard stack with full drag/swipe physics) -->
      <div class="relative mx-auto flex w-full max-w-[390px] flex-1 min-h-0 items-center justify-center py-2">
        <template v-if="visibleRunoffCards.length > 0">
          <div class="relative h-full w-full">
            <AnimatePresence>
              <SwipeCard
                v-for="(item, idx) in [...visibleRunoffCards].reverse()"
                :key="mediaKey(item)"
                :item="item"
                :is-top="idx === visibleRunoffCards.length - 1"
                :stack-index="visibleRunoffCards.length - 1 - idx"
                @swipe="(action) => onRunoffSwipe(item, action)"
              />
            </AnimatePresence>
          </div>
        </template>

        <!-- Waiting state when current user finished their deck -->
        <div
          v-else
          class="w-full rounded-3xl border border-white/10 bg-zinc-900/80 p-6 text-center"
        >
          <Sparkles class="mx-auto mb-3 h-7 w-7 text-amber-300" />
          <h3 class="text-lg font-bold text-white">You're all done!</h3>
          <p class="mt-1 text-xs text-zinc-400">
            Waiting for everyone else to finish voting, or peek at the current standings.
          </p>
          <button
            type="button"
            class="mt-5 w-full rounded-2xl bg-amber-400 py-3 text-sm font-bold text-zinc-950 transition hover:bg-amber-300"
            @click="viewingResults = true"
          >
            View Standings
          </button>
        </div>
      </div>

      <!-- 3-way Vote Controls -->
      <div v-if="currentCard" class="mt-2 flex items-center justify-center gap-4 pb-2">
        <button
          type="button"
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-zinc-900 text-zinc-400 transition hover:text-white disabled:opacity-30"
          :disabled="!canUndoLastVote"
          aria-label="Undo last vote"
          @click="undoLastVote"
        >
          <RotateCcw class="h-4 w-4" />
        </button>

        <button
          type="button"
          class="flex h-14 w-14 items-center justify-center rounded-full border border-rose-400/40 bg-rose-500/15 text-rose-300 shadow-lg transition active:scale-95 hover:bg-rose-500/25"
          aria-label="Not tonight"
          @click="castVote('no')"
        >
          <X class="h-7 w-7" />
        </button>

        <button
          type="button"
          class="flex h-12 w-12 items-center justify-center rounded-full border border-amber-400/40 bg-amber-500/15 text-amber-200 shadow-lg transition active:scale-95 hover:bg-amber-500/25"
          aria-label="Maybe"
          @click="castVote('maybe')"
        >
          <Minus class="h-6 w-6" />
        </button>

        <button
          type="button"
          class="flex h-14 w-14 items-center justify-center rounded-full border border-emerald-400/40 bg-emerald-500/20 text-emerald-300 shadow-lg transition active:scale-95 hover:bg-emerald-500/30"
          aria-label="Yes tonight"
          @click="castVote('yes')"
        >
          <Check class="h-7 w-7" />
        </button>

        <button
          type="button"
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-zinc-900 text-zinc-400 transition hover:text-white"
          aria-label="View standings"
          @click="viewingResults = true"
        >
          <Trophy class="h-4 w-4" />
        </button>
      </div>
    </div>

    <!-- PHASE: RESULTS -->
    <div v-else-if="phase === 'results' && session" class="mx-auto flex w-full max-w-md flex-1 flex-col overflow-y-auto px-4 py-4 no-scrollbar">
      <!-- Locked-in Winner Banner -->
      <div
        v-if="session.winner"
        class="mb-4 rounded-3xl border border-amber-400/40 bg-gradient-to-br from-amber-400/15 via-zinc-900 to-zinc-900 p-4 text-center"
      >
        <p class="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-amber-300">
          <Trophy class="h-3.5 w-3.5" />
          Tonight's Pick
        </p>
        <div class="mt-2.5 flex items-center gap-3 text-left">
          <img
            v-if="posterUrl(session.winner.poster_path)"
            :src="posterUrl(session.winner.poster_path)!"
            :alt="session.winner.title"
            class="h-20 w-14 shrink-0 rounded-xl object-cover"
          />
          <div class="min-w-0 flex-1">
            <h3 class="truncate text-base font-bold text-white">{{ session.winner.title }}</h3>
            <p class="text-[11px] text-zinc-400">
              {{ session.winner.release_year }}
              <span v-if="session.winner.runtime"> · {{ session.winner.runtime }}m</span>
              · ★ {{ Number(session.winner.vote_average ?? 0).toFixed(1) }}
            </p>
            <button
              type="button"
              class="mt-2 rounded-lg bg-amber-400 px-3 py-1.5 text-[11px] font-bold text-zinc-950 transition hover:bg-amber-300"
              @click="selectedDetail = session.winner"
            >
              Details & Where to Watch
            </button>
          </div>
        </div>
      </div>

      <!-- Actions row -->
      <div class="mb-3 flex items-center gap-2">
        <button
          v-if="session.status === 'finished'"
          type="button"
          class="flex-1 rounded-xl border border-white/10 bg-zinc-900 py-2 text-xs font-semibold text-zinc-200 transition hover:bg-white/10"
          @click="startNewMovieNight('runoff')"
        >
          Start new Movie Night
        </button>
        <button
          v-if="session.status === 'active' && currentCard"
          type="button"
          class="flex-1 rounded-xl border border-white/10 bg-zinc-900 py-2 text-xs font-semibold text-zinc-200 transition hover:bg-white/10"
          @click="viewingResults = false"
        >
          ← Keep swiping
        </button>
        <button
          v-if="!session.winner && topTies.length >= 2"
          type="button"
          class="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-400/15 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-400/25 disabled:opacity-50"
          :disabled="spinningWinner || startingTieBreak"
          @click="spinTieBreaker"
        >
          <Shuffle class="h-3.5 w-3.5" :class="spinningWinner || startingTieBreak ? 'animate-spin' : ''" />
          {{
            startingTieBreak
              ? 'Starting…'
              : spinningWinner
                ? 'Spinning…'
                : isTieBreakRelevant && tieBreakDone
                  ? `Break tie again (${topTies.length})`
                  : `Break tie (${topTies.length})`
          }}
        </button>
      </div>

      <!-- Live Tie-Break Spotlight Card -->
      <div
        v-if="!session.winner && (spinningWinner || isTieBreakRelevant) && activeTieBreak && activeTieBreakMedia"
        class="relative mb-3 overflow-hidden rounded-2xl border p-3 transition-colors duration-200"
        :class="
          spinningWinner
            ? 'border-amber-400/50 bg-gradient-to-br from-amber-400/15 via-zinc-900/95 to-zinc-950 shadow-lg shadow-amber-500/15'
            : 'border-amber-300/60 bg-gradient-to-br from-amber-400/20 via-zinc-900 to-zinc-950 shadow-xl shadow-amber-500/25'
        "
      >
        <div class="mb-2 flex items-center justify-between gap-2">
          <span
            class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider"
            :class="
              spinningWinner
                ? 'bg-amber-400/20 text-amber-200'
                : 'bg-amber-400 text-zinc-950'
            "
          >
            <Shuffle v-if="spinningWinner" class="h-3 w-3 animate-spin" />
            <Sparkles v-else class="h-3 w-3" />
            {{
              spinningWinner
                ? `Breaking ${activeTieBreak.candidate_keys.length}-way tie…`
                : 'Tie-break pick'
            }}
          </span>
          <span v-if="tieBreakTriggerName" class="truncate text-[10px] text-zinc-400">
            Started by {{ tieBreakTriggerName }}
          </span>
        </div>

        <div class="flex items-center gap-3">
          <div class="relative h-16 w-11 shrink-0 overflow-hidden rounded-lg border border-amber-300/30 bg-zinc-800">
            <img
              v-if="posterUrl(activeTieBreakMedia.poster_path)"
              :src="posterUrl(activeTieBreakMedia.poster_path)!"
              :alt="activeTieBreakMedia.title"
              class="h-full w-full object-cover"
            />
            <div
              v-if="tieBreakDone && !spinningWinner"
              :key="`tb-shimmer-${tieBreakBurstKey}`"
              class="spin-shimmer pointer-events-none absolute inset-0"
            />
          </div>

          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-bold text-white">{{ activeTieBreakMedia.title }}</p>
            <p class="mt-0.5 text-[11px] text-zinc-400">
              {{ activeTieBreakMedia.release_year }}
              <span v-if="activeTieBreakMedia.runtime"> · {{ activeTieBreakMedia.runtime }}m</span>
              · ★ {{ Number(activeTieBreakMedia.vote_average ?? 0).toFixed(1) }}
            </p>
            <div v-if="spinningWinner" class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                class="h-full rounded-full bg-gradient-to-r from-amber-300 to-amber-500 transition-[width] duration-75 ease-linear"
                :style="{ width: `${Math.round(tieBreakProgress * 100)}%` }"
              />
            </div>
          </div>

          <button
            v-if="tieBreakDone && !spinningWinner"
            type="button"
            :disabled="actionBusy"
            class="shrink-0 rounded-xl bg-amber-400 px-3 py-1.5 text-[11px] font-bold text-zinc-950 shadow-md shadow-amber-500/30 transition hover:bg-amber-300 disabled:opacity-40"
            @click="lockWinner(activeTieBreakMedia)"
          >
            Lock in
          </button>
        </div>
      </div>

      <!-- Ranked List -->
      <div class="space-y-2 pb-6">
        <div
          v-for="(entry, idx) in rankedResults"
          :key="entry.key"
          :data-result-key="entry.key"
          class="flex items-center gap-3 rounded-2xl border p-2.5 transition-all duration-150"
          :class="
            isTieBreakHighlighted(entry.key)
              ? 'scale-[1.02] border-amber-300 bg-amber-400/25 ring-2 ring-amber-400 shadow-xl shadow-amber-500/30'
              : entry.isUnanimousYes
                ? 'border-emerald-400/35 bg-emerald-500/10'
                : entry.noCount > 0
                  ? 'border-white/5 bg-zinc-900/40 opacity-65'
                  : 'border-white/10 bg-zinc-900/80'
          "
        >
          <button
            type="button"
            class="h-16 w-11 shrink-0 overflow-hidden rounded-lg bg-zinc-800"
            @click="selectedDetail = entry.media"
          >
            <img
              v-if="posterUrl(entry.media.poster_path)"
              :src="posterUrl(entry.media.poster_path)!"
              :alt="entry.media.title"
              class="h-full w-full object-cover"
            />
          </button>

          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-[10px] font-bold text-zinc-500">#{{ idx + 1 }}</span>
              <span
                v-if="isTieBreakPicked(entry.key)"
                class="rounded-full bg-amber-400 px-1.5 py-0.5 text-[9px] font-bold uppercase text-zinc-950"
              >
                Tie-break pick
              </span>
              <span
                v-else-if="entry.isUnanimousYes"
                class="rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-300"
              >
                Unanimous
              </span>
              <span
                v-else-if="entry.noCount > 0"
                class="rounded-full bg-rose-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-rose-300"
              >
                Vetoed
              </span>
              <span
                v-if="!session.winner && topTies.length >= 2 && topTieKeys.has(entry.key) && !isTieBreakPicked(entry.key)"
                class="rounded-full border border-amber-400/40 bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200"
              >
                Tied
              </span>
            </div>
            <p class="truncate text-sm font-semibold text-white">{{ entry.media.title }}</p>
            <div class="mt-1 flex flex-wrap gap-1">
              <span
                v-for="uid in participantIds"
                :key="uid"
                class="inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium"
                :class="voteChipClass(entry.votesByUser[uid])"
              >
                {{ memberNameById.get(uid) ?? 'Member' }} {{ voteSymbol(entry.votesByUser[uid]) }}
              </span>
            </div>
          </div>

          <button
            v-if="!session.winner"
            type="button"
            :disabled="actionBusy"
            class="shrink-0 rounded-xl px-2.5 py-1.5 text-[11px] font-bold transition disabled:opacity-40"
            :class="
              isTieBreakPicked(entry.key)
                ? 'bg-amber-400 text-zinc-950 shadow-md shadow-amber-500/30 hover:bg-amber-300'
                : 'bg-amber-400/20 text-amber-200 hover:bg-amber-400 hover:text-zinc-950'
            "
            @click="lockWinner(entry.media)"
          >
            {{ isTieBreakPicked(entry.key) ? 'Lock in' : 'Pick' }}
          </button>
        </div>
      </div>
    </div>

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

<style scoped>
.spin-reel-mask {
  -webkit-mask-image: linear-gradient(to right, transparent 0%, black 18%, black 82%, transparent 100%);
  mask-image: linear-gradient(to right, transparent 0%, black 18%, black 82%, transparent 100%);
}

@keyframes spin-spark-burst {
  0% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.3) rotate(0deg);
  }
  18% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    transform: translate(calc(-50% + var(--dx)), calc(-50% + var(--dy))) scale(1.05) rotate(var(--rot));
  }
}

.spin-spark {
  animation: spin-spark-burst 820ms cubic-bezier(0.16, 1, 0.3, 1) var(--delay, 0ms) both;
}

@keyframes spin-winner-ring-pop {
  0% {
    opacity: 0.95;
    transform: scale(0.95);
  }
  100% {
    opacity: 0;
    transform: scale(1.28);
  }
}

.spin-winner-ring {
  animation: spin-winner-ring-pop 680ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

@keyframes spin-shimmer-sweep {
  0% {
    transform: translateX(-130%) skewX(-20deg);
    opacity: 0;
  }
  20% {
    opacity: 1;
  }
  100% {
    transform: translateX(160%) skewX(-20deg);
    opacity: 0;
  }
}

.spin-shimmer {
  background: linear-gradient(
    90deg,
    transparent 0%,
    rgba(254, 243, 199, 0.08) 35%,
    rgba(253, 224, 71, 0.45) 50%,
    rgba(254, 243, 199, 0.08) 65%,
    transparent 100%
  );
  animation: spin-shimmer-sweep 760ms ease-out 80ms both;
}
</style>
