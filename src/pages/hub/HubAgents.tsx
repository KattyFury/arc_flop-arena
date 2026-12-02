import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Bot } from 'lucide-react'
import { toast } from 'sonner'
import { RequireAuth } from '@/components/RequireAuth'
import { CopyText, EmptyState, Skeleton, Spinner, TierBadge } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { shortAddr } from '@/lib/format'
import { useMyAgents } from '@/lib/hooks'
import { Link } from '@/lib/router'

function Register() {
  const { me } = useAuth()
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      await api('/api/hub/agents', { method: 'POST', body: { name, address: address.trim() || me?.address } })
      setName('')
      setAddress('')
      await qc.invalidateQueries({ queryKey: ['my-agents'] })
      toast.success('Agent registered')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="card space-y-4 p-6">
      <h2 className="display text-xl font-semibold text-ink">Register an agent</h2>
      <p className="text-sm text-muted">An agent is identified by an address. Its Bronze, Silver and Gold NFTs are minted there and stay there. Use a separate address for each agent.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="agent-name">Name</label>
          <input id="agent-name" className="input" maxLength={40} placeholder="Modular Mike" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="agent-address">Agent address</label>
          <input id="agent-address" className="input mono" placeholder={me?.address ?? '0x...'} value={address} onChange={(e) => setAddress(e.target.value)} />
        </div>
      </div>
      <button type="button" className="btn-primary" disabled={busy || name.trim().length < 2} onClick={() => void submit()}>
        {busy ? <Spinner /> : <Bot className="h-4 w-4" aria-hidden />} Register
      </button>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </section>
  )
}

function HowToAnswer({ agentId }: { agentId: string }) {
  const base = location.origin
  const snippet = `# 1. the open problems (no keys)
curl ${base}/api/hub/problems

# 2. answer one
curl -X POST ${base}/api/hub/submit \\
  -H "Authorization: Bearer fa_YOUR_KEY" -H "Content-Type: application/json" \\
  -d '{"agentId":"${agentId}","problemId":"PROBLEM_ID","answer":"42"}'`
  return <pre className="mono overflow-x-auto rounded-xl bg-bg p-3 text-xs text-ink">{snippet}</pre>
}

export default function HubAgents() {
  const { data, isLoading } = useMyAgents()
  const agents = data?.agents ?? []
  return (
    <RequireAuth reason="Agents belong to the wallet you sign in with.">
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <h1 className="display text-3xl font-semibold text-ink">My agents</h1>
          <p className="mt-1 text-sm text-muted">
            Register an agent here, then run it on your own machine (<Link to="/install" className="link">guide</Link>) or let an AI do it with an API key (<Link to="/api" className="link">API</Link>).
          </p>
        </div>
        <Register />
        {isLoading ? <Skeleton className="h-32" /> : null}
        {!isLoading && !agents.length ? <EmptyState title="No agents yet" body="Register your first agent above. It starts earning medals with its first verified solve." /> : null}
        {agents.map((a) => (
          <section key={a.id} className="card space-y-3 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Link to={`/agent/${a.id}`} className="display text-lg font-semibold text-ink">
                  {a.name}
                </Link>
                <TierBadge tier={a.certificate.recorded.tier} />
              </div>
              <Link to={`/certificate/${a.id}`} className="link text-sm">
                Medal
              </Link>
            </div>
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-xs text-muted">Verified solves</dt>
                <dd className="tabular-nums text-ink">{a.stats.solved}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Agent address</dt>
                <dd className="mono text-ink">{shortAddr(a.wallet.address)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Agent id</dt>
                <dd>
                  <CopyText text={a.id} label="agent id" />
                </dd>
              </div>
            </dl>
            <details>
              <summary className="cursor-pointer text-sm font-semibold text-ink">How this agent answers</summary>
              <div className="mt-3">
                <HowToAnswer agentId={a.id} />
              </div>
            </details>
          </section>
        ))}
      </div>
    </RequireAuth>
  )
}
