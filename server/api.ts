/** HTTP API. Mounted by the Vite plugin under /api. All handlers return JSON. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { getAspect } from './aspects/math'
import { DEFAULT_LOOP, clampInt, parseLoop, startTestRun } from './actions'
import { NETWORK } from './network'
import { refreshSettled, settledCached } from './settlement'
import { setTelemetry, telemetryEnabled, telemetryPayload } from './telemetry'
import { connectPlatform, disconnectPlatform, hubUrl } from './platform-client'
import { handleTelegramUpdate } from './tg-bot'
import { connectTelegram, disconnectTelegram, sendTelegram } from './notify'
import { createApiKey, createChallenge, isApiKeyRequest, isAdmin, requireAdmin, requireUser, sessionAddress, verifyChallenge } from './auth'
import { evidenceFor, onSolve, processPending } from './certificates'
import { certificateAddress, circleConfigured, createEoaWallet, ensureVerifierWallet, signerMode, usdcBalanceOf } from './wallets'
import { env } from './env'
import { HttpError, randomHex, readJson, send } from './util'
import {
  FlopError, LIMITS, MAX_DAILY_CAP, MAX_MAX_PER_CALL, MIN_DAILY_CAP, MIN_MAX_PER_CALL, maxPerCallOf, MODEL, callCost, claimRefill, clearPauses, ensureWallet, exportWallet, importWallet,
  isModelSelectable, listModels, miner, minerHealth, paceWaitSeconds, refreshBalance, selftestView, spentToday, walletState,
} from './flop'
import { postBatch, revealClosed } from './problems'
import { cancelAgentRuns, hooks, queueStats, resumeOwner } from './queue'
import { MAX_ATTEMPTS_PER_PROBLEM } from './runner'
import { publicSkills, SKILL_MAP } from './skills'
import { db, now, readTrace, save, type AgentRec } from './store'
import { agentPublic, arenaView, certSummary, history, leaderboard, siteStats } from './views'

type Ctx = { req: IncomingMessage; url: URL; params: Record<string, string>; body: Record<string, unknown> }
type Handler = (c: Ctx) => unknown | Promise<unknown>

export { DEFAULT_LOOP }
export const PROMPT_TEMPLATES = [
  { id: 'careful', label: 'Careful solver', prompt: 'You are a meticulous competition mathematician. Work step by step, check every result with a tool, and never guess.' },
  { id: 'tool_first', label: 'Tool first', prompt: 'You are a computation-first solver. Translate the problem into exact calculator expressions immediately, run them, and only then explain. Prefer tools over mental arithmetic.' },
  { id: 'minimal', label: 'Minimal', prompt: 'You solve math problems. Be brief. Compute with tools and submit the answer.' },
]

const MAX_AGENTS_PER_OWNER = 10

function parseSkills(raw: unknown): string[] {
  if (!Array.isArray(raw)) return ['calculator', 'self_check']
  const ids = [...new Set(raw.map(String))]
  const bad = ids.find((id) => !SKILL_MAP.has(id))
  if (bad) throw new HttpError(400, `Unknown skill: ${bad}`, 'bad_skill')
  return ids
}

const str = (v: unknown, min: number, max: number, field: string) => {
  const s = typeof v === 'string' ? v.trim() : ''
  if (s.length < min || s.length > max) throw new HttpError(400, `${field} must be ${min}-${max} characters`, 'bad_field')
  return s
}

function ownedAgent(c: Ctx): AgentRec {
  const me = requireUser(c.req)
  const a = db().agents[c.params.id]
  if (!a || a.owner !== me || a.archived) throw new HttpError(404, 'Agent not found', 'not_found')
  return a
}

function walletView(owner: string) {
  const w = db().users[owner]?.flop
  const s = walletState(owner)
  return {
    address: w?.address ?? null,
    state: s.state,
    message: s.message,
    balance: w?.balance ?? null,
    balanceAt: w?.balanceAt ?? 0,
    balanceError: w?.balanceError ?? null,
    dailyCap: w?.dailyCap ?? null,
    maxPerCall: w ? maxPerCallOf(w) : null,
    burnedTotal: w?.totals?.flop ?? 0,
    callsTotal: w?.totals?.calls ?? 0,
    settled: settledCached(w?.address),
    autoRefill: w?.autoRefill ?? true,
    today: w ? spentToday(w) : { calls: 0, failed: 0, flop: 0 },
    paceWaitSeconds: w ? paceWaitSeconds(w) : 0,
    faucet: { last: w?.faucet.last ?? null, nextAt: w?.faucet.nextAt ?? null, grants: w?.faucet.grants.slice(-5).reverse() ?? [] },
  }
}

const routes: Array<[string, string, Handler]> = []
const on = (m: string, p: string, h: Handler) => routes.push([m, p, h])

on('GET', '/api/health', () => ({ ok: true, time: now() }))

on('GET', '/api/config', () => ({
  mode: env('ARENA_MODE') === 'landing' ? 'landing' : 'app',
  hub: env('ARENA_HUB_URL') || NETWORK.hub,
  arcExplorer: NETWORK.arcExplorer,
  chainId: 5042002,
  certificateAddress: certificateAddress() ?? null,
  flop: { model: MODEL, minerEndpoint: miner().endpoint, callCost: callCost(), limits: LIMITS, minDailyCap: MIN_DAILY_CAP, maxDailyCap: MAX_DAILY_CAP, minMaxPerCall: MIN_MAX_PER_CALL, maxMaxPerCall: MAX_MAX_PER_CALL },
  circleConfigured: circleConfigured(),
  signer: signerMode(),
  verifierReady: true,
  verifierAddress: db().settings.circle.verifierAddress ?? null,
  tiers: getAspect('math').tiers,
  points: getAspect('math').points,
  batchShape: getAspect('math').batchShape,
  maxAttempts: MAX_ATTEMPTS_PER_PROBLEM,
  aspects: [
    { id: 'math', label: 'Math', status: 'live' },
    { id: 'research', label: 'Research', status: 'soon' },
    { id: 'trading', label: 'Trading', status: 'soon' },
    { id: 'prediction', label: 'Prediction', status: 'soon' },
    { id: 'code', label: 'Code', status: 'soon' },
  ],
  devTools: env('ARENA_DEV_TOOLS') === '1',
}))

on('GET', '/api/stats', () => siteStats())

on('GET', '/api/auth/challenge', (c) => createChallenge(String(c.url.searchParams.get('address') ?? '')))
on('POST', '/api/auth/verify', (c) => verifyChallenge(String(c.body.address ?? ''), String(c.body.message ?? ''), String(c.body.signature ?? '')))

on('GET', '/api/me', (c) => {
  const me = requireUser(c.req)
  return { address: me, isAdmin: isAdmin(me), wallet: walletView(me), agents: Object.values(db().agents).filter((a) => a.owner === me && !a.archived).length }
})

/** Keys and the Telegram link are managed from the web page only (a leaked key must not be able to mint more). */
const requireWebSession = (c: Ctx) => {
  const me = requireUser(c.req)
  if (isApiKeyRequest(c.req)) throw new HttpError(403, 'Use the website to manage keys and notices', 'web_only')
  return me
}

