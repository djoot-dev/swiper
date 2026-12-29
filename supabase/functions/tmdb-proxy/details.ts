import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { hydrateItemsFromCache, upsertBasicCacheRows } from "./cache.ts";
import { buildEmbeddingText, embedBatchWithGemini, vectorToPgLiteral } from "./embeddings.ts";
import { normalizeGenreNames } from "./genres.ts";
import { normalize, tmdbGetJson, tmdbList } from "./tmdbClient.ts";
import type { MediaDetailsResponse, NormalizedItem, WatchProviderItem } from "./types.ts";

export async function fetchMediaDetailsFromTmdb(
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

  const overview = String(data.overview ?? "");
  const original_language = String(data.original_language ?? "en");
  const vote_count =
    typeof data.vote_count === "number" && Number.isFinite(data.vote_count)
      ? Math.round(data.vote_count)
      : null;

  const rawVideos = (
    (data.videos?.results ?? []) as Array<{
      site?: string;
      type?: string;
      official?: boolean;
      key?: string;
    }>
  ).filter((v) => v.site === "YouTube" && typeof v.key === "string" && v.key.length > 0);
  const bestVideo =
    rawVideos.find((v) => v.type === "Trailer" && v.official) ??
    rawVideos.find((v) => v.type === "Trailer") ??
    rawVideos.find((v) => v.type === "Teaser") ??
    null;
  const trailerKey = bestVideo?.key ?? null;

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
  const regionData =
    allRegions[targetRegion] ?? (targetRegion !== "US" ? allRegions.US : undefined);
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
  const imdbId =
    typeof imdbIdRaw === "string" && imdbIdRaw.startsWith("tt") ? imdbIdRaw : null;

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

export async function searchTmdbCatalog(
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
    const resolvedType = mediaType === "both" ? String(raw.media_type ?? "") : mediaType;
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
