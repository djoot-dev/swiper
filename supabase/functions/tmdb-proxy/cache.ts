import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { CACHE_TTL_MS, type CacheRow, type NormalizedItem } from "./types.ts";

export function getAdminClient(): SupabaseClient | null {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function isFresh(timestamp: string | null | undefined, nowMs: number): boolean {
  if (!timestamp) return false;
  const ts = new Date(timestamp).getTime();
  return Number.isFinite(ts) && nowMs - ts < CACHE_TTL_MS;
}

export function rowToNormalized(row: CacheRow): NormalizedItem {
  return {
    tmdb_id: row.tmdb_id,
    media_type: row.media_type,
    title: row.title,
    overview: row.overview ?? "",
    poster_path: row.poster_path,
    backdrop_path: row.backdrop_path,
    genres: Array.isArray(row.genres) ? row.genres : [],
    keywords: Array.isArray(row.keywords) ? row.keywords : [],
    cast: Array.isArray(row.cast_members) ? row.cast_members : [],
    directors: Array.isArray(row.directors) ? row.directors : [],
    writers: Array.isArray(row.writers) ? row.writers : [],
    studios: Array.isArray(row.studios) ? row.studios : [],
    release_year: row.release_year ?? 2024,
    runtime: row.runtime,
    vote_average: Number(row.vote_average ?? 0),
    vote_count: typeof row.vote_count === "number" ? row.vote_count : null,
    popularity: Number(row.popularity ?? 0),
    original_language: row.original_language ?? "en",
    source: "tmdb",
    enriched: Boolean(row.enriched_at),
  };
}

export async function fetchCacheRowsByIds(
  admin: SupabaseClient,
  mediaType: "movie" | "tv",
  ids: number[]
): Promise<Map<number, CacheRow>> {
  const map = new Map<number, CacheRow>();
  const unique = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))];
  if (unique.length === 0) return map;

  const { data } = await admin
    .from("media_cache")
    .select(
      "media_type, tmdb_id, title, overview, poster_path, backdrop_path, genres, keywords, cast_members, directors, writers, studios, release_year, runtime, vote_average, vote_count, popularity, original_language, enriched_at, recommended_ids, recommendations_updated_at"
    )
    .eq("media_type", mediaType)
    .in("tmdb_id", unique.slice(0, 200));

  for (const row of (data ?? []) as CacheRow[]) {
    map.set(row.tmdb_id, row);
  }
  return map;
}

/**
 * Inserts basic metadata rows for future lookups without overwriting existing enriched data.
 */
export async function upsertBasicCacheRows(
  admin: SupabaseClient | null,
  items: NormalizedItem[]
) {
  if (!admin || items.length === 0) return;
  const now = new Date().toISOString();
  const rows = items.map((it) => ({
    media_type: it.media_type,
    tmdb_id: it.tmdb_id,
    title: it.title,
    overview: it.overview,
    poster_path: it.poster_path,
    backdrop_path: it.backdrop_path,
    genres: it.genres,
    keywords: it.keywords,
    cast_members: it.cast,
    directors: it.directors,
    writers: it.writers,
    studios: it.studios,
    release_year: it.release_year,
    runtime: it.runtime,
    vote_average: it.vote_average,
    vote_count: it.vote_count,
    popularity: it.popularity,
    original_language: it.original_language,
    raw_source: "tmdb",
    updated_at: now,
  }));
  await admin
    .from("media_cache")
    .upsert(rows, { onConflict: "media_type,tmdb_id", ignoreDuplicates: true });
}

/**
 * Attaches cached enrichment metadata (keywords, cast, directors, runtime) to a candidate list
 * BEFORE ranking runs on the client.
 */
export async function hydrateItemsFromCache(
  admin: SupabaseClient | null,
  mediaType: "movie" | "tv",
  items: NormalizedItem[]
): Promise<NormalizedItem[]> {
  if (!admin || items.length === 0) return items;
  const nowMs = Date.now();
  const cacheMap = await fetchCacheRowsByIds(
    admin,
    mediaType,
    items.map((i) => i.tmdb_id)
  );
  return items.map((item) => {
    const cached = cacheMap.get(item.tmdb_id);
    if (!cached || !isFresh(cached.enriched_at, nowMs)) return item;
    return {
      ...item,
      keywords:
        Array.isArray(cached.keywords) && cached.keywords.length > 0
          ? cached.keywords
          : item.keywords,
      cast: Array.isArray(cached.cast_members) ? cached.cast_members : item.cast,
      directors: Array.isArray(cached.directors) ? cached.directors : item.directors,
      writers: Array.isArray(cached.writers) ? cached.writers : item.writers,
      studios: Array.isArray(cached.studios) ? cached.studios : item.studios,
      runtime: cached.runtime ?? item.runtime,
      vote_count: typeof cached.vote_count === "number" ? cached.vote_count : item.vote_count,
      original_language: cached.original_language || item.original_language,
      enriched: true,
    };
  });
}
