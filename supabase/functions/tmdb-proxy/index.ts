import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

const GENRES: Record<number, string> = {
  28: "Action", 12: "Adventure", 16: "Animation", 35: "Comedy", 80: "Crime",
  99: "Documentary", 18: "Drama", 10751: "Family", 14: "Fantasy", 36: "History",
  27: "Horror", 10402: "Music", 9648: "Mystery", 10749: "Romance", 878: "Sci-Fi",
  10770: "TV Movie", 53: "Thriller", 10752: "War", 37: "Western",
  10759: "Action & Adventure", 10762: "Kids", 10763: "News", 10764: "Reality",
  10765: "Sci-Fi & Fantasy", 10766: "Soap", 10767: "Talk", 10768: "War & Politics",
};

const MOVIE_GENRE_TO_ID: Record<string, number> = {
  Action: 28, Adventure: 12, Animation: 16, Comedy: 35, Crime: 80,
  Documentary: 99, Drama: 18, Family: 10751, Fantasy: 14, History: 36,
  Horror: 27, Music: 10402, Mystery: 9648, Romance: 10749, "Sci-Fi": 878,
  Thriller: 53, War: 10752, Western: 37,
};

const TV_GENRE_TO_ID: Record<string, number> = {
  Action: 10759, Adventure: 10759, "Action & Adventure": 10759, Animation: 16,
  Comedy: 35, Crime: 80, Documentary: 99, Drama: 18, Family: 10751,
  Fantasy: 10765, "Sci-Fi": 10765, "Sci-Fi & Fantasy": 10765, Mystery: 9648,
  Romance: 35, "Rom-Com": 35, War: 10768, "War & Politics": 10768, Western: 37,
};

// Rotated across pages so cold-start decks stay diverse (rom-coms, comedy, horror, docs, etc.)
const DIVERSE_MOVIE_BUCKETS = [
  "10749,35", // Rom-Coms / Chick flicks
  "35",       // Comedy
  "27",       // Horror
  "16",       // Animation
  "99",       // Documentary
  "10749",    // Romance
  "9648",     // Mystery
  "18",       // Drama
];

const DIVERSE_TV_BUCKETS = [
  "35",    // Comedy / Sitcoms
  "18",    // Drama
  "16",    // Animation
  "9648",  // Mystery
  "99",    // Documentary
  "80",    // Crime
];

interface NormalizedItem {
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
}

