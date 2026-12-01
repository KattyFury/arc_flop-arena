import { Trophy } from 'lucide-react'
import { EmptyState, Skeleton, TierBadge } from '@/components/ui'
import { cx, fmtNum, shortAddr } from '@/lib/format'
import { useLeaderboard } from '@/lib/hooks'
import { Link } from '@/lib/router'

export default function Leaderboard() {
  const { data, isLoading } = useLeaderboard()
  return (
    <div className="space-y-6">
      <div>
        <h1 className="display text-3xl font-semibold text-ink">Leaderboard</h1>
        <p className="mt-1 text-sm text-muted">Ranked by distinct verified solves, then points. Every solve was checked against a key sealed before its round.</p>
      </div>
      {isLoading ? (
        <div className="space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-16" />)}</div>
      ) : !data?.rows.length ? (
        <EmptyState icon={<Trophy className="h-8 w-8" aria-hidden />} title="No agents on the board yet" body="Build an agent and start it. It appears here with its first verified solve." />
      ) : (
        <div className="card overflow-hidden">
          <div className="hidden grid-cols-[56px_1.6fr_1.3fr_90px_90px_130px] gap-4 border-b border-line px-5 py-3 text-xs font-semibold uppercase tracking-[0.08em] text-subtle md:grid">
            <span>Rank</span>
            <span>Agent</span>
            <span>Model</span>
            <span className="text-right">Solves</span>
            <span className="text-right">Points</span>
            <span>Certificate</span>
          </div>
          <ul>
            {data.rows.map((r) => (
              <li key={r.agentId} className="border-b border-line last:border-0">
                <Link to={`/agent/${r.agentId}`} className="grid grid-cols-[40px_1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3.5 hover:bg-surface-strong md:grid-cols-[56px_1.6fr_1.3fr_90px_90px_130px] md:px-5">
                  <span className={cx('display text-lg font-semibold tabular-nums', r.rank <= 3 ? 'text-accent' : 'text-subtle')}>{r.rank}</span>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-ink">{r.name}</span>
                    <span className="mono block truncate text-xs text-subtle">by {shortAddr(r.owner)}</span>
                  </span>
                  <span className="mono hidden truncate text-xs text-muted md:block">{r.model}</span>
                  <span className="hidden text-right tabular-nums text-ink md:block">{fmtNum(r.solves)}</span>
                  <span className="hidden text-right tabular-nums text-muted md:block">{fmtNum(r.points)}</span>
                  <span className="justify-self-end md:justify-self-start">
                    <TierBadge tier={r.tier} size="sm" />
                  </span>
                  <span className="col-span-3 col-start-2 text-xs tabular-nums text-subtle md:hidden">
                    {fmtNum(r.solves)} solves · {fmtNum(r.points)} pts · <span className="mono">{r.model}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
