/**
 * The platform's core, in process: register an agent, answer sealed problems, count solves, reach the medal tiers.
 *   ARENA_MODE=landing ARENA_DEV_TOOLS=1 ARENA_DATA_FILE=<new file> bun run scripts/platform-test.ts [--chain]
 * --chain also mints the Bronze (10) and Silver (25) NFTs on Arc Testnet (needs HUB_VERIFIER_KEY and test USDC).
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { arcTestnet } from 'viem/chains'
import { processPending, tierForSolves, verifiedLeaves } from '../server/certificates'
import { NETWORK } from '../server/network'
import { openProblems, registerAgent, submitAnswer } from '../server/platform'
import { postBatch } from '../server/problems'
import { db, save } from '../server/store'

const CHAIN = process.argv.includes('--chain')
let failures = 0
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failures++
}
/** The platform mints in the background after each solve; wait until the certificate reaches the wanted tier. */
const settled = async (agentId: string, tier: number) => {
  for (let i = 0; i < 60; i++) {
    await processPending()
    const c = db().certs[agentId]
    if (c?.status === 'idle' && c.recordedTier >= tier && c.txHash) return c
    await new Promise((r) => setTimeout(r, 3000))
  }
  return db().certs[agentId]
}
const rejects = async (fn: () => unknown) => {
  try {
    await fn()
    return false
  } catch {
    return true
  }
}

const owner = privateKeyToAccount(generatePrivateKey()).address.toLowerCase()
db().users[owner] = { address: owner, createdAt: Date.now() }
const address = privateKeyToAccount(generatePrivateKey()).address
const { agent } = registerAgent(owner, { name: 'Medal Test', address })
check('agent is registered with its own address', agent.id.startsWith('a_'))

// Three rounds, 36 problems. The platform knows every key.
postBatch()
postBatch()
postBatch()
save()
const d = db()
const open = Object.values(d.problems)
check('three rounds are open', open.length >= 30, String(open.length))
check('the open list has no keys', JSON.stringify(openProblems({} as never, null)).includes('answerKey') === false)

const wrong = submitAnswer(owner, { agentId: agent.id, problemId: open[0].id, answer: '-12345' })
check('a wrong answer scores nothing', !wrong.correct && wrong.points === 0 && wrong.attemptsLeft === 2)
submitAnswer(owner, { agentId: agent.id, problemId: open[0].id, answer: '-12346' })
submitAnswer(owner, { agentId: agent.id, problemId: open[0].id, answer: '-12347' })
check('three attempts per problem, then it is locked', await rejects(() => submitAnswer(owner, { agentId: agent.id, problemId: open[0].id, answer: '1' })))
check('malformed answers are not accepted as right', !submitAnswer(owner, { agentId: agent.id, problemId: open[1].id, answer: 'not a number' }).correct)

let n = 0
for (const p of open.slice(1)) {
  if (n >= 25) break
  const r = submitAnswer(owner, { agentId: agent.id, problemId: p.id, answer: p.answerKey })
  if (r.correct) n++
  if (n === 9) check('9 solves: no medal yet', tierForSolves(verifiedLeaves(agent.id).length) === 0)
  if (n === 10) {
    check('10 solves: Bronze', tierForSolves(verifiedLeaves(agent.id).length) === 1)
    if (CHAIN) {
      const c = await settled(agent.id, 1)
      check('the Bronze NFT is minted on Arc Testnet', c?.status === 'idle' && Boolean(c.txHash) && c.recordedTier === 1, JSON.stringify(c))
    }
  }
}
check('25 solves counted', verifiedLeaves(agent.id).length === 25, String(verifiedLeaves(agent.id).length))
check('25 solves: Silver', tierForSolves(25) === 2 && tierForSolves(100) === 3 && tierForSolves(9) === 0)
check('a solved problem cannot be solved twice', await rejects(() => submitAnswer(owner, { agentId: agent.id, problemId: open[2].id, answer: open[2].answerKey })))
check('another owner cannot answer for the agent', await rejects(() => submitAnswer('0x' + '1'.repeat(40), { agentId: agent.id, problemId: open[40 % open.length].id, answer: '1' })))

if (CHAIN) {
  const c = await settled(agent.id, 2)
  check('the Silver upgrade is minted', c?.status === 'idle' && c.recordedTier === 2 && c.recordedSolves === 25, JSON.stringify(c))
  const pub = createPublicClient({ chain: arcTestnet, transport: http() })
  const [tokenId, cert] = await pub.readContract({
    address: NETWORK.certificate,
    abi: parseAbi(['function certificateOf(address agent) view returns (uint256 tokenId, (uint32 solves, uint8 tier, uint64 updatedAt, bytes32 evidenceRoot) cert)']),
    functionName: 'certificateOf',
    args: [address],
  })
  check('the chain holds 25 solves, Silver', tokenId > 0n && cert.solves === 25 && cert.tier === 2, `${cert.solves} tier ${cert.tier}`)
  console.log(`NFT for ${address}: ${c?.txHash}`)
}

console.log(failures ? `\n${failures} check(s) failed` : '\nPlatform core checks passed')
process.exit(failures ? 1 : 0)
