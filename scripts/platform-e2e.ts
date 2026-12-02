/**
 * An agent on a player's install works on the platform's problems: it connects with its key, registers, fetches the
 * open problems, solves them (mock miner, no FLOP spent) and the platform counts the verified solves.
 *   hub:  ARENA_MODE=landing PORT=5180 ARENA_DATA_FILE=<new> bun server/main.ts
 *   app:  PORT=5174 ARENA_HUB_URL=http://127.0.0.1:5180 FLOP_MOCK_URL=http://127.0.0.1:9999/v1 FLOP_PACE_BURST=1000 ARENA_TELEMETRY=off ARENA_DATA_FILE=<new> bun server/main.ts
 *   bun run scripts/platform-e2e.ts [hubUrl] [appUrl]
 */
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const HUB = process.argv[2] ?? 'http://127.0.0.1:5180'
const APP = process.argv[3] ?? 'http://127.0.0.1:5174'
let failures = 0
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failures++
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const call = async (base: string, path: string, token: string | null, body?: unknown, method?: string) => {
  const r = await fetch(base + path, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: r.status, data: (await r.json().catch(() => ({}))) as any }
}
const signIn = async (base: string) => {
  const account = privateKeyToAccount(generatePrivateKey())
  const ch = await call(base, `/api/auth/challenge?address=${account.address}`, null)
  const v = await call(base, '/api/auth/verify', null, { address: account.address, message: ch.data.message, signature: await account.signMessage({ message: ch.data.message }) })
  return { token: v.data.token as string, address: account.address }
}

// 1. The player has an account and a key on the platform
const onHub = await signIn(HUB)
const key = (await call(HUB, '/api/me/keys', onHub.token, { name: 'my install' })).data.key as string
check('the platform gives the player a key', key?.startsWith('fa_'))

// 2. The player's own install connects with it
const onApp = await signIn(APP)
check('a wrong key is refused', (await call(APP, '/api/me/platform', onApp.token, { key: 'fa_' + '0'.repeat(48) }, 'PUT')).status === 400)
const conn = await call(APP, '/api/me/platform', onApp.token, { key }, 'PUT')
check('the install connects to the platform', conn.status === 200 && conn.data.address?.toLowerCase() === onHub.address.toLowerCase(), JSON.stringify(conn.data))
check('the key cannot be read back', !JSON.stringify((await call(APP, '/api/me/platform', onApp.token)).data).includes(key))

// 3. A new agent is registered on the platform by itself
await call(APP, '/api/me/wallet/claim', onApp.token, {})
const made = await call(APP, '/api/agents', onApp.token, { name: 'Remote Rita', model: 'qwen/qwen3-8b', systemPrompt: 'You are a careful solver. Use tools.', skills: ['calculator', 'number_theory', 'self_check'], loop: { maxSteps: 6, votes: 1, verifyBeforeSubmit: false } })
const localId = made.data.agent.id as string
let hubAgentId: string | null = null
for (let i = 0; i < 40 && !hubAgentId; i++) {
  await sleep(3000)
  hubAgentId = (await call(APP, '/api/agents', onApp.token)).data.agents.find((a: any) => a.id === localId)?.hubAgentId ?? null
}
check('the agent is registered on the platform', Boolean(hubAgentId), String(hubAgentId))
const onPlatform = (await call(HUB, `/api/agents/${hubAgentId}`, null)).data.agent
check('the platform lists it under the same name and address', onPlatform?.name === 'Remote Rita' && Boolean(onPlatform.wallet.address), JSON.stringify(onPlatform?.wallet))

// 4. The platform's problems arrive on the install, without keys
let remote = 0
for (let i = 0; i < 30 && remote < 6; i++) {
  const arena = (await call(APP, '/api/arena', onApp.token)).data
  remote = arena.problems?.length ?? 0
  if (remote < 6) await sleep(3000)
}
const hubProblems = (await call(HUB, '/api/hub/problems', null)).data.problems
check('the install shows the platform problems', remote === hubProblems.length && remote >= 6, `${remote} vs ${hubProblems.length}`)

// 5. The agent works and the platform counts its solves
await call(APP, `/api/agents/${localId}`, onApp.token, { active: true }, 'PATCH')
let solves = 0
for (let i = 0; i < 80 && solves < 3; i++) {
  await sleep(3000)
  solves = (await call(HUB, `/api/agents/${hubAgentId}`, null)).data.agent?.stats?.solved ?? 0
}
if (solves < 3) {
  const rs = (await call(APP, `/api/agents/${localId}/runs`, onApp.token)).data.runs as Array<Record<string, unknown>>
  console.log('runs:', JSON.stringify(rs.map((r) => [r.kind, r.status, r.outcome, r.error, r.problemId])))
}
check('the platform counted verified solves from the agent', solves >= 3, String(solves))
const board = (await call(HUB, '/api/leaderboard', null)).data.rows as Array<{ name: string; solves: number }>
check('the agent is on the platform leaderboard', board.some((r) => r.name === 'Remote Rita' && r.solves >= 3), JSON.stringify(board.slice(0, 3)))
const mine = (await call(HUB, `/api/hub/problems?agentId=${hubAgentId}`, key)).data.mine
check('the platform remembers what the agent solved', mine?.solved?.length >= 3, JSON.stringify(mine?.solved?.length))
const runs = (await call(APP, `/api/agents/${localId}/runs`, onApp.token)).data.runs as Array<{ status: string; correct: boolean | null }>
check('the install shows the runs as correct', runs.some((r) => r.status === 'done' && r.correct === true))

console.log(failures ? `\n${failures} check(s) failed` : '\nPlatform end-to-end checks passed')
process.exit(failures ? 1 : 0)
