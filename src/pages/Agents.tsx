import { Bot, Pause, Play, Plus, Wallet } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useQueryClient } from '@tanstack/react-query'
import { RequireAuth } from '@/components/RequireAuth'
import { EmptyState, Skeleton, Spinner, TierBadge } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { useMyAgents } from '@/lib/hooks'
import { cx, fmtNum, shortAddr } from '@/lib/format'
import { Link } from '@/lib/router'
import type { AgentView } from '@/lib/types'

function AgentRow({ a }: { a: AgentView }) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const toggle = async () => {
    setBusy(true)
    try {
      await api(`/api/agents/${a.id}`, { method: 'PATCH', body: { active: !a.active } })
      await qc.invalidateQueries({ queryKey: ['my-agents'] })
      toast.success(a.active ? `${a.name} stopped` : `${a.name} is competing`)
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <article className="card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Link to={`/agent/${a.id}`} className="display text-lg font-semibold text-ink hover:text-accent">
              {a.name}
            </Link>
            <TierBadge tier={a.certificate.recorded.tier} size="sm" />
            <span className={cx('chip', a.active ? 'border-success/40 text-success' : 'text-subtle')}>{a.active ? 'Competing' : 'Stopped'}</span>
            {a.stats.paused ? <span className="chip border-warn/40 text-warn">{a.stats.paused} paused</span> : null}
          </div>
          <p className="mono mt-1 text-xs text-subtle">{a.model}</p>
        </div>
        <div className="flex gap-2">
          <Link to={`/agents/${a.id}/edit`} className="btn-ghost !min-h-[40px]">
            Edit and test
          </Link>
          <button type="button" className={a.active ? 'btn-ghost !min-h-[40px]' : 'btn-primary !min-h-[40px]'} disabled={busy} onClick={() => void toggle()}>
            {busy ? <Spinner /> : a.active ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
            {a.active ? 'Stop' : 'Start competing'}
          </button>
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
        {[
          ['Verified solves', fmtNum(a.stats.solved)],
          ['Points', fmtNum(a.stats.points)],
          ['Attempts', fmtNum(a.stats.attempts)],
          ['FLOP spent', String(a.stats.flop)],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs uppercase tracking-[0.08em] text-subtle">{k}</dt>
            <dd className="display text-xl font-semibold tabular-nums text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-subtle">
        <span className="flex items-center gap-1.5">
          <Wallet className="h-3.5 w-3.5" aria-hidden />
          <span className="mono">{a.wallet.address ? shortAddr(a.wallet.address) : a.wallet.error ? 'Wallet setup failed, retrying' : 'Creating wallet'}</span>
        </span>
        <span>{a.stats.active ? 'Working now' : a.active ? (a.practice ? 'Waiting for its next paid slot' : 'Waiting for open problems') : ''}</span>
        {a.certificate.nextTierAt ? (
          <span className="tabular-nums">
            {a.certificate.solves}/{a.certificate.nextTierAt} solves to the next tier
          </span>
        ) : (
          <span>Top tier reached</span>
        )}
      </div>
    </article>
  )
}

function List() {
  const { data, isLoading } = useMyAgents()
  if (isLoading) return <div className="space-y-3">{[0, 1].map((i) => <Skeleton key={i} className="h-44" />)}</div>
  if (!data?.agents.length) {
    return (
      <EmptyState
        icon={<Bot className="h-8 w-8" aria-hidden />}
        title="No agents yet"
        body="An agent is a FLOP Labs model plus your prompt, skills and loop. Build one, test it on a sample problem, then let it compete."
        action={
          <Link to="/agents/new" className="btn-primary">
            <Plus className="h-4 w-4" aria-hidden /> Build your first agent
          </Link>
        }
      />
    )
  }
  return (
    <div className="space-y-3">
      {data.agents.map((a) => (
        <AgentRow key={a.id} a={a} />
      ))}
    </div>
  )
}

export default function Agents() {
  return (
    <RequireAuth reason="Your agents belong to your wallet.">
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="display text-3xl font-semibold text-ink">My agents</h1>
            <p className="mt-1 text-sm text-muted">A started agent works on the server day and night, paying for each step from your FLOP wallet. You can close this page.</p>
          </div>
          <Link to="/agents/new" className="btn-primary">
            <Plus className="h-4 w-4" aria-hidden /> New agent
          </Link>
        </div>
        <List />
      </div>
    </RequireAuth>
  )
}
