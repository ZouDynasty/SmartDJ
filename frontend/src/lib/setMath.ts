import type { SetItem, Track } from '@/types'

/** Camelot wheel as 24 ticks in alternating harmonic pairs (1A, 1B, 2A, ...). */
export const CAMELOT_KEYS = [
  '1A',
  '1B',
  '2A',
  '2B',
  '3A',
  '3B',
  '4A',
  '4B',
  '5A',
  '5B',
  '6A',
  '6B',
  '7A',
  '7B',
  '8A',
  '8B',
  '9A',
  '9B',
  '10A',
  '10B',
  '11A',
  '11B',
  '12A',
  '12B',
] as const

/** Library energy is stored 0–10; the graph plots a normalized 0.0–1.0 float. */
export const ENERGY_SCALE_MAX = 10

/** Tracks with no duration still need a slot on the timeline. */
export const FALLBACK_DURATION_SEC = 210

const CAMELOT_INDEX = new Map<string, number>(
  CAMELOT_KEYS.map((key, index) => [key, index]),
)

export function camelotIndex(key: string | null): number | null {
  if (!key) return null
  const normalized = key.trim().toUpperCase().replace(/\s+/g, '')
  return CAMELOT_INDEX.get(normalized) ?? null
}

export function camelotLabel(index: number): string {
  return CAMELOT_KEYS[Math.round(index)] ?? ''
}

interface CamelotParts {
  number: number
  mode: 'A' | 'B'
}

function parseCamelot(key: string | null): CamelotParts | null {
  if (!key) return null
  const match = /^(\d{1,2})([AB])$/.exec(key.trim().toUpperCase())
  if (!match) return null
  const number = Number(match[1])
  if (number < 1 || number > 12) return null
  return { number, mode: match[2] as 'A' | 'B' }
}

export interface CamelotRelation {
  label: string
  /** True for the moves that stay harmonically safe on the wheel. */
  compatible: boolean
  /** Distance around the wheel, 0-6. */
  steps: number
  /** True when one key is major and the other minor. */
  modeFlip: boolean
}

/** How two Camelot keys relate on the wheel, for transition readouts. */
export function camelotRelation(
  from: string | null,
  to: string | null,
): CamelotRelation | null {
  const a = parseCamelot(from)
  const b = parseCamelot(to)
  if (!a || !b) return null

  const raw = Math.abs(a.number - b.number)
  const steps = Math.min(raw, 12 - raw)

  const modeFlip = a.mode !== b.mode

  if (a.number === b.number && !modeFlip) {
    return { label: 'Same key', compatible: true, steps, modeFlip }
  }
  if (a.number === b.number) {
    return { label: 'Relative major/minor', compatible: true, steps, modeFlip }
  }
  if (!modeFlip && steps === 1) {
    return { label: 'Adjacent on wheel', compatible: true, steps, modeFlip }
  }
  if (!modeFlip) {
    return { label: `${steps} steps apart`, compatible: false, steps, modeFlip }
  }
  return { label: `${steps} steps + mode flip`, compatible: false, steps, modeFlip }
}

/** Mix window used by the catalog filter and the candidate retriever. */
export const COMPATIBLE_BPM_TOLERANCE = 0.1

/** True when BPM is within 10%, including half-time and double-time. */
export function bpmCompatible(
  fromBpm: number | null,
  toBpm: number | null,
  tolerance: number = COMPATIBLE_BPM_TOLERANCE,
): boolean {
  if (fromBpm === null || toBpm === null || fromBpm <= 0) return false
  const direct = Math.abs(fromBpm - toBpm) / fromBpm
  const doubleTime = Math.abs(fromBpm - 2 * toBpm) / fromBpm
  const halfTime = Math.abs(fromBpm - 0.5 * toBpm) / fromBpm
  return Math.min(direct, doubleTime, halfTime) <= tolerance
}

/** Harmonic + tempo legal: same/relative/adjacent Camelot and a mixable BPM. */
export function isMixCompatible(from: Track, to: Track): boolean {
  const relation = camelotRelation(trackKey(from), trackKey(to))
  if (relation === null || !relation.compatible) return false
  return bpmCompatible(trackBpm(from), trackBpm(to))
}

export type CheckStatus = 'good' | 'ok' | 'poor' | 'unknown'

/** One factor of a transition, judged in plain words. */
export interface TransitionCheck {
  status: CheckStatus
  text: string
}

export type TransitionLevel = 'great' | 'okay' | 'risky' | 'unknown'