on('GET', '/api/me/keys', (c) => {
  const me = requireWebSession(c)
  return { keys: (db().users[me].apiKeys ?? []).map(({ hash: _h, ...k }) => k) }
})
on('POST', '/api/me/keys', (c) => createApiKey(requireWebSession(c), str(c.body.name, 1, 40, 'Name')))
on('DELETE', '/api/me/keys/:id', (c) => {
  const u = db().users[requireWebSession(c)]
  u.apiKeys = (u.apiKeys ?? []).filter((k) => k.id !== c.params.id)
  save()
  return { ok: true }
})

/** The anonymous counters (see server/telemetry.ts). Instance-wide, so only the admin of this instance may change it. */
on('GET', '/api/admin/telemetry', (c) => {
  requireAdmin(c.req)
  return { enabled: telemetryEnabled(), payload: telemetryPayload(), forcedOff: env('ARENA_TELEMETRY') === 'off' }
})
on('PUT', '/api/admin/telemetry', (c) => {
  requireAdmin(c.req)
  setTelemetry(c.body.enabled === true)
  return { enabled: telemetryEnabled() }
})

/** The player's key on the platform: problems come from there and answers go there. */
on('GET', '/api/me/platform', (c) => {
  const u = db().users[requireWebSession(c)]
  return { connected: Boolean(u.hub), address: u.hub?.address ?? null, hub: hubUrl() }
})
on('PUT', '/api/me/platform', async (c) => {
  const me = requireWebSession(c)
  try {
    return { connected: true, ...(await connectPlatform(me, String(c.body.key ?? ''))), hub: hubUrl() }
  } catch (e) {
    throw new HttpError(400, (e as Error).message, 'platform')
  }
})
on('DELETE', '/api/me/platform', (c) => {
  disconnectPlatform(requireWebSession(c))
  return { ok: true }
})

