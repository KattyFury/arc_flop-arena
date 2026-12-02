/**
 * Everything that touches FLOP testnet: keys, balance, one paid miner session, faucet claim.
 * No app state here. With FLOP_MOCK_URL set (tests only) the chain is simulated in memory
 * and replies come from the local mock gateway.
 */
import { NETWORK } from './network'
import { env } from './env'
import { singleton } from './util'

export const RPC = () => env('FLOP_RPC') || NETWORK.flopRpc
export const GENESIS = '0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800'

/** What is needed to rebuild a keypair. Stored encrypted. */
export type FlopSecret = { type: 'mnemonic'; mnemonic: string } | { type: 'keystore'; json: unknown; password: string }

export interface SessionRequest {
  miner: string
  endpoint: string
  model: string
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
  maxTokens: number
  escrowFlop: number
  /** Called with the channel id before the opening transaction, so locked escrow can always be reclaimed. */
  onChannel?: (channelId: string) => void
}
export interface SessionReply {
  content: string
  promptTokens: number
  completionTokens: number
}
export interface ClaimResult {
  outcome: string
  granted: boolean
  amount: number | null
  text: string
  tx: string
}

const mockUrl = () => env('FLOP_MOCK_URL')?.replace(/\/+$/, '')
export const isMock = () => Boolean(mockUrl())
const mock = singleton('flopMock', () => ({ balances: new Map<string, number>(), claims: new Map<string, number>() }))
const mockBalance = (a: string) => {
  if (!mock.balances.has(a)) mock.balances.set(a, Number(env('FLOP_MOCK_BALANCE') ?? 0))
  return mock.balances.get(a)!
}

async function keyring() {
  const { Keyring } = await import('@polkadot/keyring')
  const { cryptoWaitReady } = await import('@polkadot/util-crypto')
  await cryptoWaitReady()
  return new Keyring({ type: 'sr25519' })
}

export async function newSecret(): Promise<FlopSecret> {
  const { mnemonicGenerate } = await import('@polkadot/util-crypto')
  return { type: 'mnemonic', mnemonic: mnemonicGenerate(12) }
}

export async function pairOf(secret: FlopSecret) {
  const ring = await keyring()
  if (secret.type === 'mnemonic') return ring.addFromUri(secret.mnemonic, {}, 'sr25519')
  const pair = ring.addFromJson(secret.json as Parameters<typeof ring.addFromJson>[0])
  pair.decodePkcs8(secret.password)
  return pair
}

/** A password-protected keystore file the owner can keep or import elsewhere. */
export async function exportKeystore(secret: FlopSecret, password: string) {
  return (await pairOf(secret)).toJson(password)
}

type Pair = Awaited<ReturnType<typeof pairOf>>

const conns = singleton('flopConns', () => new Map<string, Promise<unknown>>())

async function connect(pair: Pair) {
  // The public RPC can take several seconds per request; the SDK's 10s default is too short.
  process.env.FLOP_RPC_TIMEOUT_MS ||= '90000'
  const sdk = await import('@flop-labs/sdk')
  const open = () => sdk.FlopClient.createWithKeypair(RPC(), pair, { expectedGenesisHash: GENESIS })
  let p = conns.get(pair.address) as ReturnType<typeof open> | undefined
  const alive = p ? await p.then((c) => c.api.isConnected).catch(() => false) : false
  if (!p || !alive) {
    if (p) void p.then((c) => c.api.disconnect()).catch(() => {})
    p = open()
    conns.set(pair.address, p)
    p.catch(() => conns.delete(pair.address))
  }
  return { sdk, client: await p }
}

const WEI_PER_MICRO = 10n ** 12n

export async function balanceOf(secret: FlopSecret): Promise<number> {
  const pair = await pairOf(secret)
  if (isMock()) return mockBalance(pair.address)
  const { client } = await connect(pair)
  const account = (await client.api.query.system.account(pair.address)) as unknown as { data: { free: { toString(): string } } }
  return Number(BigInt(account.data.free.toString()) / WEI_PER_MICRO) / 1e6
}

