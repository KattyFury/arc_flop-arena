/** HTTP API. Mounted by the Vite plugin under /api. All handlers return JSON. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { getAspect } from './aspects/math'
import type { Difficulty } from './aspects/types'
import { createChallenge, isAdmin, requireAdmin, requireUser, sessionAddress, verifyChallenge } from './auth'
import { evidenceFor, onSolve, processPending } from './certificates'
import { certificateAddress, circleConfigured, createEoaWallet, ensureVerifierWallet, signerMode, usdcBalanceOf } from './wallets'
import { env } from './env'
import { encryptSecret, HttpError, randomHex, readJson, send } from './util'
import { fetchKeyInfo, gatewayUrl, isModelSelectable, listModels, refreshOwnerKey, resolveKey, setKeyStatus } from './flop'
import { postBatch, revealClosed } from './problems'
import { cancelAgentRuns, hooks, newRun, queueStats, resumeOwner } from './queue'
import { MAX_ATTEMPTS_PER_PROBLEM } from './runner'
import { publicSkills, SKILL_MAP } from './skills'
import { db, now, readTrace, save, type AgentRec, type LoopConfig } from './store'
import { agentPublic, arenaView, certSummary, history, leaderboard, siteStats } from './views'

type Ctx = { req: IncomingMessage; url: URL; params: Record<string, string>; body: Record<string, unknown> }
type Handler = (c: Ctx) => unknown | Promise<unknown>

export const DEFAULT_LOOP: LoopConfig = { maxSteps: 8, temperature: 0.2, votes: 1, verifyBeforeSubmit: true, maxTokensPerRun: 12000 }

export const PROMPT_TEMPLATES = [
  { id: 'careful', label: 'Careful solver', prompt: 'You are a meticulous competition mathematician. Work step by step, check every result with a tool, and never guess.' },
  { id: 'tool_first', label: 'Tool first', prompt: 'You are a computation-first solver. Translate the problem into exact calculator expressions immediately, run them, and only then explain. Prefer tools over mental arithmetic.' },
  { id: 'minimal', label: 'Minimal', prompt: 'You solve math problems. Be brief. Compute with tools and submit the answer.' },
]

const MAX_AGENTS_PER_OWNER = 40

function clampInt(v: unknown, lo: number, hi: number, fallback: number) {
  if (v === null || v === undefined || v === '') return fallback
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback
}

function parseLoop(raw: unknown, base: LoopConfig = DEFAULT_LOOP): LoopConfig {
  const l = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const t = Number(l.temperature)
  return {
    maxSteps: clampInt(l.maxSteps, 3, 16, base.maxSteps),
    temperature: Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : base.temperature,
    votes: clampInt(l.votes, 1, 5, base.votes),
    verifyBeforeSubmit: typeof l.verifyBeforeSubmit === 'boolean' ? l.verifyBeforeSubmit : base.verifyBeforeSubmit,
    maxTokensPerRun: clampInt(l.maxTokensPerRun, 2000, 60000, base.maxTokensPerRun),
  }
}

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

function keyView(owner: string) {
  const u = db().users[owner]
  const resolved = resolveKey(owner)
  return {
    hasOwnKey: Boolean(u?.flopKeyEnc),
    usingSharedKey: resolved?.source === 'shared',
    hasAnyKey: Boolean(resolved),
    state: u?.keyStatus.state ?? 'missing',
    checkedAt: u?.keyStatus.checkedAt ?? 0,
    remainingQuota: u?.keyStatus.remainingQuota ?? null,
    expiresAt: u?.keyStatus.expiresAt ?? null,
  }
}

const routes: Array<[string, string, Handler]> = []
const on = (m: string, p: string, h: Handler) => routes.push([m, p, h])

on('GET', '/api/health', () => ({ ok: true, time: now() }))

on('GET', '/api/config', () => ({
  chainId: 5042002,
  certificateAddress: certificateAddress() ?? null,
  gatewayUrl: gatewayUrl(),
  circleConfigured: circleConfigured(),
  signer: signerMode(),
  verifierReady: Boolean(db().settings.circle.verifierWalletId),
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
  return { address: me, isAdmin: isAdmin(me), key: keyView(me), agents: Object.values(db().agents).filter((a) => a.owner === me && !a.archived).length }
})

on('PUT', '/api/me/flop-key', async (c) => {
  const me = requireUser(c.req)
  const key = typeof c.body.key === 'string' ? c.body.key.trim() : ''
  if (key.length < 8 || key.length > 600 || /\s/.test(key)) throw new HttpError(400, 'That does not look like an API key', 'bad_key')
  const info = await fetchKeyInfo(key)
  if (info.state === 'invalid') throw new HttpError(400, 'The FLOP gateway rejected this key. Check that it is current and copied in full.', 'key_rejected')
  const u = db().users[me]
  u.flopKeyEnc = encryptSecret(key)
  setKeyStatus(me, info)
  save()
  if (info.state === 'ok' || info.state === 'unknown') resumeOwner(me)
  return keyView(me)
})

on('DELETE', '/api/me/flop-key', (c) => {
  const me = requireUser(c.req)
  const u = db().users[me]
  delete u.flopKeyEnc
  setKeyStatus(me, { state: resolveKey(me) ? 'unknown' : 'missing' })
  return keyView(me)
})

on('POST', '/api/me/key-check', async (c) => {
  const me = requireUser(c.req)
  const info = await refreshOwnerKey(me)
  if (info.state === 'ok') resumeOwner(me)
  return { ...keyView(me), message: info.message ?? null }
})

on('GET', '/api/models', async () => listModels())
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
  if (!(await isModelSelectable(model))) throw new HttpError(400, 'That model is not available right now', 'bad_model')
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
    wallet: {},
    createdAt: now(),
  }
  d.agents[agent.id] = agent
  save()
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
    if (!(await isModelSelectable(m))) throw new HttpError(400, 'That model is not available right now', 'bad_model')
    a.model = m
  }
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

on('POST', '/api/agents/:id/test-run', (c) => {
  const a = ownedAgent(c)
  const d = db()
  const recent = Object.values(d.runs).filter((r) => r.owner === a.owner && r.kind === 'test' && now() - r.createdAt < 3600_000).length
  if (recent >= 12) throw new HttpError(429, 'Test run limit reached (12 per hour). Try again later.', 'rate_limited')
  if (!resolveKey(a.owner)) throw new HttpError(400, 'Add a FLOP API key in Settings first.', 'no_key')
  const diff = (['easy', 'medium', 'hard'] as Difficulty[]).includes(c.body.difficulty as Difficulty) ? (c.body.difficulty as Difficulty) : 'easy'
  const gen = getAspect(a.aspect).generate(diff, `test:${randomHex(8)}`)
  const run = newRun({ agentId: a.id, owner: a.owner, kind: 'test', sample: { title: gen.title, statement: gen.statement, answerKey: gen.answer, difficulty: diff } })
  return { runId: run.id }
})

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
    users: Object.values(d.users).map((u) => ({ address: u.address, key: u.keyStatus.state })),
    batches: Object.values(d.batches).length,
    gateway: gatewayUrl(),
    sharedKey: Boolean(env('FLOP_API_KEY')),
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
    console.error('[api] unhandled:', (e as Error).message)
    send(res, 500, { error: 'Something went wrong on the server', code: 'internal' })
  }
}

