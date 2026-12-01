/**
 * Wallet layer. Wallets are Circle developer-controlled wallets when Circle
 * credentials (API key + entity secret) are configured, and otherwise
 * server-held testnet keys. Ids that start with "local_" are server-held keys,
 * so wallets of both kinds can live side by side and Circle can be switched on
 * later without touching the contract or the app.
 *
 * Server-held keys are for Arc Testnet only. Keys are encrypted at rest with
 * APP_SECRET (or a generated secret file) and never leave the server.
 */
import { createPublicClient, createWalletClient, erc20Abi, http, parseAbi } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { arcTestnet } from 'viem/chains'
import { getUsdc, requireChain } from '../src/onchain-facts'
import { Amount, usdcDecimalsFor } from '../src/onchain-money'
import * as circle from './circle'
import { env } from './env'
import { db, now, save } from './store'
import { decryptSecret, encryptSecret, randomHex } from './util'

export const certificateAddress = circle.certificateAddress
export const circleConfigured = circle.circleConfigured

const isLocal = (id: string) => id.startsWith('local_')

export const signerMode = (): 'circle' | 'local' => (circle.circleConfigured() ? 'circle' : 'local')

/** Arc Testnet RPC: the sandbox proxy when it covers this chain, otherwise the public URL from the facts module. */
function rpcUrl(): string {
  const base = env('RPC_PROXY_BASE_URL')
  const token = env('RPC_PROXY_TOKEN')
  const chains = (env('RPC_PROXY_CHAINS') || '').split(',')
  if (base && token && chains.includes('Arc_Testnet')) return `${base}/api/rpc/Arc_Testnet?_rpc_token=${token}`
  return requireChain(arcTestnet.id).rpcUrls[0]
}

/** Transactions go to the public endpoint: the sandbox proxy serves reads only. */
const publicRpcUrl = () => requireChain(arcTestnet.id).rpcUrls[0]

const publicClient = () => createPublicClient({ chain: arcTestnet, transport: http(rpcUrl()) })

function localAccount(walletId: string) {
  const rec = db().wallets[walletId]
  if (!rec) throw new Error('Wallet key not found')
  return privateKeyToAccount(decryptSecret(rec.enc) as `0x${string}`)
}

function createLocalWallet(): { id: string; address: string } {
  const pk = generatePrivateKey()
  const account = privateKeyToAccount(pk)
  const id = `local_${randomHex(8)}`
  db().wallets[id] = { address: account.address.toLowerCase(), enc: encryptSecret(pk), createdAt: now() }
  save()
  return { id, address: account.address.toLowerCase() }
}

export async function createEoaWallet(name: string, refId: string): Promise<{ id: string; address: string }> {
  return circle.circleConfigured() ? circle.createEoaWallet(name, refId) : createLocalWallet()
}

export async function ensureVerifierWallet(): Promise<{ id: string; address: string }> {
  const s = db().settings.circle
  if (s.verifierWalletId && s.verifierAddress) return { id: s.verifierWalletId, address: s.verifierAddress }
  if (circle.circleConfigured()) return circle.ensureVerifierWallet()
  const w = createLocalWallet()
  s.verifierWalletId = w.id
  s.verifierAddress = w.address
  save()
  return w
}

/** USDC balance in the 6-decimal ERC-20 view (the same pool that pays gas on Arc). */
export async function usdcBalanceOf(walletId: string): Promise<string | null> {
  try {
    if (!isLocal(walletId)) return await circle.usdcBalanceOf(walletId)
    const usdc = getUsdc(arcTestnet.id)
    if (!usdc) return null
    const raw = await publicClient().readContract({ address: usdc.address as `0x${string}`, abi: erc20Abi, functionName: 'balanceOf', args: [db().wallets[walletId].address as `0x${string}`] })
    return Amount.fromRaw(raw, usdcDecimalsFor(arcTestnet.id)).toFixed(2)
  } catch {
    return null
  }
}

const recordAbi = parseAbi(['function record(address agent, uint32 verifiedSolves, bytes32 evidenceRoot)'])

/** Submit record(agent, solves, root) from the verifier. Returns a transaction id (a tx hash for server-held keys). */
export async function submitRecord(agent: string, solves: number, root: string): Promise<string> {
  const verifier = db().settings.circle.verifierWalletId
  if (!verifier) throw new Error('Verifier wallet is not set up')
  if (!isLocal(verifier)) return circle.submitRecord(agent, solves, root)
  const contract = certificateAddress()
  if (!contract) throw new Error('Certificate contract address is not configured')
  const wallet = createWalletClient({ account: localAccount(verifier), chain: arcTestnet, transport: http(publicRpcUrl()) })
  return wallet.writeContract({ address: contract, abi: recordAbi, functionName: 'record', args: [agent as `0x${string}`, solves, root as `0x${string}`] })
}

export async function waitForTx(txId: string): Promise<{ txId: string; txHash?: string }> {
  if (!txId.startsWith('0x')) return circle.waitForTx(txId)
  const receipt = await publicClient().waitForTransactionReceipt({ hash: txId as `0x${string}`, timeout: 120_000 })
  if (receipt.status !== 'success') throw new Error(`Certificate transaction reached terminal state ${receipt.status} instead of success`)
  return { txId, txHash: txId }
}
