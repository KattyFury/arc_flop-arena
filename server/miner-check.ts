/**
 * Free check, from the public explorer, that the miner still finishes jobs. Opening a session
 * with a dead miner loses FLOP, so this runs before money moves.
 */
import { env } from './env'

const explorer = () => (env('FLOP_EXPLORER') || 'https://testnet.flopscan.io').replace(/\/+$/, '')
/** A session lives 1200s; after this many blocks an unsettled channel counts as abandoned. */
const STALE_BLOCKS = 1500
/** This many abandoned sessions since the last settled one means the miner is not serving. */
const STUCK_LIMIT = 3

export interface Channel {
  status: string
  openedBlock: number
  statusBlockNumber: number
}

export function judgeMiner(channels: Channel[], head: number): { ok: boolean; reason: string } {
  const lastSettled = channels.reduce((m, c) => (c.status === 'settled' ? Math.max(m, c.statusBlockNumber) : m), 0)
  const stuck = channels.filter((c) => c.status !== 'settled' && c.openedBlock > lastSettled && head - c.openedBlock > STALE_BLOCKS).length
  if (stuck < STUCK_LIMIT) return { ok: true, reason: '' }
  const since = lastSettled ? `since block ${lastSettled} (about ${Math.round((head - lastSettled) / 3000)}h ago)` : 'in its recent history'
  return { ok: false, reason: `The miner has not completed a session ${since} and left ${stuck} unfinished. Nothing was spent.` }
}

async function getJson<T>(path: string): Promise<T> {
  const r = await fetch(explorer() + path, { signal: AbortSignal.timeout(30_000) })
  if (!r.ok) throw new Error(`Explorer answered ${r.status}`)
  return (await r.json()) as T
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
