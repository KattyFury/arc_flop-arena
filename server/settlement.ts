/** What the chain says was really paid: settled sessions of one wallet, read from the public explorer. */
import { env } from './env'
import { NETWORK } from './network'
import { singleton } from './util'

export interface Settled {
  count: number
  flop: number
  at: number
}

const cache = singleton('settled', () => new Map<string, Settled>())
const TTL = 3 * 60_000

type Channel = { status?: string; paymentStatus?: string; minerPaid?: string; escrow?: string }

export const settledCached = (address: string | undefined): Settled | null => (address ? (cache.get(address) ?? null) : null)

/** Sessions with paymentStatus PAID. The amount is what the miner received. Unreachable explorer keeps the last value. */
export async function refreshSettled(address: string | undefined): Promise<Settled | null> {
  if (!address) return null
  const old = cache.get(address)
  if (old && Date.now() - old.at < TTL) return old
  try {
    const base = (env('FLOP_EXPLORER') || NETWORK.flopExplorer).replace(/\/+$/, '')
    const r = await fetch(`${base}/api/compute-channels?agent=${address}&limit=200`, { signal: AbortSignal.timeout(20_000) })
    if (!r.ok) return old ?? null
    const rows = ((await r.json()) as { data?: Channel[] }).data ?? []
    let wei = 0n
    let count = 0
    for (const c of rows) {
      if (c.status !== 'settled' || c.paymentStatus !== 'PAID') continue
      count++
      wei += BigInt(/^\d+$/.test(c.minerPaid ?? '') ? c.minerPaid! : (c.escrow ?? '0'))
    }
    const out = { count, flop: Number(wei / 10n ** 12n) / 1e6, at: Date.now() }
    cache.set(address, out)
    return out
  } catch {
    return old ?? null
  }
}