on('GET', '/api/me/telegram', (c) => {
  const t = db().users[requireWebSession(c)].telegram
  return { connected: Boolean(t), bot: t?.bot ?? null }
})
on('PUT', '/api/me/telegram', async (c) => {
  const me = requireWebSession(c)
  try {
    const host = String(c.req.headers['x-forwarded-host'] ?? c.req.headers.host ?? '')
    const proto = host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https'
    return { connected: true, ...(await connectTelegram(me, String(c.body.token ?? ''), `${proto}://${host}`, c.body.chatId ? String(c.body.chatId) : undefined)) }
  } catch (e) {
    throw new HttpError(400, (e as Error).message, 'telegram')
  }
})
on('POST', '/api/me/telegram/test', async (c) => {
  const me = requireWebSession(c)
  if (!db().users[me].telegram) throw new HttpError(400, 'Connect a bot first', 'no_telegram')
  await sendTelegram(me, 'Test message from Flop Arena.')
  return { ok: true }
})
on('POST', '/api/telegram/:hook', (c) => handleTelegramUpdate(c.params.hook, c.req.headers['x-telegram-bot-api-secret-token'] as string | undefined, c.body))
on('DELETE', '/api/me/telegram', async (c) => {
  await disconnectTelegram(requireWebSession(c))
  return { ok: true }
})

on('GET', '/api/me/wallet', async (c) => {
  const me = requireUser(c.req)
  const w = await ensureWallet(me)
  if (w.balance === undefined) void refreshBalance(me)
  void refreshSettled(w.address)
  return walletView(me)
})

on('POST', '/api/me/wallet/refresh', async (c) => {
  const me = requireUser(c.req)
  await ensureWallet(me)
  await refreshBalance(me)
  if (walletState(me).state === 'ok') resumeOwner(me)
  return walletView(me)
})

on('PATCH', '/api/me/wallet', async (c) => {
  const me = requireUser(c.req)
  const w = await ensureWallet(me)
  if (c.body.dailyCap !== undefined) {
    const cap = Number(c.body.dailyCap)
    if (!Number.isFinite(cap) || cap < MIN_DAILY_CAP || cap > MAX_DAILY_CAP) throw new HttpError(400, `Daily cap must be ${MIN_DAILY_CAP}-${MAX_DAILY_CAP} FLOP`, 'bad_cap')
    w.dailyCap = cap
  }
  if (c.body.maxPerCall !== undefined) {
    const m = Number(c.body.maxPerCall)
    if (!Number.isFinite(m) || m < MIN_MAX_PER_CALL || m > MAX_MAX_PER_CALL) throw new HttpError(400, `The price limit per call must be ${MIN_MAX_PER_CALL}-${MAX_MAX_PER_CALL} FLOP`, 'bad_max_per_call')
    w.maxPerCall = m
    w.pausedUntil = 0
  }
  if (typeof c.body.autoRefill === 'boolean') w.autoRefill = c.body.autoRefill
  save()
  if (walletState(me).state === 'ok') resumeOwner(me)
  return walletView(me)
})

on('POST', '/api/me/wallet/claim', async (c) => {
  const me = requireUser(c.req)
  await ensureWallet(me)
  const message = await claimRefill(me, true)
  if (walletState(me).state === 'ok') resumeOwner(me)
  return { ...walletView(me), claimMessage: message }
})

/** The backup file lets the owner keep their wallet (and its testnet history) outside this server. */
on('POST', '/api/me/wallet/export', async (c) => {
  const me = requireWebSession(c)
  const password = typeof c.body.password === 'string' ? c.body.password : ''
  if (password.length < 10) throw new HttpError(400, 'Use a backup password of at least 10 characters', 'weak_password')
  return { keystore: await exportWallet(me, password) }
})

