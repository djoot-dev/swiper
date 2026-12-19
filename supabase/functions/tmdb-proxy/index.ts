import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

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

function normalize(mediaType: "movie" | "tv", raw: Record<string, unknown>) {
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
    release_year: Number.isFinite(year) ? year : 2024,
    runtime: null,
    vote_average: Number(Number(raw.vote_average ?? 0).toFixed(1)),
    popularity: Number(raw.popularity ?? 0),
    original_language: String(raw.original_language ?? "en"),
    source: "tmdb" as const,
  };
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

async function enrichOne(mediaType: "movie" | "tv", tmdbId: number, readToken?: string, apiKey?: string) {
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

  const runtime = mediaType === "movie"
    ? (typeof data.runtime === "number" && data.runtime > 0 ? data.runtime : null)
    : (Array.isArray(data.episode_run_time) && typeof data.episode_run_time[0] === "number"
        ? data.episode_run_time[0]
        : null);

  return {
    media_type: mediaType,
    tmdb_id: tmdbId,
    keywords,
    cast,
    directors,
    runtime,
    original_language: String(data.original_language ?? "en"),
  };
}

async function fetchPool(
  mediaType: "movie" | "tv",
  page: number,
  genres: string[],
  seedIds: number[],
  readToken?: string,
  apiKey?: string
) {
  const endpoint = mediaType === "movie" ? "discover/movie" : "discover/tv";
  const genreMap = mediaType === "movie" ? MOVIE_GENRE_TO_ID : TV_GENRE_TO_ID;
  const tasks: Array<Promise<Array<Record<string, unknown>>>> = [
    tmdbList(endpoint, {
      sort_by: "popularity.desc",
      include_adult: "false",
      "vote_count.gte": "150",
      page: String(page),
    }, readToken, apiKey),
  ];

  const wantsRomCom = genres.includes("Rom-Com");
  const mappedIds = [...new Set(genres.map((g) => genreMap[g]).filter(Boolean))].slice(0, 3);

  if (mediaType === "movie" && wantsRomCom) {
    tasks.push(
      tmdbList(endpoint, {
        sort_by: "vote_count.desc",
        include_adult: "false",
        "vote_count.gte": "200",
        with_genres: "10749,35",
        page: String(page),
      }, readToken, apiKey)
    );
  } else if (mappedIds.length > 0) {
    tasks.push(
      tmdbList(endpoint, {
        sort_by: "vote_count.desc",
        include_adult: "false",
        "vote_count.gte": "180",
        with_genres: mappedIds.join("|"),
        page: String(page),
      }, readToken, apiKey)
    );
  }

  const buckets = mediaType === "movie" ? DIVERSE_MOVIE_BUCKETS : DIVERSE_TV_BUCKETS;
  const bucket = buckets[(page - 1) % buckets.length];
  tasks.push(
    tmdbList(endpoint, {
      sort_by: "vote_count.desc",
      include_adult: "false",
      "vote_count.gte": "150",
      with_genres: bucket,
      page: String(Math.max(1, Math.ceil(page / buckets.length))),
    }, readToken, apiKey)
  );

  if (seedIds.length > 0) {
    const seedId = seedIds[(page - 1) % seedIds.length];
    tasks.push(tmdbList(`${mediaType}/${seedId}/recommendations`, { page: "1" }, readToken, apiKey));
  }

  const results = await Promise.all(tasks);
  const seen = new Set<number>();
  const out = [];
  for (const list of results) {
    for (const raw of list) {
      const id = Number(raw.id);
      if (!id || seen.has(id) || !raw.poster_path) continue;
      seen.add(id);
      out.push(normalize(mediaType, raw));
    }
  }
  return out;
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

    if (body.action === "enrich") {
      const reqItems = Array.isArray(body.items)
        ? (body.items as Array<{ media_type: "movie" | "tv"; tmdb_id: number }>).slice(0, 12)
        : [];
      const enriched = (await Promise.all(
        reqItems.map((it) => enrichOne(it.media_type, Number(it.tmdb_id), readToken, apiKey))
      )).filter(Boolean);
      return new Response(JSON.stringify({ mode: "tmdb", enriched }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const mediaType = (body.mediaType ?? "both") as "movie" | "tv" | "both";
    const page = Math.max(1, Number(body.page ?? 1));
    const genres = Array.isArray(body.genres) ? (body.genres as string[]) : [];
    const seedMovies = Array.isArray(body.seedMovies) ? (body.seedMovies as number[]) : [];
    const seedTv = Array.isArray(body.seedTv) ? (body.seedTv as number[]) : [];
    const items = [];
    if (mediaType === "movie" || mediaType === "both") {
      items.push(...await fetchPool("movie", page, genres, seedMovies, readToken, apiKey));
    }
    if (mediaType === "tv" || mediaType === "both") {
      items.push(...await fetchPool("tv", page, genres, seedTv, readToken, apiKey));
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
