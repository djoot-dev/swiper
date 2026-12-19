import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export interface MediaItem {
  tmdb_id: number;
  media_type: "movie" | "tv";
  title: string;
  overview: string;
  poster_path: string | null;
  backdrop_path: string | null;
  genres: string[];
  keywords: string[];
  release_year: number;
  runtime: number | null;
  vote_average: number;
  popularity: number;
  original_language: string;
  source: "tmdb" | "mock";
  accent?: string;
}

const TMDB_GENRE_MAP: Record<number, string> = {
  28: "Action",
  12: "Adventure",
  16: "Animation",
  35: "Comedy",
  80: "Crime",
  99: "Documentary",
  18: "Drama",
  10751: "Family",
  14: "Fantasy",
  36: "History",
  27: "Horror",
  10402: "Music",
  9648: "Mystery",
  10749: "Romance",
  878: "Sci-Fi",
  10770: "TV Movie",
  53: "Thriller",
  10752: "War",
  37: "Western",
  10759: "Action & Adventure",
  10762: "Kids",
  10763: "News",
  10764: "Reality",
  10765: "Sci-Fi & Fantasy",
  10766: "Soap",
  10767: "Talk",
  10768: "War & Politics",
};

const MOCK_CATALOG: MediaItem[] = [
  // Movies
  {
    tmdb_id: 693134,
    media_type: "movie",
    title: "Dune: Part Two",
    overview:
      "Paul Atreides unites with Chani and the Fremen while seeking revenge against the conspirators who destroyed his family.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BNTc0YmQxMjEtODI5MC00NjFiLTlkMWUtOGQ5NjFmYWUyZGJhXkEyXkFqcGc@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Sci-Fi", "Adventure", "Drama"],
    keywords: ["desert", "prophecy", "epic", "space opera", "revenge"],
    release_year: 2024,
    runtime: 166,
    vote_average: 8.3,
    popularity: 98,
    original_language: "en",
    source: "mock",
    accent: "#b45309",
  },
  {
    tmdb_id: 496243,
    media_type: "movie",
    title: "Parasite",
    overview:
      "Greed and class discrimination threaten the newly formed symbiotic relationship between the wealthy Park family and the destitute Kim clan.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BYjk1Y2U4MjQtY2ZiNS00OWQyLWI3MmYtZWUwNmRjYWRiNWNhXkEyXkFqcGc@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Thriller", "Drama", "Comedy"],
    keywords: ["class divide", "satire", "twist", "heist", "dark humor"],
    release_year: 2019,
    runtime: 132,
    vote_average: 8.5,
    popularity: 94,
    original_language: "ko",
    source: "mock",
    accent: "#0f766e",
  },
  {
    tmdb_id: 545611,
    media_type: "movie",
    title: "Everything Everywhere All at Once",
    overview:
      "An exhausted laundromat owner is swept up in an insane adventure across parallel universes where she alone can save existence.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BOWNmMzAzZmQtNDQ1NC00Nzk5LTkyMmUtNGI2N2NkOWM4MzEyXkEyXkFqcGc@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Sci-Fi", "Comedy", "Action"],
    keywords: ["multiverse", "family", "absurd", "emotional", "martial arts"],
    release_year: 2022,
    runtime: 139,
    vote_average: 7.8,
    popularity: 91,
    original_language: "en",
    source: "mock",
    accent: "#7c3aed",
  },
  {
    tmdb_id: 329865,
    media_type: "movie",
    title: "Arrival",
    overview:
      "A linguist works with the military to communicate with alien lifeforms after twelve mysterious spacecraft appear around the world.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BMTExMzU0ODcxNDheQTJeQWpwZ15BbWU4MDE1OTI4MzAy._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Sci-Fi", "Drama", "Mystery"],
    keywords: ["aliens", "language", "time", "cerebral", "first contact"],
    release_year: 2016,
    runtime: 116,
    vote_average: 7.9,
    popularity: 86,
    original_language: "en",
    source: "mock",
    accent: "#475569",
  },
  {
    tmdb_id: 546554,
    media_type: "movie",
    title: "Knives Out",
    overview:
      "When a renowned crime novelist is found dead at his estate, an eccentric detective is enlisted to investigate the dysfunctional family.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BZDU5ZTRkYmItZjg0Mi00ZTQwLThjMWItNWM3MTMxMzVjZmVjXkEyXkFqcGc@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Mystery", "Comedy", "Crime"],
    keywords: ["whodunit", "ensemble", "clever", "mansion", "twist"],
    release_year: 2019,
    runtime: 130,
    vote_average: 7.9,
    popularity: 88,
    original_language: "en",
    source: "mock",
    accent: "#9a3412",
  },
  {
    tmdb_id: 569094,
    media_type: "movie",
    title: "Spider-Man: Across the Spider-Verse",
    overview:
      "Miles Morales catapults across the Multiverse, encountering a team of Spider-People charged with protecting its very existence.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BNThiZjA3MjItZGY5Ni00ZmJhLWEwN2EtOTBlYTA4Y2E0M2ZmXkEyXkFqcGc@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Animation", "Action", "Sci-Fi"],
    keywords: ["multiverse", "superhero", "stylish", "soundtrack", "coming of age"],
    release_year: 2023,
    runtime: 140,
    vote_average: 8.4,
    popularity: 95,
    original_language: "en",
    source: "mock",
    accent: "#be123c",
  },
  {
    tmdb_id: 120467,
    media_type: "movie",
    title: "The Grand Budapest Hotel",
    overview:
      "A quirky concierge teams up with his trusted lobby boy to prove his innocence after being framed for the murder of a wealthy dowager.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BMzM5NjUxOTEyMl5BMl5BanBnXkFtZTgwNjEyMDM0MDE@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Comedy", "Adventure", "Crime"],
    keywords: ["whimsical", "visual", "heist", "period piece", "quirky"],
    release_year: 2014,
    runtime: 99,
    vote_average: 8.1,
    popularity: 84,
    original_language: "en",
    source: "mock",
    accent: "#db2777",
  },
  {
    tmdb_id: 335984,
    media_type: "movie",
    title: "Blade Runner 2049",
    overview:
      "A young blade runner discovers a long-buried secret that leads him to track down former blade runner Rick Deckard.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BNzA1Njg4NzYxOV5BMl5BanBnXkFtZTgwODk5NjU3MzI@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Sci-Fi", "Mystery", "Drama"],
    keywords: ["cyberpunk", "neo-noir", "cinematography", "ai", "dystopian"],
    release_year: 2017,
    runtime: 164,
    vote_average: 7.6,
    popularity: 87,
    original_language: "en",
    source: "mock",
    accent: "#0e7490",
  },
  {
    tmdb_id: 244786,
    media_type: "movie",
    title: "Whiplash",
    overview:
      "A promising young drummer enrolls at a cut-throat music conservatory where an abusive instructor pushes him to the brink.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BMDFjOWFkYzktYzhhMC00NmYyLTkwY2EtYjViMDhmNzg0OGFkXkEyXkFqcGc@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Drama", "Music", "Thriller"],
    keywords: ["obsession", "jazz", "intense", "mentor", "perfectionism"],
    release_year: 2014,
    runtime: 106,
    vote_average: 8.4,
    popularity: 89,
    original_language: "en",
    source: "mock",
    accent: "#a16207",
  },
  {
    tmdb_id: 792307,
    media_type: "movie",
    title: "Poor Things",
    overview:
      "Brought back to life by an unorthodox scientist, a young woman runs off with a debauched lawyer on a whirlwind adventure across continents.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BYWU2MjRjZTYtMjVkMS00MTBjLWFiMTAtYmZlYTk1YjkyMWFkXkEyXkFqcGc@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Comedy", "Drama", "Sci-Fi"],
    keywords: ["surreal", "satire", "coming of age", "visual", "bold"],
    release_year: 2023,
    runtime: 141,
    vote_average: 7.8,
    popularity: 85,
    original_language: "en",
    source: "mock",
    accent: "#0369a1",
  },
  {
    tmdb_id: 872585,
    media_type: "movie",
    title: "Oppenheimer",
    overview:
      "The story of J. Robert Oppenheimer and his role in the development of the atomic bomb during World War II.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BN2JkMDc5MGQtZjg3YS00NmFiLWIyZmQtZTJmNTM5MjVmYTQ4XkEyXkFqcGc@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Drama", "History", "Thriller"],
    keywords: ["biography", "politics", "science", "tension", "epic"],
    release_year: 2023,
    runtime: 180,
    vote_average: 8.1,
    popularity: 96,
    original_language: "en",
    source: "mock",
    accent: "#c2410c",
  },
  {
    tmdb_id: 129,
    media_type: "movie",
    title: "Spirited Away",
    overview:
      "During her family's move to the suburbs, a ten-year-old girl wanders into a world ruled by gods, witches, and spirits.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BNTEyNmEwOWUtYzkyOC00ZTQ4LTllZmUtMjk0Y2YwOGUzYjRiXkEyXkFqcGc@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Animation", "Fantasy", "Adventure"],
    keywords: ["magical", "coming of age", "folklore", "cozy", "hand-drawn"],
    release_year: 2001,
    runtime: 125,
    vote_average: 8.5,
    popularity: 92,
    original_language: "ja",
    source: "mock",
    accent: "#047857",
  },
  {
    tmdb_id: 76341,
    media_type: "movie",
    title: "Mad Max: Fury Road",
    overview:
      "In a post-apocalyptic wasteland, a woman rebels against a tyrannical ruler in search of her homeland with the aid of a drifter.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BZDRkODJhOTgtOTc1OC00NTgzLTk4NjItNDgxZDY4YjlmNDY2XkEyXkFqcGc@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Action", "Adventure", "Sci-Fi"],
    keywords: ["chase", "dystopian", "adrenaline", "desert", "practical"],
    release_year: 2015,
    runtime: 120,
    vote_average: 7.6,
    popularity: 88,
    original_language: "en",
    source: "mock",
    accent: "#dc2626",
  },
  {
    tmdb_id: 949970,
    media_type: "movie",
    title: "Past Lives",
    overview:
      "Two deeply connected childhood sweethearts are wrest apart after one's family emigrates from South Korea, then reunite for one fateful week.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BYjQyMTNhNjUtN2VmYy00NWRhLTkwOTctMGVmNTBmNDIxYjZhXkEyXkFqcGc@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Drama", "Romance"],
    keywords: ["bittersweet", "destiny", "nostalgia", "intimate", "slow burn"],
    release_year: 2023,
    runtime: 106,
    vote_average: 7.8,
    popularity: 82,
    original_language: "en",
    source: "mock",
    accent: "#4f46e5",
  },
  {
    tmdb_id: 210577,
    media_type: "movie",
    title: "Gone Girl",
    overview:
      "With his wife's disappearance having become the focus of an intense media circus, a man sees the spotlight turned on him.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BMTk0MDQ3MzAzOV5BMl5BanBnXkFtZTgwNzU1NzE3MjE@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Thriller", "Mystery", "Drama"],
    keywords: ["twist", "marriage", "psychological", "unreliable", "dark"],
    release_year: 2014,
    runtime: 149,
    vote_average: 7.9,
    popularity: 83,
    original_language: "en",
    source: "mock",
    accent: "#334155",
  },
  {
    tmdb_id: 915935,
    media_type: "movie",
    title: "Anatomy of a Fall",
    overview:
      "A woman is suspected of her husband's murder, and their blind son faces a moral dilemma as the main witness.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BYTk3MjFkZmQtMThiYi00N2JhLTk2YzItZTE5ZGUxZTIyZDVkXkEyXkFqcGc@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Drama", "Mystery", "Thriller"],
    keywords: ["courtroom", "ambiguous", "marriage", "european", "slow burn"],
    release_year: 2023,
    runtime: 151,
    vote_average: 7.6,
    popularity: 80,
    original_language: "fr",
    source: "mock",
    accent: "#1e3a8a",
  },
  {
    tmdb_id: 502356,
    media_type: "movie",
    title: "The Holdovers",
    overview:
      "A cranky history teacher at a New England prep school is forced to remain on campus during Christmas break to babysit stranded students.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BOWY3MjUzZTctOTI5ZC00MDA5LTk4ZTMtZWJjNjRmMzE4ZmI2XkEyXkFqcGc@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Comedy", "Drama"],
    keywords: ["heartwarming", "found family", "winter", "1970s", "cozy"],
    release_year: 2023,
    runtime: 133,
    vote_average: 7.8,
    popularity: 79,
    original_language: "en",
    source: "mock",
    accent: "#166534",
  },
  {
    tmdb_id: 372058,
    media_type: "movie",
    title: "Your Name.",
    overview:
      "Two teenagers share a profound, magical connection upon discovering they are swapping bodies.",
    poster_path: "https://m.media-amazon.com/images/M/MV5BMjI1ODZkYTgtYTY3Yy00ZTJkLWFkOTgtZDUyYWM4MzQwNjk0XkEyXkFqcGc@._V1_UX600_.jpg",
    backdrop_path: null,
    genres: ["Animation", "Romance", "Fantasy"],
    keywords: ["time", "body swap", "emotional", "visual", "soundtrack"],
    release_year: 2016,
    runtime: 106,
    vote_average: 8.5,
    popularity: 88,
    original_language: "ja",
    source: "mock",
    accent: "#2563eb",
  },

  // TV Series
  {
    tmdb_id: 95396,
    media_type: "tv",
    title: "Severance",
    overview:
      "Mark leads a team of office workers whose memories have been surgically divided between their work and personal lives.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/548/1371406.jpg",
    backdrop_path: null,
    genres: ["Sci-Fi", "Thriller", "Mystery"],
    keywords: ["dystopian", "workplace", "puzzle", "surreal", "slow burn"],
    release_year: 2022,
    runtime: 50,
    vote_average: 8.4,
    popularity: 97,
    original_language: "en",
    source: "mock",
    accent: "#0284c7",
  },
  {
    tmdb_id: 136315,
    media_type: "tv",
    title: "The Bear",
    overview:
      "A young chef from the fine dining world returns to Chicago to run his family's chaotic sandwich shop.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/629/1574642.jpg",
    backdrop_path: null,
    genres: ["Drama", "Comedy"],
    keywords: ["cooking", "intense", "family", "ambition", "found family"],
    release_year: 2022,
    runtime: 35,
    vote_average: 8.3,
    popularity: 94,
    original_language: "en",
    source: "mock",
    accent: "#1d4ed8",
  },
  {
    tmdb_id: 83867,
    media_type: "tv",
    title: "Andor",
    overview:
      "Five years before Rogue One, a cynical thief is pulled into the growing rebellion against the Galactic Empire.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/564/1411766.jpg",
    backdrop_path: null,
    genres: ["Sci-Fi", "Action", "Drama"],
    keywords: ["rebellion", "espionage", "political", "grounded", "heist"],
    release_year: 2022,
    runtime: 45,
    vote_average: 8.3,
    popularity: 90,
    original_language: "en",
    source: "mock",
    accent: "#b91c1c",
  },
  {
    tmdb_id: 76331,
    media_type: "tv",
    title: "Succession",
    overview:
      "The Roy family controls one of the biggest media conglomerates in the world, and they are ruthlessly fighting for its future.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/453/1134275.jpg",
    backdrop_path: null,
    genres: ["Drama", "Comedy"],
    keywords: ["satire", "family", "power", "sharp dialogue", "wealth"],
    release_year: 2018,
    runtime: 60,
    vote_average: 8.8,
    popularity: 95,
    original_language: "en",
    source: "mock",
    accent: "#1e293b",
  },
  {
    tmdb_id: 70523,
    media_type: "tv",
    title: "Dark",
    overview:
      "A missing child sets four families on a frantic hunt for answers as they unearth a mind-bending mystery spanning three generations.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/504/1262352.jpg",
    backdrop_path: null,
    genres: ["Sci-Fi", "Mystery", "Thriller"],
    keywords: ["time", "puzzle", "complex", "atmospheric", "twist"],
    release_year: 2017,
    runtime: 55,
    vote_average: 8.4,
    popularity: 89,
    original_language: "de",
    source: "mock",
    accent: "#3f3f46",
  },
  {
    tmdb_id: 97546,
    media_type: "tv",
    title: "Ted Lasso",
    overview:
      "An optimistic American college football coach is hired to manage a British soccer team despite having zero experience.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/634/1585930.jpg",
    backdrop_path: null,
    genres: ["Comedy", "Drama"],
    keywords: ["heartwarming", "cozy", "sports", "wholesome", "found family"],
    release_year: 2020,
    runtime: 32,
    vote_average: 8.5,
    popularity: 91,
    original_language: "en",
    source: "mock",
    accent: "#15803d",
  },
  {
    tmdb_id: 94605,
    media_type: "tv",
    title: "Arcane",
    overview:
      "Set in Utopian Piltover and the oppressed underground of Zaun, two sisters fight on opposite sides of a war between magic and tech.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/536/1340287.jpg",
    backdrop_path: null,
    genres: ["Animation", "Sci-Fi", "Action"],
    keywords: ["stylish", "steampunk", "emotional", "sibling", "soundtrack"],
    release_year: 2021,
    runtime: 42,
    vote_average: 8.8,
    popularity: 96,
    original_language: "en",
    source: "mock",
    accent: "#0891b2",
  },
  {
    tmdb_id: 100088,
    media_type: "tv",
    title: "The Last of Us",
    overview:
      "Twenty years after modern civilization is destroyed, a hardened survivor is hired to smuggle a teenager out of an oppressive quarantine zone.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/563/1409008.jpg",
    backdrop_path: null,
    genres: ["Drama", "Sci-Fi", "Thriller"],
    keywords: ["post-apocalyptic", "emotional", "survival", "road trip", "found family"],
    release_year: 2023,
    runtime: 55,
    vote_average: 8.6,
    popularity: 95,
    original_language: "en",
    source: "mock",
    accent: "#3f6212",
  },
  {
    tmdb_id: 111803,
    media_type: "tv",
    title: "The White Lotus",
    overview:
      "Follows the exploits of various guests and employees over the span of a week at an idyllic tropical resort as darker dynamics emerge.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/557/1393876.jpg",
    backdrop_path: null,
    genres: ["Comedy", "Drama", "Mystery"],
    keywords: ["satire", "wealth", "vacation", "dark humor", "ensemble"],
    release_year: 2021,
    runtime: 58,
    vote_average: 7.7,
    popularity: 88,
    original_language: "en",
    source: "mock",
    accent: "#ca8a04",
  },
  {
    tmdb_id: 126308,
    media_type: "tv",
    title: "Shōgun",
    overview:
      "In 17th-century Japan, a shipwrecked English sailor collides with an ambitious lord caught in a deadly political power struggle.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/506/1265637.jpg",
    backdrop_path: null,
    genres: ["Drama", "History", "War"],
    keywords: ["epic", "political", "period piece", "samurai", "slow burn"],
    release_year: 2024,
    runtime: 60,
    vote_average: 8.5,
    popularity: 93,
    original_language: "ja",
    source: "mock",
    accent: "#991b1b",
  },
  {
    tmdb_id: 1396,
    media_type: "tv",
    title: "Breaking Bad",
    overview:
      "A chemistry teacher diagnosed with inoperable cancer turns to manufacturing and selling methamphetamine to secure his family's future.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/501/1253519.jpg",
    backdrop_path: null,
    genres: ["Crime", "Drama", "Thriller"],
    keywords: ["antihero", "desert", "tension", "family", "empire"],
    release_year: 2008,
    runtime: 47,
    vote_average: 8.9,
    popularity: 97,
    original_language: "en",
    source: "mock",
    accent: "#16a34a",
  },
  {
    tmdb_id: 60059,
    media_type: "tv",
    title: "Better Call Saul",
    overview:
      "The trials and tribulations of criminal lawyer Jimmy McGill in the years leading up to his fateful run-in with Walter White.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/501/1253515.jpg",
    backdrop_path: null,
    genres: ["Crime", "Drama"],
    keywords: ["antihero", "slow burn", "courtroom", "character study", "clever"],
    release_year: 2015,
    runtime: 50,
    vote_average: 8.7,
    popularity: 91,
    original_language: "en",
    source: "mock",
    accent: "#d97706",
  },
  {
    tmdb_id: 67198,
    media_type: "tv",
    title: "Fleabag",
    overview:
      "A dry-witted woman, known only as Fleabag, has no filter as she navigates life and love in London while coping with tragedy.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/192/482341.jpg",
    backdrop_path: null,
    genres: ["Comedy", "Drama"],
    keywords: ["fourth wall", "sharp dialogue", "bittersweet", "british", "intimate"],
    release_year: 2016,
    runtime: 26,
    vote_average: 8.4,
    popularity: 85,
    original_language: "en",
    source: "mock",
    accent: "#881337",
  },
  {
    tmdb_id: 95479,
    media_type: "tv",
    title: "Silo",
    overview:
      "In a ruined and toxic future, thousands live in a giant silo deep underground—until one engineer uncovers a forbidden truth.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/631/1577677.jpg",
    backdrop_path: null,
    genres: ["Sci-Fi", "Mystery", "Drama"],
    keywords: ["dystopian", "puzzle", "underground", "tension", "slow burn"],
    release_year: 2023,
    runtime: 50,
    vote_average: 8.1,
    popularity: 89,
    original_language: "en",
    source: "mock",
    accent: "#52525b",
  },
  {
    tmdb_id: 106379,
    media_type: "tv",
    title: "Fallout",
    overview:
      "In a future, post-apocalyptic Los Angeles, citizens live in underground bunkers to protect themselves from radiation and mutants.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/599/1499142.jpg",
    backdrop_path: null,
    genres: ["Sci-Fi", "Action", "Comedy"],
    keywords: ["post-apocalyptic", "dark humor", "retro-futuristic", "adventure", "mystery"],
    release_year: 2024,
    runtime: 58,
    vote_average: 8.3,
    popularity: 94,
    original_language: "en",
    source: "mock",
    accent: "#eab308",
  },
  {
    tmdb_id: 87917,
    media_type: "tv",
    title: "For All Mankind",
    overview:
      "An alternate history imagining what would have happened if the global space race had never ended.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/616/1541416.jpg",
    backdrop_path: null,
    genres: ["Sci-Fi", "Drama"],
    keywords: ["space", "alternate history", "ambition", "optimistic", "epic"],
    release_year: 2019,
    runtime: 60,
    vote_average: 7.9,
    popularity: 83,
    original_language: "en",
    source: "mock",
    accent: "#1e40af",
  },
  {
    tmdb_id: 66732,
    media_type: "tv",
    title: "Stranger Things",
    overview:
      "When a young boy vanishes, a small town uncovers a mystery involving secret experiments, terrifying supernatural forces, and one strange little girl.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/595/1489169.jpg",
    backdrop_path: null,
    genres: ["Sci-Fi", "Mystery", "Horror"],
    keywords: ["1980s", "nostalgia", "supernatural", "coming of age", "found family"],
    release_year: 2016,
    runtime: 52,
    vote_average: 8.6,
    popularity: 96,
    original_language: "en",
    source: "mock",
    accent: "#991b1b",
  },
  {
    tmdb_id: 114410,
    media_type: "tv",
    title: "Slow Horses",
    overview:
      "Follows a dysfunctional team of MI5 agents—and their obnoxious boss, the notorious Jackson Lamb—as they navigate espionage's smoke and mirrors.",
    poster_path: "https://static.tvmaze.com/uploads/images/original_untouched/641/1604425.jpg",
    backdrop_path: null,
    genres: ["Thriller", "Crime", "Drama"],
    keywords: ["espionage", "british", "dark humor", "clever", "underdog"],
    release_year: 2022,
    runtime: 45,
    vote_average: 8.1,
    popularity: 86,
    original_language: "en",
    source: "mock",
    accent: "#44403c",
  },
];

