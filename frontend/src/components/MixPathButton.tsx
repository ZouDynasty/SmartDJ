import { useCallback, useMemo, useState } from 'react'
import { Route } from 'lucide-react'
import { getMixPath } from '@/lib/api'
import { cn } from '@/lib/utils'
import { trackTitle } from '@/lib/setMath'
import { useSetStore } from '@/store/useSetStore'

export function MixPathButton({ compact = false }: { compact?: boolean }) {
  const decks = useSetStore((state) => state.decks)
  const insertMixPath = useSetStore((state) => state.insertMixPath)
  const genreFilters = useSetStore((state) => state.genreFilters)

  const [status, setStatus] = useState<
    | { kind: 'idle' }
    | { kind: 'loading' }
    | { kind: 'ready'; added: number; start: string; goal: string }
    | { kind: 'empty'; genres: string[] }
    | { kind: 'error'; message: string }
  >({ kind: 'idle' })

  const endpoints = useMemo(() => {
    const [start, goal] = decks
    if (start && goal && start.track_id !== goal.track_id) {
      return { start, goal }
    }
    return null
  }, [decks])

  const handleClick = useCallback(() => {
    if (!endpoints) return

    const { start, goal } = endpoints
    setStatus({ kind: 'loading' })

    const genres = [...genreFilters]
    getMixPath(start.track_id, goal.track_id, genres)
      .then((path) => {
        if (!path.found || path.tracks.length === 0) {
          setStatus({ kind: 'empty', genres })
          return
        }
        insertMixPath(path.tracks)
        setStatus({
          kind: 'ready',
          // `hops` counts transitions; the tracks in between are one fewer.
          added: Math.max(path.hops - 1, 0),
          start: trackTitle(path.tracks[0]),
          goal: trackTitle(path.tracks[path.tracks.length - 1]),
        })
      })
      .catch((error: unknown) => {
        setStatus({
          kind: 'error',
          message:
            error instanceof Error
              ? error.message
              : 'Failed to find a mixing path.',
        })
      })
  }, [endpoints, genreFilters, insertMixPath])

  const disabled = endpoints === null || status.kind === 'loading'
  const genreScope =
    genreFilters.length > 0 ? ` through ${genreFilters.join(', ')}` : ''
  const tooltip = endpoints
    ? `Shortest mixable route from ${trackTitle(endpoints.start)} to ${trackTitle(endpoints.goal)}${genreScope}`
    : 'Load a different track in each player'

  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-1',
        compact ? 'items-center' : 'items-end',
      )}
    >
      <button
        type="button"
        disabled={disabled}
        title={tooltip}
        onClick={handleClick}
        className={cn(
          'flex items-center justify-center gap-2 rounded-lg border-2 font-semibold tracking-tight transition-colors',
          compact
            ? 'px-2.5 py-1 text-xs whitespace-nowrap'
            : 'px-4 py-2 text-sm',
          'shrink-0',
          status.kind === 'loading'
            ? 'border-accent bg-accent text-on-accent shadow-sm shadow-accent/30'
            : 'border-accent bg-theme-raised text-accent-ink hover:bg-theme',
          disabled &&
            status.kind !== 'loading' &&
            'cursor-not-allowed border-line bg-raised text-ink-faint hover:bg-raised',
        )}
      >
        <Route className={compact ? 'size-3.5' : 'size-4'} />
        {status.kind === 'loading' ? 'Finding path…' : 'Shortest mixing path'}
      </button>
      {status.kind === 'idle' && !compact && (
        <p
          className="max-w-72 text-right text-xs text-ink-faint"
        >
          {genreFilters.length > 0
            ? `Through ${genreFilters.join(', ')} only`
            : 'Select genres to limit the path'}
        </p>
      )}
      {status.kind === 'ready' && (
        <p
          className={cn(
            'max-w-72 text-xs text-ink-muted',
            compact ? 'text-center' : 'text-right',
          )}
        >
          {status.added === 0
            ? `${status.start} → ${status.goal} already mix directly`
            : `Added ${status.added} ${status.added === 1 ? 'track' : 'tracks'} between ${status.start} and ${status.goal}`}
        </p>
      )}
      {status.kind === 'empty' && (
        <p className="max-w-72 text-center text-xs text-danger">
          Couldn&apos;t find a smooth route between these tracks
          {status.genres.length > 0
            ? ` through ${status.genres.join(', ')}`
            : ''}
          . Try a different pair
          {status.genres.length > 0 ? ' or clear the genre filters' : ''}.
        </p>
      )}
      {status.kind === 'error' && (
        <p className="max-w-72 text-center text-xs text-danger">
          {status.message}
        </p>
      )}
    </div>
  )
}
