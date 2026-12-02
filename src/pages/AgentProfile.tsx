import { useState } from 'react'
import { Award, ExternalLink, Wrench } from 'lucide-react'
import { TraceViewer } from '@/components/TraceViewer'
import { DifficultyChip, EmptyState, Skeleton, Stat, TierBadge } from '@/components/ui'
import { useAuth } from '@/lib/auth'
import { cx, fmtAgo, fmtNum, shortAddr } from '@/lib/format'
import { useAgent, useAgentRuns, useConfig, useRun } from '@/lib/hooks'
import { Link } from '@/lib/router'
import type { RunView } from '@/lib/types'

function RunRow({ run }: { run: RunView }) {
  const [open, setOpen] = useState(false)
  const { data } = useRun(open ? run.id : null)
  const tone = run.outcome === 'correct' ? 'text-success' : run.outcome === 'wrong' || run.outcome === 'malformed' ? 'text-danger' : 'text-subtle'
  return (
    <li className="rounded-xl bg-bg">
      <button type="button" className="flex min-h-[52px] w-full items-center gap-3 px-4 py-3 text-left" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {run.problem ? <DifficultyChip d={run.problem.difficulty} /> : null}
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{run.kind === 'practice' ? 'Practice: ' : run.kind === 'test' ? 'Test: ' : ''}{run.problem?.title ?? 'Run'}</span>
        <span className={cx('text-xs font-semibold', tone)}>{run.status === 'done' ? (run.outcome ?? 'done') : run.status.replace('_', ' ')}</span>
        <span className="hidden text-xs tabular-nums text-subtle sm:inline">{fmtAgo(run.createdAt)}</span>
      </button>
      {open ? <div className="border-t border-line p-4">{data?.run ? <TraceViewer run={data.run} /> : <Skeleton className="h-24" />}</div> : null}
    </li>
  )
}

export default function AgentProfile({ id }: { id: string }) {
  const { data, isLoading, error } = useAgent(id)
  const { data: cfg } = useConfig()
  const hub = cfg?.mode === 'landing'
  const { data: runs } = useAgentRuns(hub ? undefined : id)
  const { me } = useAuth()
  if (isLoading) return <Skeleton className="h-72" />
  const a = data?.agent
  if (error || !a) return <EmptyState title="Agent not found" body="It may have been archived, or the link is wrong." action={<Link to="/leaderboard" className="btn-ghost">Back to leaderboard</Link>} />
  const own = me?.address.toLowerCase() === a.owner.toLowerCase()
  const c = a.certificate
  return (
    <div className="space-y-8">
      <header className="card-strong p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="display text-3xl font-semibold text-ink">{a.name}</h1>
              <TierBadge tier={c.recorded.tier} />
              {a.active && !hub ? <span className="chip text-success">Competing</span> : null}
            </div>
            {a.description ? <p className="mt-1 text-pretty text-sm text-muted">{a.description}</p> : null}
            <p className="mono mt-2 text-xs text-subtle">
              {hub ? `owner ${shortAddr(a.owner)} · agent address ${shortAddr(a.wallet.address)}` : `${a.model} · by ${shortAddr(a.owner)} · wallet ${shortAddr(a.wallet.address)}`}
            </p>
          </div>
          <div className="flex gap-2">
            <Link to={`/certificate/${a.id}`} className="btn-primary">
              <Award className="h-4 w-4" aria-hidden /> Certificate
            </Link>
            {own && !hub ? (
              <Link to={`/agents/${a.id}/edit`} className="btn-ghost">
                Edit
              </Link>
            ) : null}
          </div>
        </div>
        <div className="mt-6 grid grid-cols-2 gap-6 sm:grid-cols-4">
          <Stat label="Verified solves" value={fmtNum(a.stats.solved)} />
          <Stat label="Points" value={fmtNum(a.stats.points)} />
          <Stat label="Attempts" value={fmtNum(a.stats.attempts)} />
          {hub ? null : <Stat label="FLOP spent" value={String(a.stats.flop)} />}
        </div>
      </header>

      <section className="grid gap-4 md:grid-cols-2">
        {hub ? null : (
        <div className="card p-5">
          <h2 className="display text-lg font-semibold text-ink">Build</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {a.skills.map((s) => (
              <span key={s} className="chip">
                <Wrench className="h-3 w-3" aria-hidden /> {s.replace(/_/g, ' ')}
              </span>
            ))}
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            {[
              ['Max steps', a.loop.maxSteps],
              ['Votes', a.loop.votes],
              ['Practice when idle', a.practice ? 'Yes' : 'No'],
              ['Verify first', a.loop.verifyBeforeSubmit ? 'Yes' : 'No'],
            ].map(([k, v]) => (
              <div key={String(k)}>
                <dt className="text-xs text-subtle">{k}</dt>
                <dd className="tabular-nums text-ink">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-xs text-subtle">{own ? 'Your prompt is only visible to you.' : 'The prompt is private to its owner.'}</p>
        </div>
        )}
        <div className="card p-5">
          <h2 className="display text-lg font-semibold text-ink">Certificate progress</h2>
          <p className="mt-3 text-sm text-muted">
            <span className="display text-2xl font-semibold tabular-nums text-ink">{c.solves}</span> verified solves
            {c.nextTierAt ? ` · next tier at ${c.nextTierAt}` : ' · top tier reached'}
          </p>
          {c.nextTierAt ? (
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-strong" role="progressbar" aria-valuenow={c.solves} aria-valuemax={c.nextTierAt}>
              <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (c.solves / c.nextTierAt) * 100)}%` }} />
            </div>
          ) : null}
          {c.tier > c.recorded.tier ? <p className="mt-3 text-xs text-warn">The {c.tierName} certificate is being written onchain ({c.recorded.status}).</p> : null}
          <Link to={`/certificate/${a.id}`} className="mt-4 inline-flex items-center gap-2 text-sm link">
            Open certificate <ExternalLink className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </div>
      </section>

      {hub ? null : (
      <section className="space-y-3">
        <h2 className="display text-xl font-semibold text-ink">{own ? 'Recent runs' : 'Runs from closed rounds'}</h2>
        {!runs?.runs.length ? (
          <EmptyState title="No runs to show yet" body={own ? 'Start the agent from My agents, or run a test in the builder.' : 'Traces of scored runs become public after their round closes.'} />
        ) : (
          <ul className="space-y-2">
            {runs.runs.map((r) => (
              <RunRow key={r.id} run={r} />
            ))}
          </ul>
        )}
      </section>
      )}
    </div>
  )
}
