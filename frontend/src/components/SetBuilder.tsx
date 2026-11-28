import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type { DragEndEvent } from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  ChevronsLeft,
  ChevronsRight,
  FolderOpen,
  GripVertical,
  ListMusic,
  Pause,
  Play,
  Save,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react'
import { PlaylistsPanel } from '@/components/PlaylistsPanel'
import { VerdictStrip } from '@/components/TransitionVerdict'
import { isTrackDrag, useTrackDrop } from '@/lib/dragTrack'
import { cn } from '@/lib/utils'
import { assessTransition, buildSetPoints, formatDuration } from '@/lib/setMath'
import type { SetPoint, TransitionAssessment } from '@/lib/setMath'
import { useSetStore } from '@/store/useSetStore'

interface SetCardProps {
  point: SetPoint
  isHighlighted: boolean
  isPlaying: boolean
  onRemove: (instanceId: string) => void
  onHover: (instanceId: string | null) => void
  onPlay: (instanceId: string) => void
  /** How well the previous track mixes into this one; null for the first card. */
  transition: TransitionAssessment | null
}

/** Keys are always graphite; minor (A) is bolder than major (B) for a quick harmonic scan. */
function keyBadgeClass(keyLabel: string): string {
  if (keyLabel.endsWith('A')) {
    return 'bg-key-soft font-semibold text-key-field'
  }
  if (keyLabel.endsWith('B')) {
    return 'bg-key-soft text-key-field'
  }
  return 'bg-raised text-ink-muted'
}

function SetCard({
  point,
  isHighlighted,
  isPlaying,
  onRemove,
  onHover,
  onPlay,
  transition: transitionIn,
}: SetCardProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: point.instanceId })

  return (
    <li
      ref={setNodeRef}
      data-instance-id={point.instanceId}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      onMouseEnter={() => onHover(point.instanceId)}
      onMouseLeave={() => onHover(null)}
      className={cn(
        'group relative flex w-full cursor-grab flex-col gap-1 rounded-md border px-2 py-1.5',
        'bg-theme-raised transition-colors select-none',
        isHighlighted
          ? 'border-accent bg-theme-raised shadow-[0_0_0_1px_var(--color-accent)]'
          : 'border-theme-line hover:border-accent',
        isDragging &&
          'z-10 cursor-grabbing opacity-90 shadow-lg shadow-black/20',
      )}
      {...attributes}
      {...listeners}
    >
      {transitionIn && <VerdictStrip assessment={transitionIn} />}
      <div className="flex items-center gap-2">
      {/* Grip: the card drags from anywhere, this just says so. */}
      <GripVertical
        aria-hidden
        className="-ml-1 size-3.5 shrink-0 text-ink-faint transition-colors group-hover:text-ink-muted"
      />
      {/* Index doubles as the play control on hover, saving a column. */}
      <button
        type="button"
        aria-label={isPlaying ? `Pause ${point.title}` : `Play ${point.title}`}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          onPlay(point.instanceId)
        }}
        className={cn(
          'flex size-5 shrink-0 items-center justify-center rounded font-mono text-xs transition-colors',
          isPlaying
            ? 'bg-accent text-on-accent'
            : 'text-ink-muted hover:bg-theme hover:text-accent-ink',
        )}
      >
        {isPlaying ? (
          <Pause className="size-2.5 fill-current" />
        ) : (
          <>
            <span className="group-hover:hidden">
              {String(point.index + 1).padStart(2, '0')}
            </span>
            <Play className="hidden size-2.5 fill-current group-hover:block" />
          </>
        )}
      </button>

      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-semibold leading-tight text-ink">
          {point.title}
        </p>
        <p className="flex items-center gap-1 truncate text-xs leading-tight text-ink-muted">
          <span className="truncate">{point.artist}</span>
          <span className="ml-auto shrink-0 font-mono text-ink-faint">
            {formatDuration(point.startSec)}
          </span>
        </p>
      </div>

      <div className="flex shrink-0 flex-col items-end gap-0.5 font-mono text-xs leading-tight">
        <span className="flex items-center gap-1">
          <span className="text-bpm-field">
            {point.bpm === null ? '—' : point.bpm.toFixed(0)}
          </span>
          <span
            className={cn(
              'rounded px-1 text-xs',
              keyBadgeClass(point.keyLabel),
            )}
          >
            {point.keyLabel}
          </span>
        </span>
        <span className="flex items-center gap-1">
          <span className="text-energy-field">
            {point.energyRaw === null ? '—' : point.energyRaw.toFixed(1)}
          </span>
          <span className="text-ink-faint">
            {formatDuration(point.durationSec)}
          </span>
        </span>
      </div>

      <button
        type="button"
        aria-label={`Remove ${point.title} from set`}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          onRemove(point.instanceId)
        }}
        className={cn(
          'shrink-0 rounded p-0.5 text-ink-faint opacity-0 transition-all',
          'group-hover:opacity-100 focus-visible:opacity-100 hover:bg-hover hover:text-ink',
        )}
      >
        <X className="size-3" />
      </button>
      </div>
    </li>
  )
}

