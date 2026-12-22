import type {
  DiscoveryFilters,
  MediaDetails,
  MediaFilter,
  MediaItem,
  MediaType,
} from '../types'
import { supabase } from './supabase'
import { MOCK_CATALOG } from './mockCatalog'

export interface CatalogResponse {
  mode: 'tmdb' | 'mock'
  page: number
  items: MediaItem[]
}

export interface ApiDiscoverFilters {
  minYear?: number
  maxYear?: number
  maxRuntime?: number
  language?: string
  watchProviders?: number[]
  watchRegion?: string
}

export interface CatalogRequestOptions {
  page?: number
  genres?: string[]
  boostedGenres?: string[]
  excludeGenres?: string[]
  seedMovies?: number[]
  seedTv?: number[]
  memberSeedMovies?: number[][]
  memberSeedTv?: number[][]
  excludeKeys?: string[]
  filters?: DiscoveryFilters
}

export interface ForYouSeed {
  id: number
  title: string
}

export interface ForYouRequestOptions {
  page?: number
  genres?: string[]
  excludeGenres?: string[]
  seedMovies?: ForYouSeed[]
  seedTv?: ForYouSeed[]
  memberSeedMovies?: number[][]
  memberSeedTv?: number[][]
  excludeKeys?: string[]
  filters?: DiscoveryFilters
}

export interface EnrichedMetadata {
  media_type: MediaType
  tmdb_id: number
  keywords: string[]
  cast: string[]
  directors: string[]
  writers: string[]
  studios: string[]
  runtime: number | null
  vote_count: number | null
  original_language: string
}

export function detectUserRegion(): string {
  try {
    const lang = typeof navigator !== 'undefined' ? navigator.language || '' : ''
    const parts = lang.split(/[-_]/)
    const region = parts[1]?.toUpperCase()
    if (region && /^[A-Z]{2}$/.test(region)) return region
  } catch {
    // ignore
  }
  return 'US'
}

