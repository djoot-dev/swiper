import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { fetchCacheRowsByIds, isFresh } from "./cache.ts";
import { enrichOneFromTmdb } from "./tmdbClient.ts";
import type { CacheRow } from "./types.ts";

const EMBEDDING_MODEL = "gemini-embedding-001";
const EMBEDDING_DIM = 768;

function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (const v of vec) sumSq += v * v;
  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm === 0) return vec;
  return vec.map((v) => v / norm);
}

export function buildEmbeddingText(item: {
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
    parts.push(
      `${item.media_type === "movie" ? "Director" : "Created by"}: ${item.directors.join(", ")}.`
    );
  }
  if (item.writers?.length) parts.push(`Writer: ${item.writers.join(", ")}.`);
  if (item.cast?.length) parts.push(`Cast: ${item.cast.join(", ")}.`);
  if (item.keywords?.length) parts.push(`Themes: ${item.keywords.join(", ")}.`);
  if (item.overview) parts.push(`Overview: ${item.overview.slice(0, 600)}`);
  return parts.join(" ");
}

export async function embedBatchWithGemini(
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

export function vectorToPgLiteral(vec: number[]): string {
  return `[${vec.map((n) => n.toFixed(6)).join(",")}]`;
}

export async function backfillEmbeddings(
  admin: SupabaseClient | null,
  geminiApiKey?: string,
  batchSize = 50
) {
  if (!admin) {
    return { mode: "disabled", reason: "Admin client unavailable", embedded: 0, remaining: null };
  }
  if (!geminiApiKey) {
    return {
      mode: "disabled",
      reason: "GEMINI_API_KEY not configured",
      embedded: 0,
      remaining: null,
    };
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

export async function enrichBatchWithCache(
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

export function normalizeMemberSeedGroups(
  rawGroups: unknown,
  fallbackSeedIds: number[]
): number[][] {
  const groups: number[][] = [];
  if (Array.isArray(rawGroups)) {
    for (const g of rawGroups.slice(0, 4)) {
      if (!Array.isArray(g)) continue;
      const ids = [
        ...new Set(g.map((x) => Number(x)).filter((id) => Number.isFinite(id) && id > 0)),
      ].slice(0, 10);
      if (ids.length > 0) groups.push(ids);
    }
  }
  if (groups.length > 0) return groups;
  const fallback = [
    ...new Set(fallbackSeedIds.filter((id) => Number.isFinite(id) && id > 0)),
  ].slice(0, 10);
  return fallback.length > 0 ? [fallback] : [];
}

export async function fetchConsensusSemanticRows(
  admin: SupabaseClient | null,
  mediaType: "movie" | "tv",
  rawMemberGroups: unknown,
  fallbackSeedIds: number[],
  excludeKeySet: Set<string>,
  limit = 40
): Promise<Array<CacheRow & { semantic_score?: number }>> {
  if (!admin) return [];
  const groups = normalizeMemberSeedGroups(rawMemberGroups, fallbackSeedIds);
  if (groups.length === 0) return [];
  const excludeKeys = [...excludeKeySet].slice(0, 2000);

  if (groups.length === 1) {
    try {
      const { data } = await admin.rpc("match_media_by_seeds", {
        p_media_type: mediaType,
        p_seed_ids: groups[0],
        p_exclude_keys: excludeKeys,
        p_limit: limit,
      });
      return Array.isArray(data) ? (data as Array<CacheRow & { semantic_score?: number }>) : [];
    } catch {
      return [];
    }
  }

  const perMemberLimit = Math.max(limit, 50);
  const memberResults = await Promise.all(
    groups.map(async (seedIds) => {
      try {
        const { data } = await admin.rpc("match_media_by_seeds", {
          p_media_type: mediaType,
          p_seed_ids: seedIds,
          p_exclude_keys: excludeKeys,
          p_limit: perMemberLimit,
        });
        return Array.isArray(data) ? (data as Array<CacheRow & { semantic_score?: number }>) : [];
      } catch {
        return [];
      }
    })
  );

  const byId = new Map<number, { row: CacheRow; sims: number[] }>();
  for (const list of memberResults) {
    for (const raw of list) {
      const id = Number(raw.tmdb_id);
      if (!id || !raw.poster_path) continue;
      const sim = typeof raw.semantic_score === "number" ? raw.semantic_score : 0;
      const existing = byId.get(id);
      if (existing) {
        existing.sims.push(sim);
      } else {
        byId.set(id, { row: raw, sims: [sim] });
      }
    }
  }

  const blended: Array<CacheRow & { semantic_score: number }> = [];
  for (const { row, sims } of byId.values()) {
    const avg = sims.reduce((a, b) => a + b, 0) / sims.length;
    const score =
      sims.length >= 2
        ? avg - (Math.max(...sims) - Math.min(...sims)) * 0.35 + 0.06
        : avg * 0.72;
    blended.push({
      ...row,
      semantic_score: Math.max(0, Math.min(1, score)),
    });
  }

  return blended.sort((a, b) => b.semantic_score - a.semantic_score).slice(0, limit);
}
