import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { RequireAuth } from '@/components/RequireAuth'
import { CopyText, EmptyState, Skeleton, Spinner } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { useArena, useConfig } from '@/lib/hooks'
import { buildAddressExplorerUrl } from '@/onchain-facts'

interface AdminStatus {
  queue: { active: number; maxGlobal: number; maxPerOwner: number; counts: Record<string, number> }
  circle: { configured: boolean; signer: 'circle' | 'local'; verifierWalletId: string | null; verifierAddress: string | null; verifierUsdc: string | null; certificateAddress: string | null }
  certs: Array<{ agentId: string; status: string; error: string | null; attempts: number; txHash: string | null }>
  users: Array<{ address: string; wallet: string }>
  batches: number
  miner: { endpoint: string; consecutiveFailures: number; pausedUntil: number; reason: string; selftest: { ok: boolean; passed: number; at: number } | null }
  devTools: boolean
}

function Action({ label, onRun, hint }: { label: string; hint: string; onRun: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false)
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        className="btn-ghost"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          onRun()
            .then(() => toast.success(`${label} done`))
            .catch((e) => toast.error(errorMessage(e)))
            .finally(() => setBusy(false))
        }}
      >
        {busy ? <Spinner /> : null} {label}
      </button>
      <span className="text-xs text-subtle">{hint}</span>
    </div>
  )
}