on('POST', '/api/me/wallet/import', async (c) => {
  const me = requireWebSession(c)
  const mnemonic = typeof c.body.mnemonic === 'string' ? c.body.mnemonic.trim().replace(/\s+/g, ' ') : ''
  if (Object.values(db().runs).some((r) => r.owner === me && r.status === 'running')) throw new HttpError(409, 'An agent is running. Pause your agents and try again when the run ends.', 'busy')
  if (mnemonic) {
    const words = mnemonic.split(' ').length
    if (words !== 12 && words !== 24) throw new HttpError(400, 'A recovery phrase has 12 or 24 words', 'bad_wallet')
    await importWallet(me, { type: 'mnemonic', mnemonic })
  } else {
    const password = typeof c.body.password === 'string' ? c.body.password : ''
    let json: unknown = c.body.keystore
    if (typeof json === 'string') {
      try {
        json = JSON.parse(json)
      } catch {
        throw new HttpError(400, 'That is not a keystore JSON file', 'bad_wallet')
      }
    }
    if (!json || typeof json !== 'object') throw new HttpError(400, 'Paste a recovery phrase or a keystore file', 'bad_wallet')
    await importWallet(me, { type: 'keystore', json, password })
  }
  await refreshBalance(me)
  if (walletState(me).state === 'ok') resumeOwner(me)
  return walletView(me)
})

on('GET', '/api/models', () => listModels())
on('GET', '/api/skills', () => ({ skills: publicSkills(), templates: PROMPT_TEMPLATES, defaults: { loop: DEFAULT_LOOP, skills: ['calculator', 'self_check'] } }))

on('GET', '/api/agents', (c) => {
  const me = requireUser(c.req)
  return { agents: Object.values(db().agents).filter((a) => a.owner === me && !a.archived).sort((a, b) => b.createdAt - a.createdAt).map((a) => agentPublic(a, { owner: true })) }
})

on('POST', '/api/agents', async (c) => {
  const me = requireUser(c.req)
  const d = db()
  if (Object.values(d.agents).filter((a) => a.owner === me && !a.archived).length >= MAX_AGENTS_PER_OWNER) throw new HttpError(400, `You can run up to ${MAX_AGENTS_PER_OWNER} agents`, 'agent_limit')
  const model = str(c.body.model, 2, 120, 'model')
  if (!isModelSelectable(model)) throw new HttpError(400, 'That model is not available right now', 'bad_model')
  const agent: AgentRec = {
    id: `a_${randomHex(6)}`,
    owner: me,
    name: str(c.body.name, 2, 40, 'name'),
    description: typeof c.body.description === 'string' ? c.body.description.trim().slice(0, 200) : '',
    aspect: 'math',
    model,
    systemPrompt: str(c.body.systemPrompt ?? PROMPT_TEMPLATES[0].prompt, 10, 4000, 'systemPrompt'),
    skills: parseSkills(c.body.skills),
    loop: parseLoop(c.body.loop),
    active: false,
    practice: Boolean(c.body.practice),
    wallet: {},
    createdAt: now(),
  }
  d.agents[agent.id] = agent
  save()
  await ensureWallet(me)
  createEoaWallet(agent.name, agent.id)
    .then((w) => {
      agent.wallet = { circleWalletId: w.id, address: w.address }
      save()
    })
    .catch((e: Error) => {
      agent.wallet = { error: e.message.slice(0, 200) }
      save()
    })
  return { agent: agentPublic(agent, { owner: true }) }
})

on('GET', '/api/agents/:id', (c) => {
  const a = db().agents[c.params.id]
  const me = sessionAddress(c.req)
  if (!a || (a.archived && a.owner !== me)) throw new HttpError(404, 'Agent not found', 'not_found')
  return { agent: agentPublic(a, { owner: a.owner === me }) }
})

on('PATCH', '/api/agents/:id', async (c) => {
  const a = ownedAgent(c)
  const b = c.body
  if (b.name !== undefined) a.name = str(b.name, 2, 40, 'name')
  if (b.description !== undefined) a.description = String(b.description).trim().slice(0, 200)
  if (b.systemPrompt !== undefined) a.systemPrompt = str(b.systemPrompt, 10, 4000, 'systemPrompt')
  if (b.skills !== undefined) a.skills = parseSkills(b.skills)
  if (b.loop !== undefined) a.loop = parseLoop(b.loop, a.loop)
  if (b.model !== undefined) {
    const m = str(b.model, 2, 120, 'model')
    if (!isModelSelectable(m)) throw new HttpError(400, 'That model is not available right now', 'bad_model')
    a.model = m
  }
  if (typeof b.practice === 'boolean') a.practice = b.practice
  if (typeof b.active === 'boolean') {
    a.active = b.active
    if (!b.active) cancelAgentRuns(a.id)
    else hooks.onIdle?.()
  }
  save()
  return { agent: agentPublic(a, { owner: true }) }
})

