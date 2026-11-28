import type { ReactNode } from 'react'
import { CircleAlert, CircleCheck, CircleHelp, TriangleAlert } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import type {
  CheckStatus,
  TransitionAssessment,
  TransitionLevel,
} from '@/lib/setMath'

/**
 * How each verdict looks. Color is never the only signal: every level has its
 * own icon and its own word.
 */
const LEVEL_STYLE: Record<
  TransitionLevel,
  { icon: LucideIcon; text: string; soft: string; border: string }
> = {
  great: {
    icon: CircleCheck,
    text: 'text-good',
    soft: 'bg-good-soft',
    border: 'border-good/40',
  },
  okay: {
    icon: CircleAlert,
    text: 'text-caution',
    soft: 'bg-caution-soft',
    border: 'border-caution/40',
  },
  risky: {
    icon: TriangleAlert,
    text: 'text-danger',
    soft: 'bg-danger-soft',
    border: 'border-danger/40',
  },
  unknown: {
    icon: CircleHelp,
    text: 'text-ink-muted',
    soft: 'bg-chip',
    border: 'border-chip-line',
  },
}

const CHECK_STYLE: Record<CheckStatus, { icon: LucideIcon; text: string }> = {
  good: { icon: CircleCheck, text: 'text-good' },
  ok: { icon: CircleAlert, text: 'text-caution' },
  poor: { icon: TriangleAlert, text: 'text-danger' },
  unknown: { icon: CircleHelp, text: 'text-ink-faint' },
}

/** The verdict as a pill: icon + words. */
export function VerdictPill({
  assessment,
  className,
}: {
  assessment: TransitionAssessment
  className?: string
}) {
  const style = LEVEL_STYLE[assessment.level]
  const Icon = style.icon
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-sm font-semibold',
        style.soft,
        style.border,
        style.text,
        className,
      )}
    >
      <Icon aria-hidden className="size-4 shrink-0" />
      {assessment.label}
    </span>
  )
}

/** One factor with its own status icon, e.g. "✓ +2.0 BPM". */
export function CheckChip({
  status,
  children,
  title,
}: {
  status: CheckStatus
  children: ReactNode
  title?: string
}) {
  const style = CHECK_STYLE[status]
  const Icon = style.icon
  return (
    <span
      title={title}
      className="inline-flex items-center gap-1 rounded-md bg-raised px-1.5 py-0.5 text-xs text-ink"
    >
      <Icon aria-hidden className={cn('size-3.5 shrink-0', style.text)} />
      {children}
    </span>
  )
}

/** Icon-only verdict for a dense table row; the word is there for screen readers and hover. */
export function VerdictIcon({ assessment }: { assessment: TransitionAssessment }) {
  const style = LEVEL_STYLE[assessment.level]
  const Icon = style.icon
  return (
    <span className="flex shrink-0" title={`${assessment.label}: ${assessment.reason}`}>
      <Icon aria-hidden className={cn('size-4', style.text)} />
      <span className="sr-only">{assessment.label}</span>
    </span>
  )
}

/** Compact one-line verdict for a queue card: icon, word and why. */
export function VerdictStrip({ assessment }: { assessment: TransitionAssessment }) {
  const style = LEVEL_STYLE[assessment.level]
  const Icon = style.icon
  const summary = `${assessment.label} from the previous track: ${assessment.reason}`
  return (
    <p
      title={summary}
      className={cn(
        'flex min-w-0 items-center gap-1.5 rounded px-1.5 py-0.5 text-xs',
        style.soft,
      )}
    >
      <Icon aria-hidden className={cn('size-3.5 shrink-0', style.text)} />
      <span className="sr-only">From the previous track: </span>
      <span className={cn('shrink-0 font-semibold', style.text)}>
        {assessment.label}
      </span>
      <span className="truncate text-ink-muted">{assessment.reason}</span>
    </p>
  )
}
