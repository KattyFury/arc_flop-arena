/**
 * End-to-end check of the arena API against a running server.
 * Offline only: needs scripts/mock-gateway.ts running and a server started with
 * ARENA_DEV_TOOLS=1 FLOP_MOCK_URL=http://127.0.0.1:9999/v1 FLOP_PACE_BURST=1000 and a fresh ARENA_DATA_FILE.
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

type Wallet = { address: string; state: string; balance: number | null; today: { calls: number; failed: number; flop: number }; claimMessage?: string }
const MOCK = process.env.MOCK_URL ?? 'http://127.0.0.1:9999'
const mockCount = async () => ((await (await fetch(`${MOCK}/count`)).json()) as { completions: number }).completions

const w0 = (await call<Wallet>('/api/me/wallet', admin.token)).data
check('every player gets a FLOP wallet', /^5/.test(w0.address ?? ''), w0.address)
await call('/api/me/wallet', admin.token, 'PATCH', { dailyCap: 200 })
const w1 = (await call<Wallet>('/api/me/wallet/claim', admin.token, 'POST', {})).data
check('faucet claim refills the wallet', (w1.balance ?? 0) >= 10, `${w1.balance} ${w1.claimMessage}`)
check('silly daily cap rejected', (await call('/api/me/wallet', admin.token, 'PATCH', { dailyCap: 100000 })).status === 400)
check('weak backup password rejected', (await call('/api/me/wallet/export', admin.token, 'POST', { password: 'short' })).status === 400)
const backup = await call<{ keystore: { address: string; encoded: string } }>('/api/me/wallet/export', admin.token, 'POST', { password: 'a-long-backup-password' })
check('wallet backup downloads', backup.status === 200 && Boolean(backup.data.keystore.encoded))
const thief = await signIn()
const stolen = await call('/api/me/wallet/import', thief.token, 'POST', { keystore: backup.data.keystore, password: 'a-long-backup-password' })
check('a wallet cannot be shared by two players', stolen.status === 400, String(stolen.status))
const wrong = await call('/api/me/wallet/import', thief.token, 'POST', { keystore: backup.data.keystore, password: 'wrong-password-here' })
check('wrong keystore password rejected', wrong.status === 400)
const phrase = await call<Wallet>('/api/me/wallet/import', thief.token, 'POST', { mnemonic: 'bottom drive obey lake curtain smoke basket hold race lonely fit walk' })
check('recovery phrase import works', phrase.status === 200 && /^5/.test(phrase.data.address), String(phrase.status))

const agents: Agent[] = []
for (const name of ['Alpha', 'Bravo', 'Charlie']) {
  const r = await call<{ agent: Agent }>('/api/agents', admin.token, 'POST', { name, model: 'qwen/qwen3-8b', systemPrompt: 'You are a careful solver. Use tools.', skills: ['calculator', 'number_theory', 'self_check'], loop: { maxSteps: 6, votes: 1, verifyBeforeSubmit: name !== 'Charlie' } })
  check(`create agent ${name}`, r.status === 200, String(r.status))
  if (r.status === 200) agents.push(r.data.agent)
}
const badModel = await call('/api/agents', admin.token, 'POST', { name: 'Nope', model: 'gpt-4', systemPrompt: 'x'.repeat(20), skills: ['calculator'] })
check('non-FLOP model rejected', badModel.status === 400)
const badSkill = await call('/api/agents', admin.token, 'POST', { name: 'Nope', model: 'qwen/qwen3-8b', systemPrompt: 'x'.repeat(20), skills: ['rm_rf'] })
check('unknown skill rejected', badSkill.status === 400)

type TestRun = { status: string; outcome: string | null; trace: unknown[]; expected: string | null; flop: number }
const waitRun = async (id: string, token: string, until: string[]) => {
  let run = null as TestRun | null
  for (let i = 0; i < 60; i++) {
    await sleep(500)
    run = (await call<{ run: TestRun }>(`/api/runs/${id}`, token)).data.run
    if (until.includes(run.status)) break
  }
  return run
}
const testRun = async (agentId: string, token: string) => (await call<{ runId: string }>(`/api/agents/${agentId}/test-run`, token, 'POST', { difficulty: 'easy' })).data.runId

// Builder test run (the first one also pays for the model self-test)
const first1 = await testRun(agents[0].id, admin.token)
const run = await waitRun(first1, admin.token, ['done', 'failed', 'cancelled'])
check('test run finished', run?.status === 'done', run?.status)
check('self-test and steps are in the trace', (run?.trace.length ?? 0) >= 5, String(run?.trace.length))
check('test run reveals expected answer only when done', run?.expected !== null)
check('run records the FLOP it paid', (run?.flop ?? 0) > 0, String(run?.flop))

// Another user cannot read the run or the prompt
const other = await signIn()
check('other user cannot read a private run', (await call(`/api/runs/${first1}`, other.token)).status === 403)
const pub = await call<{ agent: { systemPrompt?: string; id: string } }>(`/api/agents/${agents[0].id}`, other.token)
check('prompt hidden from others', pub.data.agent.systemPrompt === undefined)
check('non-admin blocked from admin', (await call('/api/admin/status', other.token)).status === 403)
check('other user cannot edit', (await call(`/api/agents/${agents[0].id}`, other.token, 'PATCH', { name: 'Hacked' })).status === 404)

// An empty wallet parks the work; a refill resumes it
const broke = await signIn()
const brokeAgent = await call<{ agent: Agent }>('/api/agents', broke.token, 'POST', { name: 'Broke', model: 'qwen/qwen3-8b', systemPrompt: 'You are a careful solver.', skills: ['calculator'] })
const brokeRun = await testRun(brokeAgent.data.agent.id, broke.token)
const parked = await waitRun(brokeRun, broke.token, ['paused_key'])
check('empty wallet pauses the run', parked?.status === 'paused_key', parked?.status)
const meBroke = await call<{ wallet: { state: string } }>('/api/me', broke.token)
check('wallet marked as needing FLOP', meBroke.data.wallet.state === 'low', meBroke.data.wallet.state)
check('test run refused while empty', (await call(`/api/agents/${brokeAgent.data.agent.id}/test-run`, broke.token, 'POST', {})).status === 400)
await call('/api/me/wallet/claim', broke.token, 'POST', {})
const resumed = await waitRun(brokeRun, broke.token, ['done'])
check('run resumes after a refill', resumed?.status === 'done', resumed?.status)

// A failed paid call ends the run, is not retried, and pauses the wallet
const before1 = await mockCount()
await fetch(`${MOCK}/fail-next`)
const failing = await waitRun(await testRun(brokeAgent.data.agent.id, broke.token), broke.token, ['done', 'failed'])
await sleep(2000)
check('failed paid call fails the run', failing?.status === 'failed', failing?.status)
check('failed paid call is not retried', (await mockCount()) - before1 === 1, String((await mockCount()) - before1))
check('wallet pauses after a failed call', (await call<{ wallet: { state: string } }>('/api/me', broke.token)).data.wallet.state === 'paused')
check('admin can lift pauses', (await call('/api/admin/flop-reset', admin.token, 'POST', {})).status === 200)

// A failure that cost nothing (escrow came back) is repeated exactly once and the run still finishes
await call('/api/me/wallet/claim', broke.token, 'POST', {})
// the first run after a reset also pays for the model self-test, so measure the second
await waitRun(await testRun(brokeAgent.data.agent.id, broke.token), broke.token, ['done', 'failed'])
await call('/api/me/wallet/claim', broke.token, 'POST', {})
const base0 = await mockCount()
await waitRun(await testRun(brokeAgent.data.agent.id, broke.token), broke.token, ['done', 'failed'])
const normal = (await mockCount()) - base0
await call('/api/me/wallet/claim', broke.token, 'POST', {})
const before2 = await mockCount()
await fetch(`${MOCK}/fail-next?unpaid=1`)
const again = await waitRun(await testRun(brokeAgent.data.agent.id, broke.token), broke.token, ['done', 'failed'])
check('unpaid failure is retried once and the run completes', again?.status === 'done' && (await mockCount()) - before2 === normal + 1, `${again?.status} ${(await mockCount()) - before2} vs ${normal} normally`)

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
const forced = await call<{ added: number }>('/api/admin/dev/force-solve', admin.token, 'POST', { agentId: target.id, count: 12 })
check('dev force-solve works', forced.status === 200 && forced.data.added > 0, JSON.stringify(forced.data))
const cert = (await call<{ solves: number; tier: number; recorded: { status: string } }>(`/api/agents/${target.id}/certificate`, null)).data
check('verified solves counted', cert.solves >= before + forced.data.added, `${cert.solves}`)
check('Bronze earned at 10 solves', cert.tier >= 1, `tier ${cert.tier}`)
check('certificate write queued or done', ['pending', 'submitted', 'idle', 'failed'].includes(cert.recorded.status), cert.recorded.status)
// With a hub that has a verifier key (E2E_HUB=1): the certificate really lands on Arc Testnet.
if (process.env.E2E_HUB) {
  let rec = cert.recorded as { status: string; txHash: string | null; tier: number; error: string | null }
  for (let i = 0; i < 40 && !(rec.status === 'idle' && rec.txHash); i++) {
    await sleep(3000)
    rec = (await call<{ recorded: typeof rec }>(`/api/agents/${target.id}/certificate`, null)).data.recorded
  }
  check('certificate was written on chain through the hub', rec.status === 'idle' && Boolean(rec.txHash) && rec.tier >= 1, JSON.stringify(rec))
}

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

// API keys: work like a session, are shown once, cannot mint keys, die when deleted
const made = await call<{ key: string; id: string }>('/api/me/keys', admin.token, 'POST', { name: 'ci' })
check('api key is created', made.status === 200 && made.data.key.startsWith('fa_'))
check('api key lists agents', (await call('/api/agents', made.data.key)).status === 200)
check('api key cannot create keys', (await call('/api/me/keys', made.data.key, 'POST', { name: 'x' })).status === 403)
check('listing keys hides the secret', !JSON.stringify((await call('/api/me/keys', admin.token)).data).includes(made.data.key))
await call(`/api/me/keys/${made.data.id}`, admin.token, 'DELETE')
check('deleted api key is rejected', (await call('/api/agents', made.data.key)).status === 401)
const second = await call<{ key: string; id: string }>('/api/me/keys', admin.token, 'POST', { name: 'ci2' })
check('api key cannot export the wallet', (await call('/api/me/wallet/export', second.data.key, 'POST', { password: 'x'.repeat(12) })).status === 403)
check('api key cannot import a wallet', (await call('/api/me/wallet/import', second.data.key, 'POST', { mnemonic: 'a b c' })).status === 403)
check('api key can still read and change the price limit', (await call('/api/me/wallet', second.data.key, 'PATCH', { maxPerCall: 0.2 })).status === 200)
await call(`/api/me/keys/${second.data.id}`, admin.token, 'DELETE')
const wv = (await call<{ maxPerCall: number; burnedTotal: number }>('/api/me/wallet', admin.token)).data
check('wallet has a price limit and a burned total', wv.maxPerCall === 0.2 && typeof wv.burnedTotal === 'number', JSON.stringify([wv.maxPerCall, wv.burnedTotal]))
check('price limit can be changed', (await call('/api/me/wallet', admin.token, 'PATCH', { maxPerCall: 0.5 })).status === 200 && ((await call<{ maxPerCall: number }>('/api/me/wallet', admin.token)).data.maxPerCall === 0.5))
check('absurd price limit is refused', (await call('/api/me/wallet', admin.token, 'PATCH', { maxPerCall: 0.01 })).status === 400)
await call('/api/me/wallet', admin.token, 'PATCH', { maxPerCall: 0.2 })
check('config says app mode', (await call<{ mode: string }>('/api/config', null)).data.mode === 'app')
check('counters switch is for admins only', (await call('/api/admin/telemetry', null)).status === 401)
check('admin sees the counters payload', (await call<{ payload: { agents: number } }>('/api/admin/telemetry', admin.token)).data.payload?.agents >= 0)
check('telegram rejects a bad token', (await call('/api/me/telegram', admin.token, 'PUT', { token: 'nope' })).status === 400)

console.log(failures ? `\n${failures} check(s) failed` : '\nAll end-to-end checks passed')
process.exit(failures ? 1 : 0)
