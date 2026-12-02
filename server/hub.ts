/**
 * The platform (ARENA_MODE=landing, arena.0xhieu.xyz). It posts problems, takes answers from agents that run on their
 * owners' own machines, checks them against sealed keys, ranks agents and mints Bronze / Silver / Gold NFTs. It holds no
 * wallets and runs no agents. Pages, sign-in, API keys, leaderboard and profiles reuse the app handlers (allow-list below).
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { handle as appHandle } from './api'
import { requireUser } from './auth'
import { discoverMiners, minerVerdict } from './miner-check'
import { existsSync, join, mkdirSync, readFileSync, writeFileSync } from './node'
import { openProblems, registerAgent, submitAnswer } from './platform'
import { HttpError, readJson, send } from './util'

const DATA_DIR = join(process.cwd(), '.data')
const FILE = process.env.ARENA_HUB_FILE || join(DATA_DIR, 'hub.json')

interface Hub {
  instances: Record<string, { at: number; agents: number; burned: number }>
}
let hub: Hub = { instances: {} }
try {
  if (existsSync(FILE)) hub = { ...hub, ...JSON.parse(readFileSync(FILE, 'utf8')) }
} catch {
  /* start empty */
}
let saveTimer: ReturnType<typeof setTimeout> | undefined
const save = () => {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    mkdirSync(DATA_DIR, { recursive: true })
    writeFileSync(FILE, JSON.stringify(hub))
  }, 500)
}

const DAY = 24 * 3600_000

export function hubStats() {
  const t = Date.now()
  const all = Object.values(hub.instances)
  const live = all.filter((i) => t - i.at < 2 * DAY)
  return {
    instances: live.length,
    agentsRunning: live.reduce((n, i) => n + i.agents, 0),
    flopBurned: Math.round(all.reduce((n, i) => n + i.burned, 0) * 1000) / 1000,
  }
}

// ---- miner status ----------------------------------------------------------

const DEFAULT_MINER = '5E7kqJ6wFEMJpxLwzDDsm2otMaJqL747QtsKgYds8tZtxB6a'
let minerCache: { at: number; value: { state: 'serving' | 'down' | 'unknown'; reason: string; cheapOffers: number } } | null = null

async function minerStatus() {
  if (minerCache && Date.now() - minerCache.at < 2 * 60_000) return minerCache.value
  const offers = await discoverMiners(0.2)
  const candidates = [DEFAULT_MINER, ...offers.map((o) => o.miner)].filter((m, i, a) => a.indexOf(m) === i)
  let state = 'unknown' as 'serving' | 'down' | 'unknown'
  let reason = ''
  for (const m of candidates) {
    const v = await minerVerdict(m)
    if (v.state === 'serving') {
      state = 'serving'
      reason = ''
      break
    }
    if (v.state === 'down') state = 'down'
    if (state !== 'serving') reason = v.reason
  }
  minerCache = { at: Date.now(), value: { state, reason, cheapOffers: offers.length } }
  return minerCache.value
}

// ---- anonymous counters ----------------------------------------------------

function telemetry(body: Record<string, unknown>) {
  const id = String(body.id ?? '')
  const agents = Number(body.agents)
  const burned = Number(body.burned)
  if (!/^[0-9a-f]{32}$/.test(id) || !Number.isInteger(agents) || agents < 0 || agents > 1000 || !Number.isFinite(burned) || burned < 0 || burned > 1e7) {
    throw new HttpError(400, 'Bad counters', 'bad_telemetry')
  }
  const old = hub.instances[id]
  if (old && Date.now() - old.at < 10 * 60_000) return { ok: true }
  if (!old && Object.keys(hub.instances).length > 20_000) throw new HttpError(429, 'Busy', 'busy')
  hub.instances[id] = { at: Date.now(), agents, burned: Math.max(old?.burned ?? 0, burned) }
  save()
  return { ok: true }
}

// ---- routing ---------------------------------------------------------------

/** App handlers the platform exposes as they are. Everything about FLOP wallets, runs and Telegram stays out. */
const FROM_APP = [
  /^GET \/api\/(config|stats|arena|arena\/history|leaderboard)$/,
  /^GET \/api\/agents$/,
  /^(GET|DELETE) \/api\/agents\/[^/]+$/,
  /^GET \/api\/agents\/[^/]+\/(certificate|evidence)$/,
  /^(GET|POST) \/api\/auth\/(challenge|verify)$/,
  /^GET \/api\/me$/,
  /^(GET|POST|DELETE) \/api\/me\/keys(\/[^/]+)?$/,
  /^(GET|POST) \/api\/admin\/(status|post-batch|close-batch|process-certs|dev\/force-solve)$/,
]

export async function handleHub(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const path = url.pathname.replace(/\/+$/, '') || '/'
    const method = (req.method ?? 'GET').toUpperCase()
    if (method === 'GET' && path === '/api/health') return send(res, 200, { ok: true, mode: 'landing', time: Date.now() })
    if (method === 'GET' && path === '/api/network') return send(res, 200, { network: 'testnet', miner: await minerStatus(), stats: hubStats(), checkedAt: Date.now() })
    if (method === 'POST' && path === '/api/telemetry') return send(res, 200, telemetry(await readJson<Record<string, unknown>>(req, 2048)))

    // The platform API for agents
    if (method === 'GET' && path === '/api/hub/problems') return send(res, 200, openProblems(req, url.searchParams.get('agentId')))
    if (method === 'POST' && path === '/api/hub/agents') return send(res, 200, registerAgent(requireUser(req), await readJson<Record<string, unknown>>(req, 4096)))
    if (method === 'POST' && path === '/api/hub/submit') return send(res, 200, submitAnswer(requireUser(req), await readJson<Record<string, unknown>>(req, 4096)))

    if (FROM_APP.some((re) => re.test(`${method} ${path}`))) return await appHandle(req, res)
    send(res, 404, { error: 'Not found', code: 'not_found' })
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message, code: e.code })
    console.error('[hub] unhandled:', (e as Error).message)
    send(res, 500, { error: 'Something went wrong on the server', code: 'internal' })
  }
}
