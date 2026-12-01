import { useCallback, useEffect, useRef, useState } from 'react'
import {
  FileCode2,
  FolderOpen,
  Library,
  LoaderCircle,
  Square,
  X,
} from 'lucide-react'
import {
  browseForPath,
  cancelLibrarySetup,
  getLibrarySetup,
  markLibrarySetupSeen,
  startLibrarySetup,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { useSetStore } from '@/store/useSetStore'
import type { LibraryImportJob, LibrarySetupStatus } from '@/types'

const POLL_MS = 1000

const inputClass =
  'min-w-0 flex-1 rounded-lg border border-line bg-panel px-2.5 py-1.5 font-mono text-xs text-ink outline-none placeholder:font-sans placeholder:text-ink-faint focus:border-accent'
const secondaryButtonClass =
  'flex shrink-0 items-center gap-1.5 rounded-lg border border-theme-line bg-theme-raised px-2.5 py-1.5 text-xs font-semibold text-ink hover:bg-theme disabled:cursor-not-allowed disabled:opacity-50'
const primaryButtonClass =
  'rounded-lg border border-accent bg-accent px-3 py-1.5 text-xs font-semibold text-ink hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50'

function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  if (mins >= 60) {
    const hours = Math.floor(mins / 60)
    const remMins = mins % 60
    return `${hours}:${String(remMins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${mins}:${String(secs).padStart(2, '0')}`
}

function phaseLabel(job: LibraryImportJob): string {
  if (job.state === 'cancelled') return 'Import cancelled'
  if (job.state === 'done') return 'Import complete'
  if (job.state === 'error') return 'Import failed'
  return job.phase === 'analysis'
    ? 'Analyzing audio'
    : 'Importing track list'
}

function phaseHint(job: LibraryImportJob): string {
  if (job.state === 'cancelled') {
    return 'Tracks already added are kept. Re-run setup to finish analysis.'
  }
  if (job.state === 'done') {
    return job.message ?? 'Your library is ready.'
  }
  if (job.state === 'error') {
    return job.message ?? 'Something went wrong.'
  }
  return job.phase === 'analysis'
    ? 'Filling in BPM, key, genre, and energy. You can close this and keep working.'
    : 'Building the catalog so you can browse quickly. Analysis comes next.'
}

function useElapsedSeconds(iso: string | null, active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active || !iso) return
    setNow(Date.now())
    const handle = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(handle)
  }, [active, iso])
  if (!iso) return 0
  const started = Date.parse(iso)
  if (Number.isNaN(started)) return 0
  return Math.max(0, (now - started) / 1000)
}

function ImportProgress({
  job,
  compact = false,
  onCancel,
  cancelling,
}: {
  job: LibraryImportJob
  compact?: boolean
  onCancel?: () => void
  cancelling?: boolean
}) {
  const running = job.state === 'running'
  const elapsed = useElapsedSeconds(job.phase_started_at ?? job.started_at, running)
  const percent = job.total > 0 ? Math.min(100, Math.round((job.done / job.total) * 100)) : 0
  const etaSeconds =
    running && job.done > 0 && job.total > job.done
      ? (elapsed / job.done) * (job.total - job.done)
      : null

  return (
    <div
      className={cn(
        'flex flex-col gap-2 rounded-lg border border-theme-line bg-theme-raised',
        compact ? 'p-3' : 'p-3.5',
      )}
      role="status"
      aria-live="polite"
      aria-label={phaseLabel(job)}
    >
      <div className="flex items-start gap-2">
        <span className="mt-0.5 shrink-0">
          {running ? (
            <LoaderCircle className="size-4 animate-spin text-accent-ink" />
          ) : (
            <Library className="size-4 text-accent-ink" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-ink">{phaseLabel(job)}</p>
          <p className="mt-0.5 text-xs leading-snug text-ink-muted">{phaseHint(job)}</p>
        </div>
        {running && onCancel && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              onCancel()
            }}
            disabled={cancelling}
            title="Stop after the current track"
            className={cn(secondaryButtonClass, 'px-2 py-1')}
          >
            {cancelling ? (
              <LoaderCircle className="size-3.5 animate-spin" />
            ) : (
              <Square className="size-3 fill-current" />
            )}
            Cancel
          </button>
        )}
      </div>

      <div className="h-1.5 overflow-hidden rounded-full bg-raised">
        <div
          className={cn(
            'h-full rounded-full transition-[width]',
            job.state === 'error'
              ? 'bg-danger'
              : job.state === 'cancelled'
                ? 'bg-ink-muted'
                : 'bg-accent',
          )}
          style={{
            width:
              job.state === 'done'
                ? '100%'
                : job.total > 0
                  ? `${percent}%`
                  : running
                    ? '15%'
                    : '0%',
          }}
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-ink-muted">
        <span>
          {job.total > 0
            ? `${job.done} / ${job.total}${job.total > 0 ? ` · ${percent}%` : ''}`
            : running
              ? 'Starting…'
              : '—'}
        </span>
        {(running || job.phase_started_at) && (
          <span>Elapsed {formatDuration(elapsed)}</span>
        )}
        {etaSeconds !== null && Number.isFinite(etaSeconds) && (
          <span>~{formatDuration(etaSeconds)} left</span>
        )}
      </div>
    </div>
  )
}

