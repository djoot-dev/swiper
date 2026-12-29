import { GENRES, normalizeGenreNames } from "./genres.ts";
import type { NormalizedItem } from "./types.ts";

export function normalize(mediaType: "movie" | "tv", raw: Record<string, unknown>): NormalizedItem {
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
    vote_count:
      typeof raw.vote_count === "number" && Number.isFinite(raw.vote_count)
        ? Math.round(raw.vote_count)
        : null,
    popularity: Number(raw.popularity ?? 0),
    original_language: String(raw.original_language ?? "en"),
    source: "tmdb",
  };
}

export async function tmdbGetJson(
  path: string,
  params: Record<string, string>,
  readToken?: string,
  apiKey?: string
) {
  const url = new URL(`https://api.themoviedb.org/3/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (readToken) headers.Authorization = `Bearer ${readToken}`;
  else if (apiKey) url.searchParams.set("api_key", apiKey);

  const res = await fetch(url.toString(), { headers });
  if (!res.ok) return null;
  return await res.json();
}

export async function tmdbList(
  path: string,
  params: Record<string, string>,
  readToken?: string,
  apiKey?: string
) {
  const data = await tmdbGetJson(path, params, readToken, apiKey);
  return (data?.results ?? []) as Array<Record<string, unknown>>;
}

export async function enrichOneFromTmdb(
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

  const rawKeywords =
    mediaType === "movie"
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

  const directors =
    mediaType === "movie"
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

  const runtime =
    mediaType === "movie"
      ? typeof data.runtime === "number" && data.runtime > 0
        ? data.runtime
        : null
      : Array.isArray(data.episode_run_time) && typeof data.episode_run_time[0] === "number"
        ? data.episode_run_time[0]
        : null;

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
    vote_count:
      typeof data.vote_count === "number" && Number.isFinite(data.vote_count)
        ? Math.round(data.vote_count)
        : null,
    popularity: Number(data.popularity ?? 0),
    original_language: String(data.original_language ?? "en"),
  };
}

const MAX_LOOKUP_CACHE = 500;
const personIdCache = new Map<string, number | null>();
const companyIdCache = new Map<string, number | null>();
const keywordIdCache = new Map<string, number | null>();

export const TV_NETWORK_NAME_TO_ID: Record<string, number> = {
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
  const id =
    picked && Number.isFinite(Number(picked.id)) && Number(picked.id) > 0
      ? Number(picked.id)
      : null;
  cacheLookupSet(cache, key, id);
  return id;
}

export function resolveTmdbPersonId(name: string, readToken?: string, apiKey?: string) {
  return resolveTmdbEntityId(personIdCache, "search/person", name, readToken, apiKey);
}

export function resolveTmdbCompanyId(name: string, readToken?: string, apiKey?: string) {
  return resolveTmdbEntityId(companyIdCache, "search/company", name, readToken, apiKey);
}

export function resolveTmdbKeywordId(name: string, readToken?: string, apiKey?: string) {
  return resolveTmdbEntityId(keywordIdCache, "search/keyword", name, readToken, apiKey);
}
