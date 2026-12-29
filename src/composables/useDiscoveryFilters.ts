import { computed, ref } from 'vue'
import type { DiscoveryFilters } from '../types'
import { hasActiveDiscoveryFilters, normalizeDiscoveryFilters } from '../lib/recommender'

export const DEFAULT_FILTERS: DiscoveryFilters = {
  eras: [],
  maxRuntime: null,
  languages: [],
  watchProviders: [],
}

export const ERA_LABELS: Record<string, string> = {
  '2020s': '2020s',
  '2010s': '2010s',
  '2000s': '2000s',
  classics: 'Classics',
}

export const LANG_LABELS: Record<string, string> = {
  en: 'English',
  'non-en': 'Non-English',
  ko: 'Korean',
  ja: 'Japanese',
  es: 'Spanish',
  fr: 'French',
}

export const PROVIDER_LABELS: Record<number, string> = {
  8: 'Netflix',
  9: 'Prime Video',
  337: 'Disney+',
  350: 'Apple TV+',
  1899: 'Max',
  15: 'Hulu',
}

export interface ActiveFilterChip {
  key: string
  kind: 'genre' | 'era' | 'runtime' | 'language' | 'provider'
  value: string | number
  label: string
}

export function useDiscoveryFilters() {
  const boostedGenres = ref<string[]>([])
  const discoveryFilters = ref<DiscoveryFilters>({ ...DEFAULT_FILTERS })

  const hasActiveTune = computed(
    () =>
      boostedGenres.value.length > 0 ||
      hasActiveDiscoveryFilters(discoveryFilters.value)
  )

  const activeFilterChips = computed<ActiveFilterChip[]>(() => {
    const chips: ActiveFilterChip[] = []
    for (const g of boostedGenres.value) {
      chips.push({ key: `genre:${g}`, kind: 'genre', value: g, label: g })
    }
    const f = discoveryFilters.value
    for (const era of f.eras ?? []) {
      chips.push({
        key: `era:${era}`,
        kind: 'era',
        value: era,
        label: ERA_LABELS[era] ?? era,
      })
    }
    if (f.maxRuntime !== null && f.maxRuntime !== undefined) {
      chips.push({
        key: 'runtime',
        kind: 'runtime',
        value: f.maxRuntime,
        label: `≤ ${f.maxRuntime}m`,
      })
    }
    for (const lang of f.languages ?? []) {
      chips.push({
        key: `lang:${lang}`,
        kind: 'language',
        value: lang,
        label: LANG_LABELS[lang] ?? lang.toUpperCase(),
      })
    }
    for (const pid of f.watchProviders ?? []) {
      chips.push({
        key: `prov:${pid}`,
        kind: 'provider',
        value: pid,
        label: PROVIDER_LABELS[pid] ?? `Provider ${pid}`,
      })
    }
    return chips
  })

  function loadFiltersForProfile(profileId: string) {
    try {
      const savedBoost = localStorage.getItem(`swiper:boosted:${profileId}`)
      boostedGenres.value = savedBoost ? JSON.parse(savedBoost) : []
    } catch {
      boostedGenres.value = []
    }
    try {
      const savedFilters = localStorage.getItem(`swiper:filters:${profileId}`)
      discoveryFilters.value = savedFilters
        ? normalizeDiscoveryFilters(JSON.parse(savedFilters) as DiscoveryFilters)
        : { ...DEFAULT_FILTERS }
    } catch {
      discoveryFilters.value = { ...DEFAULT_FILTERS }
    }
  }

  function saveFiltersForProfile(
    profileId: string,
    selected: string[],
    nextFilters: DiscoveryFilters
  ) {
    localStorage.setItem(`swiper:boosted:${profileId}`, JSON.stringify(selected))
    localStorage.setItem(
      `swiper:filters:${profileId}`,
      JSON.stringify(normalizeDiscoveryFilters(nextFilters))
    )
  }

  function getFiltersAfterRemovingChip(chip: ActiveFilterChip): {
    genres: string[]
    filters: DiscoveryFilters
  } {
    let nextGenres = [...boostedGenres.value]
    const nextFilters: DiscoveryFilters = {
      eras: [...(discoveryFilters.value.eras ?? [])],
      maxRuntime: discoveryFilters.value.maxRuntime ?? null,
      languages: [...(discoveryFilters.value.languages ?? [])],
      watchProviders: [...(discoveryFilters.value.watchProviders ?? [])],
    }
    if (chip.kind === 'genre') {
      nextGenres = nextGenres.filter((g) => g !== chip.value)
    } else if (chip.kind === 'era') {
      nextFilters.eras = nextFilters.eras?.filter((e) => e !== chip.value)
    } else if (chip.kind === 'runtime') {
      nextFilters.maxRuntime = null
    } else if (chip.kind === 'language') {
      nextFilters.languages = nextFilters.languages?.filter((l) => l !== chip.value)
    } else if (chip.kind === 'provider') {
      nextFilters.watchProviders = nextFilters.watchProviders?.filter(
        (p) => p !== chip.value
      )
    }
    return { genres: nextGenres, filters: nextFilters }
  }

  function resetFilters() {
    boostedGenres.value = []
    discoveryFilters.value = { ...DEFAULT_FILTERS }
  }

  return {
    boostedGenres,
    discoveryFilters,
    hasActiveTune,
    activeFilterChips,
    loadFiltersForProfile,
    saveFiltersForProfile,
    getFiltersAfterRemovingChip,
    resetFilters,
  }
}
