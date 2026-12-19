import type { MediaFilter, MediaItem } from '../types'
import { supabase } from './supabase'
import { MOCK_CATALOG } from './mockCatalog'

export interface CatalogResponse {
  mode: 'tmdb' | 'mock'
  items: MediaItem[]
}

export async function fetchMediaCatalog(
  mediaType: MediaFilter,
  page = 1
): Promise<CatalogResponse> {
  try {
    const { data, error } = await supabase.functions.invoke('tmdb-proxy', {
      body: { mediaType, page },
    })
    if (!error && Array.isArray(data?.items) && data.items.length > 0) {
      return {
        mode: data.mode === 'tmdb' ? 'tmdb' : 'mock',
        items: data.items as MediaItem[],
      }
    }
  } catch {
    // Gracefully fall back to curated local mock catalog until Edge Function is deployed
  }

  return {
    mode: 'mock',
    items: MOCK_CATALOG.filter((item) =>
      mediaType === 'both' ? true : item.media_type === mediaType
    ),
  }
}

export function posterUrl(path: string | null): string | null {
  if (!path) return null
  if (path.startsWith('http')) return path
  return `https://image.tmdb.org/t/p/w780${path}`
}
