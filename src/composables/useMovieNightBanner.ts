import { computed, onUnmounted, ref, watch, type Ref } from 'vue'
import type { RealtimeChannel } from '@supabase/supabase-js'
import type { MovieNightSession, Profile } from '../types'
import { supabase } from '../lib/supabase'
import {
  isLiveSpinInProgress,
  isRecentFinishedSession,
  pickBannerSessions,
} from '../lib/movieNight'

const DISMISSED_MOVIE_NIGHT_KEY = 'swiper_dismissed_movie_night_key'

function readDismissedKey(): string | null {
  try {
    return typeof localStorage !== 'undefined'
      ? localStorage.getItem(DISMISSED_MOVIE_NIGHT_KEY)
      : null
  } catch {
    return null
  }
}

export function useMovieNightBanner(activeProfile: Ref<Profile | null>) {
  const activeMovieNight = ref<MovieNightSession | null>(null)
  const recentFinishedMovieNight = ref<MovieNightSession | null>(null)
  const dismissedFinishedKey = ref<string | null>(readDismissedKey())
  const nowTick = ref(Date.now())

  let movieNightChannel: RealtimeChannel | null = null
  let nowTickTimer: ReturnType<typeof setInterval> | null = null
  let liveSpinEndTimer: ReturnType<typeof setTimeout> | null = null

  function scheduleLiveSpinFlip(session: MovieNightSession | null) {
    if (liveSpinEndTimer) {
      clearTimeout(liveSpinEndTimer)
      liveSpinEndTimer = null
    }
    if (!session || !isLiveSpinInProgress(session, Date.now()) || !session.spin?.ends_at) {
      return
    }
    const remainingMs = Date.parse(session.spin.ends_at) - Date.now()
    if (remainingMs > 0) {
      liveSpinEndTimer = setTimeout(() => {
        liveSpinEndTimer = null
        nowTick.value = Date.now()
      }, remainingMs + 100)
    }
  }

  function cleanupMovieNightChannel() {
    if (movieNightChannel) {
      supabase.removeChannel(movieNightChannel)
      movieNightChannel = null
    }
    if (liveSpinEndTimer) {
      clearTimeout(liveSpinEndTimer)
      liveSpinEndTimer = null
    }
  }

  async function syncMovieNightSession() {
    cleanupMovieNightChannel()
    const profile = activeProfile.value
    if (!profile) {
      activeMovieNight.value = null
      recentFinishedMovieNight.value = null
      return
    }

    nowTick.value = Date.now()

    const { data } = await supabase
      .from('movie_night_sessions')
      .select('*')
      .eq('profile_id', profile.id)
      .in('status', ['lobby', 'active', 'finished'])
      .order('updated_at', { ascending: false })
      .limit(5)

    const rows = (data as MovieNightSession[] | null) ?? []
    const picked = pickBannerSessions(rows, nowTick.value)
    activeMovieNight.value = picked.active
    recentFinishedMovieNight.value = picked.recentFinished
    scheduleLiveSpinFlip(picked.recentFinished)

    movieNightChannel = supabase
      .channel(`movie-night-banner:${profile.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'movie_night_sessions',
          filter: `profile_id=eq.${profile.id}`,
        },
        (payload) => {
          nowTick.value = Date.now()
          if (payload.eventType === 'DELETE') {
            const oldId = (payload.old as Partial<MovieNightSession>)?.id
            if (oldId && activeMovieNight.value?.id === oldId) {
              activeMovieNight.value = null
            }
            if (oldId && recentFinishedMovieNight.value?.id === oldId) {
              recentFinishedMovieNight.value = null
            }
            return
          }
          const row = payload.new as MovieNightSession
          if (row.status === 'lobby' || row.status === 'active') {
            activeMovieNight.value = row
          } else if (row.status === 'finished') {
            if (activeMovieNight.value?.id === row.id) {
              activeMovieNight.value = null
            }
            if (isRecentFinishedSession(row, nowTick.value)) {
              recentFinishedMovieNight.value = row
              scheduleLiveSpinFlip(row)
            }
          } else {
            if (activeMovieNight.value?.id === row.id) {
              activeMovieNight.value = null
            }
            if (recentFinishedMovieNight.value?.id === row.id) {
              recentFinishedMovieNight.value = null
            }
          }
        }
      )
      .subscribe()
  }

  function handleVisibilityChange() {
    if (document.visibilityState === 'visible') {
      nowTick.value = Date.now()
      void syncMovieNightSession()
    }
  }

  document.addEventListener('visibilitychange', handleVisibilityChange)
  nowTickTimer = setInterval(() => {
    nowTick.value = Date.now()
  }, 60000)

  watch(
    () => activeProfile.value?.id,
    () => {
      void syncMovieNightSession()
    },
    { immediate: true }
  )

  onUnmounted(() => {
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    if (nowTickTimer) {
      clearInterval(nowTickTimer)
      nowTickTimer = null
    }
    cleanupMovieNightChannel()
  })

  const visibleRecentFinished = computed<MovieNightSession | null>(() => {
    if (activeMovieNight.value) return null
    const recent = recentFinishedMovieNight.value
    if (!recent) return null
    if (!isRecentFinishedSession(recent, nowTick.value)) return null
    const key = `${recent.id}:${recent.updated_at}`
    if (key === dismissedFinishedKey.value) return null
    return recent
  })

  const isRecentLiveSpin = computed(() =>
    visibleRecentFinished.value
      ? isLiveSpinInProgress(visibleRecentFinished.value, nowTick.value)
      : false
  )

  function dismissRecentFinished() {
    const recent = visibleRecentFinished.value
    if (!recent) return
    const key = `${recent.id}:${recent.updated_at}`
    dismissedFinishedKey.value = key
    try {
      localStorage.setItem(DISMISSED_MOVIE_NIGHT_KEY, key)
    } catch {
      // localStorage unavailable
    }
  }

  function onMovieNightSessionChanged(next: MovieNightSession | null) {
    nowTick.value = Date.now()
    if (!next) {
      activeMovieNight.value = null
      return
    }
    if (next.status === 'lobby' || next.status === 'active') {
      activeMovieNight.value = next
      return
    }
    if (next.status === 'finished') {
      if (activeMovieNight.value?.id === next.id) {
        activeMovieNight.value = null
      }
      if (isRecentFinishedSession(next, nowTick.value)) {
        recentFinishedMovieNight.value = next
        scheduleLiveSpinFlip(next)
      }
      return
    }
    if (activeMovieNight.value?.id === next.id) {
      activeMovieNight.value = null
    }
    if (recentFinishedMovieNight.value?.id === next.id) {
      recentFinishedMovieNight.value = null
    }
  }

  return {
    activeMovieNight,
    visibleRecentFinished,
    isRecentLiveSpin,
    nowTick,
    dismissRecentFinished,
    onMovieNightSessionChanged,
    syncMovieNightSession,
  }
}
