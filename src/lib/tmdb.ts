import type { MediaFilter, MediaItem, MediaType } from '../types'
import { supabase } from './supabase'
import { MOCK_CATALOG } from './mockCatalog'

export interface CatalogResponse {
  mode: 'tmdb' | 'mock'
  page: number
  items: MediaItem[]
}

export interface CatalogRequestOptions {
  page?: number
  genres?: string[]
  excludeGenres?: string[]
  seedMovies?: number[]
  seedTv?: number[]
  memberSeedMovies?: number[][]
  memberSeedTv?: number[][]
  excludeKeys?: string[]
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

export async function fetchMediaCatalog(
  mediaType: MediaFilter,
  options: CatalogRequestOptions = {}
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
  } = options
  try {
    const { data, error } = await supabase.functions.invoke('tmdb-proxy', {
      body: {
        mediaType,
        page,
        genres,
        excludeGenres,
        seedMovies,
        seedTv,
        memberSeedMovies,
        memberSeedTv,
        excludeKeys,
      },
    })
    if (!error && Array.isArray(data?.items) && data.items.length > 0) {
      return {
        mode: data.mode === 'tmdb' ? 'tmdb' : 'mock',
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
  } = options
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