/** How well one track mixes into the next, for beginners: a verdict and why. */
export interface TransitionAssessment {
  level: TransitionLevel
  /** Short verdict, e.g. "Great match". */
  label: string
  /** One line naming what is good or what to watch. */
  reason: string
  bpm: TransitionCheck
  key: TransitionCheck
  energy: TransitionCheck
  /** Signed BPM change, when both tracks have one. */
  bpmDelta: number | null
  /** Signed energy change on the 0-10 scale, when both tracks have one. */
  energyDelta: number | null
}

/** Within this tempo gap a blend sounds tight; up to 10% it is still mixable. */
const BPM_TIGHT = 0.03

function assessBpm(from: number | null, to: number | null): TransitionCheck {
  if (from === null || to === null) {
    return { status: 'unknown', text: 'Tempo unknown' }
  }
  const direct = Math.abs(from - to) / from
  const doubled = Math.abs(from - 2 * to) / from
  const halved = Math.abs(from - 0.5 * to) / from
  const gap = Math.min(direct, doubled, halved)
  const shifted = gap < direct
  const percent = Math.round(gap * 100)

  if (gap <= BPM_TIGHT) {
    return {
      status: 'good',
      text: shifted ? 'Tempos line up (half/double time)' : 'Tempos match',
    }
  }
  if (gap <= COMPATIBLE_BPM_TOLERANCE) {
    return { status: 'ok', text: `Tempos ${percent}% apart` }
  }
  return { status: 'poor', text: `Tempos ${percent}% apart, too far to blend` }
}

function assessKey(from: string | null, to: string | null): TransitionCheck {
  const relation = camelotRelation(from, to)
  if (relation === null) return { status: 'unknown', text: 'Key unknown' }
  if (relation.label === 'Same key') return { status: 'good', text: 'Same key' }
  if (relation.compatible) return { status: 'good', text: 'Keys blend well' }
  if (!relation.modeFlip && relation.steps === 2) {
    return { status: 'ok', text: 'Keys 2 steps apart, a noticeable shift' }
  }
  return { status: 'poor', text: 'Keys clash' }
}

function assessEnergy(delta: number | null): TransitionCheck {
  if (delta === null) return { status: 'unknown', text: 'Energy unknown' }
  const size = Math.abs(delta)
  if (size <= 2) return { status: 'good', text: 'Energy stays steady' }
  if (size <= 3.5) {
    return { status: 'ok', text: delta > 0 ? 'Energy rises a bit' : 'Energy dips a bit' }
  }
  return { status: 'poor', text: delta > 0 ? 'Big energy jump up' : 'Big energy drop' }
}

/**
 * Judge a transition from `from` into `to` on tempo, key and energy. Tempo and
 * key decide the verdict, since a clash there is audible; a big energy swing
 * only downgrades a good mix to "Doable".
 */
export function assessTransition(from: Track, to: Track): TransitionAssessment {
  const fromBpm = trackBpm(from)
  const toBpm = trackBpm(to)
  const fromEnergy = trackEnergy(from)
  const toEnergy = trackEnergy(to)
  const energyDelta =
    fromEnergy !== null && toEnergy !== null ? toEnergy - fromEnergy : null

  const bpm = assessBpm(fromBpm, toBpm)
  const key = assessKey(trackKey(from), trackKey(to))
  const energy = assessEnergy(energyDelta)
  const bpmDelta = fromBpm !== null && toBpm !== null ? toBpm - fromBpm : null

  const checks = [bpm, key, energy]
  const mainChecks = [bpm, key]
  let level: TransitionLevel
  if (bpm.status === 'unknown' && key.status === 'unknown') level = 'unknown'
  else if (mainChecks.some((check) => check.status === 'poor')) level = 'risky'
  else if (
    checks.some((check) => check.status === 'ok' || check.status === 'poor') ||
    mainChecks.some((check) => check.status === 'unknown')
  ) {
    level = 'okay'
  } else level = 'great'

  const labels: Record<TransitionLevel, string> = {
    great: 'Great match',
    okay: 'Doable',
    risky: 'Risky mix',
    unknown: 'Can\u2019t tell',
  }

  // Name what is wrong when something is; otherwise say why it works.
  const flagged = checks.filter(
    (check) => check.status === 'ok' || check.status === 'poor',
  )
  const missing = mainChecks.filter((check) => check.status === 'unknown')
  const reasonChecks =
    level === 'great'
      ? mainChecks
      : level === 'unknown'
        ? []
        : [...flagged, ...missing]
  const reason =
    level === 'unknown'
      ? 'Needs a BPM or key on both tracks to judge'
      : reasonChecks.map((check) => check.text).join(' · ')

  return { level, label: labels[level], reason, bpm, key, energy, bpmDelta, energyDelta }
}