/** One chat turn paid through a direct session. The miner receives the whole escrow. Never retried here. */
export async function runSession(secret: FlopSecret, req: SessionRequest): Promise<SessionReply> {
  const pair = await pairOf(secret)
  if (isMock()) {
    const r = await fetch(`${mockUrl()}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer mock-key' },
      body: JSON.stringify({ model: req.model, messages: req.messages, max_tokens: req.maxTokens }),
    })
    if (!r.ok) {
      const body = await r.text()
      // A failure the miner reports as unpaid leaves the wallet untouched; any other one keeps the escrow.
      if (!body.includes('(unpaid)')) mock.balances.set(pair.address, mockBalance(pair.address) - req.escrowFlop)
      throw new Error(`Mock miner answered ${r.status}`)
    }
    const j = (await r.json()) as { choices: Array<{ message: { content: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } }
    mock.balances.set(pair.address, mockBalance(pair.address) - req.escrowFlop - 0.0085)
    return { content: j.choices[0].message.content, promptTokens: j.usage?.prompt_tokens ?? 0, completionTokens: j.usage?.completion_tokens ?? 0 }
  }
  const { sdk, client } = await connect(pair)
  traceMiner(req.endpoint)
  // The SDK reports a refusal only after its ~20 min refund wait, so surface it the moment the miner says no.
  let refused: ((e: Error) => void) | undefined
  const refusal = new Promise<never>((_, reject) => {
    refused = reject
  })
  const origin = new URL(req.endpoint).origin
  traced.refusals.set(`${origin}|${pair.address}`, (message) => refused?.(new Error(message)))
  const session = sdk.runDirectSession({
    api: client.api,
    signer: client.signer,
    miner: req.miner,
    endpoint: req.endpoint,
    model: req.model,
    messages: req.messages,
    maxTokens: req.maxTokens,
    maxFlop: BigInt(Math.round(req.escrowFlop * 1e6)) * WEI_PER_MICRO,
    // Force-open: the route that works with a 0.1 FLOP escrow, and the one that reports the channel id up front.
    via: 'force',
    onPrepared: async (intent: { channelId: string }) => {
      traced.channels.set(intent.channelId.toLowerCase(), `${origin}|${pair.address}`)
      req.onChannel?.(intent.channelId)
    },
  })
  // If the miner refuses, the SDK keeps running to take the escrow back; its later error is expected.
  session.catch(() => {})
  const res = await Promise.race([session, refusal])
  const receipt = (res.receipts?.[0] ?? {}) as unknown as { promptTokens?: unknown; completionTokens?: unknown }
  return { content: res.reply, promptTokens: Number(receipt.promptTokens ?? 0), completionTokens: Number(receipt.completionTokens ?? 0) }
}

/** One agent faucet claim. An unconfirmed claim must be repeated with the same nonce. */
export async function claimFaucet(secret: FlopSecret, nonce: string): Promise<ClaimResult> {
  const pair = await pairOf(secret)
  if (isMock()) {
    const n = mock.claims.get(pair.address) ?? 0
    const cap = Number(env('FLOP_MOCK_FAUCET_CLAIMS') ?? 100)
    if (n >= cap) return { outcome: 'refused', granted: false, amount: null, text: 'Mock faucet limit reached', tx: '' }
    mock.claims.set(pair.address, n + 1)
    mock.balances.set(pair.address, mockBalance(pair.address) + 10)
    return { outcome: 'accepted', granted: true, amount: 10, text: 'accepted', tx: 'mock' }
  }
  const sdk = await import('@flop-labs/sdk')
  const r = (await sdk.claimTestnetAgentFunds(pair.address, { nonce, timeout: 120_000, sign: (m: Uint8Array) => pair.sign(m) })) as unknown as {
    outcome?: string
    success?: boolean
    amount?: unknown
    error?: string
    status?: string
    txHash?: string
  }
  const granted = r.outcome === 'accepted' || r.success === true
  return {
    outcome: r.outcome ?? (granted ? 'accepted' : 'unknown'),
    granted,
    amount: r.amount === undefined || r.amount === null ? null : Number(r.amount),
    text: String(r.error || r.status || r.outcome || '').slice(0, 240),
    tx: r.txHash ?? '',
  }
}

const traced = singleton('flopTrace', () => ({
  origins: new Set<string>(),
  installed: false,
  last: new Map<string, string>(),
  refusals: new Map<string, (message: string) => void>(),
  channels: new Map<string, string>(),
  stalls: new Map<string, ReturnType<typeof setTimeout>>(),
}))
const STALL_MS = 90_000

/** The last request sent to a miner and what came back: shows where a stuck session stopped. */
export const lastMinerStep = (endpoint: string) => traced.last.get(new URL(endpoint).origin) ?? 'no request reached the miner step'

/** Logs method, path, status and time for requests to the miner. Never bodies or headers. */
function traceMiner(endpoint: string) {
  traced.origins.add(new URL(endpoint).origin)
  if (traced.installed) return
  traced.installed = true
  const original = globalThis.fetch
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (!traced.origins.has(url.origin)) return original(input, init)
    const label = `${init?.method ?? 'GET'} ${url.pathname}`
    const t = Date.now()
    const note = (result: string) => {
      traced.last.set(url.origin, `${label} ${result}`)
      console.log(`[miner] ${label} ${result}`)
    }
    note('sent')
    try {
      const res = await original(input, init)
      note(`-> ${res.status} in ${Date.now() - t}ms`)
      if (url.pathname.endsWith('/session/info') && res.ok) {
        // If the SDK rejects this status it says so only after the refund wait. Log why, and give up early
        // when no session is opened shortly after.
        const j = (await res.clone().json().catch(() => ({}))) as { isReady?: unknown; model?: unknown; calibration?: { ready?: unknown; state?: unknown } }
        const summary = `isReady=${String(j.isReady)} calibration=${String(j.calibration?.state)}/${String(j.calibration?.ready)} model=${JSON.stringify(j.model ?? null).slice(0, 200)}`
        note(`-> 200 ${summary}`)
        clearTimeout(traced.stalls.get(url.origin))
        traced.stalls.set(
          url.origin,
          setTimeout(() => {
            for (const [key, refuse] of traced.refusals) if (key.startsWith(`${url.origin}|`)) refuse(`The miner answered its status check but no session was opened. Miner status: ${summary}`)
          }, STALL_MS),
        )
      } else clearTimeout(traced.stalls.get(url.origin))
      if (res.status === 402) {
        // The reply names the channel, which tells which wallet's call was refused.
        const body = (await res.clone().text()).slice(0, 600)
        note(`-> 402 ${body.slice(0, 200)}`)
        const channel = /"channelId"\s*:\s*"(0x[0-9a-fA-F]{64})"/.exec(body)?.[1]?.toLowerCase()
        const who = channel ? traced.channels.get(channel) : undefined
        const reason = /"error"\s*:\s*"([^"]+)"/.exec(body)?.[1] ?? 'payment refused'
        const min = /"minEscrowFlop"\s*:\s*"([^"]+)"/.exec(body)?.[1]
        if (who) traced.refusals.get(who)?.(`The miner refused the payment: ${reason}${min ? ` (it asks at least ${min} FLOP)` : ''}`)
      }
      return res
    } catch (e) {
      note(`failed after ${Date.now() - t}ms: ${(e as Error).message.slice(0, 120)}`)
      throw e
    }
  }) as typeof fetch
}

/** The chain returns the state as "Open" or as { open: null }, depending on how it is decoded. */
export const channelState = (v: unknown): string => String(typeof v === 'string' ? v : v && typeof v === 'object' ? Object.keys(v)[0] : v).toLowerCase()

export type Recovery = 'closed' | 'waiting' | 'refunded'

/** Reclaims the escrow of an unfinished session once the chain allows it. */
export async function recoverChannel(secret: FlopSecret, channelId: string): Promise<Recovery> {
  if (isMock()) return 'closed'
  const pair = await pairOf(secret)
  const { client } = await connect(pair)
  const api = client.api
  const raw = (await api.query.computeChannel.channels(channelId)) as unknown as { toJSON(): unknown }
  const channel = raw.toJSON() as { state?: unknown; openedAt?: number; sla?: { maxDuration?: number } } | null
  if (!channel) return 'closed'
  const state = channelState(channel.state)
  if (state === 'closed') return 'closed'
  if (state !== 'open' && state !== 'pendingack') throw new Error(`Channel is in a state this app cannot refund: ${state}`)
  const head = (await api.rpc.chain.getHeader()).number.toNumber()
  // A little past the deadline, so the call is not rejected as early.
  if (head <= Number(channel.openedAt) + Number(channel.sla?.maxDuration ?? 1200) + 20) return 'waiting'
  const tx = state === 'open' ? api.tx.computeChannel.timeout(channelId) : api.tx.computeChannel.expireForceOpen(channelId)
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Refund was not confirmed in time')), 180_000)
    tx.signAndSend(pair, ({ status, dispatchError }) => {
      if (dispatchError) {
        clearTimeout(timer)
        const m = dispatchError.isModule ? api.registry.findMetaError(dispatchError.asModule) : null
        reject(new Error(`Refund rejected: ${m ? `${m.section}.${m.name}` : dispatchError.toString()}`))
      } else if (status.isInBlock || status.isFinalized) {
        clearTimeout(timer)
        resolve()
      }
    }).catch(reject)
  })
  return 'refunded'
}
