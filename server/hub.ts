/**
 * Public hub (ARENA_MODE=landing, arena.0xhieu.xyz): the landing page, the install scripts, the miner status,
 * anonymous counters and the certificate service. It holds no player wallets, keys or agents.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createPublicClient, createWalletClient, http, parseAbi } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { arcTestnet } from 'viem/chains'
import { buildTree } from '../src/lib/merkle'
import { getAspect } from './aspects/math'
import type { Difficulty } from './aspects/types'
import { env } from './env'
import { discoverMiners, minerVerdict } from './miner-check'
import { NETWORK } from './network'
import { existsSync, join, mkdirSync, readFileSync, writeFileSync } from './node'
import { HttpError, readJson, send } from './util'

const DATA_DIR = join(process.cwd(), '.data')
const FILE = process.env.ARENA_HUB_FILE || join(DATA_DIR, 'hub.json')

interface Hub {
  instances: Record<string, { at: number; agents: number; burned: number }>
  claims: Record<string, number>
}
let hub: Hub = { instances: {}, claims: {} }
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

// ---- telemetry -------------------------------------------------------------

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

// ---- certificate service ---------------------------------------------------

const certAbi = parseAbi([
  'function record(address agent, uint32 verifiedSolves, bytes32 evidenceRoot)',
  'function certificateOf(address agent) view returns (uint256 tokenId, (uint32 solves, uint8 tier, uint64 updatedAt, bytes32 evidenceRoot) cert)',
])
const BRONZE = getAspect('math').tiers.bronze
const MAX_LEAVES = 400
let claimsThisHour = { at: 0, n: 0 }

/**
 * An instance sends the problems an agent solved (difficulty, seed, answer). Each one is regenerated here
 * from the public generator and the answer is checked; only then the certificate is written on Arc Testnet.
 * This proves the answers are right, not who computed them.
 */
async function claimCertificate(body: Record<string, unknown>) {
  const agent = String(body.agent ?? '')
  if (!/^0x[0-9a-fA-F]{40}$/.test(agent)) throw new HttpError(400, 'Bad agent address', 'bad_agent')
  const raw = Array.isArray(body.leaves) ? body.leaves : []
  if (raw.length < BRONZE || raw.length > MAX_LEAVES) throw new HttpError(400, `Send between ${BRONZE} and ${MAX_LEAVES} solved problems`, 'bad_leaves')
  const aspect = getAspect('math')
  const seen = new Set<string>()
  const leaves: Array<{ problemId: string; answer: string }> = []
  for (const l of raw as Array<Record<string, unknown>>) {
    const problemId = String(l.problemId ?? '').slice(0, 80)
    const seed = String(l.seed ?? '').slice(0, 200)
    const difficulty = String(l.difficulty ?? '') as Difficulty
    const answer = String(l.answer ?? '').slice(0, 200)
    if (!problemId || !seed || !['easy', 'medium', 'hard'].includes(difficulty) || seen.has(seed) || seen.has('id:' + problemId)) throw new HttpError(400, 'Bad or repeated problem in the list', 'bad_leaf')
    seen.add(seed)
    seen.add('id:' + problemId)
    const expected = aspect.generate(difficulty, seed).answer
    const v = aspect.verify(expected, answer)
    if (!v.ok || v.canonical !== answer) throw new HttpError(400, 'One of the answers is not correct', 'wrong_answer')
    leaves.push({ problemId, answer })
  }
  leaves.sort((a, b) => (a.problemId < b.problemId ? -1 : 1))
  const { root } = buildTree(leaves)

  // Only answers that passed the check get this far; now the limits and the chain.
  const key = env('HUB_VERIFIER_KEY')
  if (!key) throw new HttpError(503, 'Certificates are not available on this server', 'no_verifier')

  const account = privateKeyToAccount(key as `0x${string}`)
  const contract = (env('VITE_MATH_CERTIFICATE_ADDRESS') || NETWORK.certificate) as `0x${string}`
  const pub = createPublicClient({ chain: arcTestnet, transport: http() })
  const wallet = createWalletClient({ account, chain: arcTestnet, transport: http() })
  const [, existing] = await pub.readContract({ address: contract, abi: certAbi, functionName: 'certificateOf', args: [agent as `0x${string}`] })
  if (existing.solves >= leaves.length) return { ok: true, already: true, root, solves: existing.solves }
  if (Date.now() - claimsThisHour.at > 3600_000) claimsThisHour = { at: Date.now(), n: 0 }
  if (++claimsThisHour.n > 120) throw new HttpError(429, 'Too many certificate requests this hour', 'busy')
  const last = hub.claims[agent.toLowerCase()]
  if (last && Date.now() - last < 10 * 60_000) throw new HttpError(429, 'This agent claimed a minute ago. Try again in 10 minutes.', 'rate_limited')
  hub.claims[agent.toLowerCase()] = Date.now()
  save()
  const tx = await wallet.writeContract({ address: contract, abi: certAbi, functionName: 'record', args: [agent as `0x${string}`, leaves.length, root as `0x${string}`] })
  const rcpt = await pub.waitForTransactionReceipt({ hash: tx, timeout: 120_000 })
  if (rcpt.status !== 'success') throw new HttpError(502, 'The certificate transaction failed. Try again later.', 'tx_failed')
  return { ok: true, txHash: tx, root, solves: leaves.length }
}

// ---- routing ---------------------------------------------------------------

export async function handleHub(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const path = url.pathname.replace(/\/+$/, '') || '/'
    const method = (req.method ?? 'GET').toUpperCase()
    if (method === 'GET' && path === '/api/health') return send(res, 200, { ok: true, mode: 'landing', time: Date.now() })
    if (method === 'GET' && path === '/api/config') {
      return send(res, 200, { mode: 'landing', certificateAddress: NETWORK.certificate, arcExplorer: NETWORK.arcExplorer, network: NETWORK.name })
    }
    if (method === 'GET' && path === '/api/network') return send(res, 200, { network: NETWORK.name, miner: await minerStatus(), stats: hubStats(), checkedAt: Date.now() })
    if (method === 'POST' && path === '/api/telemetry') return send(res, 200, telemetry(await readJson<Record<string, unknown>>(req, 2048)))
    if (method === 'POST' && path === '/api/cert/claim') return send(res, 200, await claimCertificate(await readJson<Record<string, unknown>>(req, 128 * 1024)))
    send(res, 404, { error: 'Not found', code: 'not_found' })
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message, code: e.code })
    console.error('[hub] unhandled:', (e as Error).message)
    send(res, 500, { error: 'Something went wrong on the server', code: 'internal' })
  }
}
