/** Writes a certificate (Bronze / Silver / Gold NFT) on Arc Testnet from the platform's verifier key. */
import { createPublicClient, createWalletClient, http, parseAbi } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { arcTestnet } from 'viem/chains'
import { env } from './env'
import { NETWORK } from './network'

const abi = parseAbi([
  'function record(address agent, uint32 verifiedSolves, bytes32 evidenceRoot)',
  'function certificateOf(address agent) view returns (uint256 tokenId, (uint32 solves, uint8 tier, uint64 updatedAt, bytes32 evidenceRoot) cert)',
])

export const verifierConfigured = () => Boolean(env('HUB_VERIFIER_KEY'))

export async function mintCertificate(agent: string, solves: number, root: string): Promise<{ txHash?: string; already?: boolean }> {
  const key = env('HUB_VERIFIER_KEY')
  if (!key) throw new Error('The platform has no verifier key')
  const contract = (env('VITE_MATH_CERTIFICATE_ADDRESS') || NETWORK.certificate) as `0x${string}`
  const pub = createPublicClient({ chain: arcTestnet, transport: http() })
  const [, existing] = await pub.readContract({ address: contract, abi, functionName: 'certificateOf', args: [agent as `0x${string}`] })
  if (existing.solves >= solves) return { already: true }
  const wallet = createWalletClient({ account: privateKeyToAccount(key as `0x${string}`), chain: arcTestnet, transport: http() })
  const tx = await wallet.writeContract({ address: contract, abi, functionName: 'record', args: [agent as `0x${string}`, solves, root as `0x${string}`] })
  const rcpt = await pub.waitForTransactionReceipt({ hash: tx, timeout: 120_000 })
  if (rcpt.status !== 'success') throw new Error(`Certificate transaction reached terminal state ${rcpt.status} instead of success`)
  return { txHash: tx }
}
