import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function runInBackground(task: Promise<unknown>) {
  const safe = task.catch(() => {});
  const edgeRuntime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (edgeRuntime?.waitUntil) {
    edgeRuntime.waitUntil(safe);
  }
}

const GENRES: Record<number, string> = {
  28: "Action", 12: "Adventure", 16: "Animation", 35: "Comedy", 80: "Crime",
  99: "Documentary", 18: "Drama", 10751: "Family", 14: "Fantasy", 36: "History",
  27: "Horror", 10402: "Music", 9648: "Mystery", 10749: "Romance", 878: "Sci-Fi",
  10770: "TV Movie", 53: "Thriller", 10752: "War", 37: "Western",
  10759: "Action & Adventure", 10762: "Kids", 10763: "News", 10764: "Reality",
  10765: "Sci-Fi & Fantasy", 10766: "Soap", 10767: "Talk", 10768: "War & Politics",
};

function normalizeGenreNames(rawGenres: unknown): string[] {
  if (!Array.isArray(rawGenres)) return [];
  const out: string[] = [];
  for (const g of rawGenres as Array<{ id?: number; name?: string }>) {
    const id = typeof g?.id === "number" ? g.id : undefined;
    const mapped = id !== undefined ? GENRES[id] : undefined;
    if (mapped) {
      out.push(mapped);
      continue;
    }
    const name = String(g?.name ?? "").trim();
    if (!name) continue;
    out.push(name === "Science Fiction" ? "Sci-Fi" : name);
  }
  return [...new Set(out)];
}

const MOVIE_GENRE_TO_ID: Record<string, number> = {
  Action: 28, Adventure: 12, Animation: 16, Comedy: 35, Crime: 80,
  Documentary: 99, Drama: 18, Family: 10751, Fantasy: 14, History: 36,
  Horror: 27, Music: 10402, Mystery: 9648, Romance: 10749, "Sci-Fi": 878,
  "Science Fiction": 878, Thriller: 53, War: 10752, Western: 37,
};

const TV_GENRE_TO_ID: Record<string, number> = {
  Action: 10759, Adventure: 10759, "Action & Adventure": 10759, Animation: 16,
  Comedy: 35, Crime: 80, Documentary: 99, Drama: 18, Family: 10751,
  Fantasy: 10765, "Sci-Fi": 10765, "Science Fiction": 10765, "Sci-Fi & Fantasy": 10765, Mystery: 9648,
  Romance: 35, "Rom-Com": 35, War: 10768, "War & Politics": 10768, Western: 37,
};

const RATING_PRIOR = 6.4;
const RATING_SMOOTHING = 400;

function getEffectiveRating(voteAverage: number, voteCount: number | null | undefined): number {
  const vc = typeof voteCount === "number" && Number.isFinite(voteCount) && voteCount >= 0
    ? voteCount
    : null;
  return vc !== null
    ? (voteAverage * vc + RATING_PRIOR * RATING_SMOOTHING) / (vc + RATING_SMOOTHING)
    : voteAverage;
}

const PROXY_GENRE_ALIASES: Record<string, string[]> = {
  "sci-fi": ["sci-fi", "science fiction", "sci-fi & fantasy"],
  "science fiction": ["sci-fi", "science fiction", "sci-fi & fantasy"],
  "sci-fi & fantasy": ["sci-fi", "science fiction", "fantasy", "sci-fi & fantasy"],
  fantasy: ["fantasy", "sci-fi & fantasy"],
  action: ["action", "action & adventure"],
  adventure: ["adventure", "action & adventure"],
  "action & adventure": ["action", "adventure", "action & adventure"],
  war: ["war", "war & politics"],
  "war & politics": ["war", "war & politics"],
};

function expandGenreAliases(genres: string[]): Set<string> {
  const expanded = new Set<string>();
  for (const raw of genres) {
    const lower = raw.trim().toLowerCase();
    if (!lower) continue;
    expanded.add(lower);
    if (lower === "rom-com") {
      expanded.add("romance");
      expanded.add("comedy");
      continue;
    }
    const aliases = PROXY_GENRE_ALIASES[lower];
    if (aliases) {
      for (const a of aliases) expanded.add(a);
    }
  }
  return expanded;
}

function hasExcludedGenre(item: NormalizedItem, excludeGenres: string[]): boolean {
  if (excludeGenres.length === 0 || item.genres.length === 0) return false;
  const excludedSet = expandGenreAliases(excludeGenres);
  return item.genres.some((g) => excludedSet.has(g.trim().toLowerCase()));
}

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

interface RetrievalHint {
  kind: "person" | "studio" | "keyword";
  label: string;
}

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
  semantic_score?: number;
  retrieval_hint?: RetrievalHint;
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

  const genres = normalizeGenreNames(data.genres);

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

const EMBEDDING_MODEL = "gemini-embedding-001";
const EMBEDDING_DIM = 768;

function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (const v of vec) sumSq += v * v;
  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm === 0) return vec;
  return vec.map((v) => v / norm);
}

function buildEmbeddingText(item: {
  media_type: "movie" | "tv";
  title: string;
  release_year?: number | null;
  genres?: string[] | null;
  studios?: string[] | null;
  directors?: string[] | null;
  writers?: string[] | null;
  cast?: string[] | null;
  keywords?: string[] | null;
  overview?: string | null;
}): string {
  const typeLabel = item.media_type === "movie" ? "Movie" : "TV Series";
  const parts: string[] = [
    `${typeLabel}: ${item.title}${item.release_year ? ` (${item.release_year})` : ""}.`,
  ];
  if (item.genres?.length) parts.push(`Genres: ${item.genres.join(", ")}.`);
  if (item.studios?.length) parts.push(`Studio/Network: ${item.studios.join(", ")}.`);
  if (item.directors?.length) {
    parts.push(`${item.media_type === "movie" ? "Director" : "Created by"}: ${item.directors.join(", ")}.`);
  }
  if (item.writers?.length) parts.push(`Writer: ${item.writers.join(", ")}.`);
  if (item.cast?.length) parts.push(`Cast: ${item.cast.join(", ")}.`);
  if (item.keywords?.length) parts.push(`Themes: ${item.keywords.join(", ")}.`);
  if (item.overview) parts.push(`Overview: ${item.overview.slice(0, 600)}`);
  return parts.join(" ");
}

