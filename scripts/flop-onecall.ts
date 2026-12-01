/**
 * Diagnostic: ONE real paid call (0.1 FLOP escrow) with request logging. It lets the SDK finish or fail
 * by itself (no early cut-off), so the failing stage and the SDK's own diagnostics are visible.
 * Needs FLOP_TESTNET_KEYSTORE(_PASSWORD). Miner: FLOP_MINER, FLOP_MINER_ENDPOINT.
 */
import { readFileSync } from 'node:fs'
import { balanceOf, recoverChannel, runSession, type FlopSecret } from '../server/flop-chain'
import { MODEL, miner } from '../server/flop'

const json: unknown = JSON.parse(readFileSync(process.env.FLOP_TESTNET_KEYSTORE!, 'utf8'))
const secret: FlopSecret = { type: 'keystore', json, password: process.env.FLOP_TESTNET_KEYSTORE_PASSWORD! }
const t0 = Date.now()
const log = (...a: unknown[]) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a)

log('miner', miner().endpoint, 'balance', await balanceOf(secret))
let channel = ''
let ok = false
const deadline = setTimeout(() => {
  log('gave up after 25 min. channel', channel)
  process.exit(2)
}, 25 * 60_000)
const heartbeat = setInterval(() => log('...waiting'), 60_000)
try {
  const r = await runSession(secret, {
    ...miner(),
    model: MODEL,
    messages: [{ role: 'user', content: 'What is 17 + 25? Reply with the number only. /no_think' }],
    maxTokens: 64,
    onChannel: (id) => {
      channel = id
      log('channel', id)
    },
  })
  ok = true
  log('REPLY', JSON.stringify(r))
} catch (e) {
  const sdk = await import('@flop-labs/sdk')
  const diag = (sdk as unknown as { getDirectSessionDiagnostics?: (x: unknown) => unknown }).getDirectSessionDiagnostics?.(e)
  const chainOfCauses: string[] = []
  for (let c: unknown = e; c instanceof Error && chainOfCauses.length < 5; c = (c as Error & { cause?: unknown }).cause) chainOfCauses.push(c.message.slice(0, 300))
  log('ERROR', chainOfCauses.join(' <- '))
  log('diagnostics', JSON.stringify(diag ?? null))
}
clearTimeout(deadline)
clearInterval(heartbeat)
if (!ok && channel) log('escrow', await recoverChannel(secret, channel).catch((e: Error) => e.message))
log('balance', await balanceOf(secret), 'ok', ok)
process.exit(ok ? 0 : 1)
