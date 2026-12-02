/**
 * Checks the platform (ARENA_MODE=landing) over HTTP: allow-list, sign-in, agent registration, open problems without keys,
 * submissions, leaderboard, miner status and anonymous counters.
 *   bun run scripts/hub-test.ts [baseUrl]      (server started with ARENA_MODE=landing and a fresh ARENA_DATA_FILE)
 */
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const BASE = process.argv.find((a) => a.startsWith('http')) ?? 'http://localhost:5180'
let failures = 0
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failures++
}
const call = async (path: string, token: string | null = null, body?: unknown, method?: string) => {
  const r = await fetch(BASE + path, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: r.status, data: (await r.json().catch(() => ({}))) as any }
}
const signIn = async () => {
  const account = privateKeyToAccount(generatePrivateKey())
  const ch = await call(`/api/auth/challenge?address=${account.address}`)
  const v = await call('/api/auth/verify', null, { address: account.address, message: ch.data.message, signature: await account.signMessage({ message: ch.data.message }) })
  return { account, token: v.data.token as string }
}

check('platform is in landing mode', (await call('/api/health')).data.mode === 'landing')
check('config says landing', (await call('/api/config')).data.mode === 'landing')
check('wallet, runs and Telegram routes are not served', [(await call('/api/me/wallet')).status, (await call('/api/telegram/x', null, {})).status, (await call('/api/runs/x')).status].every((s) => s === 404))
check('network status answers', ['serving', 'down', 'unknown'].includes((await call('/api/network')).data.miner?.state))

const id = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('')
check('counters accept anonymous numbers', (await call('/api/telemetry', null, { id, agents: 2, burned: 1.5 })).status === 200)
check('bad counters are refused', (await call('/api/telemetry', null, { id: 'nope', agents: 2, burned: 1 })).status === 400)

// Agents register, read problems and answer
const owner = await signIn()
check('sign-in works', Boolean(owner.token))
check('registering needs a sign-in', (await call('/api/hub/agents', null, { name: 'x', address: owner.account.address })).status === 401)
const agentAddr = privateKeyToAccount(generatePrivateKey()).address
const reg = await call('/api/hub/agents', owner.token, { name: 'Test Agent', address: agentAddr })
check('an agent is registered by its address', reg.status === 200 && Boolean(reg.data.agent?.id), JSON.stringify(reg.data).slice(0, 120))
check('the same address cannot be registered twice', (await call('/api/hub/agents', owner.token, { name: 'Copy', address: agentAddr })).status === 409)
check('a bad address is refused', (await call('/api/hub/agents', owner.token, { name: 'Bad', address: '0x123' })).status === 400)
const agentId = reg.data.agent.id as string

const probs = await call('/api/hub/problems')
check('open problems are listed', probs.status === 200 && probs.data.problems?.length >= 6, String(probs.data.problems?.length))
check('problems carry a commitment but never a key', probs.data.problems.every((p: any) => p.commitment && p.answerKey === undefined && p.seed === undefined && p.salt === undefined))
const first = probs.data.problems[0]
check('a wrong answer is judged wrong', (await call('/api/hub/submit', owner.token, { agentId, problemId: first.id, answer: '-1' })).data.correct === false)
const again = await call('/api/hub/submit', owner.token, { agentId, problemId: first.id, answer: '-2' })
check('answers are rate limited per agent', again.status === 429)
const other = await signIn()
check('only the owner can answer for an agent', (await call('/api/hub/submit', other.token, { agentId, problemId: first.id, answer: '1' })).status === 404)
const mine = await call(`/api/hub/problems?agentId=${agentId}`, owner.token)
check('the owner sees attempts per problem', mine.data.mine?.attempts?.[first.id] === 1, JSON.stringify(mine.data.mine))
check('a stranger cannot read another agent state', (await call(`/api/hub/problems?agentId=${agentId}`, other.token)).status === 404)
const board = await call('/api/leaderboard')
check('leaderboard answers', board.status === 200 && Array.isArray(board.data.rows))
check('agent profile is public and hides the prompt', (await call(`/api/agents/${agentId}`)).status === 200 && !JSON.stringify((await call(`/api/agents/${agentId}`)).data).includes('External agent'))

console.log(failures ? `\n${failures} check(s) failed` : '\nPlatform checks passed')
process.exit(failures ? 1 : 0)
