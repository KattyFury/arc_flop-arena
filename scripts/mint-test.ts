/**
 * Live mint test against Arc Testnet. Runs on a throwaway copy of the store so the real
 * verifier key is used but real data is untouched. Needs ARENA_DEV_TOOLS=1 on the server.
 *   bun run scripts/mint-test.ts [baseUrl]
 * The 5 solves are inserted through the dev tool, so this tests the certificate pipeline,
 * not model quality.
 */
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const BASE = process.argv[2] ?? 'http://localhost:5174'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function call<T>(path: string, token: string | null, method = 'GET', body?: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, data: (await res.json()) as T }
}

const account = privateKeyToAccount(generatePrivateKey())
const ch = await call<{ message: string }>(`/api/auth/challenge?address=${account.address}`, null)
const signature = await account.signMessage({ message: ch.data.message })
const v = await call<{ token: string; isAdmin: boolean }>('/api/auth/verify', null, 'POST', { address: account.address, message: ch.data.message, signature })
if (!v.data.isAdmin) throw new Error('Not admin on this server copy. Use a store with no users yet.')

const created = await call<{ agent: { id: string } }>('/api/agents', v.data.token, 'POST', { name: 'Mint Test', model: 'qwen3-4b', systemPrompt: 'You are a careful solver.', skills: ['calculator'] })
const id = created.data.agent.id
let address: string | null = null
for (let i = 0; i < 20 && !address; i++) {
  await sleep(500)
  address = (await call<{ address: string | null }>(`/api/agents/${id}/certificate`, null)).data.address
}
console.log('agent wallet', address)
const forced = await call<{ added: number }>('/api/admin/dev/force-solve', v.data.token, 'POST', { agentId: id, count: 5 })
console.log('solves inserted', forced.data.added)

for (let i = 0; i < 60; i++) {
  await sleep(2000)
  const c = (await call<{ solves: number; tier: number; recorded: { status: string; error: string | null; txHash: string | null } }>(`/api/agents/${id}/certificate`, null)).data
  console.log(`t+${(i + 1) * 2}s status=${c.recorded.status} tx=${c.recorded.txHash ?? '-'} err=${c.recorded.error ?? '-'}`)
  if (c.recorded.status === 'idle' && c.recorded.txHash) {
    console.log('MINTED agent', address, 'tx', c.recorded.txHash)
    process.exit(0)
  }
}
console.log('Timed out waiting for the mint')
process.exit(1)
