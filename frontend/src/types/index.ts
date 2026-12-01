/** Rekordbox `<TEMPO>` beatgrid marker. */
export interface TempoMarker {
  inizio: number | null
  bpm: number | null
  metro: string | null
  battito: number | null
}

/** Rekordbox `<POSITION_MARK>` cue / loop. */
export interface CuePoint {
  name: string | null
  type: number | null
  start: number | null
  end: number | null
  num: number | null
  red: number | null
  green: number | null
  blue: number | null
}

/** Library track — mirrors the SQLite `tracks` columns served by `/api/tracks`. */
export interface Track {
  id: number
  track_id: number
  file_path: string | null
  title: string | null
  artist: string | null
  composer: string | null
  album: string | null
  grouping: string | null
  genre: string | null
  clean_genre: string | null
  macro_genre: string | null
  kind: string | null
  size: number | null
  duration: number | null
  disc_number: number | null
  track_number: number | null
  year: number | null
  bpm: number | null
  date_added: string | null
  bitrate: number | null
  sample_rate: number | null
  comments: string | null
  play_count: number | null
  /** Rekordbox stars, either 0–5 or 0–255 (51 per star). */
  rating: number | null
  remixer: string | null
  /** Musical key as Rekordbox writes it, e.g. `F minor`. */
  key: string | null
  camelot_key: string | null
  label: string | null
  mix: string | null
  colour: string | null
  date_modified: string | null
  energy_score: number | null
  cue_points: CuePoint[]
  /** Beatgrid is large, so it only ships with `/api/tracks/{track_id}`. */
  tempo_markers?: TempoMarker[]
}

/** Playlist or folder — mirrors SQLite `playlists` / `playlist_tracks`. */
export interface Playlist {
  playlist_id: number
  name: string
  parent_id: number | null
  is_folder: boolean
  path: string
  track_ids: number[]
}

/** One occurrence of a track in the live set queue. */
export interface SetItem {
  instance_id: string
  track: Track
  cue_points: CuePoint[]
}

/** Row of the Supabase `saved_sets` table. Tracks are stored as Rekordbox IDs. */
export interface SavedSet {
  id: string
  name: string
  track_ids: number[]
  saved_at: string
}

/** Row of the Supabase `playlists` table: a named, de-duplicated track collection. */
export interface UserPlaylist {
  id: string
  name: string
  track_ids: number[]
  created_at: string
  updated_at: string
}

/** Row of the Supabase `track_ratings` table: one user's 0–5 stars for one track. */
export interface TrackRating {
  track_id: number
  stars: number
}

export interface Recommendation {
  track: Track
  score: number | null
}

/** Dijkstra mix route returned by ``GET /api/mix-path``. */
export interface MixPath {
  found: boolean
  hops: number
  cost: number | null
  start_id: number
  goal_id: number
  /** Macro genres the intermediate tracks were limited to; empty means any. */
  genres: string[]
  track_ids: number[]
  tracks: Track[]
}

/** Supabase user as verified by the API from the access token. */
export interface AuthUser {
  /** Supabase user id (UUID); the `user_id` on that user's saved sets. */
  id: string
  email: string
  name: string | null
  picture_url: string | null
}

/** ``GET /api/auth/me``. `configured` is false until `SUPABASE_URL` is set in `.env`. */
export interface AuthStatus {
  configured: boolean
  user: AuthUser | null
  /** Appended to audio and artwork URLs, which cannot send an Authorization header. */
  media_token: string | null
}

export interface LibraryImportJob {
  state: 'idle' | 'running' | 'done' | 'error' | 'cancelled'
  /** `tracks` writes metadata; `analysis` computes energy and fills gaps. */
  phase: 'tracks' | 'analysis' | null
  done: number
  total: number
  message: string | null
  /** ISO time when the current import started. */
  started_at: string | null
  /** ISO time when the current phase started (for elapsed / ETA). */
  phase_started_at: string | null
}

/** This machine's library setup: music folder (required) and optional Rekordbox XML. */
export interface LibrarySetupStatus {
  configured: boolean
  database_exists: boolean
  /** True once the setup dialog has been shown, so it stops auto-opening. */
  seen: boolean
  /** Native Browse… via osascript — only true when the API is on macOS. */
  browse_available: boolean
  rekordbox_xml: string | null
  music_root: string | null
  imported_at: string | null
  job: LibraryImportJob
}

/** Which metric lines the set trajectory graph renders. */
export type MetricView = 'all' | 'bpm' | 'energy' | 'key'

/** Catalog sort field exposed by the "Select by" dropdown. */
export type SortField =
  | 'title'
  | 'artist'
  | 'genre'
  | 'bpm'
  | 'key'
  | 'energy'
  | 'rating'
  | 'compatibility'

/** One ranked candidate from `/compatible`; every distance is 0 (same) to 1. */
export interface CompatibilityScore {
  track_id: number
  compatibility: number
  bpm_distance: number
  key_distance: number
  energy_distance: number
  genre_distance: number
}

export interface CompatibilityRanking {
  track_id: number
  results: CompatibilityScore[]
}

export type SortDirection = 'asc' | 'desc'

/** The factors a DJ weighs when judging a transition. */
export type MixingFactor = 'bpm' | 'genre' | 'key' | 'energy'

/** Relative importance per factor, 0-100. Only the proportions matter. */
export type MixingImportance = Record<MixingFactor, number>

export interface MixingPreset {
  id: string
  label: string
  importance: MixingImportance
}

export interface MixingPreferences {
  importance: MixingImportance
  /** `importance` normalized to sum to 1, as applied by the ranking. */
  weights: MixingImportance
  active_preset: string | null
  default_preset: string
  presets: MixingPreset[]
}