export function trackTitle(track: Track): string {
  return track.title?.trim() || 'Untitled'
}

export function trackArtist(track: Track): string {
  return track.artist?.trim() || 'Unknown artist'
}

export function trackBpm(track: Track): number | null {
  const bpm = track.bpm
  if (bpm === null || !Number.isFinite(bpm) || bpm <= 0) return null
  return bpm
}

/** Camelot drives the graph; the raw Rekordbox key is the display fallback. */
export function trackKey(track: Track): string | null {
  return track.camelot_key?.trim() || track.key?.trim() || null
}

export function trackGenre(track: Track): string | null {
  return (
    track.macro_genre?.trim() ||
    track.clean_genre?.trim() ||
    track.genre?.trim() ||
    null
  )
}

/** Raw 0–10 energy as stored in SQLite. */
export function trackEnergy(track: Track): number | null {
  return track.energy_score ?? null
}

/** Energy normalized to the 0.0–1.0 chart scale. */
export function normalizedEnergy(track: Track): number | null {
  const energy = trackEnergy(track)
  if (energy === null) return null
  return Math.min(Math.max(energy / ENERGY_SCALE_MAX, 0), 1)
}

/**
 * Rekordbox writes ratings either as 0–5 stars or as 0–255 (51 per star).
 * Normalize both to 0–5.
 */
export function trackRating(track: Track): number {
  const rating = track.rating
  if (rating === null || !Number.isFinite(rating) || rating <= 0) return 0
  const stars = rating > 5 ? Math.round(rating / 51) : Math.round(rating)
  return Math.min(Math.max(stars, 0), 5)
}

export function trackDuration(track: Track): number {
  const duration = track.duration
  if (duration === null || !Number.isFinite(duration) || duration <= 0) {
    return FALLBACK_DURATION_SEC
  }
  return duration
}

/** Format seconds as `mm:ss` (or `h:mm:ss` past an hour). */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.round(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const paddedSecs = String(secs).padStart(2, '0')
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${paddedSecs}`
  }
  return `${minutes}:${paddedSecs}`
}

/** One plotted track: cumulative position plus every charted metric. */
export interface SetPoint {
  instanceId: string
  trackId: number
  index: number
  title: string
  artist: string
  keyLabel: string
  /** Cumulative seconds before this track starts. */
  startSec: number
  durationSec: number
  /** Temporal midpoint in seconds: sum(previous durations) + duration / 2. */
  midpointSec: number
  bpm: number | null
  /** Normalized 0.0–1.0. */
  energy: number | null
  /** Raw 0–10 energy for tooltips. */
  energyRaw: number | null
  keyIndex: number | null
}

/**
 * Lay the queue out on the time axis. Each point sits at its temporal
 * midpoint, so a track spans `startSec` to `startSec + durationSec`.
 */
export function buildSetPoints(queue: SetItem[]): SetPoint[] {
  let elapsed = 0
  return queue.map((item, index) => {
    const durationSec = trackDuration(item.track)
    const startSec = elapsed
    elapsed += durationSec
    return {
      instanceId: item.instance_id,
      trackId: item.track.track_id,
      index,
      title: trackTitle(item.track),
      artist: trackArtist(item.track),
      keyLabel: trackKey(item.track) ?? '—',
      startSec,
      durationSec,
      midpointSec: startSec + durationSec / 2,
      bpm: trackBpm(item.track),
      energy: normalizedEnergy(item.track),
      energyRaw: trackEnergy(item.track),
      keyIndex: camelotIndex(trackKey(item.track)),
    }
  })
}

export function totalSetDuration(queue: SetItem[]): number {
  return queue.reduce((sum, item) => sum + trackDuration(item.track), 0)
}

/** Padded BPM domain fitted to the set, or a sane default when empty. */
export function bpmDomain(points: SetPoint[]): [number, number] {
  const values = points
    .map((point) => point.bpm)
    .filter((bpm): bpm is number => bpm !== null)
  if (values.length === 0) return [60, 180]
  const min = Math.min(...values)
  const max = Math.max(...values)
  if (min === max) {
    return [Math.max(0, min - 8), max + 8]
  }
  const padding = Math.max((max - min) * 0.15, 2)
  return [Math.floor(min - padding), Math.ceil(max + padding)]
}
