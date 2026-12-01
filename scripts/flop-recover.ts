/**
 * Reclaims escrow from unfinished sessions of the wallet in FLOP_TESTNET_KEYSTORE.
 * Waits until each channel's time limit passes. Pass the channel ids as arguments.
 */
import { readFileSync } from 'node:fs'
import { balanceOf, recoverChannel, type FlopSecret } from '../server/flop-chain'

const json: unknown = JSON.parse(readFileSync(process.env.FLOP_TESTNET_KEYSTORE!, 'utf8'))
const secret: FlopSecret = { type: 'keystore', json, password: process.env.FLOP_TESTNET_KEYSTORE_PASSWORD! }
console.log('balance before', await balanceOf(secret))
let pending = process.argv.slice(2)
for (let i = 0; i < 60 && pending.length; i++) {
  const left: string[] = []
  for (const id of pending) {
    try {
      const r = await recoverChannel(secret, id)
      if (r === 'waiting') left.push(id)
      else console.log(id.slice(0, 12), r)
    } catch (e) {
      console.log(id.slice(0, 12), 'error:', (e as Error).message.slice(0, 200))
    }
  }
  pending = left
  if (pending.length) await new Promise((r) => setTimeout(r, 60_000))
}
console.log('still locked:', pending.length, 'balance after', await balanceOf(secret))
process.exit(0)