async function embedBatchWithGemini(
  texts: string[],
  geminiApiKey?: string
): Promise<{ vectors: Array<number[] | null>; error?: string }> {
  if (!geminiApiKey || texts.length === 0) {
    return { vectors: texts.map(() => null) };
  }
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${EMBEDDING_MODEL}:batchEmbedContents`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": geminiApiKey,
      },
      body: JSON.stringify({
        requests: texts.map((text) => ({
          model: `models/${EMBEDDING_MODEL}`,
          content: { parts: [{ text }] },
          taskType: "SEMANTIC_SIMILARITY",
          outputDimensionality: EMBEDDING_DIM,
        })),
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return {
        vectors: texts.map(() => null),
        error: `Gemini HTTP ${res.status}: ${errText.slice(0, 300)}`,
      };
    }
    const data = await res.json();
    const embeddings = (data?.embeddings ?? []) as Array<{ values?: number[] }>;
    return {
      vectors: texts.map((_, idx) => {
        const vals = embeddings[idx]?.values;
        if (!Array.isArray(vals) || vals.length !== EMBEDDING_DIM) return null;
        return l2Normalize(vals);
      }),
    };
  } catch (err) {
    return {
      vectors: texts.map(() => null),
      error: err instanceof Error ? err.message : "Gemini fetch failed",
    };
  }
}

function vectorToPgLiteral(vec: number[]): string {
  return `[${vec.map((n) => n.toFixed(6)).join(",")}]`;
}

async function backfillEmbeddings(
  admin: SupabaseClient | null,
  geminiApiKey?: string,
  batchSize = 50
) {
  if (!admin) {
    return { mode: "disabled", reason: "Admin client unavailable", embedded: 0, remaining: null };
  }
  if (!geminiApiKey) {
    return { mode: "disabled", reason: "GEMINI_API_KEY not configured", embedded: 0, remaining: null };
  }

  const limit = Math.max(1, Math.min(100, batchSize));
  const { data: rows, error } = await admin
    .from("media_cache")
    .select(
      "media_type, tmdb_id, title, overview, genres, keywords, cast_members, directors, writers, studios, release_year"
    )
    .is("embedding", null)
    .order("enriched_at", { ascending: false, nullsFirst: false })
    .order("popularity", { ascending: false, nullsFirst: false })
    .limit(limit);

  if (error || !rows || rows.length === 0) {
    return { mode: "gemini", embedded: 0, remaining: 0 };
  }

  const texts = rows.map((r) =>
    buildEmbeddingText({
      media_type: r.media_type as "movie" | "tv",
      title: String(r.title ?? "Untitled"),
      release_year: r.release_year as number | null,
      genres: Array.isArray(r.genres) ? (r.genres as string[]) : [],
      studios: Array.isArray(r.studios) ? (r.studios as string[]) : [],
      directors: Array.isArray(r.directors) ? (r.directors as string[]) : [],
      writers: Array.isArray(r.writers) ? (r.writers as string[]) : [],
      cast: Array.isArray(r.cast_members) ? (r.cast_members as string[]) : [],
      keywords: Array.isArray(r.keywords) ? (r.keywords as string[]) : [],
      overview: typeof r.overview === "string" ? r.overview : "",
    })
  );

  const { vectors, error: embedError } = await embedBatchWithGemini(texts, geminiApiKey);
  const nowIso = new Date().toISOString();
  let embedded = 0;

  await Promise.all(
    rows.map(async (r, i) => {
      const vec = vectors[i];
      if (!vec) return;
      const { error: upErr } = await admin
        .from("media_cache")
        .update({
          embedding: vectorToPgLiteral(vec),
          embedding_updated_at: nowIso,
        })
        .eq("media_type", r.media_type)
        .eq("tmdb_id", r.tmdb_id);
      if (!upErr) embedded += 1;
    })
  );

  const { count } = await admin
    .from("media_cache")
    .select("tmdb_id", { count: "exact", head: true })
    .is("embedding", null);

  return {
    mode: "gemini",
    embedded,
    remaining: count ?? null,
    ...(embedError ? { error: embedError } : {}),
  };
}

async function enrichBatchWithCache(
  admin: SupabaseClient | null,
  reqItems: Array<{ media_type: "movie" | "tv"; tmdb_id: number }>,
  readToken?: string,
  apiKey?: string,
  geminiApiKey?: string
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
    const vectors = geminiApiKey
      ? (
          await embedBatchWithGemini(
            fetched.map(({ data }) => buildEmbeddingText(data)),
            geminiApiKey
          )
        ).vectors
      : [];

    const cacheWrites = fetched.map(async ({ exists, data }, idx) => {
      if (!admin) return;
      const vec = vectors[idx];
      const embedFields = vec
        ? {
            embedding: vectorToPgLiteral(vec),
            embedding_updated_at: nowIso,
          }
        : {};
      if (exists) {
        // Update enrichment columns without clobbering cached recommended_ids
        await admin
          .from("media_cache")
          .update({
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
            original_language: data.original_language,
            vote_average: data.vote_average,
            vote_count: data.vote_count,
            popularity: data.popularity,
            raw_source: "tmdb",
            enriched_at: nowIso,
            updated_at: nowIso,
            ...embedFields,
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
            ...embedFields,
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

function normalizeMemberSeedGroups(
  rawGroups: unknown,
  fallbackSeedIds: number[]
): number[][] {
  const groups: number[][] = []
  if (Array.isArray(rawGroups)) {
    for (const g of rawGroups.slice(0, 4)) {
      if (!Array.isArray(g)) continue
      const ids = [...new Set(g.map((x) => Number(x)).filter((id) => Number.isFinite(id) && id > 0))].slice(0, 10)
      if (ids.length > 0) groups.push(ids)
    }
  }
  if (groups.length > 0) return groups
  const fallback = [...new Set(fallbackSeedIds.filter((id) => Number.isFinite(id) && id > 0))].slice(0, 10)
  return fallback.length > 0 ? [fallback] : []
}

async function fetchConsensusSemanticRows(
  admin: SupabaseClient | null,
  mediaType: "movie" | "tv",
  rawMemberGroups: unknown,
  fallbackSeedIds: number[],
  excludeKeySet: Set<string>,
  limit = 40
): Promise<Array<CacheRow & { semantic_score?: number }>> {
  if (!admin) return []
  const groups = normalizeMemberSeedGroups(rawMemberGroups, fallbackSeedIds)
  if (groups.length === 0) return []
  const excludeKeys = [...excludeKeySet].slice(0, 2000)

  // Single member (personal space or only one member has swiped this media type)
  if (groups.length === 1) {
    try {
      const { data } = await admin.rpc("match_media_by_seeds", {
        p_media_type: mediaType,
        p_seed_ids: groups[0],
        p_exclude_keys: excludeKeys,
        p_limit: limit,
      })
      return Array.isArray(data) ? (data as Array<CacheRow & { semantic_score?: number }>) : []
    } catch {
      return []
    }
  }

  // Multi-member shared space: run match_media_by_seeds per member and bias toward mutual appeal
  const perMemberLimit = Math.max(limit, 50)
  const memberResults = await Promise.all(
    groups.map(async (seedIds) => {
      try {
        const { data } = await admin.rpc("match_media_by_seeds", {
          p_media_type: mediaType,
          p_seed_ids: seedIds,
          p_exclude_keys: excludeKeys,
          p_limit: perMemberLimit,
        })
        return Array.isArray(data) ? (data as Array<CacheRow & { semantic_score?: number }>) : []
      } catch {
        return []
      }
    })
  )

  const byId = new Map<number, { row: CacheRow; sims: number[] }>()
  for (const list of memberResults) {
    for (const raw of list) {
      const id = Number(raw.tmdb_id)
      if (!id || !raw.poster_path) continue
      const sim = typeof raw.semantic_score === "number" ? raw.semantic_score : 0
      const existing = byId.get(id)
      if (existing) {
        existing.sims.push(sim)
      } else {
        byId.set(id, { row: raw, sims: [sim] })
      }
    }
  }

  const blended: Array<CacheRow & { semantic_score: number }> = []
  for (const { row, sims } of byId.values()) {
    const avg = sims.reduce((a, b) => a + b, 0) / sims.length
    const score =
      sims.length >= 2
        ? avg - (Math.max(...sims) - Math.min(...sims)) * 0.35 + 0.06
        : avg * 0.72
    blended.push({
      ...row,
      semantic_score: Math.max(0, Math.min(1, score)),
    })
  }

  return blended.sort((a, b) => b.semantic_score - a.semantic_score).slice(0, limit)
}

const NON_EN_LANGUAGES = "ko|ja|fr|es|de|it|zh|pt|sv|da|hi|no|pl|ru|th|tr|nl|fa";

interface DiscoverFilters {
  minYear?: number;
  maxYear?: number;
  minRuntime?: number;
  maxRuntime?: number;
  language?: string;
  languages?: string[];
  watchProviders?: number[];
  watchRegion?: string;
}

interface WatchProviderItem {
  id: number;
  name: string;
  logo_path: string | null;
}

interface MediaDetailsResponse {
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

function parseDiscoverFilters(raw: unknown): DiscoverFilters {
  if (!raw || typeof raw !== "object") return {};
  const obj = raw as Record<string, unknown>;
  const out: DiscoverFilters = {};
  if (typeof obj.minYear === "number" && Number.isFinite(obj.minYear) && obj.minYear >= 1900) {
    out.minYear = Math.floor(obj.minYear);
  }
  if (typeof obj.maxYear === "number" && Number.isFinite(obj.maxYear) && obj.maxYear >= 1900) {
    out.maxYear = Math.floor(obj.maxYear);
  }
  if (typeof obj.minRuntime === "number" && Number.isFinite(obj.minRuntime) && obj.minRuntime >= 1) {
    out.minRuntime = Math.floor(obj.minRuntime);
  }
  if (typeof obj.maxRuntime === "number" && Number.isFinite(obj.maxRuntime) && obj.maxRuntime >= 30) {
    out.maxRuntime = Math.floor(obj.maxRuntime);
  }
  if (Array.isArray(obj.languages)) {
    const langs = [
      ...new Set(
        obj.languages
          .map((x) => String(x ?? "").trim().toLowerCase())
          .filter((l) => l === "non-en" || /^[a-z]{2}$/.test(l))
      ),
    ];
    if (langs.length > 0) out.languages = langs.slice(0, 12);
  } else if (typeof obj.language === "string" && obj.language.trim()) {
    const lang = obj.language.trim().toLowerCase();
    if (lang === "non-en" || /^[a-z]{2}$/.test(lang)) {
      out.language = lang;
      out.languages = [lang];
    }
  }
  if (Array.isArray(obj.watchProviders)) {
    const ids = [...new Set(obj.watchProviders.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0))];
    if (ids.length > 0) out.watchProviders = ids.slice(0, 8);
  }
  if (typeof obj.watchRegion === "string" && /^[a-zA-Z]{2}$/.test(obj.watchRegion.trim())) {
    out.watchRegion = obj.watchRegion.trim().toUpperCase();
  }
  return out;
}

function applyDiscoverFilters(
  params: Record<string, string>,
  mediaType: "movie" | "tv",
  filters?: DiscoverFilters
) {
  if (!filters) return;
  const datePrefix = mediaType === "movie" ? "primary_release_date" : "first_air_date";
  if (filters.minYear) params[`${datePrefix}.gte`] = `${filters.minYear}-01-01`;
  if (filters.maxYear) params[`${datePrefix}.lte`] = `${filters.maxYear}-12-31`;
  if (filters.minRuntime) params["with_runtime.gte"] = String(filters.minRuntime);
  if (filters.maxRuntime) params["with_runtime.lte"] = String(filters.maxRuntime);
  const langs = filters.languages && filters.languages.length > 0
    ? filters.languages
    : filters.language
      ? [filters.language]
      : [];
  if (langs.length > 0) {
    const hasEn = langs.includes("en");
    const hasNonEn = langs.includes("non-en");
    if (hasNonEn && !hasEn) {
      params.with_original_language = NON_EN_LANGUAGES;
    } else if (!hasNonEn) {
      const codes = [...new Set(langs.filter((l) => /^[a-z]{2}$/.test(l)))];
      if (codes.length > 0) params.with_original_language = codes.join("|");
    }
  }
  if (filters.watchProviders && filters.watchProviders.length > 0) {
    params.with_watch_providers = filters.watchProviders.join("|");
    params.watch_region = filters.watchRegion || "US";
  }
}

function matchesServerDiscoverFilters(item: NormalizedItem, filters?: DiscoverFilters): boolean {
  if (!filters) return true;
  if (filters.minYear && item.release_year < filters.minYear) return false;
  if (filters.maxYear && item.release_year > filters.maxYear) return false;
  if (filters.minRuntime && item.runtime && item.runtime > 0 && item.runtime < filters.minRuntime) {
    return false;
  }
  if (filters.maxRuntime && item.runtime && item.runtime > 0 && item.runtime > filters.maxRuntime) {
    return false;
  }
  const langs = filters.languages && filters.languages.length > 0
    ? filters.languages
    : filters.language
      ? [filters.language]
      : [];
  if (langs.length > 0) {
    const hasEn = langs.includes("en");
    const hasNonEn = langs.includes("non-en");
    if (!(hasEn && hasNonEn)) {
      const itemLang = (item.original_language || "").toLowerCase();
      if (
        itemLang &&
        !langs.some((lang) => (lang === "non-en" ? itemLang !== "en" : itemLang === lang))
      ) {
        return false;
      }
    }
  }
  return true;
}

async function fetchMediaDetailsFromTmdb(
  admin: SupabaseClient | null,
  mediaType: "movie" | "tv",
  tmdbId: number,
  region: string,
  readToken?: string,
  apiKey?: string,
  geminiApiKey?: string
): Promise<MediaDetailsResponse | null> {
  const data = await tmdbGetJson(
    `${mediaType}/${tmdbId}`,
    { append_to_response: "keywords,credits,videos,watch/providers,external_ids" },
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

  const genres = normalizeGenreNames(data.genres);

  const overview = String(data.overview ?? "");
  const original_language = String(data.original_language ?? "en");
  const vote_count =
    typeof data.vote_count === "number" && Number.isFinite(data.vote_count)
      ? Math.round(data.vote_count)
      : null;

  // Videos: pick best YouTube trailer
  const rawVideos = ((data.videos?.results ?? []) as Array<{
    site?: string;
    type?: string;
    official?: boolean;
    key?: string;
  }>).filter((v) => v.site === "YouTube" && typeof v.key === "string" && v.key.length > 0);
  const bestVideo =
    rawVideos.find((v) => v.type === "Trailer" && v.official) ??
    rawVideos.find((v) => v.type === "Trailer") ??
    rawVideos.find((v) => v.type === "Teaser") ??
    null;
  const trailerKey = bestVideo?.key ?? null;

  // Watch providers for user's region (with fallback to US if empty and region !== US)
  const allRegions = (data["watch/providers"]?.results ?? {}) as Record<
    string,
    {
      link?: string;
      flatrate?: Array<{ provider_id?: number; provider_name?: string; logo_path?: string | null }>;
      rent?: Array<{ provider_id?: number; provider_name?: string; logo_path?: string | null }>;
      buy?: Array<{ provider_id?: number; provider_name?: string; logo_path?: string | null }>;
    }
  >;
  const targetRegion = /^[A-Z]{2}$/.test(region) ? region : "US";
  const regionData = allRegions[targetRegion] ?? (targetRegion !== "US" ? allRegions.US : undefined);
  const mapProviders = (
    list?: Array<{ provider_id?: number; provider_name?: string; logo_path?: string | null }>
  ): WatchProviderItem[] => {
    const seen = new Set<number>();
    const out: WatchProviderItem[] = [];
    for (const p of list ?? []) {
      const id = Number(p.provider_id);
      if (!id || !p.provider_name || seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        name: String(p.provider_name),
        logo_path: p.logo_path ? String(p.logo_path) : null,
      });
    }
    return out.slice(0, 6);
  };

  const providers = {
    link: typeof regionData?.link === "string" ? regionData.link : null,
    flatrate: mapProviders(regionData?.flatrate),
    rent: mapProviders(regionData?.rent),
    buy: mapProviders(regionData?.buy),
  };

  const imdbIdRaw = data.external_ids?.imdb_id ?? data.imdb_id ?? null;
  const imdbId = typeof imdbIdRaw === "string" && imdbIdRaw.startsWith("tt") ? imdbIdRaw : null;

  // Opportunistically cache enriched metadata if admin client is available
  if (admin) {
    const rawDate = String(data.release_date ?? data.first_air_date ?? "");
    const year = rawDate ? Number.parseInt(rawDate.slice(0, 4), 10) : 2024;
    const nowIso = new Date().toISOString();
    const { data: existingRow } = await admin
      .from("media_cache")
      .select("tmdb_id, embedding")
      .eq("media_type", mediaType)
      .eq("tmdb_id", tmdbId)
      .maybeSingle();

    let embedFields: Record<string, string> = {};
    if (geminiApiKey && !existingRow?.embedding) {
      const { vectors } = await embedBatchWithGemini(
        [
          buildEmbeddingText({
            media_type: mediaType,
            title: String(data.title ?? data.name ?? "Untitled"),
            release_year: Number.isFinite(year) ? year : 2024,
            genres,
            studios,
            directors,
            writers,
            cast,
            keywords,
            overview,
          }),
        ],
        geminiApiKey
      );
      if (vectors[0]) {
        embedFields = {
          embedding: vectorToPgLiteral(vectors[0]),
          embedding_updated_at: nowIso,
        };
      }
    }

    if (existingRow) {
      await admin
        .from("media_cache")
        .update({
          title: String(data.title ?? data.name ?? "Untitled"),
          overview,
          poster_path: data.poster_path ? String(data.poster_path) : null,
          backdrop_path: data.backdrop_path ? String(data.backdrop_path) : null,
          genres,
          keywords,
          cast_members: cast,
          directors,
          writers,
          studios,
          release_year: Number.isFinite(year) ? year : 2024,
          runtime,
          original_language,
          vote_average: Number(Number(data.vote_average ?? 0).toFixed(1)),
          vote_count,
          popularity: Number(data.popularity ?? 0),
          raw_source: "tmdb",
          enriched_at: nowIso,
          updated_at: nowIso,
          ...embedFields,
        })
        .eq("media_type", mediaType)
        .eq("tmdb_id", tmdbId);
    } else {
      await admin.from("media_cache").upsert(
        {
          media_type: mediaType,
          tmdb_id: tmdbId,
          title: String(data.title ?? data.name ?? "Untitled"),
          overview,
          poster_path: data.poster_path ? String(data.poster_path) : null,
          backdrop_path: data.backdrop_path ? String(data.backdrop_path) : null,
          genres,
          keywords,
          cast_members: cast,
          directors,
          writers,
          studios,
          release_year: Number.isFinite(year) ? year : 2024,
          runtime,
          original_language,
          vote_average: Number(Number(data.vote_average ?? 0).toFixed(1)),
          vote_count,
          popularity: Number(data.popularity ?? 0),
          raw_source: "tmdb",
          enriched_at: nowIso,
          updated_at: nowIso,
          ...embedFields,
        },
        { onConflict: "media_type,tmdb_id" }
      );
    }
  }

  return {
    media_type: mediaType,
    tmdb_id: tmdbId,
    trailerKey,
    imdbId,
    providers,
    keywords,
    cast,
    directors,
    writers,
    studios,
    runtime,
    vote_count,
    original_language,
    overview,
    genres,
  };
}

async function searchTmdbCatalog(
  admin: SupabaseClient | null,
  query: string,
  mediaType: "movie" | "tv" | "both",
  page: number,
  readToken?: string,
  apiKey?: string
): Promise<NormalizedItem[]> {
  const cleaned = query.trim();
  if (!cleaned) return [];
  const path =
    mediaType === "movie"
      ? "search/movie"
      : mediaType === "tv"
        ? "search/tv"
        : "search/multi";

  const rawItems = await tmdbList(
    path,
    {
      query: cleaned,
      include_adult: "false",
      page: String(Math.max(1, page)),
    },
    readToken,
    apiKey
  );

  const normalized: NormalizedItem[] = [];
  for (const raw of rawItems) {
    const resolvedType =
      mediaType === "both" ? String(raw.media_type ?? "") : mediaType;
    if (resolvedType !== "movie" && resolvedType !== "tv") continue;
    const id = Number(raw.id);
    if (!id || !raw.poster_path) continue;
    normalized.push(normalize(resolvedType, raw));
  }

  await upsertBasicCacheRows(admin, normalized);
  const movies = normalized.filter((i) => i.media_type === "movie");
  const tv = normalized.filter((i) => i.media_type === "tv");
  const [hydratedMovies, hydratedTv] = await Promise.all([
    hydrateItemsFromCache(admin, "movie", movies),
    hydrateItemsFromCache(admin, "tv", tv),
  ]);
  const byKey = new Map<string, NormalizedItem>();
  for (const it of [...hydratedMovies, ...hydratedTv]) {
    byKey.set(`${it.media_type}:${it.tmdb_id}`, it);
  }
  return normalized.map((it) => byKey.get(`${it.media_type}:${it.tmdb_id}`) ?? it);
}

const MAX_LOOKUP_CACHE = 500;
const personIdCache = new Map<string, number | null>();
const companyIdCache = new Map<string, number | null>();
const keywordIdCache = new Map<string, number | null>();

const TV_NETWORK_NAME_TO_ID: Record<string, number> = {
  netflix: 213,
  hbo: 49,
  "hbo max": 3186,
  max: 3186,
  "apple tv+": 2552,
  fx: 88,
  amc: 174,
  "bbc one": 4,
  "bbc two": 332,
  "bbc three": 3,
  showtime: 67,
  hulu: 453,
  "prime video": 1024,
  amazon: 1024,
  "disney+": 2739,
  starz: 318,
  "paramount+": 4330,
  peacock: 3353,
  "adult swim": 80,
  "comedy central": 47,
  syfy: 77,
  nbc: 6,
  cbs: 16,
  abc: 2,
  fox: 19,
  "channel 4": 26,
  itv1: 9,
  "sky atlantic": 1063,
  tvn: 866,
  jtbc: 885,
  crunchyroll: 1112,
  "tv tokyo": 98,
  "fuji tv": 1,
};

function cacheLookupSet(cache: Map<string, number | null>, key: string, value: number | null) {
  if (cache.size >= MAX_LOOKUP_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

async function resolveTmdbEntityId(
  cache: Map<string, number | null>,
  endpoint: "search/person" | "search/company" | "search/keyword",
  name: string,
  readToken?: string,
  apiKey?: string
): Promise<number | null> {
  const cleaned = name.trim();
  if (!cleaned) return null;
  const key = cleaned.toLowerCase();
  if (cache.has(key)) return cache.get(key) ?? null;
  const results = await tmdbList(endpoint, { query: cleaned, page: "1" }, readToken, apiKey);
  const exact = results.find((r) => String(r.name ?? "").trim().toLowerCase() === key);
  const picked = exact ?? results[0];
  const id = picked && Number.isFinite(Number(picked.id)) && Number(picked.id) > 0 ? Number(picked.id) : null;
  cacheLookupSet(cache, key, id);
  return id;
}

function resolveTmdbPersonId(name: string, readToken?: string, apiKey?: string) {
  return resolveTmdbEntityId(personIdCache, "search/person", name, readToken, apiKey);
}

function resolveTmdbCompanyId(name: string, readToken?: string, apiKey?: string) {
  return resolveTmdbEntityId(companyIdCache, "search/company", name, readToken, apiKey);
}

function resolveTmdbKeywordId(name: string, readToken?: string, apiKey?: string) {
  return resolveTmdbEntityId(keywordIdCache, "search/keyword", name, readToken, apiKey);
}

function parseStringList(raw: unknown, max = 6): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const cleaned = String(item ?? "").trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= max) break;
  }
  return out;
}

async function fetchAffinityTraitLane(
  hint: RetrievalHint,
  mediaType: "movie" | "tv",
  lanePage: number,
  withoutGenresParam: string | undefined,
  effectiveExcludeGenres: string[],
  filters: DiscoverFilters | undefined,
  hasStrictFilters: boolean,
  hasWatchProviders: boolean,
  readToken?: string,
  apiKey?: string
): Promise<{ items: Array<Record<string, unknown>>; retrievalHint: RetrievalHint }> {
  const endpoint = mediaType === "movie" ? "discover/movie" : "discover/tv";
  const page = Math.max(1, lanePage);

  if (hint.kind === "person") {
    if (mediaType === "tv" && hasWatchProviders) {
      return { items: [], retrievalHint: hint };
    }
    const personId = await resolveTmdbPersonId(hint.label, readToken, apiKey);
    if (!personId) return { items: [], retrievalHint: hint };

    if (mediaType === "movie") {
      const params: Record<string, string> = {
        sort_by: "vote_count.desc",
        include_adult: "false",
        "vote_count.gte": hasStrictFilters ? "20" : "50",
        with_people: String(personId),
        page: String(page),
      };
      if (withoutGenresParam) params.without_genres = withoutGenresParam;
      applyDiscoverFilters(params, mediaType, filters);
      const items = await tmdbList(endpoint, params, readToken, apiKey);
      return { items, retrievalHint: hint };
    }

    const credits = await tmdbGetJson(`person/${personId}/tv_credits`, {}, readToken, apiKey);
    const rawCrew = Array.isArray(credits?.crew) ? (credits.crew as Array<Record<string, unknown>>) : [];
    const rawCast = Array.isArray(credits?.cast) ? (credits.cast as Array<Record<string, unknown>>) : [];
    const seen = new Set<number>();
    const combined: Array<Record<string, unknown>> = [];
    for (const raw of [...rawCrew, ...rawCast]) {
      const id = Number(raw.id);
      if (!id || seen.has(id) || !raw.poster_path) continue;
      seen.add(id);
      const norm = normalize("tv", raw);
      if (!matchesServerDiscoverFilters(norm, filters)) continue;
      if (hasExcludedGenre(norm, effectiveExcludeGenres)) continue;
      combined.push(raw);
    }
    combined.sort((a, b) => {
      const aVc = typeof a.vote_count === "number" ? a.vote_count : null;
      const bVc = typeof b.vote_count === "number" ? b.vote_count : null;
      const aScore = getEffectiveRating(Number(a.vote_average ?? 0), aVc) * 10 + Math.log10(Math.max(1, aVc ?? 1)) * 3;
      const bScore = getEffectiveRating(Number(b.vote_average ?? 0), bVc) * 10 + Math.log10(Math.max(1, bVc ?? 1)) * 3;
      return bScore - aScore;
    });
    const start = (page - 1) * 15;
    return { items: combined.slice(start, start + 15), retrievalHint: hint };
  }

  if (hint.kind === "studio") {
    const params: Record<string, string> = {
      sort_by: "vote_count.desc",
      include_adult: "false",
      "vote_count.gte": hasStrictFilters ? "20" : "60",
      page: String(page),
    };
    if (mediaType === "tv") {
      const networkId = TV_NETWORK_NAME_TO_ID[hint.label.trim().toLowerCase()];
      if (networkId) {
        params.with_networks = String(networkId);
      } else {
        const companyId = await resolveTmdbCompanyId(hint.label, readToken, apiKey);
        if (!companyId) return { items: [], retrievalHint: hint };
        params.with_companies = String(companyId);
      }
    } else {
      const companyId = await resolveTmdbCompanyId(hint.label, readToken, apiKey);
      if (!companyId) return { items: [], retrievalHint: hint };
      params.with_companies = String(companyId);
    }
    if (withoutGenresParam) params.without_genres = withoutGenresParam;
    applyDiscoverFilters(params, mediaType, filters);
    const items = await tmdbList(endpoint, params, readToken, apiKey);
    return { items, retrievalHint: hint };
  }

  const keywordId = await resolveTmdbKeywordId(hint.label, readToken, apiKey);
  if (!keywordId) return { items: [], retrievalHint: hint };
  const params: Record<string, string> = {
    sort_by: "vote_count.desc",
    include_adult: "false",
    "vote_count.gte": hasStrictFilters ? "20" : "60",
    with_keywords: String(keywordId),
    page: String(page),
  };
  if (withoutGenresParam) params.without_genres = withoutGenresParam;
  applyDiscoverFilters(params, mediaType, filters);
  const items = await tmdbList(endpoint, params, readToken, apiKey);
  return { items, retrievalHint: hint };
}

async function fetchPool(
  admin: SupabaseClient | null,
  mediaType: "movie" | "tv",
  page: number,
  genres: string[],
  excludeGenres: string[],
  seedIds: number[],
  memberSeedGroups: unknown,
  excludeKeySet: Set<string>,
  readToken?: string,
  apiKey?: string,
  filters?: DiscoverFilters,
  boostedGenres: string[] = [],
  topPeople: string[] = [],
  topStudios: string[] = [],
  topKeywords: string[] = [],
  swipedCount = 0
): Promise<{ items: NormalizedItem[]; hasMore: boolean }> {
  const endpoint = mediaType === "movie" ? "discover/movie" : "discover/tv";
  const mappedIds = mapGenreIds(mediaType, genres).slice(0, 3);
  const boostedIds = mapGenreIds(mediaType, boostedGenres);
  const hasExplicitBoost = boostedGenres.length > 0 && boostedIds.length > 0;
  const protectedGenres = expandGenreAliases([...genres, ...boostedGenres]);
  const effectiveExcludeGenres = excludeGenres.filter(
    (g) => !protectedGenres.has(g.trim().toLowerCase())
  );
  const excludedIds = mapGenreIds(mediaType, effectiveExcludeGenres)
    .filter((id) => !mappedIds.includes(id) && !boostedIds.includes(id))
    .slice(0, 4);
  const withoutGenresParam = excludedIds.length > 0 ? excludedIds.join(",") : undefined;
  const hasWatchProviders = Boolean(filters?.watchProviders?.length);
  const hasStrictFilters = Boolean(
    filters?.minYear || filters?.maxYear || filters?.minRuntime || filters?.maxRuntime || filters?.language || filters?.languages?.length || hasWatchProviders
  );

  // Offset static vote_count/bucket lanes for heavy users while keeping trending popularity at page
  const catalogDepthOffset =
    hasStrictFilters || hasExplicitBoost ? 0 : Math.min(12, Math.floor(Math.max(0, swipedCount) / 140));

  const basePopularParams: Record<string, string> = {
    sort_by: "popularity.desc",
    include_adult: "false",
    "vote_count.gte": hasStrictFilters ? "40" : "150",
    page: String(page),
  };
  if (withoutGenresParam) basePopularParams.without_genres = withoutGenresParam;
  applyDiscoverFilters(basePopularParams, mediaType, filters);

  const tasks: Array<
    Promise<{ items: Array<Record<string, unknown>>; fromSeed?: boolean; retrievalHint?: RetrievalHint }>
  > = [
    tmdbList(endpoint, basePopularParams, readToken, apiKey).then((items) => ({ items })),
  ];

  const wantsRomCom = genres.includes("Rom-Com");
  const boostedWantsRomCom = boostedGenres.includes("Rom-Com");
  if (hasExplicitBoost) {
    // When the user explicitly boosts genres, pull both popular and acclaimed pages
    // for those genres instead of diluting with unrelated rotating buckets.
    const otherBoosted = boostedGenres.filter((g) => g !== "Rom-Com");
    const otherBoostedIds = mapGenreIds(mediaType, otherBoosted);
    const boostedPopGenreParam =
      mediaType === "movie" && boostedWantsRomCom && otherBoostedIds.length === 0
        ? "10749,35"
        : boostedIds.join("|");
    const boostedPopParams: Record<string, string> = {
      sort_by: "popularity.desc",
      include_adult: "false",
      "vote_count.gte": hasStrictFilters ? "25" : "80",
      with_genres: boostedPopGenreParam,
      page: String(page),
    };
    if (withoutGenresParam) boostedPopParams.without_genres = withoutGenresParam;
    applyDiscoverFilters(boostedPopParams, mediaType, filters);
    tasks.push(tmdbList(endpoint, boostedPopParams, readToken, apiKey).then((items) => ({ items })));

    const boostedTopParams: Record<string, string> = {
      sort_by: "vote_count.desc",
      include_adult: "false",
      "vote_count.gte": hasStrictFilters ? "30" : "150",
      with_genres: boostedPopGenreParam,
      page: String(page),
    };
    if (withoutGenresParam) boostedTopParams.without_genres = withoutGenresParam;
    applyDiscoverFilters(boostedTopParams, mediaType, filters);
    tasks.push(tmdbList(endpoint, boostedTopParams, readToken, apiKey).then((items) => ({ items })));

    if (mediaType === "movie" && boostedWantsRomCom && otherBoostedIds.length > 0) {
      const romComParams: Record<string, string> = {
        sort_by: "vote_count.desc",
        include_adult: "false",
        "vote_count.gte": hasStrictFilters ? "30" : "150",
        with_genres: "10749,35",
        page: String(page),
      };
      if (withoutGenresParam) romComParams.without_genres = withoutGenresParam;
      applyDiscoverFilters(romComParams, mediaType, filters);
      tasks.push(tmdbList(endpoint, romComParams, readToken, apiKey).then((items) => ({ items })));
    }
  } else if (mediaType === "movie" && wantsRomCom) {
    const romComParams: Record<string, string> = {
      sort_by: "vote_count.desc",
      include_adult: "false",
      "vote_count.gte": hasStrictFilters ? "40" : "200",
      with_genres: "10749,35",
      page: String(page + catalogDepthOffset),
    };
    if (withoutGenresParam) romComParams.without_genres = withoutGenresParam;
    applyDiscoverFilters(romComParams, mediaType, filters);
    tasks.push(tmdbList(endpoint, romComParams, readToken, apiKey).then((items) => ({ items })));
  } else if (mappedIds.length > 0) {
    const tunedParams: Record<string, string> = {
      sort_by: "vote_count.desc",
      include_adult: "false",
      "vote_count.gte": hasStrictFilters ? "30" : "180",
      with_genres: mappedIds.join("|"),
      page: String(page + catalogDepthOffset),
    };
    if (withoutGenresParam) tunedParams.without_genres = withoutGenresParam;
    applyDiscoverFilters(tunedParams, mediaType, filters);
    tasks.push(tmdbList(endpoint, tunedParams, readToken, apiKey).then((items) => ({ items })));
  }

  // Filter out diverse buckets that overlap with strongly disliked genres (skip when user explicitly boosted)
  if (!hasExplicitBoost) {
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
      "vote_count.gte": hasStrictFilters ? "30" : "150",
      with_genres: bucket,
      page: String(Math.max(1, Math.ceil((page + catalogDepthOffset) / buckets.length))),
    };
    if (withoutGenresParam) bucketParams.without_genres = withoutGenresParam;
    applyDiscoverFilters(bucketParams, mediaType, filters);
    tasks.push(tmdbList(endpoint, bucketParams, readToken, apiKey).then((items) => ({ items })));

    // Hidden gems lane: mid-vote-count critically acclaimed titles
    const hiddenGemParams: Record<string, string> = {
      sort_by: "vote_average.desc",
      include_adult: "false",
      "vote_count.gte": hasStrictFilters ? "40" : mediaType === "movie" ? "200" : "100",
      "vote_count.lte": "3500",
      "vote_average.gte": "7.0",
      page: String(page + Math.floor(catalogDepthOffset / 2)),
    };
    if (mappedIds.length > 0 && page % 2 === 1) {
      hiddenGemParams.with_genres = mappedIds.join("|");
    }
    if (withoutGenresParam) hiddenGemParams.without_genres = withoutGenresParam;
    applyDiscoverFilters(hiddenGemParams, mediaType, filters);
    tasks.push(tmdbList(endpoint, hiddenGemParams, readToken, apiKey).then((items) => ({ items })));

    // Rotate 1 active affinity trait lane (person / studio / keyword) per page
    const affinitySlots: RetrievalHint[] = [];
    const maxTraitLen = Math.max(topPeople.length, topStudios.length, topKeywords.length);
    for (let i = 0; i < maxTraitLen; i++) {
      if (i < topPeople.length) affinitySlots.push({ kind: "person", label: topPeople[i] });
      if (i < topStudios.length) affinitySlots.push({ kind: "studio", label: topStudios[i] });
      if (i < topKeywords.length) affinitySlots.push({ kind: "keyword", label: topKeywords[i] });
    }
    if (affinitySlots.length > 0) {
      const slot = affinitySlots[(page - 1) % affinitySlots.length];
      const lanePage = Math.max(1, Math.ceil(page / affinitySlots.length));
      tasks.push(
        fetchAffinityTraitLane(
          slot,
          mediaType,
          lanePage,
          withoutGenresParam,
          effectiveExcludeGenres,
          filters,
          hasStrictFilters,
          hasWatchProviders,
          readToken,
          apiKey
        )
      );
    }
  }

  // Rotate through up to 2 seeds per page call for stronger personalization in Discover
  if (seedIds.length > 0 && !hasWatchProviders) {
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

  const semanticPromise =
    admin && page <= 5 && !hasWatchProviders
      ? fetchConsensusSemanticRows(admin, mediaType, memberSeedGroups, seedIds, excludeKeySet, 30)
      : Promise.resolve([]);

  const [results, semanticRows] = await Promise.all([Promise.all(tasks), semanticPromise]);
  let rawCandidateCount = 0;
  const byId = new Map<number, NormalizedItem>();
  for (const { items, fromSeed, retrievalHint } of results) {
    for (const raw of items) {
      const id = Number(raw.id);
      if (!id || !raw.poster_path) continue;
      rawCandidateCount += 1;
      if (excludeKeySet.has(`${mediaType}:${id}`)) continue;
      const existing = byId.get(id);
      if (existing) {
        if (fromSeed) {
          existing.consensus_count = (existing.consensus_count ?? 0) + 1;
        }
        if (retrievalHint && !existing.retrieval_hint) {
          existing.retrieval_hint = retrievalHint;
        }
        continue;
      }
      const norm = normalize(mediaType, raw);
      if (fromSeed || retrievalHint) {
        if (!matchesServerDiscoverFilters(norm, filters)) continue;
        if (hasExcludedGenre(norm, effectiveExcludeGenres)) continue;
      }
      if (fromSeed) {
        norm.consensus_count = 1;
      }
      if (retrievalHint) {
        norm.retrieval_hint = retrievalHint;
      }
      byId.set(id, norm);
    }
  }

  for (const raw of semanticRows) {
    const id = Number(raw.tmdb_id);
    if (!id || !raw.poster_path) continue;
    rawCandidateCount += 1;
    if (excludeKeySet.has(`${mediaType}:${id}`)) continue;
    const norm = rowToNormalized(raw);
    if (!matchesServerDiscoverFilters(norm, filters)) continue;
    if (hasExcludedGenre(norm, effectiveExcludeGenres)) continue;
    const sim = typeof raw.semantic_score === "number" ? Number(raw.semantic_score.toFixed(4)) : 0;
    const existing = byId.get(id);
    if (existing) {
      existing.semantic_score = Math.max(existing.semantic_score ?? 0, sim);
    } else {
      byId.set(id, {
        ...norm,
        semantic_score: sim,
      });
    }
  }

  const list = [...byId.values()];
  // Fire-and-forget cache seed & immediately hydrate any already-enriched titles
  runInBackground(upsertBasicCacheRows(admin, list));
  const hydrated = await hydrateItemsFromCache(admin, mediaType, list);
  return { items: hydrated, hasMore: rawCandidateCount > 0 };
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
  memberSeedGroups: unknown,
  excludeKeySet: Set<string>,
  readToken?: string,
  apiKey?: string,
  filters?: DiscoverFilters,
  topPeople: string[] = [],
  topStudios: string[] = [],
  topKeywords: string[] = []
): Promise<{ items: NormalizedItem[]; hasMore: boolean }> {
  const endpoint = mediaType === "movie" ? "discover/movie" : "discover/tv";
  const mappedIds = mapGenreIds(mediaType, genres).slice(0, 3);
  const protectedGenres = expandGenreAliases(genres);
  const effectiveExcludeGenres = excludeGenres.filter(
    (g) => !protectedGenres.has(g.trim().toLowerCase())
  );
  const excludedIds = mapGenreIds(mediaType, effectiveExcludeGenres)
    .filter((id) => !mappedIds.includes(id))
    .slice(0, 4);
  const withoutGenresParam = excludedIds.length > 0 ? excludedIds.join(",") : undefined;
  const hasWatchProviders = Boolean(filters?.watchProviders?.length);
  const hasStrictFilters = Boolean(
    filters?.minYear || filters?.maxYear || filters?.minRuntime || filters?.maxRuntime || filters?.language || filters?.languages?.length || hasWatchProviders
  );

  const allValidSeeds = hasWatchProviders
    ? []
    : seeds.filter((s) => Number.isFinite(s.id) && s.id > 0).slice(0, 24);
  const batchSize = 10;
  const seedBatchCount = Math.max(1, Math.ceil(allValidSeeds.length / batchSize));
  const batchIdx = (page - 1) % seedBatchCount;
  const tmdbRecPage = Math.min(3, Math.floor((page - 1) / seedBatchCount) + 1);
  const limitedSeeds = allValidSeeds.slice(batchIdx * batchSize, (batchIdx + 1) * batchSize);
  const nowMs = Date.now();
  const nowIso = new Date().toISOString();

  // Check Supabase media_cache for fresh recommended_ids on tmdbRecPage === 1 so repeat calls skip TMDB
  const seedCache =
    admin && tmdbRecPage === 1 && limitedSeeds.length > 0
      ? await fetchCacheRowsByIds(admin, mediaType, limitedSeeds.map((s) => s.id))
      : new Map<number, CacheRow>();

  const seedTasks = limitedSeeds.map(async (seed) => {
    const cachedSeed = tmdbRecPage === 1 ? seedCache.get(seed.id) : undefined;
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
      { page: String(tmdbRecPage) },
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
      "vote_count.gte": hasStrictFilters ? "60" : mediaType === "movie" ? "400" : "250",
      "vote_average.gte": hasStrictFilters ? "6.4" : "6.8",
      with_genres: mappedIds.join("|"),
      page: String(page),
    };
    if (withoutGenresParam) qualityParams.without_genres = withoutGenresParam;
    applyDiscoverFilters(qualityParams, mediaType, filters);
    discoverTasks.push(tmdbList(endpoint, qualityParams, readToken, apiKey));

    const popParams: Record<string, string> = {
      sort_by: "popularity.desc",
      include_adult: "false",
      "vote_count.gte": hasStrictFilters ? "40" : mediaType === "movie" ? "250" : "150",
      "vote_average.gte": hasStrictFilters ? "6.2" : "6.5",
      with_genres: mappedIds.join("|"),
      page: String(page),
    };
    if (withoutGenresParam) popParams.without_genres = withoutGenresParam;
    applyDiscoverFilters(popParams, mediaType, filters);
    discoverTasks.push(tmdbList(endpoint, popParams, readToken, apiKey));
  } else {
    const fallbackParams: Record<string, string> = {
      sort_by: "vote_average.desc",
      include_adult: "false",
      "vote_count.gte": hasStrictFilters ? "60" : mediaType === "movie" ? "500" : "300",
      "vote_average.gte": hasStrictFilters ? "6.5" : "7.0",
      page: String(page),
    };
    if (withoutGenresParam) fallbackParams.without_genres = withoutGenresParam;
    applyDiscoverFilters(fallbackParams, mediaType, filters);
    discoverTasks.push(tmdbList(endpoint, fallbackParams, readToken, apiKey));
  }

  // Mid-tier Hidden Gems discover supplement on deeper For You pages
  if (page >= 2) {
    const gemParams: Record<string, string> = {
      sort_by: "vote_average.desc",
      include_adult: "false",
      "vote_count.gte": hasStrictFilters ? "40" : "150",
      "vote_count.lte": "3000",
      "vote_average.gte": "7.2",
      page: String(page - 1),
    };
    if (mappedIds.length > 0) gemParams.with_genres = mappedIds.join("|");
    if (withoutGenresParam) gemParams.without_genres = withoutGenresParam;
    applyDiscoverFilters(gemParams, mediaType, filters);
    discoverTasks.push(tmdbList(endpoint, gemParams, readToken, apiKey));
  }

  // Up to 3 active affinity trait lanes (1 person, 1 studio, 1 keyword)
  const affinityTasks: Array<
    Promise<{ items: Array<Record<string, unknown>>; retrievalHint: RetrievalHint }>
  > = [];
  if (topPeople.length > 0) {
    const label = topPeople[(page - 1) % topPeople.length];
    const lanePage = Math.max(1, Math.ceil(page / topPeople.length));
    affinityTasks.push(
      fetchAffinityTraitLane(
        { kind: "person", label },
        mediaType,
        lanePage,
        withoutGenresParam,
        effectiveExcludeGenres,
        filters,
        hasStrictFilters,
        hasWatchProviders,
        readToken,
        apiKey
      )
    );
  }
  if (topStudios.length > 0) {
    const label = topStudios[(page - 1) % topStudios.length];
    const lanePage = Math.max(1, Math.ceil(page / topStudios.length));
    affinityTasks.push(
      fetchAffinityTraitLane(
        { kind: "studio", label },
        mediaType,
        lanePage,
        withoutGenresParam,
        effectiveExcludeGenres,
        filters,
        hasStrictFilters,
        hasWatchProviders,
        readToken,
        apiKey
      )
    );
  }
  if (topKeywords.length > 0) {
    const label = topKeywords[(page - 1) % topKeywords.length];
    const lanePage = Math.max(1, Math.ceil(page / topKeywords.length));
    affinityTasks.push(
      fetchAffinityTraitLane(
        { kind: "keyword", label },
        mediaType,
        lanePage,
        withoutGenresParam,
        effectiveExcludeGenres,
        filters,
        hasStrictFilters,
        hasWatchProviders,
        readToken,
        apiKey
      )
    );
  }

  const semanticPromise =
    admin && page <= 3 && !hasWatchProviders
      ? fetchConsensusSemanticRows(
          admin,
          mediaType,
          memberSeedGroups,
          allValidSeeds.map((s) => s.id),
          excludeKeySet,
          40
        )
      : Promise.resolve([]);

  const [seedResults, discoverResults, affinityResults, semanticRows] = await Promise.all([
    Promise.all(seedTasks),
    Promise.all(discoverTasks),
    Promise.all(affinityTasks),
    semanticPromise,
  ]);

  // Collect all cached IDs we need to hydrate from media_cache in a single bulk query
  let rawCandidateCount = 0;
  const idsToReadFromCache: number[] = [];
  const newBasicItems: NormalizedItem[] = [];
  const seedRecUpdates: Array<{ id: number; recIds: number[]; exists: boolean; title?: string }> = [];

  for (const sr of seedResults) {
    if (sr.fromCache) {
      rawCandidateCount += sr.cachedIds.length;
      idsToReadFromCache.push(...sr.cachedIds);
    } else if (sr.items.length > 0) {
      rawCandidateCount += sr.items.length;
      newBasicItems.push(...sr.items);
      if (tmdbRecPage === 1) {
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
      rawCandidateCount += 1;
      discoverItems.push(normalize(mediaType, raw));
    }
  }
  newBasicItems.push(...discoverItems);

  const affinityItems: NormalizedItem[] = [];
  for (const { items, retrievalHint } of affinityResults) {
    for (const raw of items) {
      const id = Number(raw.id);
      if (!id || !raw.poster_path) continue;
      rawCandidateCount += 1;
      const norm = normalize(mediaType, raw);
      norm.retrieval_hint = retrievalHint;
      affinityItems.push(norm);
    }
  }
  newBasicItems.push(...affinityItems);

  // Persist new basic items + cached seed recommendation IDs (tmdbRecPage === 1) without blocking response
  if (admin && (newBasicItems.length > 0 || seedRecUpdates.length > 0)) {
    runInBackground(
      (async () => {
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
      })()
    );
  }

  const hydratedCacheRows =
    admin && idsToReadFromCache.length > 0
      ? await fetchCacheRowsByIds(admin, mediaType, idsToReadFromCache)
      : new Map<number, CacheRow>();

  const byId = new Map<
    number,
    NormalizedItem & { consensus_count: number; recommended_by: string[]; semantic_score?: number }
  >();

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

  for (const item of affinityItems) {
    if (excludeKeySet.has(`${mediaType}:${item.tmdb_id}`)) continue;
    const existing = byId.get(item.tmdb_id);
    if (existing) {
      if (item.retrieval_hint && !existing.retrieval_hint) {
        existing.retrieval_hint = item.retrieval_hint;
      }
      continue;
    }
    byId.set(item.tmdb_id, {
      ...item,
      consensus_count: 0,
      recommended_by: [],
    });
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

  for (const raw of semanticRows as Array<CacheRow & { semantic_score?: number }>) {
    const id = Number(raw.tmdb_id);
    if (!id || !raw.poster_path) continue;
    rawCandidateCount += 1;
    if (excludeKeySet.has(`${mediaType}:${id}`)) continue;
    const sim = typeof raw.semantic_score === "number" ? Number(raw.semantic_score.toFixed(4)) : 0;
    const existing = byId.get(id);
    if (existing) {
      existing.semantic_score = Math.max(existing.semantic_score ?? 0, sim);
    } else {
      byId.set(id, {
        ...rowToNormalized(raw),
        consensus_count: 0,
        recommended_by: [],
        semantic_score: sim,
      });
    }
  }

  const top = [...byId.values()]
    .filter(
      (item) =>
        matchesServerDiscoverFilters(item, filters) &&
        !hasExcludedGenre(item, effectiveExcludeGenres)
    )
    .sort((a, b) => {
      const aScore =
        a.consensus_count * 10 +
        (a.semantic_score ?? 0) * 12 +
        (a.retrieval_hint ? 6 : 0) +
        getEffectiveRating(a.vote_average, a.vote_count) * 1.5;
      const bScore =
        b.consensus_count * 10 +
        (b.semantic_score ?? 0) * 12 +
        (b.retrieval_hint ? 6 : 0) +
        getEffectiveRating(b.vote_average, b.vote_count) * 1.5;
      return bScore - aScore;
    })
    .slice(0, 70);

  // Hydrate ALL candidates with cached keywords, cast, and directors BEFORE returning to the client
  const hydrated = await hydrateItemsFromCache(admin, mediaType, top);
  return { items: hydrated, hasMore: rawCandidateCount > 0 };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));
    const readToken = Deno.env.get("TMDB_READ_TOKEN");
    const apiKey = Deno.env.get("TMDB_API_KEY");
    const geminiApiKey = Deno.env.get("GEMINI_API_KEY");
    const admin = getAdminClient();

    if (body.action === "embed_backfill") {
      const batchSize = Number(body.batchSize ?? 50);
      const result = await backfillEmbeddings(admin, geminiApiKey, batchSize);
      return new Response(JSON.stringify(result), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!readToken && !apiKey) {
      return new Response(JSON.stringify({ mode: "mock", page: 1, items: [], enriched: [] }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (body.action === "enrich") {
      const reqItems = Array.isArray(body.items)
        ? (body.items as Array<{ media_type: "movie" | "tv"; tmdb_id: number }>).slice(0, 12)
        : [];
      const enriched = await enrichBatchWithCache(admin, reqItems, readToken, apiKey, geminiApiKey);
      return new Response(JSON.stringify({ mode: "tmdb", enriched }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (body.action === "search") {
      const query = String(body.query ?? "");
      const mediaType = (body.mediaType ?? "both") as "movie" | "tv" | "both";
      const page = Math.max(1, Number(body.page ?? 1));
      const items = await searchTmdbCatalog(admin, query, mediaType, page, readToken, apiKey);
      return new Response(JSON.stringify({ mode: "tmdb", page, items }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (body.action === "details") {
      const mediaType = body.media_type === "tv" ? "tv" : "movie";
      const tmdbId = Number(body.tmdb_id);
      const region = typeof body.region === "string" ? body.region.trim().toUpperCase() : "US";
      if (!Number.isFinite(tmdbId) || tmdbId <= 0) {
        return new Response(JSON.stringify({ error: "Invalid tmdb_id" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const details = await fetchMediaDetailsFromTmdb(admin, mediaType, tmdbId, region, readToken, apiKey, geminiApiKey);
      return new Response(JSON.stringify({ mode: "tmdb", details }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const filters = parseDiscoverFilters(body.filters);

    const topPeople = parseStringList(body.topPeople, 6);
    const topStudios = parseStringList(body.topStudios, 6);
    const topKeywords = parseStringList(body.topKeywords, 6);
    const swipedCount = Math.max(0, Math.floor(Number(body.swipedCount ?? 0) || 0));

    if (body.action === "for_you") {
      const mediaType = (body.mediaType ?? "both") as "movie" | "tv" | "both";
      const page = Math.max(1, Number(body.page ?? 1));
      const genres = Array.isArray(body.genres) ? (body.genres as string[]) : [];
      const excludeGenres = Array.isArray(body.excludeGenres) ? (body.excludeGenres as string[]) : [];
      const seedMovies = Array.isArray(body.seedMovies) ? (body.seedMovies as SeedInput[]) : [];
      const seedTv = Array.isArray(body.seedTv) ? (body.seedTv as SeedInput[]) : [];
      const memberSeedMovies = body.memberSeedMovies;
      const memberSeedTv = body.memberSeedTv;
      const excludeKeys = Array.isArray(body.excludeKeys) ? (body.excludeKeys as string[]).slice(0, 2500) : [];
      const excludeKeySet = new Set(excludeKeys);

      const poolTasks: Array<Promise<{ items: NormalizedItem[]; hasMore: boolean }>> = [];
      if (mediaType === "movie" || mediaType === "both") {
        poolTasks.push(
          fetchForYouPool(admin, "movie", page, genres, excludeGenres, seedMovies, memberSeedMovies, excludeKeySet, readToken, apiKey, filters, topPeople, topStudios, topKeywords)
        );
      }
      if (mediaType === "tv" || mediaType === "both") {
        poolTasks.push(
          fetchForYouPool(admin, "tv", page, genres, excludeGenres, seedTv, memberSeedTv, excludeKeySet, readToken, apiKey, filters, topPeople, topStudios, topKeywords)
        );
      }
      const poolResults = await Promise.all(poolTasks);
      const items: NormalizedItem[] = [];
      let hasMore = false;
      for (const res of poolResults) {
        items.push(...res.items);
        hasMore = hasMore || res.hasMore;
      }
      return new Response(JSON.stringify({ mode: "tmdb", page, hasMore, items }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const mediaType = (body.mediaType ?? "both") as "movie" | "tv" | "both";
    const page = Math.max(1, Number(body.page ?? 1));
    const genres = Array.isArray(body.genres) ? (body.genres as string[]) : [];
    const boostedGenres = Array.isArray(body.boostedGenres) ? (body.boostedGenres as string[]) : [];
    const excludeGenres = Array.isArray(body.excludeGenres) ? (body.excludeGenres as string[]) : [];
    const seedMovies = Array.isArray(body.seedMovies) ? (body.seedMovies as number[]) : [];
    const seedTv = Array.isArray(body.seedTv) ? (body.seedTv as number[]) : [];
    const memberSeedMovies = body.memberSeedMovies;
    const memberSeedTv = body.memberSeedTv;
    const excludeKeys = Array.isArray(body.excludeKeys) ? (body.excludeKeys as string[]).slice(0, 2500) : [];
    const excludeKeySet = new Set(excludeKeys);
    const poolTasks: Array<Promise<{ items: NormalizedItem[]; hasMore: boolean }>> = [];
    if (mediaType === "movie" || mediaType === "both") {
      poolTasks.push(
        fetchPool(admin, "movie", page, genres, excludeGenres, seedMovies, memberSeedMovies, excludeKeySet, readToken, apiKey, filters, boostedGenres, topPeople, topStudios, topKeywords, swipedCount)
      );
    }
    if (mediaType === "tv" || mediaType === "both") {
      poolTasks.push(
        fetchPool(admin, "tv", page, genres, excludeGenres, seedTv, memberSeedTv, excludeKeySet, readToken, apiKey, filters, boostedGenres, topPeople, topStudios, topKeywords, swipedCount)
      );
    }
    const poolResults = await Promise.all(poolTasks);
    const items: NormalizedItem[] = [];
    let hasMore = false;
    for (const res of poolResults) {
      items.push(...res.items);
      hasMore = hasMore || res.hasMore;
    }
    return new Response(JSON.stringify({ mode: "tmdb", page, hasMore, items }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : "Unknown error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