function Panel() {
  const qc = useQueryClient()
  const { data: cfg } = useConfig()
  const { data: arena } = useArena()
  const [minutes, setMinutes] = useState(60)
  const [devAgent, setDevAgent] = useState('')
  const [devCount, setDevCount] = useState(5)
  const { data, isLoading, error } = useQuery({ queryKey: ['admin-status'], queryFn: () => api<AdminStatus>('/api/admin/status'), refetchInterval: 5000, retry: false })
  const refresh = () => qc.invalidateQueries()
  if (isLoading) return <Skeleton className="h-64" />
  if (error || !data) return <EmptyState title="Admin only" body={errorMessage(error)} />
  const c = data.circle
  return (
    <div className="space-y-6">
      <section className="grid gap-4 md:grid-cols-2">
        <div className="card p-5">
          <h2 className="display text-lg font-semibold text-ink">Chain setup</h2>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex justify-between gap-3"><dt className="text-subtle">Wallet signer</dt><dd className="text-ink">{c.signer === 'circle' ? 'Circle wallets' : 'Server-held testnet keys'}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-subtle">Certificate contract</dt><dd className="mono text-xs text-ink-2">{c.certificateAddress ? <a className="text-accent" target="_blank" rel="noopener noreferrer" href={buildAddressExplorerUrl(5042002, c.certificateAddress)}>{c.certificateAddress.slice(0, 10)}...</a> : 'Not set'}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-subtle">Verifier wallet</dt><dd className="mono text-xs text-ink-2">{c.verifierAddress ?? 'Not created'}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-subtle">Verifier USDC (gas)</dt><dd className="tabular-nums text-ink">{c.verifierUsdc ?? 'Unknown'}</dd></div>
          </dl>
          {c.verifierAddress ? <div className="mt-3"><CopyText text={c.verifierAddress} label="Copy verifier address" /></div> : null}
        </div>
        <div className="card p-5">
          <h2 className="display text-lg font-semibold text-ink">Queue</h2>
          <p className="mt-2 text-sm text-muted tabular-nums">{data.queue.active} of {data.queue.maxGlobal} slots busy · {data.queue.maxPerOwner} per owner</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {Object.entries(data.queue.counts).map(([k, v]) => <span key={k} className="chip tabular-nums">{k.replace('_', ' ')} {v}</span>)}
          </div>
          <p className="mt-3 text-xs text-subtle">Miner {data.miner.endpoint}. Self-test: {data.miner.selftest ? (data.miner.selftest.ok ? 'passed' : 'failed') : 'not run yet'}. {data.miner.pausedUntil ? `All agents paused: ${data.miner.reason}` : ''} {data.users.length} players.</p>
        </div>
      </section>

      <section className="card space-y-4 p-5">
        <h2 className="display text-lg font-semibold text-ink">Actions</h2>
        <Action label="Lift FLOP pauses" hint="After a miner or chain problem: clears pauses and runs the self-test again (3 paid calls)." onRun={async () => { await api('/api/admin/flop-reset', { method: 'POST', body: {} }); await refresh() }} />
        <Action label="Create verifier wallet" hint="One time. Then fund it with test USDC for gas." onRun={async () => { await api('/api/admin/setup-verifier', { method: 'POST', body: {} }); await refresh() }} />
        <Action label="Write pending certificates" hint="Retries failed or waiting onchain writes." onRun={async () => { await api('/api/admin/process-certs', { method: 'POST', body: {} }); await refresh() }} />
        <div className="flex flex-wrap items-center gap-3">
          <select className="input !w-auto" aria-label="Round length" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
            <option value={30}>30 minutes</option>
            <option value={60}>1 hour</option>
            <option value={360}>6 hours</option>
            <option value={1440}>24 hours</option>
          </select>
          <Action label="Post a round now" hint="Posts a full batch of problems immediately." onRun={async () => { await api('/api/admin/post-batch', { method: 'POST', body: { durationMinutes: minutes } }); await refresh() }} />
        </div>
        {arena?.batch?.open ? <Action label="Close current round and reveal keys" hint={`Ends ${arena.batch.id} now.`} onRun={async () => { await api('/api/admin/close-batch', { method: 'POST', body: { batchId: arena.batch?.id } }); await refresh() }} /> : null}
      </section>

      {cfg?.devTools ? (
        <section className="card space-y-3 border-warn/40 p-5">
          <h2 className="display text-lg font-semibold text-warn">Dev tools (testnet only)</h2>
          <p className="text-xs text-muted">Credits verified solves without running a model, to test certificate minting. Turn off by unsetting ARENA_DEV_TOOLS.</p>
          <div className="flex flex-wrap gap-2">
            <input className="input mono !w-64" placeholder="Agent id (a_...)" value={devAgent} onChange={(e) => setDevAgent(e.target.value)} />
            <input className="input !w-24 tabular-nums" type="number" min={1} max={200} value={devCount} onChange={(e) => setDevCount(Number(e.target.value))} />
            <Action label="Credit solves" hint="" onRun={async () => { await api('/api/admin/dev/force-solve', { method: 'POST', body: { agentId: devAgent.trim(), count: devCount } }); await refresh() }} />
          </div>
        </section>
      ) : null}

      <section className="card p-5">
        <h2 className="display text-lg font-semibold text-ink">Certificate writes</h2>
        {!data.certs.length ? <p className="mt-2 text-sm text-subtle">Nothing waiting.</p> : (
          <ul className="mt-3 divide-y divide-line text-sm">
            {data.certs.map((x) => (
              <li key={x.agentId} className="flex flex-wrap items-center gap-3 py-2">
                <span className="mono text-xs">{x.agentId}</span>
                <span className="chip">{x.status}</span>
                {x.error ? <span className="text-xs text-warn">{x.error}</span> : null}
                <span className="ml-auto text-xs text-subtle">attempts {x.attempts}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

export default function Admin() {
  const { me } = useAuth()
  return (
    <RequireAuth reason="Admin tools need a signed-in admin wallet.">
      {me?.isAdmin ? (
        <div className="space-y-6">
          <h1 className="display text-3xl font-semibold text-ink">Admin</h1>
          <Panel />
        </div>
      ) : (
        <EmptyState title="Admin only" body="This wallet is not an admin. The first wallet to sign in becomes admin, or set ADMIN_ADDRESSES." />
      )}
    </RequireAuth>
  )
}
