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

export interface MatchAlert {
  media: MediaItem
  profileName: string
  partnerNames: string[]
}