export function SetBuilder({
  width,
  collapsed,
  onToggle,
}: {
  width: number
  collapsed: boolean
  onToggle: () => void
}) {
  const activeQueue = useSetStore((state) => state.activeQueue)
  const savedSets = useSetStore((state) => state.savedSets)
  const savedSetsError = useSetStore((state) => state.savedSetsError)
  const playlistCount = useSetStore((state) => state.playlists.length)
  const loadedSetId = useSetStore((state) => state.loadedSetId)
  const loadedPlaylistId = useSetStore((state) => state.loadedPlaylistId)
  const queueMode = useSetStore((state) => state.queueMode)
  const setQueueMode = useSetStore((state) => state.setQueueMode)
  const playlists = useSetStore((state) => state.playlists)
  const savePlaylist = useSetStore((state) => state.savePlaylist)
  const moveSetItem = useSetStore((state) => state.moveSetItem)
  const removeSetItem = useSetStore((state) => state.removeSetItem)
  const addTrackToSet = useSetStore((state) => state.addTrackToSet)
  const clearSet = useSetStore((state) => state.clearSet)
  const saveSet = useSetStore((state) => state.saveSet)
  const loadSavedSet = useSetStore((state) => state.loadSavedSet)
  const deleteSavedSet = useSetStore((state) => state.deleteSavedSet)
  const highlightedInstanceId = useSetStore(
    (state) => state.highlightedInstanceId,
  )
  const highlightSource = useSetStore((state) => state.highlightSource)
  const setHighlight = useSetStore((state) => state.setHighlight)
  const playTrack = useSetStore((state) => state.playTrack)
  const playingTrack = useSetStore((state) => state.playingTrack)
  const isPlaying = useSetStore((state) => state.isPlaying)

  const [setName, setSetName] = useState('')
  const [showSaved, setShowSaved] = useState(false)
  const [savedTab, setSavedTab] = useState<'sets' | 'playlists'>('sets')
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)
  const listRef = useRef<HTMLOListElement>(null)
  const loadedSet = savedSets.find((entry) => entry.id === loadedSetId) ?? null
  const loadedPlaylist =
    playlists.find((entry) => entry.id === loadedPlaylistId) ?? null
  const isPlaylist = queueMode === 'playlist'
  const noun = isPlaylist ? 'playlist' : 'set'
  const loadedName = isPlaylist ? loadedPlaylist?.name : loadedSet?.name

  useEffect(() => {
    if (loadedName) setSetName(loadedName)
  }, [loadedName])
  const points = useMemo(() => buildSetPoints(activeQueue), [activeQueue])
  const ids = useMemo(() => points.map((point) => point.instanceId), [points])
  /** How each track mixes in from the one before it. A playlist has no mix order, so none. */
  const transitions = useMemo(
    () =>
      activeQueue.map((item, index) =>
        index === 0 || isPlaylist
          ? null
          : assessTransition(activeQueue[index - 1].track, item.track),
      ),
    [activeQueue, isPlaylist],
  )
  const riskyCount = transitions.filter((entry) => entry?.level === 'risky').length
  /** Where the drop line sits while a library track is dragged over the list. */
  const [dropLineTop, setDropLineTop] = useState<number | null>(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )

  /** Graph hovers scroll the matching card into view; queue hovers must not. */
  useEffect(() => {
    if (highlightSource !== 'graph' || highlightedInstanceId === null) return
    const node = listRef.current?.querySelector<HTMLElement>(
      `[data-instance-id="${highlightedInstanceId}"]`,
    )
    node?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [highlightSource, highlightedInstanceId])

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event
      if (!over || active.id === over.id) return
      const from = ids.indexOf(String(active.id))
      const to = ids.indexOf(String(over.id))
      if (from === -1 || to === -1) return
      moveSetItem(from, to)
    },
    [ids, moveSetItem],
  )

  const handleHover = useCallback(
    (instanceId: string | null) => {
      setHighlight(instanceId, 'queue')
    },
    [setHighlight],
  )

  const handlePlay = useCallback(
    (instanceId: string) => {
      const item = activeQueue.find((entry) => entry.instance_id === instanceId)
      if (item) playTrack(item.track)
    },
    [activeQueue, playTrack],
  )

  const handleSave = useCallback(() => {
    if (isPlaylist) {
      savePlaylist(
        setName,
        activeQueue.map((item) => item.track.track_id),
      )
    } else {
      saveSet(setName)
    }
  }, [activeQueue, isPlaylist, savePlaylist, saveSet, setName])

  const canSave = activeQueue.length > 0 && setName.trim().length > 0

  /** Where a track dropped at `clientY` lands: before the first card whose middle is below the cursor. */
  const insertionAt = (clientY: number): { index: number; top: number } => {
    const cards = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>('li[data-instance-id]') ?? [],
    )
    let index = cards.length
    for (let cardIndex = 0; cardIndex < cards.length; cardIndex += 1) {
      const box = cards[cardIndex].getBoundingClientRect()
      if (clientY < box.top + box.height / 2) {
        index = cardIndex
        break
      }
    }
    const next = cards[index]
    const last = cards[cards.length - 1]
    const top = next
      ? next.offsetTop - 3
      : last
        ? last.offsetTop + last.offsetHeight + 1
        : 0
    return { index, top }
  }

  /** Dropping a library track adds it where the drop line shows. */
  const { isOver, dropHandlers } = useTrackDrop((track, event) => {
    // A drop on a playlist row belongs to that playlist, not the queue.
    if (
      event.target instanceof Element &&
      event.target.closest('[data-playlist-drop]')
    ) {
      return
    }
    addTrackToSet(track, insertionAt(event.clientY).index)
  })

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    dropHandlers.onDragOver(event)
    if (!isTrackDrag()) return
    // The line only means something over the list itself.
    const overList =
      event.target instanceof Node && listRef.current?.contains(event.target)
    setDropLineTop(overList ? insertionAt(event.clientY).top : null)
  }

  if (collapsed) {
    return (
      <section
        {...dropHandlers}
        className={cn(
          'flex w-10 shrink-0 flex-col items-center gap-3 bg-theme py-2.5',
          isOver && 'shadow-[inset_0_0_0_2px_var(--color-accent)]',
        )}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={false}
          title={`Expand ${noun} queue`}
          className="rounded p-1 text-ink-muted transition-colors hover:text-ink"
        >
          <ChevronsLeft className="size-4" />
        </button>
        <ListMusic className="size-4 text-accent-ink" />
        <span className="font-mono text-xs text-ink-muted">
          {activeQueue.length}
        </span>
        <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted [writing-mode:vertical-rl]">
          {isPlaylist ? 'Playlist' : 'Set'} Queue
        </span>
      </section>
    )
  }

  return (
    <section
      {...dropHandlers}
      onDragOver={handleDragOver}
      className={cn(
        'queue-panel studio-panel flex min-w-0 shrink-0 flex-col',
        isOver && 'shadow-[inset_0_0_0_2px_var(--color-accent)]',
      )}
      style={{ width }}
    >
      <header className="flex shrink-0 flex-col gap-2 border-b border-theme-line bg-theme-raised px-3 py-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded
            title={`Collapse ${noun} queue`}
            className="-ml-1 shrink-0 rounded p-1 text-ink-muted transition-colors hover:text-ink"
          >
            <ChevronsRight className="size-3.5" />
          </button>
          <ListMusic className="size-4 shrink-0 text-accent-ink" />
          <h2 className="sr-only">{isPlaylist ? 'Playlist' : 'Set'} queue</h2>
          <div
            role="radiogroup"
            aria-label="Build a set or a playlist"
            className="flex min-w-0 items-center rounded-md border border-theme-line bg-theme p-0.5"
          >
            {(['set', 'playlist'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={queueMode === mode}
                onClick={() => {
                  setQueueMode(mode)
                  setSavedTab(mode === 'set' ? 'sets' : 'playlists')
                  setPendingDeleteId(null)
                }}
                className={cn(
                  'rounded px-2 py-0.5 text-xs font-semibold uppercase tracking-wider transition-colors',
                  queueMode === mode
                    ? 'bg-accent text-on-accent'
                    : 'text-ink-muted hover:text-ink',
                )}
              >
                {mode}
              </button>
            ))}
          </div>
          <span className="ml-auto flex items-center gap-2">
            {riskyCount > 0 && (
              <span
                title="Transitions that may not blend cleanly. See the red notes on the cards."
                className="flex items-center gap-1 rounded-full bg-danger-soft px-2 py-0.5 text-xs font-semibold text-danger"
              >
                <TriangleAlert aria-hidden className="size-3.5" />
                {riskyCount} risky {riskyCount === 1 ? 'mix' : 'mixes'}
              </span>
            )}
            <span className="font-mono text-xs text-ink-muted">{activeQueue.length}</span>
          </span>
        </div>
        <form
          className="flex items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            if (canSave) handleSave()
          }}
        >
          <input
            type="text"
            value={setName}
            onChange={(event) => setSetName(event.target.value)}
            aria-label={`${noun} name`}
            placeholder={`Name this ${noun}…`}
            className={cn(
              'min-w-0 flex-1 rounded-md border border-theme-line bg-theme px-2 py-1',
              'text-xs text-ink placeholder:text-ink-faint',
              'outline-none focus:border-accent',
            )}
          />
          <button
            type="submit"
            disabled={!canSave}
            className={cn(
              'flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs font-semibold',
              canSave
                ? 'border-accent bg-accent text-on-accent hover:bg-accent-hover'
                : 'cursor-not-allowed border-theme-line text-ink-faint',
            )}
          >
            <Save className="size-3" />
            Save
          </button>
        </form>
        {savedSetsError && (
          <p className="text-xs text-danger">{savedSetsError}</p>
        )}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (!showSaved) setSavedTab(isPlaylist ? 'playlists' : 'sets')
              setShowSaved((open) => !open)
              setPendingDeleteId(null)
            }}
            className={cn(
              'flex items-center gap-1 rounded-md border border-theme-line px-2 py-0.5',
              'text-xs text-ink-muted transition-colors hover:text-ink',
              showSaved && 'border-accent text-ink',
            )}
          >
            <FolderOpen className="size-3" />
            Saved
            {(isPlaylist ? playlists.length : savedSets.length) > 0 && (
              <span className="font-mono text-ink-faint">
                {isPlaylist ? playlists.length : savedSets.length}
              </span>
            )}
          </button>
          <span className="font-mono text-xs text-ink-muted">
            drag to reorder or add
          </span>
          {activeQueue.length > 0 && (
            <button
              type="button"
              onClick={() => {
                clearSet()
                setSetName('')
              }}
              className={cn(
                'ml-auto flex items-center gap-1.5 rounded-md border border-theme-line px-2 py-0.5',
                'text-xs text-ink-muted transition-colors hover:border-ink hover:text-ink',
              )}
            >
              <Trash2 className="size-3" />
              Clear
            </button>
          )}
        </div>
        {showSaved && (
          <div role="tablist" className="flex items-center gap-1">
            {(['sets', 'playlists'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={savedTab === tab}
                onClick={() => {
                  setSavedTab(tab)
                  setPendingDeleteId(null)
                }}
                className={cn(
                  'rounded-md border px-2 py-0.5 text-xs capitalize transition-colors',
                  savedTab === tab
                    ? 'border-accent bg-theme text-ink'
                    : 'border-theme-line text-ink-muted hover:text-ink',
                )}
              >
                {tab}
                <span className="ml-1 font-mono text-ink-faint">
                  {tab === 'sets' ? savedSets.length : playlistCount}
                </span>
              </button>
            ))}
          </div>
        )}
        {showSaved && savedTab === 'playlists' && <PlaylistsPanel />}
        {showSaved && savedTab === 'sets' && (
          <ul className="max-h-40 overflow-y-auto rounded-md border border-theme-line bg-theme">
            {savedSets.length === 0 ? (
              <li className="px-2 py-2 text-xs text-ink-muted">
                No saved sets yet.
              </li>
            ) : (
              savedSets.map((entry) => {
                const isLoaded = entry.id === loadedSetId
                const confirming = pendingDeleteId === entry.id
                return (
                  <li
                    key={entry.id}
                    className={cn(
                      'border-b border-theme-line/60 last:border-b-0',
                      isLoaded && !confirming && 'bg-theme-raised',
                      confirming && 'bg-danger-soft',
                    )}
                  >
                    {confirming ? (
                      <div className="flex flex-col gap-1.5 px-2 py-1.5">
                        <p className="text-xs font-medium text-ink">
                          Delete {entry.name}?
                        </p>
                        <p className="text-xs text-ink-muted">
                          Are you sure? This cannot be undone.
                        </p>
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPendingDeleteId(null)}
                            className="rounded-md border border-theme-line px-2 py-0.5 text-xs text-ink-muted hover:text-ink"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              deleteSavedSet(entry.id)
                              setPendingDeleteId(null)
                            }}
                            className="rounded-md border border-rose-400 bg-rose-500 px-2 py-0.5 text-xs font-semibold text-white hover:bg-rose-600"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            loadSavedSet(entry.id)
                            setSetName(entry.name)
                            setShowSaved(false)
                            setPendingDeleteId(null)
                          }}
                          className="min-w-0 flex-1 px-2 py-1.5 text-left"
                        >
                          <p className="truncate text-xs font-medium text-ink">
                            {entry.name}
                          </p>
                          <p className="font-mono text-xs text-ink-faint">
                            {entry.track_ids.length} tracks
                          </p>
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${entry.name}`}
                          onClick={() => setPendingDeleteId(entry.id)}
                          className="mr-1 rounded p-1 text-ink-faint hover:bg-hover hover:text-ink"
                        >
                          <X className="size-3" />
                        </button>
                      </div>
                    )}
                  </li>
                )
              })
            )}
          </ul>
        )}
      </header>

      {points.length === 0 ? (
        <div className="queue-empty"><div className="queue-empty-icon"><ListMusic size={24} strokeWidth={1.4}/></div><strong>Your queue is empty</strong><p>Drag tracks from the catalog<br/>to build your {noun}.</p></div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            <ol
              ref={listRef}
              className="relative flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2"
            >
              {points.map((point, index) => (
                <SetCard
                  key={point.instanceId}
                  point={point}
                  transition={transitions[index] ?? null}
                  isHighlighted={point.instanceId === highlightedInstanceId}
                  isPlaying={
                    isPlaying && playingTrack?.track_id === point.trackId
                  }
                  onRemove={removeSetItem}
                  onHover={handleHover}
                  onPlay={handlePlay}
                />
              ))}
              {isOver && dropLineTop !== null && (
                <li
                  aria-hidden
                  className="pointer-events-none absolute inset-x-2 z-20 flex h-0.5 items-center rounded-full bg-accent"
                  style={{ top: dropLineTop }}
                >
                  <span className="-ml-1 size-2 rounded-full bg-accent" />
                </li>
              )}
            </ol>
          </SortableContext>
        </DndContext>
      )}
    </section>
  )
}