function PathField({
  label,
  hint,
  value,
  placeholder,
  icon: Icon,
  disabled,
  canBrowse,
  onChange,
  onBrowse,
}: {
  label: string
  hint: string
  value: string
  placeholder: string
  icon: typeof FolderOpen
  disabled: boolean
  canBrowse: boolean
  onChange: (value: string) => void
  onBrowse: () => void
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-semibold text-ink">{label}</span>
      <span className="text-xs leading-snug text-ink-muted">{hint}</span>
      <span className="mt-0.5 flex gap-2">
        <input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          spellCheck={false}
          disabled={disabled}
          className={inputClass}
        />
        {canBrowse && (
          <button
            type="button"
            onClick={onBrowse}
            disabled={disabled}
            className={secondaryButtonClass}
          >
            <Icon className="size-3.5" />
            Browse…
          </button>
        )}
      </span>
    </label>
  )
}

/**
 * Asks for the music folder (and optionally a Rekordbox XML) the first time
 * this machine signs in, then shows import progress. Closing the dialog does
 * not stop the job — a dock keeps the progress bar updating in the background.
 */
export function LibrarySetup() {
  const signedInUserId = useSetStore((state) => state.auth?.user?.id ?? null)
  const open = useSetStore((state) => state.setupOpen)
  const setOpen = useSetStore((state) => state.setSetupOpen)
  const bumpLibraryVersion = useSetStore((state) => state.bumpLibraryVersion)

  const [status, setStatus] = useState<LibrarySetupStatus | null>(null)
  const [xmlPath, setXmlPath] = useState('')
  const [musicRoot, setMusicRoot] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [browsing, setBrowsing] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [dockDismissed, setDockDismissed] = useState(false)
  const previousJob = useRef<LibraryImportJob | null>(null)

  const applyStatus = useCallback((next: LibrarySetupStatus) => {
    setStatus(next)
    setXmlPath((current) => current || next.rekordbox_xml || '')
    setMusicRoot((current) => current || next.music_root || '')
  }, [])

  useEffect(() => {
    if (signedInUserId === null) {
      setOpen(false)
      return
    }
    const controller = new AbortController()
    getLibrarySetup(controller.signal)
      .then((next) => {
        applyStatus(next)
        if (!next.seen) {
          setOpen(true)
          markLibrarySetupSeen().catch(() => {})
        }
      })
      .catch(() => {
        /* App already reports an unreachable API. */
      })
    return () => controller.abort()
  }, [signedInUserId, applyStatus, setOpen])

  const job = status?.job
  const running = job?.state === 'running'
  const finished =
    job?.state === 'done' || job?.state === 'cancelled' || job?.state === 'error'

  // Keep polling whether the dialog is open or the background dock is showing.
  useEffect(() => {
    if (!running) return
    const handle = window.setInterval(() => {
      getLibrarySetup().then(applyStatus).catch(() => {})
    }, POLL_MS)
    return () => window.clearInterval(handle)
  }, [running, applyStatus])

  useEffect(() => {
    const current = status?.job ?? null
    const before = previousJob.current
    previousJob.current = current
    if (!current || !before || before.state !== 'running') return
    const tracksFinished = before.phase === 'tracks' && current.phase !== 'tracks'
    const importFinished = current.state !== 'running'
    if (tracksFinished || importFinished) bumpLibraryVersion()
    if (before.state === 'running' && current.state === 'running') return
    if (importFinished) setCancelling(false)
  }, [status, bumpLibraryVersion])

  useEffect(() => {
    if (running) setDockDismissed(false)
  }, [running])

  const canBrowse = Boolean(status?.browse_available)
  const canDismiss = !submitting

  useEffect(() => {
    if (!open || !canDismiss) return
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [open, canDismiss, setOpen])

  const cancel = () => {
    setCancelling(true)
    setError(null)
    cancelLibrarySetup()
      .then(applyStatus)
      .catch((cause: unknown) => {
        setCancelling(false)
        setError(cause instanceof Error ? cause.message : 'Could not cancel the import.')
      })
  }

  if (signedInUserId === null || status === null || !job) return null

  const showDock = !open && !dockDismissed && (running || Boolean(finished && job.message))

  if (!open) {
    if (!showDock) return null
    return (
      <div className="fixed bottom-16 right-4 z-40 w-80 rounded-xl border border-theme-line bg-float shadow-lg">
        <div className="flex items-center justify-between gap-2 border-b border-theme-line px-3 py-2">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-ink hover:text-accent-ink"
          >
            Library import
            {running ? ' · running in background' : ''}
          </button>
          <button
            type="button"
            aria-label={running ? 'Hide progress' : 'Dismiss'}
            title={running ? 'Hide for now — import keeps running' : 'Dismiss'}
            onClick={() => setDockDismissed(true)}
            className="rounded-md p-1 text-ink-muted hover:bg-hover hover:text-ink"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </div>
        <div className="p-2">
          <ImportProgress
            job={job}
            compact
            onCancel={running ? cancel : undefined}
            cancelling={cancelling}
          />
        </div>
        {running && (
          <p className="border-t border-theme-line px-3 py-2 text-xs text-ink-muted">
            Close is safe — analysis keeps going. Click the title to reopen setup.
          </p>
        )}
      </div>
    )
  }

  const browse = (kind: 'xml' | 'folder') => {
    if (!canBrowse) return
    setBrowsing(true)
    setError(null)
    browseForPath(kind)
      .then((path) => {
        if (path === null) return
        if (kind === 'xml') setXmlPath(path)
        else setMusicRoot(path)
      })
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : 'Could not open the picker.'),
      )
      .finally(() => setBrowsing(false))
  }

  const submit = () => {
    setSubmitting(true)
    setError(null)
    setDockDismissed(false)
    startLibrarySetup({
      music_root: musicRoot,
      rekordbox_xml: xmlPath.trim() ? xmlPath : null,
    })
      .then(applyStatus)
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : 'Could not start the import.'),
      )
      .finally(() => setSubmitting(false))
  }

  const formDisabled = submitting || browsing || running
  const pasteHint = canBrowse
    ? 'Browse or paste an absolute path.'
    : 'Paste an absolute path (Browse is only available on macOS).'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-setup-title"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
        className="flex w-full max-w-lg flex-col gap-4 rounded-xl border border-theme-line bg-float p-5 shadow-xl"
      >
        <div className="flex items-start gap-3">
          <span className="rounded-lg bg-theme p-2">
            <Library className="size-4 text-accent-ink" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="library-setup-title" className="text-sm font-semibold text-ink">
              {status.configured ? 'Library setup' : 'Set up your library'}
            </h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              Point SmartDJ at the folder that holds your audio files. A
              Rekordbox export is optional — without one, missing BPM, key,
              genre and energy are filled in from the files themselves. Paths
              stay on this computer only.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close library setup"
            title={
              running
                ? 'Continue import in the background'
                : 'Close'
            }
            disabled={submitting}
            onClick={() => setOpen(false)}
            className="shrink-0 rounded-md p-2 text-ink-muted hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            <X aria-hidden className="size-4" />
          </button>
        </div>

        <PathField
          label="Music folder"
          hint={`Required. ${pasteHint}`}
          value={musicRoot}
          placeholder="~/Documents/Edit Stems"
          icon={FolderOpen}
          disabled={formDisabled}
          canBrowse={canBrowse}
          onChange={setMusicRoot}
          onBrowse={() => browse('folder')}
        />
        <PathField
          label="Rekordbox XML export (optional)"
          hint="If you have one: File → Export Collection in xml format. Leave this field empty to scan the music folder only."
          value={xmlPath}
          placeholder="Leave blank, or paste ~/Documents/rekordbox.xml"
          icon={FileCode2}
          disabled={formDisabled}
          canBrowse={canBrowse}
          onChange={setXmlPath}
          onBrowse={() => browse('xml')}
        />

        {(running || finished) && (
          <ImportProgress
            job={job}
            onCancel={running ? cancel : undefined}
            cancelling={cancelling}
          />
        )}
        {error && <p className="text-xs text-danger">{error}</p>}

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setOpen(false)}
            disabled={submitting}
            className={secondaryButtonClass}
          >
            {running ? 'Continue in background' : status.configured ? 'Close' : 'Not now'}
          </button>
          <button
            type="submit"
            disabled={formDisabled || !musicRoot.trim()}
            className={cn(primaryButtonClass, 'flex items-center gap-1.5')}
          >
            {submitting && <LoaderCircle className="size-3.5 animate-spin" />}
            {status.configured || status.database_exists
              ? 'Re-import library'
              : 'Import library'}
          </button>
        </div>
      </form>
    </div>
  )
}
