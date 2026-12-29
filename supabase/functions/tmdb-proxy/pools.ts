import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import {
  fetchCacheRowsByIds,
  hydrateItemsFromCache,
  isFresh,
  rowToNormalized,
  upsertBasicCacheRows,
} from "./cache.ts";
import { fetchConsensusSemanticRows } from "./embeddings.ts";
import { applyDiscoverFilters, matchesServerDiscoverFilters } from "./filters.ts";
import {
  DIVERSE_MOVIE_BUCKETS,
  DIVERSE_TV_BUCKETS,
  expandGenreAliases,
  getEffectiveRating,
  hasExcludedGenre,
  mapGenreIds,
} from "./genres.ts";
import {
  TV_NETWORK_NAME_TO_ID,
  normalize,
  resolveTmdbCompanyId,
  resolveTmdbKeywordId,
  resolveTmdbPersonId,
  tmdbGetJson,
  tmdbList,
} from "./tmdbClient.ts";
import {
  runInBackground,
  type CacheRow,
  type DiscoverFilters,
  type NormalizedItem,
  type RetrievalHint,
  type SeedInput,
} from "./types.ts";

export async function fetchAffinityTraitLane(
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
    const rawCrew = Array.isArray(credits?.crew)
      ? (credits.crew as Array<Record<string, unknown>>)
      : [];
    const rawCast = Array.isArray(credits?.cast)
      ? (credits.cast as Array<Record<string, unknown>>)
      : [];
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
      const aScore =
        getEffectiveRating(Number(a.vote_average ?? 0), aVc) * 10 +
        Math.log10(Math.max(1, aVc ?? 1)) * 3;
      const bScore =
        getEffectiveRating(Number(b.vote_average ?? 0), bVc) * 10 +
        Math.log10(Math.max(1, bVc ?? 1)) * 3;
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

export async function fetchPool(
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
    filters?.minYear ||
      filters?.maxYear ||
      filters?.minRuntime ||
      filters?.maxRuntime ||
      filters?.language ||
      filters?.languages?.length ||
      hasWatchProviders
  );

  const catalogDepthOffset =
    hasStrictFilters || hasExplicitBoost
      ? 0
      : Math.min(12, Math.floor(Math.max(0, swipedCount) / 140));

  const basePopularParams: Record<string, string> = {
    sort_by: "popularity.desc",
    include_adult: "false",
    "vote_count.gte": hasStrictFilters ? "40" : "150",
    page: String(page),
  };
  if (withoutGenresParam) basePopularParams.without_genres = withoutGenresParam;
  applyDiscoverFilters(basePopularParams, mediaType, filters);

  const tasks: Array<
    Promise<{
      items: Array<Record<string, unknown>>;
      fromSeed?: boolean;
      retrievalHint?: RetrievalHint;
    }>
  > = [tmdbList(endpoint, basePopularParams, readToken, apiKey).then((items) => ({ items }))];

  const wantsRomCom = genres.includes("Rom-Com");
  const boostedWantsRomCom = boostedGenres.includes("Rom-Com");
  if (hasExplicitBoost) {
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

  if (seedIds.length > 0 && !hasWatchProviders) {
    const seedIndices = [
      (page - 1) % seedIds.length,
      ...(seedIds.length > 1 ? [(page + 2) % seedIds.length] : []),
    ];
    const uniqueSeedIds = [...new Set(seedIndices.map((i) => seedIds[i]))];
    const seedPage = String(Math.max(1, Math.min(3, Math.ceil(page / seedIds.length))));
    for (const seedId of uniqueSeedIds) {
      tasks.push(
        tmdbList(
          `${mediaType}/${seedId}/recommendations`,
          { page: seedPage },
          readToken,
          apiKey
        ).then((items) => ({ items, fromSeed: true }))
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
  runInBackground(upsertBasicCacheRows(admin, list));
  const hydrated = await hydrateItemsFromCache(admin, mediaType, list);
  return { items: hydrated, hasMore: rawCandidateCount > 0 };
}

export async function fetchForYouPool(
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
    filters?.minYear ||
      filters?.maxYear ||
      filters?.minRuntime ||
      filters?.maxRuntime ||
      filters?.language ||
      filters?.languages?.length ||
      hasWatchProviders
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

  const seedCache =
    admin && tmdbRecPage === 1 && limitedSeeds.length > 0
      ? await fetchCacheRowsByIds(
          admin,
          mediaType,
          limitedSeeds.map((s) => s.id)
        )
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

  let rawCandidateCount = 0;
  const idsToReadFromCache: number[] = [];
  const newBasicItems: NormalizedItem[] = [];
  const seedRecUpdates: Array<{ id: number; recIds: number[]; exists: boolean; title?: string }> =
    [];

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
        if (
          seedTitle &&
          !existing.recommended_by.includes(seedTitle) &&
          existing.recommended_by.length < 3
        ) {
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

  const hydrated = await hydrateItemsFromCache(admin, mediaType, top);
  return { items: hydrated, hasMore: rawCandidateCount > 0 };
}
