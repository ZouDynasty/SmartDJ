import { requireSupabase } from '@/lib/supabase'
import type {
  AuthStatus,
  CompatibilityRanking,
  LibrarySetupStatus,
  MixingImportance,
  MixingPreferences,
  MixPath,
  Playlist,
  Recommendation,
  Track,
} from '@/types'

export const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api'

/** Sends the Supabase access token, which the API verifies on every request. */
async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const { data } = await requireSupabase().auth.getSession()
  const accessToken = data.session?.access_token
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...init?.headers,
    },
  })
  if (!response.ok) {
    let detail = `API ${response.status} ${response.statusText}: ${path}`
    try {
      const body = (await response.json()) as { detail?: unknown }
      if (typeof body.detail === 'string' && body.detail.trim()) {
        detail = body.detail
      } else if (Array.isArray(body.detail) && body.detail.length > 0) {
        // FastAPI 422 validation errors are an array of { loc, msg, type }.
        detail = body.detail
          .map((entry) => {
            if (!entry || typeof entry !== 'object') return String(entry)
            const item = entry as { loc?: unknown; msg?: unknown }
            const where = Array.isArray(item.loc)
              ? item.loc.filter((part) => part !== 'body').join('.')
              : ''
            const message = typeof item.msg === 'string' ? item.msg : 'Invalid value'
            return where ? `${where}: ${message}` : message
          })
          .join('; ')
      }
    } catch {
      /* keep the status line when the body is not JSON */
    }
    throw new Error(detail)
  }
  return response.json() as Promise<T>
}

export function getTracks(signal?: AbortSignal): Promise<Track[]> {
  return apiFetch<Track[]>('/tracks', { signal })
}

/** Full detail for one track, including its beatgrid. */
export function getTrack(trackId: number, signal?: AbortSignal): Promise<Track> {
  return apiFetch<Track>(`/tracks/${trackId}`, { signal })
}

/**
 * Streaming URL for a track's local audio file. The server resolves the path
 * from the library's `file_path`, so the browser never sees a filesystem path.
 * `mediaToken` authorizes the request when the audio element does not send
 * the session cookie.
 */
export function trackAudioUrl(trackId: number, mediaToken: string | null): string {
  const url = `${API_BASE}/tracks/${trackId}/audio`
  return mediaToken ? `${url}?${new URLSearchParams({ token: mediaToken })}` : url
}

/** Album cover embedded in the track's file. 404s when there is none. */
export function trackArtworkUrl(trackId: number, mediaToken: string | null): string {
  const url = `${API_BASE}/tracks/${trackId}/artwork`
  return mediaToken ? `${url}?${new URLSearchParams({ token: mediaToken })}` : url
}

/** Saves a 0–5 star rating for one track. */
export function setTrackRating(trackId: number, stars: number): Promise<{ stars: number }> {
  return apiFetch(`/tracks/${trackId}/rating`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stars }),
  })
}

export function getPlaylists(signal?: AbortSignal): Promise<Playlist[]> {
  return apiFetch<Playlist[]>('/playlists', { signal })
}

export function getRecommendations(
  trackId: number,
  signal?: AbortSignal,
): Promise<Recommendation[]> {
  const params = new URLSearchParams({ track_id: String(trackId) })
  return apiFetch<Recommendation[]>(`/recommendations?${params}`, { signal })
}

/** Key- and BPM-compatible tracks scored 0-1 against `trackId`, best first. */
export function getCompatible(
  trackId: number,
  signal?: AbortSignal,
): Promise<CompatibilityRanking> {
  const params = new URLSearchParams({ track_id: String(trackId) })
  return apiFetch<CompatibilityRanking>(`/compatible?${params}`, { signal })
}

/**
 * Shortest mixable route between two catalog tracks. Non-empty `genres`
 * restricts the intermediate tracks to those macro genres.
 */
export function getMixPath(
  startId: number,
  goalId: number,
  genres: string[] = [],
  signal?: AbortSignal,
): Promise<MixPath> {
  const params = new URLSearchParams({
    start_id: String(startId),
    goal_id: String(goalId),
  })
  for (const genre of genres) params.append('genres', genre)
  return apiFetch<MixPath>(`/mix-path?${params}`, { signal })
}

export function getMixingPreferences(signal?: AbortSignal): Promise<MixingPreferences> {
  return apiFetch<MixingPreferences>('/mixing-preferences', { signal })
}

/** Saves the slider values; the API normalizes them and applies them to the ranking. */
export function saveMixingPreferences(
  importance: MixingImportance,
): Promise<MixingPreferences> {
  return apiFetch<MixingPreferences>('/mixing-preferences', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(importance),
  })
}

export function getAuthStatus(signal?: AbortSignal): Promise<AuthStatus> {
  return apiFetch<AuthStatus>('/auth/me', { signal })
}

export function getLibrarySetup(signal?: AbortSignal): Promise<LibrarySetupStatus> {
  return apiFetch<LibrarySetupStatus>('/setup', { signal })
}

/** Saves the music folder (and optional Rekordbox XML) and starts importing. */
export function startLibrarySetup(paths: {
  music_root: string
  rekordbox_xml?: string | null
}): Promise<LibrarySetupStatus> {
  return apiFetch<LibrarySetupStatus>('/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // Send "" rather than null so older API schemas that expect a string still parse.
    body: JSON.stringify({
      music_root: paths.music_root.trim(),
      rekordbox_xml: paths.rekordbox_xml?.trim() || '',
    }),
  })
}

/** Records that the setup dialog has been shown so it won't auto-open again. */
export function markLibrarySetupSeen(): Promise<LibrarySetupStatus> {
  return apiFetch<LibrarySetupStatus>('/setup/seen', { method: 'POST' })
}

/** Stops a running import after the current track; already-imported rows are kept. */
export function cancelLibrarySetup(): Promise<LibrarySetupStatus> {
  return apiFetch<LibrarySetupStatus>('/setup/cancel', { method: 'POST' })
}

/**
 * Opens the native macOS picker through the local API. Resolves to null when
 * the user cancels. On non-macOS hosts the API returns 501 — prefer pasting
 * an absolute path, and only call this when ``browse_available`` is true.
 */
export async function browseForPath(kind: 'xml' | 'folder'): Promise<string | null> {
  const { path } = await apiFetch<{ path: string | null }>('/setup/browse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind }),
  })
  return path
}
