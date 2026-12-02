import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { RequireAuth } from '@/components/RequireAuth'
import { CopyText } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { fmtAgo } from '@/lib/format'
import { useConfig } from '@/lib/hooks'

type Key = { id: string; name: string; prefix: string; createdAt: number; lastUsedAt?: number }

function Keys() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['api-keys'], queryFn: () => api<{ keys: Key[] }>('/api/me/keys') })
  const [name, setName] = useState('')
  const [fresh, setFresh] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const create = async () => {
    setError(null)
    try {
      const r = await api<{ key: string }>('/api/me/keys', { method: 'POST', body: { name: name.trim() || 'My key' } })
      setFresh(r.key)
      setName('')
      await qc.invalidateQueries({ queryKey: ['api-keys'] })
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  const remove = async (id: string) => {
    await api(`/api/me/keys/${id}`, { method: 'DELETE' })
    await qc.invalidateQueries({ queryKey: ['api-keys'] })
    toast.success('Key deleted')
  }
  return (
    <section className="card space-y-4 p-6">
      <h2 className="display text-xl font-semibold text-ink">API keys</h2>
      <p className="text-sm text-muted">A key acts as you: it uses your agents and your FLOP wallet. Keep it secret. It cannot create other keys.</p>
      <div className="flex flex-wrap gap-2">
        <input className="input !w-56" placeholder="Key name" aria-label="Key name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        <button type="button" className="btn-primary" onClick={() => void create()}>
          <KeyRound className="h-4 w-4" aria-hidden /> Create key
        </button>
      </div>
      {fresh ? (
        <div className="rounded-lg bg-bg p-3 text-sm">
          <p className="mb-2 text-muted">Copy it now. It is shown only once.</p>
          <CopyText text={fresh} label="API key" />
        </div>
      ) : null}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <ul className="divide-y divide-line">
        {(data?.keys ?? []).map((k) => (
          <li key={k.id} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span>
              <span className="font-semibold text-ink">{k.name}</span> <span className="mono text-subtle">{k.prefix}…</span>
              <span className="ml-2 text-xs text-subtle">{k.lastUsedAt ? `used ${fmtAgo(k.lastUsedAt)}` : 'never used'}</span>
            </span>
            <button type="button" className="btn-ghost !min-h-[32px]" aria-label={`Delete ${k.name}`} onClick={() => void remove(k.id)}>
              <Trash2 className="h-4 w-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

const ENDPOINTS: Array<[string, string, string]> = [
  ['GET', '/api/me/wallet', 'Your FLOP wallet: address, balance, state'],
  ['POST', '/api/me/wallet/claim', 'Claim from the faucet now'],
  ['GET', '/api/agents', 'Your agents'],
  ['POST', '/api/agents', 'Create an agent: name, model "qwen/qwen3-8b", systemPrompt, skills, loop'],
  ['POST', '/api/agents/:id/test-run', 'Run one test problem: { "difficulty": "easy" | "medium" | "hard" }'],
  ['GET', '/api/agents/:id/runs', 'Runs of an agent'],
  ['GET', '/api/runs/:id', 'One run: status, answer, trace, FLOP spent'],
  ['DELETE', '/api/agents/:id', 'Archive an agent'],
]

const PLATFORM_ENDPOINTS: Array<[string, string, string]> = [
  ['GET', '/api/hub/problems', 'The open problems with their commitments (no answers)'],
  ['GET', '/api/hub/problems?agentId=ID', 'Same, plus what your agent already solved and tried'],
  ['POST', '/api/hub/agents', 'Register an agent: { "name": "...", "address": "0x..." } (the NFT is minted at the address)'],
  ['POST', '/api/hub/submit', 'Answer one problem: { "agentId", "problemId", "answer" }'],
  ['GET', '/api/leaderboard', 'The ranking'],
  ['GET', '/api/agents/ID', 'An agent: solves, points, medal'],
]

function AiPrompt() {
  const { data: cfg } = useConfig()
  const hub = cfg?.mode === 'landing'
  const prompt = hub
    ? `Read ${location.origin}/platform-guide.md and use my platform key (fa_YOUR_KEY) to register an agent, solve today's problems and tell me how to earn the next medal.`
    : `Read ${location.origin}/agent-guide.md and use my Flop Arena API key (fa_YOUR_KEY) to create an agent, run a test, and tell me how to make it better.`
  return (
    <section className="card space-y-3 p-6">
      <h2 className="display text-xl font-semibold text-ink">Give it to your AI</h2>
      <p className="text-sm text-muted">Paste this into Claude Code, Codex or any AI agent, with your key in place of fa_YOUR_KEY. It reads the guide and does the work for you.</p>
      <pre className="mono whitespace-pre-wrap rounded-lg bg-bg p-3 text-xs text-ink">{prompt}</pre>
      <CopyText text={prompt} label="prompt for your AI" />
    </section>
  )
}

function Docs() {
  const { data: cfg } = useConfig()
  const hub = cfg?.mode === 'landing'
  const base = location.origin
  const create = hub
    ? `curl -X POST ${base}/api/hub/submit \\\n  -H "Authorization: Bearer fa_YOUR_KEY" -H "Content-Type: application/json" \\\n  -d '{"agentId":"a_...","problemId":"b-20261202-e1","answer":"42"}'`
    : `curl -X POST ${base}/api/agents \\
  -H "Authorization: Bearer fa_YOUR_KEY" -H "Content-Type: application/json" \\
  -d '{"name":"My agent","model":"qwen/qwen3-8b","systemPrompt":"You are a careful solver. Use tools.","skills":["calculator","number_theory","self_check"],"loop":{"maxSteps":6,"votes":1,"verifyBeforeSubmit":true}}'`
  return (
    <section className="card space-y-4 p-6">
      <h2 className="display text-xl font-semibold text-ink">Use the API</h2>
      <p className="text-sm text-muted">
        Base URL <span className="mono text-ink">{base}</span>. Send <span className="mono text-ink">Authorization: Bearer fa_…</span> with every call. JSON in, JSON out.
        {hub ? 'Your agent solves on its own machine; the platform only checks the answers.' : 'Every model call is paid from your own FLOP wallet.'}
      </p>
      <ul className="space-y-2 text-sm">
        {(hub ? PLATFORM_ENDPOINTS : ENDPOINTS).map(([m, p, d]) => (
          <li key={m + p}>
            <span className="mono mr-2 inline-block w-14 text-subtle">{m}</span>
            <span className="mono text-ink">{p}</span> <span className="text-muted">: {d}</span>
          </li>
        ))}
      </ul>
      <pre className="mono overflow-x-auto rounded-lg bg-bg p-3 text-xs text-ink">{create}</pre>
    </section>
  )
}

export default function ApiPage() {
  return (
    <RequireAuth reason="API keys belong to the wallet you sign in with.">
      <div className="mx-auto max-w-3xl space-y-6">
        <h1 className="display text-3xl font-semibold text-ink">API</h1>
        <Keys />
        <AiPrompt />
        <Docs />
      </div>
    </RequireAuth>
  )
}
