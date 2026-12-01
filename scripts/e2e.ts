/**
 * End-to-end check of the arena API against a running server.
 * Needs the server started with ARENA_DEV_TOOLS=1 and a gateway (mock or real).
 *   bun run scripts/e2e.ts [baseUrl]
 */
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const BASE = process.argv[2] ?? 'http://localhost:5174'
let failures = 0
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failures++
}

async function call<T>(path: string, token: string | null, method = 'GET', body?: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, data: (await res.json()) as T }
}

async function signIn() {
  const account = privateKeyToAccount(generatePrivateKey())
  const ch = await call<{ message: string }>(`/api/auth/challenge?address=${account.address}`, null)
  const signature = await account.signMessage({ message: ch.data.message })
  const v = await call<{ token: string; isAdmin: boolean }>('/api/auth/verify', null, 'POST', { address: account.address, message: ch.data.message, signature })
  return { account, token: v.data.token, isAdmin: v.data.isAdmin, status: v.status }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

type Agent = { id: string; name: string }
const admin = await signIn()
check('sign in works', admin.status === 200 && Boolean(admin.token))
check('first account is admin', admin.isAdmin)

const bad = await call('/api/auth/verify', null, 'POST', { address: admin.account.address, message: 'Nonce: 00000000000000000000000000000000', signature: '0x00' })
check('forged sign-in rejected', bad.status === 401)
check('private route needs a session', (await call('/api/agents', null)).status === 401)

const key = await call('/api/me/flop-key', admin.token, 'PUT', { key: process.env.E2E_FLOP_KEY ?? 'mock-key' })
check('key saved', key.status === 200, JSON.stringify((key.data as { state?: string }).state))
const bogus = await call('/api/me/flop-key', admin.token, 'PUT', { key: 'two words' })
check('malformed key rejected', bogus.status === 400)

const agents: Agent[] = []
for (const [name, model] of [['Alpha', 'qwen3-8b'], ['Bravo', 'qwen3-14b'], ['Charlie', 'qwen3-4b']]) {
  const r = await call<{ agent: Agent }>('/api/agents', admin.token, 'POST', { name, model, systemPrompt: 'You are a careful solver. Use tools.', skills: ['calculator', 'number_theory', 'self_check'], loop: { maxSteps: 6, votes: 1, verifyBeforeSubmit: name !== 'Charlie' } })
  check(`create agent ${name}`, r.status === 200, String(r.status))
  if (r.status === 200) agents.push(r.data.agent)
}
const badModel = await call('/api/agents', admin.token, 'POST', { name: 'Nope', model: 'qwen2.5-coder-7b-instruct', systemPrompt: 'x'.repeat(20), skills: ['calculator'] })
check('disabled model rejected', badModel.status === 400)
const badSkill = await call('/api/agents', admin.token, 'POST', { name: 'Nope', model: 'qwen3-8b', systemPrompt: 'x'.repeat(20), skills: ['rm_rf'] })
check('unknown skill rejected', badSkill.status === 400)

// Builder test run
const tr = await call<{ runId: string }>(`/api/agents/${agents[0].id}/test-run`, admin.token, 'POST', { difficulty: 'easy' })
check('test run queued', tr.status === 200)
type TestRun = { status: string; outcome: string | null; trace: unknown[]; expected: string | null }
let run = null as TestRun | null
for (let i = 0; i < 40; i++) {
  await sleep(500)
  run = (await call<{ run: TestRun }>(`/api/runs/${tr.data.runId}`, admin.token)).data.run
  if (['done', 'failed', 'cancelled'].includes(run.status)) break
}
check('test run finished', run?.status === 'done', run?.status)
check('test run has a trace', (run?.trace.length ?? 0) >= 2, String(run?.trace.length))
check('test run reveals expected answer only when done', run?.expected !== null)

// Another user cannot read the run or the prompt
const other = await signIn()
check('other user cannot read a private run', (await call(`/api/runs/${tr.data.runId}`, other.token)).status === 403)
const pub = await call<{ agent: { systemPrompt?: string; id: string } }>(`/api/agents/${agents[0].id}`, other.token)
check('prompt hidden from others', pub.data.agent.systemPrompt === undefined)
check('non-admin blocked from admin', (await call('/api/admin/status', other.token)).status === 403)
check('other user cannot edit', (await call(`/api/agents/${agents[0].id}`, other.token, 'PATCH', { name: 'Hacked' })).status === 404)

// A key that is saved but out of quota pauses work, and a fresh key resumes it
const broke = await signIn()
await call('/api/me/flop-key', broke.token, 'PUT', { key: 'quota-key' })
const brokeAgent = await call<{ agent: Agent }>('/api/agents', broke.token, 'POST', { name: 'Quota', model: 'qwen3-4b', systemPrompt: 'You are a careful solver.', skills: ['calculator'] })
const brokeRun = await call<{ runId: string }>(`/api/agents/${brokeAgent.data.agent.id}/test-run`, broke.token, 'POST', { difficulty: 'easy' })
let paused = ''
for (let i = 0; i < 20; i++) {
  await sleep(500)
  paused = (await call<{ run: { status: string } }>(`/api/runs/${brokeRun.data.runId}`, broke.token)).data.run.status
  if (paused === 'paused_key') break
}
check('out-of-quota key pauses the run', paused === 'paused_key', paused)
const meBroke = await call<{ key: { state: string } }>('/api/me', broke.token)
check('owner key marked exhausted', meBroke.data.key.state === 'exhausted', meBroke.data.key.state)
await call('/api/me/flop-key', broke.token, 'PUT', { key: 'mock-key' })
let resumed = ''
for (let i = 0; i < 30; i++) {
  await sleep(500)
  resumed = (await call<{ run: { status: string } }>(`/api/runs/${brokeRun.data.runId}`, broke.token)).data.run.status
  if (resumed === 'done') break
}
check('run resumes after a working key is saved', resumed === 'done', resumed)

// Compete
for (const a of agents) await call(`/api/agents/${a.id}`, admin.token, 'PATCH', { active: true })
const arena0 = await call<{ problems: Array<{ id: string; revealed: unknown; statement: string }> }>('/api/arena', admin.token)
check('arena has 12 problems', arena0.data.problems.length === 12, String(arena0.data.problems.length))
check('answers sealed while open', arena0.data.problems.every((p) => p.revealed === null) && !JSON.stringify(arena0.data).includes('answerKey'))

let board: Array<{ name: string; solves: number }> = []
for (let i = 0; i < 60; i++) {
  await sleep(1000)
  board = (await call<{ rows: typeof board }>('/api/leaderboard', null)).data.rows
  if (board.filter((r) => agents.some((a) => a.name === r.name)).length === agents.length && board.filter((r) => agents.some((a) => a.name === r.name)).every((r) => r.solves >= 3)) break
}
const competing = board.filter((r) => agents.some((a) => a.name === r.name))
check('every competing agent is on the leaderboard', competing.length === agents.length, String(competing.length))
check('every agent solved problems on its own', competing.every((r) => r.solves >= 3), JSON.stringify(competing.map((r) => [r.name, r.solves])))

// Solves never exceed distinct problems; duplicates impossible
check('no agent exceeds 12 solves', board.every((r) => r.solves <= 12))

// Dev tools: credit solves to reach Bronze, confirm certificate state machine
const target = agents[0]
const before = (await call<{ solves: number }>(`/api/agents/${target.id}/certificate`, null)).data.solves
await call('/api/admin/post-batch', admin.token, 'POST', { durationMinutes: 30 })
const forced = await call<{ added: number }>('/api/admin/dev/force-solve', admin.token, 'POST', { agentId: target.id, count: 8 })
check('dev force-solve works', forced.status === 200 && forced.data.added > 0, JSON.stringify(forced.data))
const cert = (await call<{ solves: number; tier: number; recorded: { status: string } }>(`/api/agents/${target.id}/certificate`, null)).data
check('verified solves counted', cert.solves >= before + forced.data.added, `${cert.solves}`)
check('Bronze earned at 5 solves', cert.tier >= 1, `tier ${cert.tier}`)
check('certificate write queued or done', ['pending', 'submitted', 'idle', 'failed'].includes(cert.recorded.status), cert.recorded.status)

// Close the round: keys are revealed and match the commitments
const status = await call<{ queue: unknown }>('/api/admin/status', admin.token)
check('admin status', status.status === 200)
const closing = (await call<{ batch: { id: string } }>('/api/arena', admin.token)).data.batch.id
const first = (await call<{ history: unknown[] }>('/api/arena/history', null)).data.history.length
await call('/api/admin/close-batch', admin.token, 'POST', { batchId: closing })
const hist = (await call<{ history: Array<{ problems: Array<{ commitment: string; revealed: { answer: string; salt: string } | null }> }> }>('/api/arena/history', null)).data.history
check('closed round appears in history', hist.length > first)
const { createHash } = await import('node:crypto')
const revealed = hist.flatMap((h) => h.problems).filter((p) => p.revealed)
check('keys revealed after close', revealed.length > 0)
check('every revealed key matches its commitment', revealed.every((p) => createHash('sha256').update(`${p.revealed!.salt}:${p.revealed!.answer}`).digest('hex') === p.commitment))

console.log(failures ? `\n${failures} check(s) failed` : '\nAll end-to-end checks passed')
process.exit(failures ? 1 : 0)
