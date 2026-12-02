/**
 * Checks the public hub (ARENA_MODE=landing) over HTTP: miner status, anonymous counters and the certificate service.
 *   bun run scripts/hub-test.ts [baseUrl] [--chain]
 * --chain also writes one real certificate on Arc Testnet (the server needs HUB_VERIFIER_KEY and a little test USDC).
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { arcTestnet } from 'viem/chains'
import { getAspect } from '../server/aspects/math'
import type { Difficulty } from '../server/aspects/types'
import { NETWORK } from '../server/network'

const BASE = process.argv.find((a) => a.startsWith('http')) ?? 'http://localhost:5180'
const CHAIN = process.argv.includes('--chain')
let failures = 0
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failures++
}
const call = async (path: string, body?: unknown) => {
  const r = await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, data: (await r.json().catch(() => ({}))) as any }
}

const health = await call('/api/health')
check('hub is in landing mode', health.data.mode === 'landing')
check('config says landing', (await call('/api/config')).data.mode === 'landing')
check('app routes are not served', (await call('/api/agents')).status === 404 && (await call('/api/me')).status === 404)

const net = await call('/api/network')
check('network status answers', net.status === 200 && ['serving', 'down', 'unknown'].includes(net.data.miner?.state), JSON.stringify(net.data.miner))

// Anonymous counters
const id = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('')
const before = (await call('/api/network')).data.stats
check('counters accept anonymous numbers', (await call('/api/telemetry', { id, agents: 2, burned: 1.5 })).status === 200)
check('bad counters are refused', (await call('/api/telemetry', { id: 'nope', agents: 2, burned: 1 })).status === 400)
check('wallet-like fields are not stored', (await call('/api/telemetry', { id, agents: 2, burned: -5, wallet: '0xabc' })).status === 400)
const after = (await call('/api/network')).data.stats
check('counters show up', after.instances >= before.instances && after.flopBurned >= before.flopBurned, JSON.stringify(after))

// Certificate service: verification
const aspect = getAspect('math')
const diffs: Difficulty[] = ['easy', 'medium', 'hard']
const leaves = Array.from({ length: 10 }, (_, i) => {
  const difficulty = diffs[i % 3]
  const seed = `hub-test:${Date.now()}:${i}:${Math.random().toString(16).slice(2)}`
  const key = aspect.generate(difficulty, seed).answer
  return { problemId: `p${i}`, difficulty, seed, answer: aspect.verify(key, key).canonical ?? key }
})
const agent = privateKeyToAccount(generatePrivateKey()).address
check('too few solves are refused', (await call('/api/cert/claim', { agent, leaves: leaves.slice(0, 3) })).status === 400)
check('bad agent address is refused', (await call('/api/cert/claim', { agent: '0x1', leaves })).status === 400)
const wrong = leaves.map((l, i) => (i === 4 ? { ...l, answer: '999999999999' } : l))
const w = await call('/api/cert/claim', { agent, leaves: wrong })
check('a wrong answer is refused', w.status === 400 && w.data.code === 'wrong_answer', JSON.stringify(w.data))
const dup = [...leaves.slice(0, 9), { ...leaves[0], problemId: 'other' }]
check('a repeated problem is refused', (await call('/api/cert/claim', { agent, leaves: dup })).status === 400)

if (!CHAIN) {
  const ok = await call('/api/cert/claim', { agent, leaves })
  check('valid answers pass the check (then stop at chain or limit)', ok.status === 200 || ok.status === 503 || ok.status === 502, `${ok.status} ${JSON.stringify(ok.data).slice(0, 100)}`)
} else {
  const ok = await call('/api/cert/claim', { agent, leaves })
  check('certificate is written on Arc Testnet', ok.status === 200 && /^0x[0-9a-f]{64}$/i.test(ok.data.txHash ?? ''), JSON.stringify(ok.data))
  const pub = createPublicClient({ chain: arcTestnet, transport: http() })
  const [tokenId, cert] = await pub.readContract({
    address: NETWORK.certificate,
    abi: parseAbi(['function certificateOf(address agent) view returns (uint256 tokenId, (uint32 solves, uint8 tier, uint64 updatedAt, bytes32 evidenceRoot) cert)']),
    functionName: 'certificateOf',
    args: [agent],
  })
  check('the chain holds 10 solves, Bronze', tokenId > 0n && cert.solves === 10 && cert.tier === 1, `${cert.solves} tier ${cert.tier}`)
  check('the evidence root matches', cert.evidenceRoot === ok.data.root, cert.evidenceRoot)
  const again = await call('/api/cert/claim', { agent, leaves })
  check('a repeat claim changes nothing', again.status === 200 && again.data.already === true, JSON.stringify(again.data))
  console.log(`certificate for ${agent}: ${ok.data.txHash}`)
}

console.log(failures ? `\n${failures} check(s) failed` : '\nHub checks passed')
process.exit(failures ? 1 : 0)
