import type { NormalizedItem } from "./types.ts";

export const GENRES: Record<number, string> = {
  28: "Action", 12: "Adventure", 16: "Animation", 35: "Comedy", 80: "Crime",
  99: "Documentary", 18: "Drama", 10751: "Family", 14: "Fantasy", 36: "History",
  27: "Horror", 10402: "Music", 9648: "Mystery", 10749: "Romance", 878: "Sci-Fi",
  10770: "TV Movie", 53: "Thriller", 10752: "War", 37: "Western",
  10759: "Action & Adventure", 10762: "Kids", 10763: "News", 10764: "Reality",
  10765: "Sci-Fi & Fantasy", 10766: "Soap", 10767: "Talk", 10768: "War & Politics",
};

export function normalizeGenreNames(rawGenres: unknown): string[] {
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

export const MOVIE_GENRE_TO_ID: Record<string, number> = {
  Action: 28, Adventure: 12, Animation: 16, Comedy: 35, Crime: 80,
  Documentary: 99, Drama: 18, Family: 10751, Fantasy: 14, History: 36,
  Horror: 27, Music: 10402, Mystery: 9648, Romance: 10749, "Sci-Fi": 878,
  "Science Fiction": 878, Thriller: 53, War: 10752, Western: 37,
};

export const TV_GENRE_TO_ID: Record<string, number> = {
  Action: 10759, Adventure: 10759, "Action & Adventure": 10759, Animation: 16,
  Comedy: 35, Crime: 80, Documentary: 99, Drama: 18, Family: 10751,
  Fantasy: 10765, "Sci-Fi": 10765, "Science Fiction": 10765, "Sci-Fi & Fantasy": 10765, Mystery: 9648,
  Romance: 35, "Rom-Com": 35, War: 10768, "War & Politics": 10768, Western: 37,
};

const RATING_PRIOR = 6.4;
const RATING_SMOOTHING = 400;

export function getEffectiveRating(
  voteAverage: number,
  voteCount: number | null | undefined
): number {
  const vc =
    typeof voteCount === "number" && Number.isFinite(voteCount) && voteCount >= 0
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

export function expandGenreAliases(genres: string[]): Set<string> {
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

export function hasExcludedGenre(item: NormalizedItem, excludeGenres: string[]): boolean {
  if (excludeGenres.length === 0 || item.genres.length === 0) return false;
  const excludedSet = expandGenreAliases(excludeGenres);
  return item.genres.some((g) => excludedSet.has(g.trim().toLowerCase()));
}

export function mapGenreIds(mediaType: "movie" | "tv", genres: string[]): number[] {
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

// Rotated across pages so cold-start decks stay diverse (rom-coms, comedy, horror, docs, etc.)
export const DIVERSE_MOVIE_BUCKETS = [
  "10749,35", // Rom-Coms / Chick flicks
  "35",       // Comedy
  "27",       // Horror
  "16",       // Animation
  "99",       // Documentary
  "10749",    // Romance
  "9648",     // Mystery
  "18",       // Drama
];

export const DIVERSE_TV_BUCKETS = [
  "35",    // Comedy / Sitcoms
  "18",    // Drama
  "16",    // Animation
  "9648",  // Mystery
  "99",    // Documentary
  "80",    // Crime
];
