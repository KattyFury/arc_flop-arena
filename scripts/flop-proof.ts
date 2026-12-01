/**
 * Spends REAL testnet FLOP: self-test (3 calls) plus one easy problem, capped at 1.2 FLOP.
 * Needs FLOP_TESTNET_KEYSTORE and FLOP_TESTNET_KEYSTORE_PASSWORD, and a throwaway ARENA_DATA_FILE.
 */
import { readFileSync } from 'node:fs'
import { buildSystemPrompt, extractAction, runAgentLoop } from '../server/agent-runtime'
import { generateMathProblem } from '../server/aspects/math/generators'
import { MODEL, callCost, ensureSelftest, importWallet, refreshBalance, spentToday, walletOf } from '../server/flop'
import { db, flush, type AgentRec } from '../server/store'

if (!process.env.ARENA_DATA_FILE) throw new Error('Set ARENA_DATA_FILE to a throwaway path')
const owner = '0x0000000000000000000000000000000000000001'
db().users[owner] ??= { address: owner, createdAt: Date.now() }
const json: unknown = JSON.parse(readFileSync(process.env.FLOP_TESTNET_KEYSTORE!, 'utf8'))
const wallet = await importWallet(owner, { type: 'keystore', json, password: process.env.FLOP_TESTNET_KEYSTORE_PASSWORD! })
wallet.dailyCap = 1.2

const t0 = Date.now()
const stamp = () => `[${Math.round((Date.now() - t0) / 1000)}s]`
const before = await refreshBalance(owner)
console.log(stamp(), 'wallet', wallet.address, 'balance', before, 'cost per call', callCost(), wallet.balanceError ?? '')

try {
  await ensureSelftest(owner, extractAction, (l) => console.log(stamp(), l))
  const p = generateMathProblem('easy', `proof:${Date.now()}`)
  console.log(stamp(), 'problem:', p.statement)
  const agent: AgentRec = {
    id: 'proof', owner, name: 'Proof', description: '', aspect: 'math', model: MODEL,
    systemPrompt: 'You solve math problems. Be brief. Compute with the calculator and submit the answer.',
    skills: ['calculator'], loop: { maxSteps: 6, temperature: 0.2, votes: 1, verifyBeforeSubmit: false, maxTokensPerRun: 20000 },
    active: false, wallet: {}, createdAt: Date.now(),
  }
  console.log('system prompt chars', buildSystemPrompt(agent).length)
  const res = await runAgentLoop({ agent, owner, problem: p, push: (s) => console.log(stamp(), s.kind, s.action ?? '', JSON.stringify(s.input ?? s.text ?? ''), s.observation ?? '', s.flop ? `${s.flop} FLOP ${s.tokens} tok` : '') })
  console.log(stamp(), 'result', res, 'expected', p.answer, res.answer === p.answer ? 'CORRECT' : 'NOT CORRECT')
} catch (e) {
  console.log(stamp(), 'STOPPED:', (e as Error).message)
}
console.log('channels still locked (reclaim with scripts/flop-recover.ts):', walletOf(owner)!.openChannels ?? [])
console.log(stamp(), 'spent', spentToday(walletOf(owner)!), 'balance', await refreshBalance(owner))
flush()
process.exit(0)