interface CacheRow {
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

function getAdminClient(): SupabaseClient | null {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function isFresh(timestamp: string | null | undefined, nowMs: number): boolean {
  if (!timestamp) return false;
  const ts = new Date(timestamp).getTime();
  return Number.isFinite(ts) && nowMs - ts < CACHE_TTL_MS;
}

function rowToNormalized(row: CacheRow): NormalizedItem {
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

function normalize(mediaType: "movie" | "tv", raw: Record<string, unknown>): NormalizedItem {
  const rawDate = String(raw.release_date ?? raw.first_air_date ?? "");
  const year = rawDate ? Number.parseInt(rawDate.slice(0, 4), 10) : 2024;
  const genres = ((raw.genre_ids ?? []) as number[]).map((id) => GENRES[id]).filter(Boolean);
  return {
    tmdb_id: Number(raw.id),
    media_type: mediaType,
    title: String(raw.title ?? raw.name ?? "Untitled"),
    overview: String(raw.overview ?? ""),
    poster_path: raw.poster_path ? String(raw.poster_path) : null,
    backdrop_path: raw.backdrop_path ? String(raw.backdrop_path) : null,
    genres,
    keywords: [],
    cast: [],
    directors: [],
    writers: [],
    studios: [],
    release_year: Number.isFinite(year) ? year : 2024,
    runtime: null,
    vote_average: Number(Number(raw.vote_average ?? 0).toFixed(1)),
    vote_count: typeof raw.vote_count === "number" && Number.isFinite(raw.vote_count) ? Math.round(raw.vote_count) : null,
    popularity: Number(raw.popularity ?? 0),
    original_language: String(raw.original_language ?? "en"),
    source: "tmdb",
  };
}

async function fetchCacheRowsByIds(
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
async function upsertBasicCacheRows(admin: SupabaseClient | null, items: NormalizedItem[]) {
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
async function hydrateItemsFromCache(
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
      keywords: Array.isArray(cached.keywords) && cached.keywords.length > 0 ? cached.keywords : item.keywords,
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

async function tmdbGetJson(path: string, params: Record<string, string>, readToken?: string, apiKey?: string) {
  const url = new URL(`https://api.themoviedb.org/3/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (readToken) headers.Authorization = `Bearer ${readToken}`;
  else if (apiKey) url.searchParams.set("api_key", apiKey);

  const res = await fetch(url.toString(), { headers });
  if (!res.ok) return null;
  return await res.json();
}

async function tmdbList(path: string, params: Record<string, string>, readToken?: string, apiKey?: string) {
  const data = await tmdbGetJson(path, params, readToken, apiKey);
  return (data?.results ?? []) as Array<Record<string, unknown>>;
}

async function enrichOneFromTmdb(
  mediaType: "movie" | "tv",
  tmdbId: number,
  readToken?: string,
  apiKey?: string
) {
  const data = await tmdbGetJson(
    `${mediaType}/${tmdbId}`,
    { append_to_response: "keywords,credits" },
    readToken,
    apiKey
  );
  if (!data) return null;

  const rawKeywords = mediaType === "movie"
    ? ((data.keywords?.keywords ?? []) as Array<{ name?: string }>)
    : ((data.keywords?.results ?? []) as Array<{ name?: string }>);

  const keywords = rawKeywords
    .map((k) => String(k.name ?? "").trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 12);

  const cast = ((data.credits?.cast ?? []) as Array<{ name?: string }>)
    .map((c) => String(c.name ?? "").trim())
    .filter(Boolean)
    .slice(0, 5);

  const directors = mediaType === "movie"
    ? ((data.credits?.crew ?? []) as Array<{ job?: string; name?: string }>)
        .filter((c) => c.job === "Director" && c.name)
        .map((c) => String(c.name).trim())
        .slice(0, 2)
    : ((data.created_by ?? []) as Array<{ name?: string }>)
        .map((c) => String(c.name ?? "").trim())
        .filter(Boolean)
        .slice(0, 2);

  const writerJobs = new Set(["Screenplay", "Writer", "Story"]);
  const writers = [
    ...new Set(
      ((data.credits?.crew ?? []) as Array<{ job?: string; name?: string }>)
        .filter((c) => c.job && writerJobs.has(c.job) && c.name)
        .map((c) => String(c.name).trim())
        .filter(Boolean)
    ),
  ].slice(0, 2);

  const networks = ((data.networks ?? []) as Array<{ name?: string }>)
    .map((n) => String(n.name ?? "").trim())
    .filter(Boolean);
  const companies = ((data.production_companies ?? []) as Array<{ name?: string }>)
    .map((p) => String(p.name ?? "").trim())
    .filter(Boolean);
  const studios = [
    ...new Set(mediaType === "tv" ? [...networks, ...companies] : companies),
  ].slice(0, 3);

  const runtime = mediaType === "movie"
    ? (typeof data.runtime === "number" && data.runtime > 0 ? data.runtime : null)
    : (Array.isArray(data.episode_run_time) && typeof data.episode_run_time[0] === "number"
        ? data.episode_run_time[0]
        : null);

  const genres = ((data.genres ?? []) as Array<{ name?: string }>)
    .map((g) => String(g.name ?? "").trim())
    .filter(Boolean);

  const rawDate = String(data.release_date ?? data.first_air_date ?? "");
  const year = rawDate ? Number.parseInt(rawDate.slice(0, 4), 10) : 2024;

  return {
    media_type: mediaType,
    tmdb_id: tmdbId,
    title: String(data.title ?? data.name ?? "Untitled"),
    overview: String(data.overview ?? ""),
    poster_path: data.poster_path ? String(data.poster_path) : null,
    backdrop_path: data.backdrop_path ? String(data.backdrop_path) : null,
    genres,
    keywords,
    cast,
    directors,
    writers,
    studios,
    release_year: Number.isFinite(year) ? year : 2024,
    runtime,
    vote_average: Number(Number(data.vote_average ?? 0).toFixed(1)),
    vote_count: typeof data.vote_count === "number" && Number.isFinite(data.vote_count) ? Math.round(data.vote_count) : null,
    popularity: Number(data.popularity ?? 0),
    original_language: String(data.original_language ?? "en"),
  };
}

async function enrichBatchWithCache(
  admin: SupabaseClient | null,
  reqItems: Array<{ media_type: "movie" | "tv"; tmdb_id: number }>,
  readToken?: string,
  apiKey?: string
) {
  const nowMs = Date.now();
  const movieIds = reqItems.filter((i) => i.media_type === "movie").map((i) => Number(i.tmdb_id));
  const tvIds = reqItems.filter((i) => i.media_type === "tv").map((i) => Number(i.tmdb_id));

  const [movieCache, tvCache] = admin
    ? await Promise.all([
        fetchCacheRowsByIds(admin, "movie", movieIds),
        fetchCacheRowsByIds(admin, "tv", tvIds),
      ])
    : [new Map<number, CacheRow>(), new Map<number, CacheRow>()];

  const results: Array<{
    media_type: "movie" | "tv";
    tmdb_id: number;
    keywords: string[];
    cast: string[];
    directors: string[];
    writers: string[];
    studios: string[];
    runtime: number | null;
    vote_count: number | null;
    original_language: string;
  }> = [];

  const toFetch: Array<{ media_type: "movie" | "tv"; tmdb_id: number; exists: boolean }> = [];

  for (const it of reqItems) {
    const id = Number(it.tmdb_id);
    if (!id) continue;
    const cached = it.media_type === "movie" ? movieCache.get(id) : tvCache.get(id);
    if (cached && isFresh(cached.enriched_at, nowMs)) {
      results.push({
        media_type: it.media_type,
        tmdb_id: id,
        keywords: Array.isArray(cached.keywords) ? cached.keywords : [],
        cast: Array.isArray(cached.cast_members) ? cached.cast_members : [],
        directors: Array.isArray(cached.directors) ? cached.directors : [],
        writers: Array.isArray(cached.writers) ? cached.writers : [],
        studios: Array.isArray(cached.studios) ? cached.studios : [],
        runtime: cached.runtime,
        vote_count: typeof cached.vote_count === "number" ? cached.vote_count : null,
        original_language: cached.original_language ?? "en",
      });
    } else {
      toFetch.push({ media_type: it.media_type, tmdb_id: id, exists: Boolean(cached) });
    }
  }

  if (toFetch.length > 0) {
    const fetched = (
      await Promise.all(
        toFetch.map(async (it) => ({
          exists: it.exists,
          data: await enrichOneFromTmdb(it.media_type, it.tmdb_id, readToken, apiKey),
        }))
      )
    ).filter((x): x is { exists: boolean; data: NonNullable<typeof x.data> } => Boolean(x.data));

    const nowIso = new Date().toISOString();
    const cacheWrites = fetched.map(async ({ exists, data }) => {
      if (!admin) return;
      if (exists) {
        // Update enrichment columns without clobbering cached recommended_ids
        await admin
          .from("media_cache")
          .update({
            keywords: data.keywords,
            cast_members: data.cast,
            directors: data.directors,
            writers: data.writers,
            studios: data.studios,
            runtime: data.runtime,
            original_language: data.original_language,
            vote_average: data.vote_average,
            vote_count: data.vote_count,
            popularity: data.popularity,
            raw_source: "tmdb",
            enriched_at: nowIso,
            updated_at: nowIso,
          })
          .eq("media_type", data.media_type)
          .eq("tmdb_id", data.tmdb_id);
      } else {
        await admin.from("media_cache").upsert(
          {
            media_type: data.media_type,
            tmdb_id: data.tmdb_id,
            title: data.title,
            overview: data.overview,
            poster_path: data.poster_path,
            backdrop_path: data.backdrop_path,
            genres: data.genres,
            keywords: data.keywords,
            cast_members: data.cast,
            directors: data.directors,
            writers: data.writers,
            studios: data.studios,
            release_year: data.release_year,
            runtime: data.runtime,
            vote_average: data.vote_average,
            vote_count: data.vote_count,
            popularity: data.popularity,
            original_language: data.original_language,
            raw_source: "tmdb",
            enriched_at: nowIso,
            updated_at: nowIso,
          },
          { onConflict: "media_type,tmdb_id" }
        );
      }
    });

    await Promise.all(cacheWrites);

    for (const { data } of fetched) {
      results.push({
        media_type: data.media_type,
        tmdb_id: data.tmdb_id,
        keywords: data.keywords,
        cast: data.cast,
        directors: data.directors,
        writers: data.writers,
        studios: data.studios,
        runtime: data.runtime,
        vote_count: data.vote_count,
        original_language: data.original_language,
      });
    }
  }

  return results;
}

function mapGenreIds(mediaType: "movie" | "tv", genres: string[]): number[] {
  const genreMap = mediaType === "movie" ? MOVIE_GENRE_TO_ID : TV_GENRE_TO_ID;
  const ids: number[] = [];
  for (const g of genres) {
    if (g === "Rom-Com") {
      if (mediaType === "movie") {
        ids.push(10749, 35);
      } else {
        ids.push(35);
      }
      continue;
    }
    const id = genreMap[g];
    if (id) ids.push(id);
  }
  return [...new Set(ids)];
}

async function fetchPool(
  admin: SupabaseClient | null,
  mediaType: "movie" | "tv",
  page: number,
  genres: string[],
  excludeGenres: string[],
  seedIds: number[],
  readToken?: string,
  apiKey?: string
) {
  const endpoint = mediaType === "movie" ? "discover/movie" : "discover/tv";
  const mappedIds = mapGenreIds(mediaType, genres).slice(0, 3);
  const excludedIds = mapGenreIds(mediaType, excludeGenres)
    .filter((id) => !mappedIds.includes(id))
    .slice(0, 4);
  const withoutGenresParam = excludedIds.length > 0 ? excludedIds.join(",") : undefined;

  const basePopularParams: Record<string, string> = {
    sort_by: "popularity.desc",
    include_adult: "false",
    "vote_count.gte": "150",
    page: String(page),
  };
  if (withoutGenresParam) basePopularParams.without_genres = withoutGenresParam;

  const tasks: Array<Promise<{ items: Array<Record<string, unknown>>; fromSeed?: boolean }>> = [
    tmdbList(endpoint, basePopularParams, readToken, apiKey).then((items) => ({ items })),
  ];

  const wantsRomCom = genres.includes("Rom-Com");
  if (mediaType === "movie" && wantsRomCom) {
    const romComParams: Record<string, string> = {
      sort_by: "vote_count.desc",
      include_adult: "false",
      "vote_count.gte": "200",
      with_genres: "10749,35",
      page: String(page),
    };
    if (withoutGenresParam) romComParams.without_genres = withoutGenresParam;
    tasks.push(tmdbList(endpoint, romComParams, readToken, apiKey).then((items) => ({ items })));
  } else if (mappedIds.length > 0) {
    const tunedParams: Record<string, string> = {
      sort_by: "vote_count.desc",
      include_adult: "false",
      "vote_count.gte": "180",
      with_genres: mappedIds.join("|"),
      page: String(page),
    };
    if (withoutGenresParam) tunedParams.without_genres = withoutGenresParam;
    tasks.push(tmdbList(endpoint, tunedParams, readToken, apiKey).then((items) => ({ items })));
  }

  // Filter out diverse buckets that overlap with strongly disliked genres
  const allBuckets = mediaType === "movie" ? DIVERSE_MOVIE_BUCKETS : DIVERSE_TV_BUCKETS;
  const allowedBuckets = allBuckets.filter((b) => {
    const parts = b.split(",").map((p) => Number.parseInt(p, 10));
    return !parts.some((id) => excludedIds.includes(id));
  });
  const buckets = allowedBuckets.length > 0 ? allowedBuckets : allBuckets;
  const bucket = buckets[(page - 1) % buckets.length];
  const bucketParams: Record<string, string> = {
    sort_by: "vote_count.desc",
    include_adult: "false",
    "vote_count.gte": "150",
    with_genres: bucket,
    page: String(Math.max(1, Math.ceil(page / buckets.length))),
  };
  if (withoutGenresParam) bucketParams.without_genres = withoutGenresParam;
  tasks.push(tmdbList(endpoint, bucketParams, readToken, apiKey).then((items) => ({ items })));

  // Rotate through up to 2 seeds per page call for stronger personalization in Discover
  if (seedIds.length > 0) {
    const seedIndices = [
      (page - 1) % seedIds.length,
      ...(seedIds.length > 1 ? [(page + 2) % seedIds.length] : []),
    ];
    const uniqueSeedIds = [...new Set(seedIndices.map((i) => seedIds[i]))];
    const seedPage = String(Math.max(1, Math.min(3, Math.ceil(page / seedIds.length))));
    for (const seedId of uniqueSeedIds) {
      tasks.push(
        tmdbList(`${mediaType}/${seedId}/recommendations`, { page: seedPage }, readToken, apiKey).then(
          (items) => ({ items, fromSeed: true })
        )
      );
    }
  }

  const results = await Promise.all(tasks);
  const byId = new Map<number, NormalizedItem>();
  for (const { items, fromSeed } of results) {
    for (const raw of items) {
      const id = Number(raw.id);
      if (!id || !raw.poster_path) continue;
      const existing = byId.get(id);
      if (existing) {
        if (fromSeed) {
          existing.consensus_count = (existing.consensus_count ?? 0) + 1;
        }
        continue;
      }
      const norm = normalize(mediaType, raw);
      if (fromSeed) norm.consensus_count = 1;
      byId.set(id, norm);
    }
  }

  const list = [...byId.values()];
  // Fire-and-forget cache seed & immediately hydrate any already-enriched titles
  await upsertBasicCacheRows(admin, list);
  return await hydrateItemsFromCache(admin, mediaType, list);
}

interface SeedInput {
  id: number;
  title?: string;
}

async function fetchForYouPool(
  admin: SupabaseClient | null,
  mediaType: "movie" | "tv",
  page: number,
  genres: string[],
  excludeGenres: string[],
  seeds: SeedInput[],
  excludeKeySet: Set<string>,
  readToken?: string,
  apiKey?: string
) {
  const endpoint = mediaType === "movie" ? "discover/movie" : "discover/tv";
  const mappedIds = mapGenreIds(mediaType, genres).slice(0, 3);
  const excludedIds = mapGenreIds(mediaType, excludeGenres)
    .filter((id) => !mappedIds.includes(id))
    .slice(0, 4);
  const withoutGenresParam = excludedIds.length > 0 ? excludedIds.join(",") : undefined;

  const limitedSeeds = seeds.filter((s) => Number.isFinite(s.id) && s.id > 0).slice(0, 10);
  const nowMs = Date.now();
  const nowIso = new Date().toISOString();

  // Check Supabase media_cache for fresh recommended_ids on page 1 so repeat For You calls skip TMDB
  const seedCache =
    admin && page === 1 && limitedSeeds.length > 0
      ? await fetchCacheRowsByIds(admin, mediaType, limitedSeeds.map((s) => s.id))
      : new Map<number, CacheRow>();

  const seedTasks = limitedSeeds.map(async (seed) => {
    const cachedSeed = page === 1 ? seedCache.get(seed.id) : undefined;
    if (
      cachedSeed &&
      isFresh(cachedSeed.recommendations_updated_at, nowMs) &&
      Array.isArray(cachedSeed.recommended_ids) &&
      cachedSeed.recommended_ids.length > 0
    ) {
      return {
        seed,
        fromCache: true,
        cachedIds: cachedSeed.recommended_ids,
        items: [] as NormalizedItem[],
      };
    }

    const rawItems = await tmdbList(
      `${mediaType}/${seed.id}/recommendations`,
      { page: String(Math.min(2, page)) },
      readToken,
      apiKey
    );
    const items = rawItems
      .filter((r) => Number(r.id) > 0 && Boolean(r.poster_path))
      .map((r) => normalize(mediaType, r));

    return {
      seed,
      fromCache: false,
      cachedIds: items.map((i) => i.tmdb_id),
      items,
    };
  });

  // High-confidence discover supplement filtered to liked genres and excluding disliked genres
  const discoverTasks: Array<Promise<Array<Record<string, unknown>>>> = [];
  if (mappedIds.length > 0) {
    const qualityParams: Record<string, string> = {
      sort_by: "vote_average.desc",
      include_adult: "false",
      "vote_count.gte": mediaType === "movie" ? "400" : "250",
      "vote_average.gte": "6.8",
      with_genres: mappedIds.join("|"),
      page: String(page),
    };
    if (withoutGenresParam) qualityParams.without_genres = withoutGenresParam;
    discoverTasks.push(tmdbList(endpoint, qualityParams, readToken, apiKey));

    const popParams: Record<string, string> = {
      sort_by: "popularity.desc",
      include_adult: "false",
      "vote_count.gte": mediaType === "movie" ? "250" : "150",
      "vote_average.gte": "6.5",
      with_genres: mappedIds.join("|"),
      page: String(page),
    };
    if (withoutGenresParam) popParams.without_genres = withoutGenresParam;
    discoverTasks.push(tmdbList(endpoint, popParams, readToken, apiKey));
  } else {
    const fallbackParams: Record<string, string> = {
      sort_by: "vote_average.desc",
      include_adult: "false",
      "vote_count.gte": mediaType === "movie" ? "500" : "300",
      "vote_average.gte": "7.0",
      page: String(page),
    };
    if (withoutGenresParam) fallbackParams.without_genres = withoutGenresParam;
    discoverTasks.push(tmdbList(endpoint, fallbackParams, readToken, apiKey));
  }

  const [seedResults, discoverResults] = await Promise.all([
    Promise.all(seedTasks),
    Promise.all(discoverTasks),
  ]);

  // Collect all cached IDs we need to hydrate from media_cache in a single bulk query
  const idsToReadFromCache: number[] = [];
  const newBasicItems: NormalizedItem[] = [];
  const seedRecUpdates: Array<{ id: number; recIds: number[]; exists: boolean; title?: string }> = [];

  for (const sr of seedResults) {
    if (sr.fromCache) {
      idsToReadFromCache.push(...sr.cachedIds);
    } else if (sr.items.length > 0) {
      newBasicItems.push(...sr.items);
      if (page === 1) {
        seedRecUpdates.push({
          id: sr.seed.id,
          recIds: sr.cachedIds.slice(0, 20),
          exists: seedCache.has(sr.seed.id),
          title: sr.seed.title,
        });
      }
    }
  }

  const discoverItems: NormalizedItem[] = [];
  for (const list of discoverResults) {
    for (const raw of list) {
      const id = Number(raw.id);
      if (!id || !raw.poster_path) continue;
      discoverItems.push(normalize(mediaType, raw));
    }
  }
  newBasicItems.push(...discoverItems);

  // Persist new basic items + cached seed recommendation IDs (page 1)
  if (admin) {
    await upsertBasicCacheRows(admin, newBasicItems);
    await Promise.all(
      seedRecUpdates.map(async (u) => {
        const { data: updatedRows } = await admin
          .from("media_cache")
          .update({
            recommended_ids: u.recIds,
            recommendations_updated_at: nowIso,
            updated_at: nowIso,
          })
          .eq("media_type", mediaType)
          .eq("tmdb_id", u.id)
          .select("tmdb_id");

        if (!updatedRows || updatedRows.length === 0) {
          await admin.from("media_cache").upsert(
            {
              media_type: mediaType,
              tmdb_id: u.id,
              title: u.title || "Untitled",
              recommended_ids: u.recIds,
              recommendations_updated_at: nowIso,
              raw_source: "tmdb",
              updated_at: nowIso,
            },
            { onConflict: "media_type,tmdb_id", ignoreDuplicates: true }
          );
        }
      })
    );
  }

  const hydratedCacheRows =
    admin && idsToReadFromCache.length > 0
      ? await fetchCacheRowsByIds(admin, mediaType, idsToReadFromCache)
      : new Map<number, CacheRow>();

  const byId = new Map<number, NormalizedItem & { consensus_count: number; recommended_by: string[] }>();

  for (const sr of seedResults) {
    const seedTitle = sr.seed.title ? String(sr.seed.title).trim() : "";
    const resolvedItems: NormalizedItem[] = sr.fromCache
      ? sr.cachedIds
          .map((id) => hydratedCacheRows.get(id))
          .filter((r): r is CacheRow => Boolean(r && r.poster_path))
          .map(rowToNormalized)
      : sr.items;

    for (const item of resolvedItems) {
      if (excludeKeySet.has(`${mediaType}:${item.tmdb_id}`)) continue;
      const existing = byId.get(item.tmdb_id);
      if (existing) {
        existing.consensus_count += 1;
        if (seedTitle && !existing.recommended_by.includes(seedTitle) && existing.recommended_by.length < 3) {
          existing.recommended_by.push(seedTitle);
        }
      } else {
        byId.set(item.tmdb_id, {
          ...item,
          consensus_count: 1,
          recommended_by: seedTitle ? [seedTitle] : [],
        });
      }
    }
  }

  for (const item of discoverItems) {
    if (excludeKeySet.has(`${mediaType}:${item.tmdb_id}`)) continue;
    if (byId.has(item.tmdb_id)) continue;
    byId.set(item.tmdb_id, {
      ...item,
      consensus_count: 0,
      recommended_by: [],
    });
  }

  const top = [...byId.values()]
    .sort((a, b) => b.consensus_count * 10 + b.vote_average * 1.5 - (a.consensus_count * 10 + a.vote_average * 1.5))
    .slice(0, 70);

  // Hydrate ALL candidates with cached keywords, cast, and directors BEFORE returning to the client
  return await hydrateItemsFromCache(admin, mediaType, top);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));
    const readToken = Deno.env.get("TMDB_READ_TOKEN");
    const apiKey = Deno.env.get("TMDB_API_KEY");
    if (!readToken && !apiKey) {
      return new Response(JSON.stringify({ mode: "mock", page: 1, items: [], enriched: [] }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const admin = getAdminClient();

    if (body.action === "enrich") {
      const reqItems = Array.isArray(body.items)
        ? (body.items as Array<{ media_type: "movie" | "tv"; tmdb_id: number }>).slice(0, 12)
        : [];
      const enriched = await enrichBatchWithCache(admin, reqItems, readToken, apiKey);
      return new Response(JSON.stringify({ mode: "tmdb", enriched }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (body.action === "for_you") {
      const mediaType = (body.mediaType ?? "both") as "movie" | "tv" | "both";
      const page = Math.max(1, Number(body.page ?? 1));
      const genres = Array.isArray(body.genres) ? (body.genres as string[]) : [];
      const excludeGenres = Array.isArray(body.excludeGenres) ? (body.excludeGenres as string[]) : [];
      const seedMovies = Array.isArray(body.seedMovies) ? (body.seedMovies as SeedInput[]) : [];
      const seedTv = Array.isArray(body.seedTv) ? (body.seedTv as SeedInput[]) : [];
      const excludeKeys = Array.isArray(body.excludeKeys) ? (body.excludeKeys as string[]).slice(0, 2500) : [];
      const excludeKeySet = new Set(excludeKeys);

      const items = [];
      if (mediaType === "movie" || mediaType === "both") {
        items.push(
          ...(await fetchForYouPool(admin, "movie", page, genres, excludeGenres, seedMovies, excludeKeySet, readToken, apiKey))
        );
      }
      if (mediaType === "tv" || mediaType === "both") {
        items.push(
          ...(await fetchForYouPool(admin, "tv", page, genres, excludeGenres, seedTv, excludeKeySet, readToken, apiKey))
        );
      }
      return new Response(JSON.stringify({ mode: "tmdb", page, items }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const mediaType = (body.mediaType ?? "both") as "movie" | "tv" | "both";
    const page = Math.max(1, Number(body.page ?? 1));
    const genres = Array.isArray(body.genres) ? (body.genres as string[]) : [];
    const excludeGenres = Array.isArray(body.excludeGenres) ? (body.excludeGenres as string[]) : [];
    const seedMovies = Array.isArray(body.seedMovies) ? (body.seedMovies as number[]) : [];
    const seedTv = Array.isArray(body.seedTv) ? (body.seedTv as number[]) : [];
    const items = [];
    if (mediaType === "movie" || mediaType === "both") {
      items.push(...(await fetchPool(admin, "movie", page, genres, excludeGenres, seedMovies, readToken, apiKey)));
    }
    if (mediaType === "tv" || mediaType === "both") {
      items.push(...(await fetchPool(admin, "tv", page, genres, excludeGenres, seedTv, readToken, apiKey)));
    }
    return new Response(JSON.stringify({ mode: "tmdb", page, items }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : "Unknown error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
