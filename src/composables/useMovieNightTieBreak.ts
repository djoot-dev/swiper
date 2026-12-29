import { computed, ref, type Ref } from 'vue'
import type { MediaItem, MovieNightSession, MovieNightTieBreak } from '../types'
import { supabase } from '../lib/supabase'
import {
  areSameTieCandidates,
  buildTieBreakPlan,
  getTieBreakFrame,
  type RankedMovieNightItem,
} from '../lib/movieNight'

export interface UseMovieNightTieBreakOptions {
  session: Ref<MovieNightSession | null>
  viewingResults: Ref<boolean>
  isPersonal: Ref<boolean>
  topTies: Ref<RankedMovieNightItem[]>
  deckByKey: Ref<Map<string, MediaItem>>
  memberNameById: Ref<Map<string, string>>
  errorMsg: Ref<string>
  serverClockOffsetMs: Ref<number | null>
  hasChannel: () => boolean
  broadcastEvent: (event: string, payload: Record<string, unknown>) => unknown
  refreshSessionAndVotes: (sessionId: string) => Promise<void>
  scrollToResult: (key: string) => Promise<void>
}

export function isValidTieBreak(value: unknown): value is MovieNightTieBreak {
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

export function useMovieNightTieBreak(options: UseMovieNightTieBreakOptions) {
  const {
    session,
    viewingResults,
    isPersonal,
    topTies,
    deckByKey,
    memberNameById,
    errorMsg,
    serverClockOffsetMs,
    hasChannel,
    broadcastEvent,
    refreshSessionAndVotes,
    scrollToResult,
  } = options

  const startingTieBreak = ref(false)
  const spinningWinner = ref(false)
  const highlightedKey = ref<string | null>(null)
  const tieBreakDone = ref(false)
  const activeTieBreakId = ref<string | null>(null)
  const activeTieBreak = ref<MovieNightTieBreak | null>(null)
  const tieBreakProgress = ref(0)
  const tieBreakBurstKey = ref(0)

  let tieBreakRaf: number | null = null
  let tieBreakStartFallbackTimer: ReturnType<typeof setTimeout> | null = null
  let tieBreakPendingDbTimer: ReturnType<typeof setTimeout> | null = null
  let tieBreakReducedTimer: ReturnType<typeof setTimeout> | null = null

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

    const approxNow = Date.now() + (serverClockOffsetMs.value ?? 0)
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

  function handleTieBreakBroadcast(tb: unknown) {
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
        serverClockOffsetMs.value = serverMs - Date.now()
      }
    }

    const tb = res.tiebreak
    session.value = { ...session.value, tiebreak: tb }

    if (activeTieBreakId.value === tb.id) {
      startingTieBreak.value = false
      return
    }

    if (isPersonal.value || !hasChannel()) {
      startingTieBreak.value = false
      playTieBreak(tb, 0)
      return
    }

    if (tieBreakStartFallbackTimer) clearTimeout(tieBreakStartFallbackTimer)
    tieBreakStartFallbackTimer = setTimeout(() => {
      tieBreakStartFallbackTimer = null
      if (activeTieBreakId.value !== tb.id) {
        startingTieBreak.value = false
        const approxNow = Date.now() + (serverClockOffsetMs.value ?? 0)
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

  return {
    startingTieBreak,
    spinningWinner,
    highlightedKey,
    tieBreakDone,
    activeTieBreakId,
    activeTieBreak,
    tieBreakProgress,
    tieBreakBurstKey,
    isTieBreakRelevant,
    activeTieBreakMedia,
    tieBreakTriggerName,
    isTieBreakPicked,
    isTieBreakHighlighted,
    cancelTieBreakAnimation,
    resetTieBreakState,
    syncTieBreakFromSession,
    handleTieBreakBroadcast,
    spinTieBreaker,
  }
}