export function toApiDiscoverFilters(filters?: DiscoveryFilters): ApiDiscoverFilters | undefined {
  if (!filters) return undefined
  const out: ApiDiscoverFilters = {}
  if (filters.era === '2020s') {
    out.minYear = 2020
  } else if (filters.era === '2010s+') {
    out.minYear = 2010
  } else if (filters.era === '2000s') {
    out.minYear = 2000
    out.maxYear = 2009
  } else if (filters.era === 'classics') {
    out.maxYear = 1999
  }
  if (typeof filters.maxRuntime === 'number' && filters.maxRuntime > 0) {
    out.maxRuntime = filters.maxRuntime
  }
  if (filters.language && filters.language !== 'any') {
    out.language = filters.language
  }
  if (filters.watchProviders && filters.watchProviders.length > 0) {
    out.watchProviders = filters.watchProviders
    out.watchRegion = detectUserRegion()
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export async function fetchMediaCatalog(
  mediaType: MediaFilter,
  options: CatalogRequestOptions = {}
): Promise<CatalogResponse> {
  const {
    page = 1,
    genres = [],
    boostedGenres = [],
    excludeGenres = [],
    seedMovies = [],
    seedTv = [],
    memberSeedMovies = [],
    memberSeedTv = [],
    excludeKeys = [],
    filters,
  } = options
  const apiFilters = toApiDiscoverFilters(filters)
  try {
    const { data, error } = await supabase.functions.invoke('tmdb-proxy', {
      body: {
        mediaType,
        page,
        genres,
        boostedGenres,
        excludeGenres,
        seedMovies,
        seedTv,
        memberSeedMovies,
        memberSeedTv,
        excludeKeys,
        ...(apiFilters ? { filters: apiFilters } : {}),
      },
    })
    if (!error && Array.isArray(data?.items) && data.items.length > 0) {
      return {
        mode: data.mode === 'tmdb' ? 'tmdb' : 'mock',
        page: Number(data.page ?? page),
        items: data.items as MediaItem[],
      }
    }
    if (!error && data?.mode === 'tmdb' && Array.isArray(data?.items)) {
      return {
        mode: 'tmdb',
        page: Number(data.page ?? page),
        items: data.items as MediaItem[],
      }
    }
  } catch {
    // Gracefully fall back to curated local mock catalog if Edge Function is unavailable
  }

  return {
    mode: 'mock',
    page: 1,
    items:
      page === 1
        ? MOCK_CATALOG.filter((item) =>
            mediaType === 'both' ? true : item.media_type === mediaType
          )
        : [],
  }
}

export async function fetchForYouCatalog(
  mediaType: MediaFilter,
  options: ForYouRequestOptions = {}
): Promise<CatalogResponse> {
  const {
    page = 1,
    genres = [],
    excludeGenres = [],
    seedMovies = [],
    seedTv = [],
    memberSeedMovies = [],
    memberSeedTv = [],
    excludeKeys = [],
    filters,
  } = options
  const apiFilters = toApiDiscoverFilters(filters)
  try {
    const { data, error } = await supabase.functions.invoke('tmdb-proxy', {
      body: {
        action: 'for_you',
        mediaType,
        page,
        genres,
        excludeGenres,
        seedMovies,
        seedTv,
        memberSeedMovies,
        memberSeedTv,
        excludeKeys,
        ...(apiFilters ? { filters: apiFilters } : {}),
      },
    })
    if (!error && Array.isArray(data?.items)) {
      return {
        mode: data.mode === 'tmdb' ? 'tmdb' : 'mock',
        page: Number(data.page ?? page),
        items: data.items as MediaItem[],
      }
    }
  } catch {
    // Non-fatal: caller falls back to already-loaded catalog
  }

  return {
    mode: 'mock',
    page: 1,
    items: [],
  }
}

export async function searchMediaCatalog(
  query: string,
  mediaType: MediaFilter = 'both'
): Promise<{ mode: 'tmdb' | 'mock'; items: MediaItem[] }> {
  const cleaned = query.trim()
  if (!cleaned) return { mode: 'tmdb', items: [] }
  try {
    const { data, error } = await supabase.functions.invoke('tmdb-proxy', {
      body: { action: 'search', query: cleaned, mediaType, page: 1 },
    })
    if (!error && Array.isArray(data?.items)) {
      return {
        mode: data.mode === 'tmdb' ? 'tmdb' : 'mock',
        items: data.items as MediaItem[],
      }
    }
  } catch {
    // Fall back to searching mock catalog
  }

  const q = cleaned.toLowerCase()
  const items = MOCK_CATALOG.filter((item) => {
    if (mediaType !== 'both' && item.media_type !== mediaType) return false
    return (
      item.title.toLowerCase().includes(q) ||
      item.genres.some((g) => g.toLowerCase().includes(q)) ||
      item.directors?.some((d) => d.toLowerCase().includes(q)) ||
      item.cast?.some((c) => c.toLowerCase().includes(q))
    )
  })
  return { mode: 'mock', items }
}

const detailsCache = new Map<string, MediaDetails>()

export async function fetchMediaDetails(
  mediaType: MediaType,
  tmdbId: number,
  region = detectUserRegion()
): Promise<MediaDetails | null> {
  const key = `${mediaType}:${tmdbId}:${region}`
  const cached = detailsCache.get(key)
  if (cached) return cached

  try {
    const { data, error } = await supabase.functions.invoke('tmdb-proxy', {
      body: { action: 'details', media_type: mediaType, tmdb_id: tmdbId, region },
    })
    if (!error && data?.details) {
      const details = data.details as MediaDetails
      detailsCache.set(key, details)
      return details
    }
  } catch {
    // Non-fatal: modal still displays local snapshot metadata
  }
  return null
}

export async function enrichMediaBatch(
  items: Array<{ media_type: MediaType; tmdb_id: number }>
): Promise<EnrichedMetadata[]> {
  if (items.length === 0) return []
  try {
    const { data, error } = await supabase.functions.invoke('tmdb-proxy', {
      body: { action: 'enrich', items: items.slice(0, 12) },
    })
    if (!error && Array.isArray(data?.enriched)) {
      return data.enriched as EnrichedMetadata[]
    }
  } catch {
    // Non-fatal: cards still render and score cleanly without enrichment
  }
  return []
}

export function posterUrl(path: string | null): string | null {
  if (!path) return null
  if (path.startsWith('http')) return path
  return `https://image.tmdb.org/t/p/w780${path}`
}

export function providerLogoUrl(path: string | null): string | null {
  if (!path) return null
  if (path.startsWith('http')) return path
  return `https://image.tmdb.org/t/p/w92${path}`
}
