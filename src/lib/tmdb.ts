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
  seedMovies?: number[]
  seedTv?: number[]
}

export interface EnrichedMetadata {
  media_type: MediaType
  tmdb_id: number
  keywords: string[]
  cast: string[]
  directors: string[]
  runtime: number | null
  original_language: string
}

export async function fetchMediaCatalog(
  mediaType: MediaFilter,
  options: CatalogRequestOptions = {}
): Promise<CatalogResponse> {
  const { page = 1, genres = [], seedMovies = [], seedTv = [] } = options
  try {
    const { data, error } = await supabase.functions.invoke('tmdb-proxy', {
      body: { mediaType, page, genres, seedMovies, seedTv },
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
