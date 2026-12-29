export type MediaType = 'movie' | 'tv'
export type MediaFilter = 'both' | 'movie' | 'tv'
export type SwipeAction = 'like' | 'dislike' | 'watchlist' | 'skip'
export type ProfileType = 'personal' | 'shared'
export type AppTab = 'discover' | 'picks' | 'library' | 'profiles'

export interface MediaItem {
  tmdb_id: number
  media_type: MediaType
  title: string
  overview: string
  poster_path: string | null
  backdrop_path: string | null
  genres: string[]
  keywords: string[]
  cast?: string[]
  directors?: string[]
  writers?: string[]
  studios?: string[]
  release_year: number
  runtime: number | null
  vote_average: number
  vote_count?: number | null
  popularity: number
  original_language: string
  source: 'tmdb' | 'mock'
  accent?: string
  enriched?: boolean
  recommended_by?: string[]
  consensus_count?: number
  semantic_score?: number
  retrieval_hint?: {
    kind: 'person' | 'studio' | 'keyword'
    label: string
  }
}

export interface ScoredMediaItem extends MediaItem {
  score: number
  match_percent?: number
  reason: string
  matchPartnerCount?: number
  isExplore?: boolean
}

export interface Profile {
  id: string
  name: string
  type: ProfileType
  invite_code: string | null
  created_by: string
  created_at: string
}

export interface ProfileMember {
  profile_id: string
  user_id: string
  role: 'owner' | 'member'
  display_name: string | null
  joined_at: string
}

export interface SwipeRecord {
  id: string
  profile_id: string
  user_id: string
  media_type: MediaType
  tmdb_id: number
  action: SwipeAction
  media_snapshot: MediaItem
  created_at: string
  updated_at: string
}

export interface TasteWeights {
  profile_id: string
  user_id: string
  genres: Record<string, number>
  keywords: Record<string, number>
  decades: Record<string, number>
  people: Record<string, number>
  languages: Record<string, number>
  updated_at?: string
}

export type EraFilter = '2020s' | '2010s' | '2000s' | 'classics'
export type RuntimeFilter = 'short' | 'medium' | 'long' | 'epic'

export interface DiscoveryFilters {
  eras?: EraFilter[]
  maxRuntime?: number | null
  languages?: string[]
  watchProviders?: number[]
  /** @deprecated Legacy fields migrated automatically via normalizeDiscoveryFilters */
  era?: 'any' | '2020s' | '2010s+' | '2000s' | 'classics'
  /** @deprecated */
  runtimes?: RuntimeFilter[]
  /** @deprecated */
  language?: string
}

export interface WatchProvider {
  id: number
  name: string
  logo_path: string | null
}

export interface MediaDetails {
  media_type: MediaType
  tmdb_id: number
  trailerKey: string | null
  imdbId: string | null
  providers: {
    link: string | null
    flatrate: WatchProvider[]
    rent: WatchProvider[]
    buy: WatchProvider[]
  }
  keywords: string[]
  cast: string[]
  directors: string[]
  writers: string[]
  studios: string[]
  runtime: number | null
  vote_count: number | null
  original_language: string
  overview?: string
  genres?: string[]
}

export interface MatchAlert {
  media: MediaItem
  profileName: string
  partnerNames: string[]
}

export type MovieNightMode = 'runoff' | 'discovery' | 'spin'
export type MovieNightStatus = 'lobby' | 'active' | 'finished' | 'cancelled'
export type MovieNightVoteValue = 'yes' | 'no' | 'maybe'
export type MovieNightPool = 'watch_together' | 'all'

export interface MovieNightFilters {
  pool: MovieNightPool
  mediaType: MediaFilter
  maxRuntime: number | null
  deckSize: number | null
  genres?: string[]
}

export interface MovieNightTieBreak {
  id: string
  candidate_keys: string[]
  sequence: string[]
  winner_key: string
  duration_ms: number
  triggered_by?: string
  started_at?: string
  ends_at?: string
}

export interface MovieNightSpin {
  id: string
  reel_keys: string[]
  winner_index: number
  winner_key: string
  pool_size: number
  overshoot_x: number
  duration_ms: number
  triggered_by?: string
  started_at?: string
  ends_at?: string
}

export interface MovieNightSession {
  id: string
  profile_id: string
  created_by: string
  mode: MovieNightMode
  status: MovieNightStatus
  filters: MovieNightFilters
  deck: MediaItem[]
  winner: MediaItem | null
  tiebreak?: MovieNightTieBreak | null
  spin?: MovieNightSpin | null
  created_at: string
  updated_at: string
}

export interface MovieNightVote {
  session_id: string
  user_id: string
  media_type: MediaType
  tmdb_id: number
  vote: MovieNightVoteValue
  created_at: string
}
