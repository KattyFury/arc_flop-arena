/** Offline test of the miner judgement, plus a live read-only look at the configured miner. */
import { miner } from '../server/flop'
import { checkMiner, judgeMiner } from '../server/miner-check'

let failed = 0
const check = (name: string, ok: boolean) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) failed++
}
const ch = (status: string, openedBlock: number, statusBlockNumber = openedBlock) => ({ status, openedBlock, statusBlockNumber })
check('no history is allowed', judgeMiner([], 10_000).ok)
check('recent unfinished sessions are allowed', judgeMiner([ch('open', 9_900), ch('open', 9_950), ch('open', 9_990)], 10_000).ok)
check('three abandoned sessions block', !judgeMiner([ch('open', 2000), ch('open', 3000), ch('timedout', 4000)], 10_000).ok)
check('a later settled session clears old failures', judgeMiner([ch('open', 2000), ch('open', 3000), ch('open', 4000), ch('settled', 5000, 5100)], 10_000).ok)

console.log('live (read-only):', miner().endpoint, await checkMiner(miner().miner))
process.exit(failed ? 1 : 0)
