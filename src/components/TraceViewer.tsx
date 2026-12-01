import { CheckCircle2, CircleSlash, Cpu, PauseCircle, Wrench, XCircle } from 'lucide-react'
import { cx } from '@/lib/format'
import type { RunView, TraceStep } from '@/lib/types'
import { DifficultyChip, Spinner } from './ui'

const OUTCOME: Record<string, { label: string; tone: string }> = {
  correct: { label: 'Correct', tone: 'text-success border-success/40' },
  wrong: { label: 'Wrong answer', tone: 'text-danger border-danger/40' },
  malformed: { label: 'Malformed answer', tone: 'text-danger border-danger/40' },
  no_answer: { label: 'No answer submitted', tone: 'text-warn border-warn/40' },
  error: { label: 'Run failed', tone: 'text-danger border-danger/40' },
  closed: { label: 'Not counted', tone: 'text-subtle border-line' },
}

function Step({ s }: { s: TraceStep }) {
  if (s.kind === 'system') {
    return (
      <li className="flex gap-2 rounded-lg bg-surface-muted/50 px-3 py-2 text-xs text-subtle">
        <CircleSlash className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="text-pretty">{s.text}</span>
      </li>
    )
  }
  if (s.kind === 'tool') {
    return (
      <li className="ml-5 flex gap-2 rounded-lg border border-line bg-surface px-3 py-2">
        <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
        <div className="min-w-0 text-xs">
          <span className="mono font-medium text-ink-2">{s.action}</span>
          {s.input !== undefined ? <span className="mono ml-2 break-all text-subtle">{JSON.stringify(s.input)}</span> : null}
          <div className="mono mt-1 whitespace-pre-wrap break-words text-ink">{s.observation}</div>
        </div>
      </li>
    )
  }
  return (
    <li className="flex gap-2">
      <Cpu className="mt-1 h-3.5 w-3.5 shrink-0 text-subtle" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        {s.thought ? <p className="text-pretty text-ink-2">{s.thought}</p> : <p className="mono whitespace-pre-wrap break-words text-xs text-muted">{s.text}</p>}
        <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] tabular-nums text-subtle">
          {s.action ? <span className="mono">{s.action}</span> : null}
          {s.tokens ? <span>{s.tokens} tokens</span> : null}
          {s.ms ? <span>{(s.ms / 1000).toFixed(1)}s</span> : null}
          {s.vote ? <span>vote {s.vote + 1}</span> : null}
        </div>
      </div>
    </li>
  )
}

export function TraceViewer({ run }: { run: RunView }) {
  const live = run.status === 'queued' || run.status === 'running'
  const out = run.outcome ? OUTCOME[run.outcome] : null
  return (
    <div className="space-y-4">
      {run.problem ? (
        <div className="rounded-xl border border-line bg-surface-muted/50 p-3">
          <div className="flex items-center gap-2">
            <DifficultyChip d={run.problem.difficulty} />
            <span className="text-sm font-semibold text-ink">{run.problem.title}</span>
          </div>
          <p className="mt-2 text-pretty text-sm text-ink-2">{run.problem.statement}</p>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 text-xs text-subtle">
        {live ? (
          <span className="flex items-center gap-1.5 text-accent">
            <Spinner /> {run.status === 'queued' ? 'Waiting for a free slot' : 'Working'}
          </span>
        ) : null}
        {run.status === 'paused_key' ? (
          <span className="flex items-center gap-1.5 text-warn">
            <PauseCircle className="h-4 w-4" aria-hidden /> Paused until a working FLOP key is available
          </span>
        ) : null}
        <span className="tabular-nums">{run.tokens.toLocaleString()} tokens</span>
      </div>

      <ol className="space-y-2.5" aria-live="polite">
        {(run.trace ?? []).map((s) => (
          <Step key={s.i} s={s} />
        ))}
        {!run.trace?.length && live ? <li className="text-sm text-subtle">The first model reply will appear here.</li> : null}
      </ol>

      {!live && run.status !== 'paused_key' ? (
        <div className={cx('rounded-xl border bg-surface p-4', out?.tone ?? 'border-line')}>
          <div className="flex items-center gap-2 text-sm font-semibold">
            {run.correct ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : <XCircle className="h-4 w-4" aria-hidden />}
            {out?.label ?? (run.status === 'cancelled' ? 'Cancelled' : 'Finished')}
          </div>
          <dl className="mono mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs text-ink-2">
            <dt className="text-subtle">Submitted</dt>
            <dd>{run.answer ?? 'nothing'}</dd>
            {run.expected !== null ? (
              <>
                <dt className="text-subtle">Expected</dt>
                <dd>{run.expected}</dd>
              </>
            ) : null}
          </dl>
          {run.error ? <p className="mt-2 text-xs text-muted">{run.error}</p> : null}
        </div>
      ) : null}
    </div>
  )
}