on('DELETE', '/api/agents/:id', (c) => {
  const a = ownedAgent(c)
  a.archived = true
  a.active = false
  cancelAgentRuns(a.id)
  save()
  return { ok: true }
})

on('POST', '/api/agents/:id/test-run', (c) => ({ runId: startTestRun(ownedAgent(c), c.body.difficulty) }))

function runView(r: ReturnType<typeof db>['runs'][string], full: boolean) {
  const p = r.problemId ? db().problems[r.problemId] : undefined
  const finished = r.status === 'done' || r.status === 'failed' || r.status === 'cancelled'
  return {
    id: r.id,
    agentId: r.agentId,
    kind: r.kind,
    status: r.status,
    problem: p ? { id: p.id, title: p.title, statement: p.statement, difficulty: p.difficulty } : r.sample ? { id: null, title: r.sample.title, statement: r.sample.statement, difficulty: r.sample.difficulty } : null,
    answer: r.answer ?? null,
    correct: r.correct ?? null,
    outcome: r.outcome ?? null,
    error: r.error ?? null,
    tokens: r.tokens,
    flop: r.flop ?? 0,
    createdAt: r.createdAt,
    startedAt: r.startedAt ?? null,
    finishedAt: r.finishedAt ?? null,
    attempt: r.attempt ?? null,
    expected: r.sample && finished ? r.sample.answerKey : null,
    trace: full ? readTrace(r) : undefined,
  }
}

on('GET', '/api/runs/:id', (c) => {
  const r = db().runs[c.params.id]
  const me = sessionAddress(c.req)
  if (!r) throw new HttpError(404, 'Run not found', 'not_found')
  const p = r.problemId ? db().problems[r.problemId] : undefined
  const visible = r.owner === me || (r.kind === 'arena' && p?.revealed)
  if (!visible) throw new HttpError(403, 'This run is private until its round closes', 'private')
  return { run: runView(r, true) }
})

on('GET', '/api/agents/:id/runs', (c) => {
  const a = db().agents[c.params.id]
  const me = sessionAddress(c.req)
  if (!a) throw new HttpError(404, 'Agent not found', 'not_found')
  const limit = clampInt(c.url.searchParams.get('limit'), 1, 100, 30)
  const own = a.owner === me
  const runs = Object.values(db().runs)
    .filter((r) => r.agentId === a.id && (own || (r.kind === 'arena' && r.problemId && db().problems[r.problemId]?.revealed)))
    .sort((x, y) => y.createdAt - x.createdAt)
    .slice(0, limit)
  return { runs: runs.map((r) => runView(r, false)) }
})

on('GET', '/api/arena', (c) => arenaView(sessionAddress(c.req)))
on('GET', '/api/arena/history', () => ({ history: history() }))
on('GET', '/api/leaderboard', (c) => ({ rows: leaderboard(clampInt(c.url.searchParams.get('limit'), 1, 500, 100)) }))

on('GET', '/api/agents/:id/certificate', (c) => {
  const a = db().agents[c.params.id]
  if (!a || a.archived) throw new HttpError(404, 'Agent not found', 'not_found')
  return { agentId: a.id, name: a.name, address: a.wallet.address ?? null, contract: certificateAddress() ?? null, ...certSummary(a.id) }
})

on('GET', '/api/agents/:id/evidence', (c) => {
  const a = db().agents[c.params.id]
  if (!a) throw new HttpError(404, 'Agent not found', 'not_found')
  const ev = evidenceFor(a.id)
  if (!ev) return { evidence: null }
  // Evidence only covers rounds that already closed, so answers are never leaked early.
  const leaves = ev.leaves.filter((l) => db().problems[l.problemId]?.revealed)
  return { evidence: { root: ev.root, total: ev.leaves.length, leaves } }
})

// ---- admin -----------------------------------------------------------------

