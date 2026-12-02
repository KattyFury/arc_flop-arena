/** Offline test of the miner judgement, plus a live read-only look at the configured miner. */
import { miner } from '../server/flop'
import { checkMiner, discoverMiners, judgeMiner, publicEndpoint, usableOffers } from '../server/miner-check'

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

check('internal addresses are refused', ['http://a.com', 'https://localhost', 'https://127.0.0.1', 'https://10.0.0.5', 'https://[::1]', 'https://app', 'https://db.internal', 'https://u@a.com'].every((u) => publicEndpoint(u) === null))
check('public https is accepted', publicEndpoint('https://flop-testnet-m01.frbl.ai/path') === 'https://flop-testnet-m01.frbl.ai')
const offer = (minEscrow: string, modelHash = '0x2dc476dabd39fb86d216e04f3c50313a22fa9e5bfa65f8e236557c30ddfaba55') => ({ endpoint: 'https://m.example.com', offer: { miner: '5E7kqJ6wFEMJpxLwzDDsm2otMaJqL747QtsKgYds8tZtxB6a', modelHash, minEscrow } })
check('cheap offer for our model is used', usableOffers([offer('20000000000')], 0.1).length === 1)
check('a miner silent for 10 hours with one abandoned job is not serving', !judgeMiner([{ status: 'settled', statusBlockNumber: 1000, openedBlock: 900 }, { status: 'open', statusBlockNumber: 5000, openedBlock: 5000 }] as never, 40_000).ok)
check('a miner silent for 10 hours with no abandoned job is not condemned', judgeMiner([{ status: 'settled', statusBlockNumber: 1000, openedBlock: 900 }] as never, 40_000).ok)
check('expensive offer is ignored', usableOffers([offer('3500000000000000000')], 0.1).length === 0)
check('expensive offer is used when the price limit allows it', usableOffers([offer('3500000000000000000')], 3.6)[0]?.escrowFlop === 3.5)
check('cheap offer still pays the standard 0.1', usableOffers([offer('20000000000')], 0.2)[0]?.escrowFlop === 0.1)
check('other model is ignored', usableOffers([offer('1', '0xabc')], 0.1).length === 0)

console.log('discovered (read-only):', await discoverMiners(0.1))
console.log('live (read-only):', miner().endpoint, await checkMiner(miner().miner))
process.exit(failed ? 1 : 0)
