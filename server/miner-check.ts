/**
 * Free check, from the public explorer, that the miner still finishes jobs. Opening a session
 * with a dead miner loses FLOP, so this runs before money moves.
 */
import { env } from './env'
import { NETWORK } from './network'

const explorer = () => (env('FLOP_EXPLORER') || NETWORK.flopExplorer).replace(/\/+$/, '')
/** A session lives 1200s; after this many blocks an unsettled channel counts as abandoned. */
const STALE_BLOCKS = 1500
/** This many abandoned sessions since the last settled one means the miner is not serving. */
const STUCK_LIMIT = 3
const SILENT_BLOCKS = 30_000

export interface Channel {
  status: string
  openedBlock: number
  statusBlockNumber: number
}

export function judgeMiner(channels: Channel[], head: number): { ok: boolean; reason: string } {
  const lastSettled = channels.reduce((m, c) => (c.status === 'settled' ? Math.max(m, c.statusBlockNumber) : m), 0)
  const stuck = channels.filter((c) => c.status !== 'settled' && c.openedBlock > lastSettled && head - c.openedBlock > STALE_BLOCKS).length
  // Silent for about 10 hours (about 3000 blocks an hour) with even one abandoned job also counts as not serving.
  const silent = lastSettled > 0 && head - lastSettled > SILENT_BLOCKS
  if (stuck < STUCK_LIMIT && !(silent && stuck >= 1)) return { ok: true, reason: '' }
  const since = lastSettled ? `since block ${lastSettled} (about ${Math.round((head - lastSettled) / 3000)}h ago)` : 'in its recent history'
  return { ok: false, reason: `The miner has not completed a session ${since} and left ${stuck} unfinished. Nothing was spent.` }
}

async function getJson<T>(path: string): Promise<T> {
  const r = await fetch(explorer() + path, { signal: AbortSignal.timeout(30_000) })
  if (!r.ok) throw new Error(`Explorer answered ${r.status}`)
  return (await r.json()) as T
}

/** Like checkMiner, but says so when the explorer cannot be read (used by the public page). */
export async function minerVerdict(address: string): Promise<{ state: 'serving' | 'down' | 'unknown'; reason: string }> {
  try {
    const [stats, list] = await Promise.all([
      getJson<{ latestBlockNumber: number }>('/api/stats'),
      getJson<{ data: Channel[] }>(`/api/compute-channels?limit=100&miner=${address}`),
    ])
    const v = judgeMiner(list.data, stats.latestBlockNumber)
    return { state: v.ok ? 'serving' : 'down', reason: v.reason }
  } catch {
    return { state: 'unknown', reason: 'The public FLOP records cannot be read right now.' }
  }
}

/** If the explorer itself is down the check passes: the failed-call pauses still limit losses. */
export async function checkMiner(address: string): Promise<{ ok: boolean; reason: string }> {
  try {
    const [stats, list] = await Promise.all([
      getJson<{ latestBlockNumber: number }>('/api/stats'),
      getJson<{ data: Channel[] }>(`/api/compute-channels?limit=100&miner=${address}`),
    ])
    return judgeMiner(list.data, stats.latestBlockNumber)
  } catch (e) {
    console.warn('[flop] miner check unavailable:', (e as Error).message)
    return { ok: true, reason: '' }
  }
}

/** On-chain hash of qwen/qwen3-8b, as used by every session of this model so far. */
const MODEL_HASH = '0x2dc476dabd39fb86d216e04f3c50313a22fa9e5bfa65f8e236557c30ddfaba55'

export interface MinerChoice {
  miner: string
  endpoint: string
  /** What this miner asks per session. Missing means the standard 0.1 FLOP. */
  escrowFlop?: number
}

interface Offer {
  endpoint?: string
  offer?: { miner?: string; modelHash?: string; minEscrow?: string }
}

/** Only public https hosts: the list comes from a third-party feed and must not point at this server's network. */
export function publicEndpoint(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const u = new URL(value)
    const host = u.hostname
    const internal = host === 'localhost' || !host.includes('.') || host.includes(':') || /^[0-9.]+$/.test(host) || /\.(local|internal|lan|home)$/.test(host)
    return u.protocol === 'https:' && !u.username && !internal ? u.origin : null
  } catch {
    return null
  }
}

export function usableOffers(offers: Offer[], maxEscrowFlop: number): MinerChoice[] {
  const max = BigInt(Math.round(maxEscrowFlop * 1e6)) * 10n ** 12n
  const found = new Map<string, MinerChoice>()
  for (const o of offers) {
    const endpoint = publicEndpoint(o.endpoint)
    const miner = o.offer?.miner
    if (!endpoint || !miner || !/^5[1-9A-HJ-NP-Za-km-z]{46,47}$/.test(miner)) continue
    if (o.offer?.modelHash?.toLowerCase() !== MODEL_HASH || !/^\d+$/.test(o.offer.minEscrow ?? '') || BigInt(o.offer.minEscrow!) > max) continue
    const asked = Number(BigInt(o.offer!.minEscrow!) / 10n ** 12n) / 1e6
    found.set(miner, { miner, endpoint, escrowFlop: Math.max(0.1, asked) })
  }
  return [...found.values()]
}

/** Miners publicly offering this model within our escrow. An unreachable feed just means no extra candidates. */
export async function discoverMiners(maxEscrowFlop: number): Promise<MinerChoice[]> {
  try {
    const url = env('FLOP_OFFER_FEED') || NETWORK.offerFeed
    const r = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (!r.ok) return []
    const j = (await r.json()) as { data?: Offer[] }
    return usableOffers(j.data ?? [], maxEscrowFlop)
  } catch (e) {
    console.warn('[flop] miner feed unavailable:', (e as Error).message)
    return []
  }
}