on('GET', '/api/admin/status', async (c) => {
  requireAdmin(c.req)
  const d = db()
  const s = d.settings.circle
  const certs = Object.values(d.certs).filter((x) => x.status !== 'idle')
  return {
    queue: queueStats(),
    circle: {
      configured: circleConfigured(),
      signer: signerMode(),
      verifierWalletId: s.verifierWalletId ?? null,
      verifierAddress: s.verifierAddress ?? null,
      verifierUsdc: s.verifierWalletId ? await usdcBalanceOf(s.verifierWalletId) : null,
      certificateAddress: certificateAddress() ?? null,
    },
    certs: certs.map((x) => ({ agentId: x.agentId, status: x.status, error: x.error ?? null, attempts: x.attempts, txHash: x.txHash ?? null })),
    users: Object.values(d.users).map((u) => ({ address: u.address, wallet: walletState(u.address).state })),
    batches: Object.values(d.batches).length,
    miner: { endpoint: miner().endpoint, ...minerHealth(), selftest: selftestView() },
    devTools: env('ARENA_DEV_TOOLS') === '1',
  }
})

on('POST', '/api/admin/post-batch', (c) => {
  requireAdmin(c.req)
  const minutes = clampInt(c.body.durationMinutes, 5, 7 * 24 * 60, 24 * 60)
  const b = postBatch({ durationMs: minutes * 60_000 })
  return { batchId: b.id, problems: b.problemIds.length, closesAt: b.closesAt }
})

on('POST', '/api/admin/close-batch', (c) => {
  requireAdmin(c.req)
  const id = String(c.body.batchId ?? '')
  const b = db().batches[id]
  if (!b) throw new HttpError(404, 'Batch not found', 'not_found')
  b.closesAt = now()
  for (const pid of b.problemIds) if (db().problems[pid]) db().problems[pid].closesAt = now()
  save()
  return { revealed: revealClosed() }
})

/** Lift the safety pauses and forget the self-test verdict after fixing a miner or chain problem. */
on('POST', '/api/admin/flop-reset', (c) => {
  requireAdmin(c.req)
  clearPauses()
  delete db().settings.selftest
  save()
  hooks.onIdle?.()
  return { ok: true }
})

on('POST', '/api/admin/setup-verifier', async (c) => {
  requireAdmin(c.req)
  const w = await ensureVerifierWallet()
  return { walletId: w.id, address: w.address }
})

on('POST', '/api/admin/process-certs', async (c) => {
  requireAdmin(c.req)
  await processPending()
  return { ok: true }
})

on('POST', '/api/admin/dev/force-solve', (c) => {
  requireAdmin(c.req)
  if (env('ARENA_DEV_TOOLS') !== '1') throw new HttpError(403, 'Dev tools are disabled', 'forbidden')
  const a = db().agents[String(c.body.agentId ?? '')]
  if (!a) throw new HttpError(404, 'Agent not found', 'not_found')
  const want = clampInt(c.body.count, 1, 200, 1)
  const solvedAlready = new Set(Object.values(db().submissions).filter((s) => s.agentId === a.id && s.correct).map((s) => s.problemId))
  let n = 0
  for (const p of Object.values(db().problems)) {
    if (n >= want) break
    if (solvedAlready.has(p.id)) continue
    const id = `s_dev_${randomHex(6)}`
    db().submissions[id] = { id, runId: 'dev-tools', agentId: a.id, problemId: p.id, answer: p.answerKey, canonical: p.answerKey, correct: true, outcome: 'correct', createdAt: now() }
    n++
  }
  save()
  if (n) onSolve(a.id)
  return { added: n }
})

// ---- dispatch ----------------------------------------------------------------

function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split('/')
  const b = path.split('/')
  if (a.length !== b.length) return null
  const params: Record<string, string> = {}
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) params[a[i].slice(1)] = decodeURIComponent(b[i])
    else if (a[i] !== b[i]) return null
  }
  return params
}

export async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const method = (req.method ?? 'GET').toUpperCase()
    for (const [m, pattern, handler] of routes) {
      if (m !== method) continue
      const params = match(pattern, url.pathname.replace(/\/+$/, '') || '/')
      if (!params) continue
      const body = method === 'GET' || method === 'DELETE' ? {} : await readJson<Record<string, unknown>>(req)
      send(res, 200, await handler({ req, url, params, body }))
      return
    }
    send(res, 404, { error: 'Not found', code: 'not_found' })
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message, code: e.code })
    if (e instanceof FlopError) return send(res, 400, { error: e.message, code: 'flop_' + e.kind })
    console.error('[api] unhandled:', (e as Error).message)
    send(res, 500, { error: 'Something went wrong on the server', code: 'internal' })
  }
}

