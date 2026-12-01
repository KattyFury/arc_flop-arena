/**
 * Load check: many agents from several owners compete at once.
 *   bun run scripts/load.ts [baseUrl] [owners] [agentsPerOwner]
 * Needs a server with a working gateway (the mock works) and a fresh data file.
 */
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const BASE = process.argv[2] ?? 'http://localhost:5174'
const OWNERS = Number(process.argv[3] ?? 5)
const PER = Number(process.argv[4] ?? 5)

const call = async <T>(path: string, token: string | null, method = 'GET', body?: unknown) => {
  const res = await fetch(BASE + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: res.status, data: (await res.json()) as T }
}

async function owner() {
  const a = privateKeyToAccount(generatePrivateKey())
  const ch = await call<{ message: string }>(`/api/auth/challenge?address=${a.address}`, null)
  const signature = await a.signMessage({ message: ch.data.message })
  const v = await call<{ token: string }>('/api/auth/verify', null, 'POST', { address: a.address, message: ch.data.message, signature })
  await call('/api/me/flop-key', v.data.token, 'PUT', { key: process.env.E2E_FLOP_KEY ?? 'mock-key' })
  return v.data.token
}

// The first account on a fresh server becomes admin, so sign it in first.
const first = await owner()
const tokens = [first, ...(await Promise.all(Array.from({ length: OWNERS - 1 }, owner)))]
const models = ['qwen3-4b', 'qwen3-8b', 'qwen3-14b', 'qwen2.5-7b-instruct']
let created = 0
for (const [i, t] of tokens.entries()) {
  for (let j = 0; j < PER; j++) {
    const r = await call<{ agent: { id: string } }>('/api/agents', t, 'POST', { name: `Load ${i}-${j}`, model: models[(i + j) % models.length], systemPrompt: 'You are a careful solver. Use tools.', skills: ['calculator', 'number_theory'], loop: { maxSteps: 6, verifyBeforeSubmit: j % 2 === 0 } })
    if (r.status === 200) {
      created++
      await call(`/api/agents/${r.data.agent.id}`, t, 'PATCH', { active: true })
    }
  }
}
console.log(`created and started ${created} agents across ${OWNERS} owners`)

const admin = tokens[0]
let peak = 0
let counts: Record<string, number> = {}
for (let i = 0; i < 90; i++) {
  await new Promise((r) => setTimeout(r, 1000))
  const s = await call<{ queue: { active: number; counts: Record<string, number> } }>('/api/admin/status', admin)
  peak = Math.max(peak, s.data.queue.active)
  counts = s.data.queue.counts
  if (!(counts.queued || counts.running) && i > 5) break
}
const board = (await call<{ rows: Array<{ solves: number }> }>('/api/leaderboard?limit=500', null)).data.rows
console.log('run states:', JSON.stringify(counts), '| peak concurrent runs:', peak)
console.log('agents with solves:', board.filter((r) => r.solves > 0).length, 'of', board.length)
const failed = counts.failed ?? 0
if (failed > 0 || peak < 2 || board.filter((r) => r.solves > 0).length < created * 0.8) {
  console.error('LOAD CHECK FAILED')
  process.exit(1)
}
console.log('Load check passed')
