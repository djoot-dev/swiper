import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { getAdminClient } from "./cache.ts";
import { fetchMediaDetailsFromTmdb, searchTmdbCatalog } from "./details.ts";
import { backfillEmbeddings, enrichBatchWithCache } from "./embeddings.ts";
import { parseDiscoverFilters, parseStringList } from "./filters.ts";
import { fetchForYouPool, fetchPool } from "./pools.ts";
import { corsHeaders, type NormalizedItem, type SeedInput } from "./types.ts";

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
      const details = await fetchMediaDetailsFromTmdb(
        admin,
        mediaType,
        tmdbId,
        region,
        readToken,
        apiKey,
        geminiApiKey
      );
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
      const excludeGenres = Array.isArray(body.excludeGenres)
        ? (body.excludeGenres as string[])
        : [];
      const seedMovies = Array.isArray(body.seedMovies) ? (body.seedMovies as SeedInput[]) : [];
      const seedTv = Array.isArray(body.seedTv) ? (body.seedTv as SeedInput[]) : [];
      const memberSeedMovies = body.memberSeedMovies;
      const memberSeedTv = body.memberSeedTv;
      const excludeKeys = Array.isArray(body.excludeKeys)
        ? (body.excludeKeys as string[]).slice(0, 2500)
        : [];
      const excludeKeySet = new Set(excludeKeys);

      const poolTasks: Array<Promise<{ items: NormalizedItem[]; hasMore: boolean }>> = [];
      if (mediaType === "movie" || mediaType === "both") {
        poolTasks.push(
          fetchForYouPool(
            admin,
            "movie",
            page,
            genres,
            excludeGenres,
            seedMovies,
            memberSeedMovies,
            excludeKeySet,
            readToken,
            apiKey,
            filters,
            topPeople,
            topStudios,
            topKeywords
          )
        );
      }
      if (mediaType === "tv" || mediaType === "both") {
        poolTasks.push(
          fetchForYouPool(
            admin,
            "tv",
            page,
            genres,
            excludeGenres,
            seedTv,
            memberSeedTv,
            excludeKeySet,
            readToken,
            apiKey,
            filters,
            topPeople,
            topStudios,
            topKeywords
          )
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
    const boostedGenres = Array.isArray(body.boostedGenres)
      ? (body.boostedGenres as string[])
      : [];
    const excludeGenres = Array.isArray(body.excludeGenres)
      ? (body.excludeGenres as string[])
      : [];
    const seedMovies = Array.isArray(body.seedMovies) ? (body.seedMovies as number[]) : [];
    const seedTv = Array.isArray(body.seedTv) ? (body.seedTv as number[]) : [];
    const memberSeedMovies = body.memberSeedMovies;
    const memberSeedTv = body.memberSeedTv;
    const excludeKeys = Array.isArray(body.excludeKeys)
      ? (body.excludeKeys as string[]).slice(0, 2500)
      : [];
    const excludeKeySet = new Set(excludeKeys);
    const poolTasks: Array<Promise<{ items: NormalizedItem[]; hasMore: boolean }>> = [];
    if (mediaType === "movie" || mediaType === "both") {
      poolTasks.push(
        fetchPool(
          admin,
          "movie",
          page,
          genres,
          excludeGenres,
          seedMovies,
          memberSeedMovies,
          excludeKeySet,
          readToken,
          apiKey,
          filters,
          boostedGenres,
          topPeople,
          topStudios,
          topKeywords,
          swipedCount
        )
      );
    }
    if (mediaType === "tv" || mediaType === "both") {
      poolTasks.push(
        fetchPool(
          admin,
          "tv",
          page,
          genres,
          excludeGenres,
          seedTv,
          memberSeedTv,
          excludeKeySet,
          readToken,
          apiKey,
          filters,
          boostedGenres,
          topPeople,
          topStudios,
          topKeywords,
          swipedCount
        )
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
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "Unknown error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
