import { computed, ref, type Ref } from 'vue'
import type { RealtimeChannel } from '@supabase/supabase-js'
import type {
  MediaItem,
  MovieNightFilters,
  MovieNightSession,
  MovieNightSpin,
  Profile,
} from '../types'
import { supabase } from '../lib/supabase'
import { posterUrl } from '../lib/tmdb'
import {
  REEL_CARD_WIDTH,
  REEL_STEP,
  buildQuickSpinPlan,
  buildRunoffDeck,
  getQuickSpinFrame,
  resolveSpinReel,
  type RunoffEntry,
} from '../lib/movieNight'

export interface SparkParticle {
  id: number
  dx: string
  dy: string
  rot: string
  delay: string
  color: string
  size: string
  round: boolean
}

export interface UseMovieNightQuickSpinOptions {
  profile: Ref<Profile>
  currentUserId: Ref<string>
  isPersonal: Ref<boolean>
  memberNameById: Ref<Map<string, string>>
  setupMode: Ref<'runoff' | 'spin'>
  setupFilters: Ref<MovieNightFilters>
  matchEntries: Ref<RunoffEntry[]>
  session: Ref<MovieNightSession | null>
  phase: Ref<'setup' | 'spin' | 'lobby' | 'runoff' | 'results'>
  errorMsg: Ref<string>
  initialIsSpin: boolean
  serverClockOffsetMs: Ref<number | null>
  applySessionFilters: (filters?: Partial<MovieNightFilters> | null) => void
  onSessionChanged: (session: MovieNightSession) => void
}

export function isValidQuickSpin(value: unknown): value is MovieNightSpin {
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

export function useMovieNightQuickSpin(options: UseMovieNightQuickSpinOptions) {
  const {
    profile,
    currentUserId,
    isPersonal,
    memberNameById,
    setupMode,
    setupFilters,
    matchEntries,
    session,
    phase,
    errorMsg,
    serverClockOffsetMs,
    applySessionFilters,
    onSessionChanged,
  } = options

  const spinWinner = ref<MediaItem | null>(null)
  const spinReel = ref<MediaItem[]>([])
  const spinActiveIndex = ref(0)
  const spinOffsetX = ref(0)
  const spinTickPulse = ref(false)
  const spinBurstKey = ref(0)
  const spinPoolSize = ref(0)
  const startingQuickSpin = ref(false)
  const quickSpinning = ref(false)
  const showSpinResult = ref(options.initialIsSpin)
  const spinSettled = ref(false)
  const activeQuickSpinId = ref<string | null>(null)
  const activeQuickSpin = ref<MovieNightSpin | null>(null)
  const spaceOnlineUserIds = ref<Set<string>>(new Set([currentUserId.value]))

  let spaceChannel: RealtimeChannel | null = null
  let spacePollTimer: ReturnType<typeof setInterval> | null = null
  let quickSpinRaf: number | null = null
  let quickSpinTickTimer: ReturnType<typeof setTimeout> | null = null
  let quickSpinFallbackTimer: ReturnType<typeof setTimeout> | null = null
  let quickSpinStartFallbackTimer: ReturnType<typeof setTimeout> | null = null
  let quickSpinPendingDbTimer: ReturnType<typeof setTimeout> | null = null
  const spaceMountMs = Date.now()

  const spinSparks = computed<SparkParticle[]>(() => {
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
    const base = -(REEL_CARD_WIDTH / 2) - spinOffsetX.value
    return `translate3d(${base}px, 0, 0)`
  })

  const quickSpinTriggerName = computed<string | null>(() => {
    if (isPersonal.value || !activeQuickSpin.value?.triggered_by) return null
    return memberNameById.value.get(activeQuickSpin.value.triggered_by) ?? 'Member'
  })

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

  function resetQuickSpinState() {
    cancelQuickSpin()
    showSpinResult.value = false
    activeQuickSpinId.value = null
    activeQuickSpin.value = null
    spinWinner.value = null
    spinReel.value = []
    spinSettled.value = false
    spinActiveIndex.value = 0
    spinOffsetX.value = 0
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
      quickSpinFallbackTimer = setTimeout(
        finishSpin,
        prefersReduced ? Math.min(remaining, 150) : remaining
      )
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
      onSessionChanged(incoming)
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
            onSessionChanged(incoming)
            playQuickSpin(spin, incoming.deck ?? [], 220)
          }
        }, 180)
        return
      }
      session.value = incoming
      onSessionChanged(incoming)
      playQuickSpin(spin, incoming.deck ?? [], 0)
      return
    }

    const approxNow = Date.now() + (serverClockOffsetMs.value ?? 0)
    const startedMs = spin.started_at ? Date.parse(spin.started_at) : NaN
    const endsMs = spin.ends_at
      ? Date.parse(spin.ends_at)
      : Number.isFinite(startedMs)
        ? startedMs + spin.duration_ms
        : NaN

    session.value = incoming
    applySessionFilters(incoming.filters)
    onSessionChanged(incoming)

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
      .eq('profile_id', profile.value.id)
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
      .channel(`movie-night-space:${profile.value.id}`, {
        config: {
          presence: { key: currentUserId.value },
          broadcast: { self: true },
        },
      })
      .on('presence', { event: 'sync' }, () => {
        if (!spaceChannel) return
        const state = spaceChannel.presenceState()
        const ids = new Set<string>(Object.keys(state))
        ids.add(currentUserId.value)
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
          filter: `profile_id=eq.${profile.value.id}`,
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
            user_id: currentUserId.value,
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

  async function runQuickSpin() {
    if (startingQuickSpin.value || quickSpinning.value) return
    const pool = buildRunoffDeck(matchEntries.value, { ...setupFilters.value, deckSize: null })
    if (pool.length === 0) {
      errorMsg.value = 'No matches fit those filters.'
      return
    }

    const plan = buildQuickSpinPlan(pool)
    if (!plan) return

    startingQuickSpin.value = true
    errorMsg.value = ''

    const { data, error } = await supabase.rpc('start_movie_night_spin', {
      p_profile_id: profile.value.id,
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
        serverClockOffsetMs.value = serverMs - Date.now()
      }
    }

    const nextSession = res.session
    const nextSpin = nextSession.spin!
    session.value = nextSession
    showSpinResult.value = true
    onSessionChanged(nextSession)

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
        const approxNow = Date.now() + (serverClockOffsetMs.value ?? 0)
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
          _sender: currentUserId.value,
        },
      })
    }
  }

  return {
    spinWinner,
    spinReel,
    spinActiveIndex,
    spinOffsetX,
    spinTickPulse,
    spinBurstKey,
    spinPoolSize,
    startingQuickSpin,
    quickSpinning,
    showSpinResult,
    spinSettled,
    activeQuickSpinId,
    activeQuickSpin,
    spaceOnlineUserIds,
    spinSparks,
    spinDisplayItem,
    reelTrackTransform,
    quickSpinTriggerName,
    cancelQuickSpin,
    resetQuickSpinState,
    syncQuickSpinFromSession,
    refreshLatestQuickSpin,
    setupSpaceChannel,
    cleanupSpaceChannel,
    runQuickSpin,
  }
}