async function fetchFromTmdb(
  mediaType: "movie" | "tv",
  page: number,
  readToken?: string,
  apiKey?: string,
): Promise<MediaItem[]> {
  const endpoint = mediaType === "movie" ? "discover/movie" : "discover/tv";
  const url = new URL(`https://api.themoviedb.org/3/${endpoint}`);
  url.searchParams.set("sort_by", "popularity.desc");
  url.searchParams.set("include_adult", "false");
  url.searchParams.set("vote_count.gte", "200");
  url.searchParams.set("page", String(page));

  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (readToken) {
    headers["Authorization"] = `Bearer ${readToken}`;
  } else if (apiKey) {
    url.searchParams.set("api_key", apiKey);
  }

  const res = await fetch(url.toString(), { headers });
  if (!res.ok) {
    throw new Error(`TMDB responded with ${res.status}`);
  }
  const data = await res.json();
  return (data.results ?? []).map((item: Record<string, unknown>) => {
    const rawDate = (item.release_date ?? item.first_air_date ?? "") as string;
    const year = rawDate ? Number.parseInt(rawDate.slice(0, 4), 10) : 2024;
    const genreIds = (item.genre_ids ?? []) as number[];
    const genres = genreIds
      .map((id) => TMDB_GENRE_MAP[id])
      .filter((g): g is string => Boolean(g));
    return {
      tmdb_id: Number(item.id),
      media_type: mediaType,
      title: String(item.title ?? item.name ?? "Untitled"),
      overview: String(item.overview ?? ""),
      poster_path: item.poster_path ? String(item.poster_path) : null,
      backdrop_path: item.backdrop_path ? String(item.backdrop_path) : null,
      genres,
      keywords: genres.map((g) => g.toLowerCase()),
      release_year: Number.isFinite(year) ? year : 2024,
      runtime: null,
      vote_average: Number(Number(item.vote_average ?? 0).toFixed(1)),
      popularity: Number(item.popularity ?? 0),
      original_language: String(item.original_language ?? "en"),
      source: "tmdb" as const,
    };
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const mediaType = (body.mediaType ?? "both") as "movie" | "tv" | "both";
    const page = Math.max(1, Number(body.page ?? 1));

    const readToken = Deno.env.get("TMDB_READ_TOKEN");
    const apiKey = Deno.env.get("TMDB_API_KEY");

    if (readToken || apiKey) {
      const items: MediaItem[] = [];
      if (mediaType === "movie" || mediaType === "both") {
        items.push(...(await fetchFromTmdb("movie", page, readToken, apiKey)));
      }
      if (mediaType === "tv" || mediaType === "both") {
        items.push(...(await fetchFromTmdb("tv", page, readToken, apiKey)));
      }
      return new Response(
        JSON.stringify({ mode: "tmdb", page, items }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Fallback curated mock catalog until TMDB_READ_TOKEN / TMDB_API_KEY secret is set
    const filtered = MOCK_CATALOG.filter((item) =>
      mediaType === "both" ? true : item.media_type === mediaType,
    );

    return new Response(
      JSON.stringify({
        mode: "mock",
        page: 1,
        items: filtered,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
