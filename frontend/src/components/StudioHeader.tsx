import { AccountButton } from './AccountButton'
import { Logo } from './Logo'

interface Props {
  name: string
  count: number
  duration: string
  library: string
  connected: boolean
}

/**
 * One status pill instead of two loose labels: the set being built, then the
 * library behind it. Settings, appearance and the account live in the single
 * menu on the right.
 */
export function StudioHeader({ name, count, duration, library, connected }: Props) {
  return (
    <header className="studio-nav flex shrink-0 items-center gap-3 bg-theme px-4 py-2.5">
      <Logo className="size-7" />
      <h1 className="shrink-0 text-sm font-semibold tracking-tight">
        SmartDJ<span className="ml-2 font-normal text-ink-muted">Set Builder</span>
      </h1>
      <div
        className="studio-status flex min-w-0 items-center gap-2.5 rounded-full border border-theme-line bg-theme-raised px-3 py-0.5 text-xs"
        title={`${name}: ${count} ${count === 1 ? 'track' : 'tracks'}, ${duration}. ${library}`}
      >
        <span className="min-w-0 truncate font-semibold text-ink">{name}</span>
        <span className="shrink-0 font-mono text-ink-muted tabular-nums">
          {count} {count === 1 ? 'track' : 'tracks'} · {duration}
        </span>
        <span aria-hidden className="studio-status-divider h-3.5 w-px shrink-0 bg-theme-line" />
        <span
          className="library-status shrink-0 text-ink-muted"
          data-connected={connected}
        >
          {library}
        </span>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-3">
        <AccountButton />
      </div>
    </header>
  )
}
