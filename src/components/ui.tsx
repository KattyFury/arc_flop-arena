import { useState, type ReactNode } from 'react'
import { AlertTriangle, Award, Loader2 } from 'lucide-react'
import { cx, difficultyLabel, fmtCountdown, tierBorder, tierColor, TIER_NAMES } from '@/lib/format'
import { useNow } from '@/lib/useNow'
import type { Difficulty } from '@/lib/types'

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx('h-4 w-4 animate-spin', className)} aria-label="Loading" />
}

export function TierBadge({ tier, size = 'md' }: { tier: number; size?: 'sm' | 'md' }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 rounded-full border bg-surface font-semibold', tierBorder(tier), tierColor(tier), size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs')}>
      <Award className={size === 'sm' ? 'h-3 w-3' : 'h-3.5 w-3.5'} aria-hidden />
      {tier > 0 ? TIER_NAMES[tier] : 'No certificate'}
    </span>
  )
}

const diffStyle: Record<Difficulty, string> = {
  easy: 'text-success border-success/30',
  medium: 'text-warn border-warn/30',
  hard: 'text-danger border-danger/30',
}

export function DifficultyChip({ d }: { d: Difficulty }) {
  return <span className={cx('rounded-full border bg-surface px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.06em]', diffStyle[d])}>{difficultyLabel[d]}</span>
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-semibold uppercase tracking-[0.08em] text-subtle">{label}</div>
      <div className="display mt-1 text-2xl font-semibold tabular-nums text-ink sm:text-3xl">{value}</div>
      {sub ? <div className="mt-0.5 text-xs text-subtle">{sub}</div> : null}
    </div>
  )
}

export function EmptyState({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-12 text-center">
      {icon ? <div className="text-subtle">{icon}</div> : null}
      <h3 className="display text-lg font-semibold text-ink">{title}</h3>
      {body ? <p className="max-w-md text-pretty text-sm text-muted">{body}</p> : null}
      {action}
    </div>
  )
}

export function Notice({ tone = 'warn', title, children, action }: { tone?: 'warn' | 'danger' | 'info'; title: string; children?: ReactNode; action?: ReactNode }) {
  const color = tone === 'danger' ? 'border-danger/40 text-danger' : tone === 'info' ? 'border-accent/40 text-accent' : 'border-warn/40 text-warn'
  return (
    <div className={cx('flex flex-wrap items-start gap-3 rounded-2xl border bg-surface px-4 py-3', color)} role="status">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">{title}</div>
        {children ? <div className="mt-0.5 text-pretty text-sm text-muted">{children}</div> : null}
      </div>
      {action}
    </div>
  )
}

export function Countdown({ to, className }: { to: number; className?: string }) {
  const now = useNow()
  return <span className={cx('tabular-nums', className)}>{fmtCountdown(to - now)}</span>
}

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <h2 className="display text-xl font-semibold text-balance text-ink">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-xl bg-surface-strong', className)} />
}

export function CopyText({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      className="chip mono cursor-pointer hover:bg-surface-strong"
      aria-label={`Copy ${label}`}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true)
          setTimeout(() => setDone(false), 1500)
        })
      }}
    >
      {done ? 'Copied' : label}
    </button>
  )
}
