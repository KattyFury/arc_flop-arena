/**
 * Circle developer-controlled wallets on Arc Testnet.
 * - one EOA wallet per agent (its onchain identity)
 * - one verifier wallet that calls MathCertificate.record(...)
 * Secrets come from env only and are never logged.
 */
import { initiateDeveloperControlledWalletsClient } from '@circle-fin/developer-controlled-wallets'
import { waitForSuccessfulTransaction } from '../src/onchain-wait'
import { circleApiKey, circleEntitySecret, env } from './env'
import { NETWORK } from './network'
import { db, save } from './store'
import { singleton } from './util'

type Client = ReturnType<typeof initiateDeveloperControlledWalletsClient>

const BLOCKCHAIN = 'ARC-TESTNET' as const

export const certificateAddress = (): `0x${string}` | undefined => {
  const a = env('VITE_MATH_CERTIFICATE_ADDRESS')
  return a && /^0x[0-9a-fA-F]{40}$/.test(a) ? (a as `0x${string}`) : NETWORK.certificate
}

export const circleConfigured = () => Boolean(circleApiKey() && circleEntitySecret())

const holder = singleton('circleClient', () => ({ client: null as Client | null, sig: '' }))

function client(): Client {
  const apiKey = circleApiKey()
  const entitySecret = circleEntitySecret()
  if (!apiKey || !entitySecret) throw new Error('Circle credentials are not configured')
  const sig = `${apiKey.length}:${apiKey.slice(-6)}:${entitySecret.length}:${entitySecret.slice(-4)}`
  if (!holder.client || holder.sig !== sig) {
    holder.client = initiateDeveloperControlledWalletsClient({ apiKey, entitySecret })
    holder.sig = sig
  }
  return holder.client
}

async function walletSetId(): Promise<string> {
  const s = db().settings.circle
  if (s.walletSetId) return s.walletSetId
  const r = await client().createWalletSet({ name: 'Flop Arena' })
  const id = r.data?.walletSet?.id
  if (!id) throw new Error('Circle did not return a wallet set')
  s.walletSetId = id
  save()
  return id
}

export async function createEoaWallet(name: string, refId: string): Promise<{ id: string; address: string }> {
  const setId = await walletSetId()
  const r = await client().createWallets({
    accountType: 'EOA',
    blockchains: [BLOCKCHAIN],
    count: 1,
    walletSetId: setId,
    metadata: [{ name: name.slice(0, 50), refId }],
  })
  const w = r.data?.wallets?.[0]
  if (!w?.id || !w.address) throw new Error('Circle did not return a wallet')
  return { id: w.id, address: w.address.toLowerCase() }
}

export async function ensureVerifierWallet(): Promise<{ id: string; address: string }> {
  const s = db().settings.circle
  if (s.verifierWalletId && s.verifierAddress) return { id: s.verifierWalletId, address: s.verifierAddress }
  const w = await createEoaWallet('Flop Arena verifier', 'verifier')
  s.verifierWalletId = w.id
  s.verifierAddress = w.address
  save()
  return w
}

export async function usdcBalanceOf(walletId: string): Promise<string | null> {
  try {
    const r = await client().getWalletTokenBalance({ id: walletId })
    const usdc = r.data?.tokenBalances?.find((b) => b.token?.symbol === 'USDC')
    return usdc?.amount ?? '0'
  } catch {
    return null
  }
}

export interface RecordResult {
  txId: string
  txHash?: string
}

/** Submit record(agent, solves, root). Returns the Circle transaction id as soon as it exists. */
export async function submitRecord(agent: string, solves: number, root: string): Promise<string> {
  const contract = certificateAddress()
  if (!contract) throw new Error('Certificate contract address is not configured')
  const verifier = db().settings.circle.verifierWalletId
  if (!verifier) throw new Error('Verifier wallet is not set up')
  const r = await client().createContractExecutionTransaction({
    walletId: verifier,
    contractAddress: contract,
    abiFunctionSignature: 'record(address,uint32,bytes32)',
    abiParameters: [agent, String(solves), root],
    fee: { type: 'level', config: { feeLevel: 'MEDIUM' } },
  })
  const id = r.data?.id
  if (!id) throw new Error('Circle did not return a transaction id')
  return id
}

/** Wait for a Circle transaction to reach COMPLETE. Throws on FAILED, DENIED, CANCELLED or timeout. */
export async function waitForTx(txId: string): Promise<RecordResult> {
  const tx = await waitForSuccessfulTransaction(
    async () => (await client().getTransaction({ id: txId })).data?.transaction,
    (t) => t?.state,
    { label: 'Certificate record', timeoutMs: 120_000 },
  )
  return { txId, txHash: tx?.txHash }
}
