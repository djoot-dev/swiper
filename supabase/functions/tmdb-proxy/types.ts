export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export function runInBackground(task: Promise<unknown>) {
  const safe = task.catch(() => {});
  const edgeRuntime = (
    globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }
  ).EdgeRuntime;
  if (edgeRuntime?.waitUntil) {
    edgeRuntime.waitUntil(safe);
  }
}

export interface RetrievalHint {
  kind: "person" | "studio" | "keyword";
  label: string;
}

export interface NormalizedItem {
  tmdb_id: number;
  media_type: "movie" | "tv";
  title: string;
  overview: string;
  poster_path: string | null;
  backdrop_path: string | null;
  genres: string[];
  keywords: string[];
  cast: string[];
  directors: string[];
  writers: string[];
  studios: string[];
  release_year: number;
  runtime: number | null;
  vote_average: number;
  vote_count: number | null;
  popularity: number;
  original_language: string;
  source: "tmdb";
  enriched?: boolean;
  consensus_count?: number;
  recommended_by?: string[];
  semantic_score?: number;
  retrieval_hint?: RetrievalHint;
}

export interface CacheRow {
  media_type: "movie" | "tv";
  tmdb_id: number;
  title: string;
  overview: string | null;
  poster_path: string | null;
  backdrop_path: string | null;
  genres: string[] | null;
  keywords: string[] | null;
  cast_members: string[] | null;
  directors: string[] | null;
  writers: string[] | null;
  studios: string[] | null;
  release_year: number | null;
  runtime: number | null;
  vote_average: number | string | null;
  vote_count: number | null;
  popularity: number | string | null;
  original_language: string | null;
  enriched_at: string | null;
  recommended_ids: number[] | null;
  recommendations_updated_at: string | null;
}

export interface DiscoverFilters {
  minYear?: number;
  maxYear?: number;
  minRuntime?: number;
  maxRuntime?: number;
  language?: string;
  languages?: string[];
  watchProviders?: number[];
  watchRegion?: string;
}

export interface WatchProviderItem {
  id: number;
  name: string;
  logo_path: string | null;
}

export interface MediaDetailsResponse {
  media_type: "movie" | "tv";
  tmdb_id: number;
  trailerKey: string | null;
  imdbId: string | null;
  providers: {
    link: string | null;
    flatrate: WatchProviderItem[];
    rent: WatchProviderItem[];
    buy: WatchProviderItem[];
  };
  keywords: string[];
  cast: string[];
  directors: string[];
  writers: string[];
  studios: string[];
  runtime: number | null;
  vote_count: number | null;
  original_language: string;
  overview: string;
  genres: string[];
}

export interface SeedInput {
  id: number;
  title?: string;
}
