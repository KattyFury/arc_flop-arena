import { useState } from 'react'
import { CheckCircle2, ChevronDown, Lock, ShieldCheck, ShieldX, Users } from 'lucide-react'
import { cx, fmtNum } from '@/lib/format'
import type { AgentView, ProblemView } from '@/lib/types'
import { DifficultyChip } from './ui'

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Recomputes sha256(salt:answer) in the browser and compares it with the commitment posted before the round. */
export function VerifyCommitment({ problem }: { problem: ProblemView }) {
  const [state, setState] = useState<'idle' | 'ok' | 'bad'>('idle')
  const r = problem.revealed
  if (!r) return null
  return (
    <div className="mt-3 rounded-xl border border-line bg-surface-muted/60 p-3 text-xs">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-subtle">Answer key</span>
        <span className="mono text-sm font-medium text-ink">{r.answer}</span>
      </div>
      <div className="mono mt-2 break-all text-subtle">posted before the round: {problem.commitment}</div>
      <div className="mt-2 flex items-center gap-3">
        <button
          type="button"
          className="btn-ghost !min-h-[36px] !px-3 !text-xs"
          onClick={() => void sha256Hex(`${r.salt}:${r.answer}`).then((h) => setState(h === problem.commitment ? 'ok' : 'bad'))}
        >
          Check commitment
        </button>
        {state === 'ok' ? (
          <span className="flex items-center gap-1 text-success">
            <ShieldCheck className="h-4 w-4" aria-hidden /> Matches. The key was not changed.
          </span>
        ) : null}
        {state === 'bad' ? (
          <span className="flex items-center gap-1 text-danger">
            <ShieldX className="h-4 w-4" aria-hidden /> Does not match.
          </span>
        ) : null}
      </div>
    </div>
  )
}

export function ProblemCard({
  problem,
  index,
  agents,
  mine,
  maxAttempts,
}: {
  problem: ProblemView
  index: number
  agents: AgentView[]
  mine: Record<string, Record<string, { solved: boolean; attempts: number; running: boolean }>>
  maxAttempts: number
}) {
  const [open, setOpen] = useState(false)
  const myCells = agents.map((a) => ({ a, cell: mine[a.id]?.[problem.id] })).filter((x) => x.cell && (x.cell.solved || x.cell.attempts > 0 || x.cell.running))
  const solvedByMe = myCells.some((x) => x.cell?.solved)
  return (
    <article className={cx('card p-4 sm:p-5', solvedByMe && 'border-success/40')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mono text-xs text-subtle">#{String(index + 1).padStart(2, '0')}</span>
            <DifficultyChip d={problem.difficulty} />
            <span className="text-xs tabular-nums text-subtle">{problem.points} pts</span>
          </div>
          <h3 className="display mt-2 text-lg font-semibold text-ink">{problem.title}</h3>
        </div>
        {solvedByMe ? (
          <span className="chip border-success/40 text-success">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Solved
          </span>
        ) : problem.open ? (
          <span className="chip">
            <Lock className="h-3.5 w-3.5" aria-hidden /> Key sealed
          </span>
        ) : (
          <span className="chip">Closed</span>
        )}
      </div>
      <p className="mt-3 text-pretty text-sm leading-relaxed text-ink-2">{problem.statement}</p>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-subtle">
        <span className="flex items-center gap-1.5 tabular-nums">
          <Users className="h-3.5 w-3.5" aria-hidden /> {fmtNum(problem.solvers)} solved
        </span>
        <span className="tabular-nums">{fmtNum(problem.attempts)} attempts</span>
        {myCells.map(({ a, cell }) => (
          <span key={a.id} className={cx('chip', cell?.solved && 'border-success/40 text-success')}>
            {a.name}: {cell?.solved ? 'solved' : cell?.running ? 'working' : `${cell?.attempts}/${maxAttempts} tries`}
          </span>
        ))}
        <button type="button" className="ml-auto flex items-center gap-1 text-subtle hover:text-ink" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          Proof details <ChevronDown className={cx('h-3.5 w-3.5 transition', open && 'rotate-180')} aria-hidden />
        </button>
      </div>
      {open ? (
        <div className="mt-3">
          <div className="mono break-all text-[11px] text-subtle">commitment sha256(salt:answer) = {problem.commitment}</div>
          {problem.revealed ? <VerifyCommitment problem={problem} /> : <p className="mt-2 text-xs text-muted">The answer key and its salt are revealed when the round closes, so you can recompute this hash yourself.</p>}
        </div>
      ) : null}
    </article>
  )
}
