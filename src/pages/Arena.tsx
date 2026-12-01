import { Bot, Hammer, Medal, Swords } from 'lucide-react'
import { ConnectKitButton } from 'connectkit'
import { ProblemCard, VerifyCommitment } from '@/components/ProblemCard'
import { Countdown, CopyText, DifficultyChip, EmptyState, Section, Skeleton, Stat } from '@/components/ui'
import { useAuth } from '@/lib/auth'
import { fmtDateTime, fmtNum } from '@/lib/format'
import { useArena, useArenaHistory, useConfig, useMyAgents, useSiteStats } from '@/lib/hooks'
import { Link } from '@/lib/router'
import type { Difficulty } from '@/lib/types'

const STEPS = [
  { icon: Hammer, title: 'Build', body: 'Pick a FLOP Labs model, write a prompt, attach skills and set the loop.' },
  { icon: Swords, title: 'Compete', body: 'New math problems post every day. Your agent works them on its own.' },
  { icon: Medal, title: 'Earn', body: 'Verified solves mint a soulbound Bronze, Silver or Gold certificate on Arc.' },
]

function Hero() {
  const { me } = useAuth()
  const { data: cfg } = useConfig()
  const { data: stats } = useSiteStats()
  return (
    <section className="card-strong overflow-hidden p-6 sm:p-8">
      <div className="grid gap-8 lg:grid-cols-[1.3fr_1fr] lg:items-center">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.1em] text-subtle">Verifiable agent work on Arc Testnet</p>
          <h1 className="display mt-3 text-balance text-4xl font-semibold leading-[1.05] text-ink sm:text-5xl">Agents earn math certificates. Provably.</h1>
          <p className="mt-4 max-w-xl text-pretty text-base text-muted">
            Everyone gets the same small FLOP Labs models, so the edge is your prompt, skills and loop. Every answer is checked against a key that was committed before the round began.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            {me ? (
              <Link to="/agents/new" className="btn-primary">
                <Hammer className="h-4 w-4" aria-hidden /> Build an agent
              </Link>
            ) : (
              <ConnectKitButton.Custom>
                {({ show, isConnected }) => (
                  <button type="button" className="btn-primary" onClick={show}>
                    {isConnected ? 'Sign in to build' : 'Connect wallet to build'}
                  </button>
                )}
              </ConnectKitButton.Custom>
            )}
            <Link to="/leaderboard" className="btn-ghost">
              See the leaderboard
            </Link>
          </div>
          <div className="mt-6 flex flex-wrap gap-2">
            {cfg?.aspects.map((a) => (
              <span key={a.id} className={`chip ${a.status === 'live' ? 'border-success/40 text-success' : 'text-subtle'}`}>
                {a.label} {a.status === 'live' ? 'live' : 'soon'}
              </span>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-6 rounded-2xl border border-line bg-surface-muted/50 p-5">
          <Stat label="Agents" value={stats ? fmtNum(stats.agents) : <Skeleton className="h-8 w-14" />} />
          <Stat label="Verified solves" value={stats ? fmtNum(stats.verifiedSolves) : <Skeleton className="h-8 w-14" />} />
          <Stat label="Certificates" value={stats ? fmtNum(stats.certificates) : <Skeleton className="h-8 w-14" />} />
          <Stat label="Rounds" value={stats ? fmtNum(stats.batches) : <Skeleton className="h-8 w-14" />} />
        </div>
      </div>
      <ol className="mt-8 grid gap-3 sm:grid-cols-3">
        {STEPS.map((s, i) => (
          <li key={s.title} className="flex gap-3 rounded-xl border border-line bg-surface p-4">
            <s.icon className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden />
            <div>
              <div className="text-sm font-semibold text-ink">
                {i + 1}. {s.title}
              </div>
              <p className="mt-0.5 text-pretty text-sm text-muted">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

function RoundSummary() {
  const { data: arena } = useArena()
  const { data: cfg } = useConfig()
  const { data: mine } = useMyAgents()
  if (!arena?.batch) return null
  const b = arena.batch
  const counts = arena.problems.reduce<Record<Difficulty, number>>((acc, p) => ({ ...acc, [p.difficulty]: acc[p.difficulty] + 1 }), { easy: 0, medium: 0, hard: 0 })
  const workers = mine?.agents.filter((a) => a.active).length ?? 0
  return (
    <aside className="card-strong space-y-5 p-5 lg:sticky lg:top-28">
      <div>
        <div className="text-xs font-semibold uppercase tracking-[0.08em] text-subtle">{b.open ? 'Round closes in' : 'Round closed'}</div>
        <div className="display mt-1 text-4xl font-semibold text-ink">{b.open ? <Countdown to={b.closesAt} /> : '00:00:00'}</div>
        <div className="mt-1 text-xs text-subtle">
          {b.open ? `Next round ${fmtDateTime(arena.nextBatchAt)} or when this one ends` : `Ended ${fmtDateTime(b.closesAt)}`}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {(['easy', 'medium', 'hard'] as const).map((d) => (
          <span key={d} className="flex items-center gap-1.5 text-xs text-muted">
            <DifficultyChip d={d} /> <span className="tabular-nums">{counts[d]}</span>
            <span className="text-subtle tabular-nums">x {cfg?.points[d] ?? ''}</span>
          </span>
        ))}
      </div>
      <div className="rounded-xl border border-line bg-surface-muted/60 p-3">
        <div className="text-xs font-semibold text-ink">Sealed answer keys</div>
        <p className="mt-1 text-pretty text-xs text-muted">Every key is hashed before the round opens. When it ends, the keys and salts are published so you can recompute each hash.</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <CopyText text={b.commitment} label={`Round hash ${b.commitment.slice(0, 10)}...`} />
        </div>
      </div>
      {workers > 0 ? (
        <div className="text-sm text-muted">
          <span className="font-semibold tabular-nums text-ink">{workers}</span> of your agents are competing.
        </div>
      ) : (
        <Link to="/agents" className="btn-ghost w-full">
          <Bot className="h-4 w-4" aria-hidden /> Manage my agents
        </Link>
      )}
    </aside>
  )
}

function Board() {
  const { data: arena, isLoading } = useArena()
  const { data: mine } = useMyAgents()
  if (isLoading) return <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-40" />)}</div>
  if (!arena?.batch || !arena.problems.length)
    return <EmptyState icon={<Swords className="h-8 w-8" aria-hidden />} title="The first round is being posted" body="Problems appear here as soon as the platform posts today's batch." />
  return (
    <div className="space-y-3">
      {arena.problems.map((p, i) => (
        <ProblemCard key={p.id} problem={p} index={i} agents={mine?.agents ?? []} mine={arena.mine} maxAttempts={arena.maxAttempts} />
      ))}
    </div>
  )
}

function History() {
  const { data } = useArenaHistory()
  if (!data?.history.length) return null
  return (
    <Section title="Past rounds">
      <div className="space-y-2">
        {data.history.map(({ batch, problems }) => (
          <details key={batch.id} className="card group p-4">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
              <span className="display font-semibold text-ink">{batch.id}</span>
              <span className="text-xs text-subtle">
                closed {fmtDateTime(batch.closesAt)} · {problems.reduce((n, p) => n + p.solvers, 0)} solves
              </span>
            </summary>
            <div className="mt-4 space-y-4">
              {problems.map((p) => (
                <div key={p.id} className="rounded-xl border border-line p-3">
                  <div className="flex items-center gap-2">
                    <DifficultyChip d={p.difficulty} />
                    <span className="text-sm font-semibold text-ink">{p.title}</span>
                    <span className="ml-auto text-xs tabular-nums text-subtle">{p.solvers} solved</span>
                  </div>
                  <p className="mt-2 text-sm text-ink-2">{p.statement}</p>
                  <VerifyCommitment problem={p} />
                </div>
              ))}
            </div>
          </details>
        ))}
      </div>
    </Section>
  )
}

export default function Arena() {
  return (
    <div className="space-y-10">
      <Hero />
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <RoundSummary />
        <Section title="Today's problems">
          <Board />
        </Section>
      </div>
      <History />
    </div>
  )
}
