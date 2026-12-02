/**
 * The agents' brain: FLOP testnet compute only. Every model call is one direct session paid
 * from the owner's own FLOP wallet to one miner. No API key, no other AI provider.
 *
 * Money rules (do not loosen without the project owner's OK):
 * - a failed paid call is never retried; the owner pauses for an hour
 * - daily FLOP cap per owner, reserved before each call so a crash cannot overspend
 * - one session at a time per wallet
 * - nothing runs unless the model passed the tool-use self-test in the last 24h
 */
import * as chain from './flop-chain'
import { env } from './env'
import { checkMiner, discoverMiners, type MinerChoice } from './miner-check'
import { db, flush, now, save, type FlopWalletRec, type WalletState } from './store'
import { decryptSecret, encryptSecret, singleton } from './util'

export const MODEL = 'qwen/qwen3-8b'
export const LIMITS = {
  maxSteps: 6,
  maxOutputTokens: 800,
  maxTokensPerRun: 20_000,
  // A session lives 1200s on chain. Giving up earlier throws away a call that is still paid for.
  callTimeoutMs: 900_000,
  runTimeoutMs: 100 * 60_000,
}
export const DEFAULT_DAILY_CAP = 10
/** Highest price per call (escrow + fee). The standard call costs 0.1085. */
export const DEFAULT_MAX_PER_CALL = 0.2
export const MIN_MAX_PER_CALL = 0.11
export const MAX_MAX_PER_CALL = 10
export const MIN_DAILY_CAP = 0.5
export const MAX_DAILY_CAP = 200
const PAUSE_MS = 60 * 60_000
const PAUSE_UNPAID_MS = 10 * 60_000
const SELFTEST_MS = 24 * 3600_000
/** Measured fee per direct session on 2026-11-30. */
const FEE_FLOP = 0.0085
/** How much of the daily cap may be spent right away; the rest opens up as the day goes on. */
const PACE_BURST = 1.5

const ESCROW_FLOP = 0.1
/** Served a paid call at this escrow on 2026-12-02. */
const DEFAULT_MINER: MinerChoice = { miner: '5E7kqJ6wFEMJpxLwzDDsm2otMaJqL747QtsKgYds8tZtxB6a', endpoint: 'https://flop-testnet-m01.frbl.ai' }
const picked = singleton('flopMiner', () => ({ choice: null as MinerChoice | null, badUntil: new Map<string, number>(), checkedAt: 0 }))
/** FLOP_MINER pins one miner. Otherwise the app moves to another one when the current miner stops working. */
const pinned = (): MinerChoice | null => {
  const m = env('FLOP_MINER')
  return m ? { miner: m, endpoint: env('FLOP_MINER_ENDPOINT') || DEFAULT_MINER.endpoint } : null
}
export const miner = () => {
  const c = pinned() ?? picked.choice ?? DEFAULT_MINER
  return { ...c, escrowFlop: c.escrowFlop ?? ESCROW_FLOP }
}
export const callCost = () => miner().escrowFlop + FEE_FLOP
export const maxPerCallOf = (w: { maxPerCall?: number }) => w.maxPerCall ?? DEFAULT_MAX_PER_CALL

const round = (n: number) => Math.round(n * 1e6) / 1e6
const today = () => new Date(now()).toISOString().slice(0, 10)

export interface ModelInfo {
  id: string
  enabled: boolean
}
export const listModels = () => ({ models: [{ id: MODEL, enabled: true }] as ModelInfo[], miner: miner().endpoint })
export const isModelSelectable = (id: string) => id === MODEL

// ---- errors ----------------------------------------------------------------

/** funds / cap / paused / selftest: nothing was paid, the run waits. call: a paid call failed, the run ends. */
export type FlopErrorKind = 'price' | 'funds' | 'cap' | 'paused' | 'selftest' | 'wallet' | 'call' | 'aborted'

export class FlopError extends Error {
  constructor(
    public kind: FlopErrorKind,
    message: string,
  ) {
    super(message)
  }
  /** The run did not fail; it should continue once the wallet can pay again. */
  get waits() {
    return this.kind === 'price' || this.kind === 'funds' || this.kind === 'cap' || this.kind === 'paused' || this.kind === 'selftest' || this.kind === 'wallet'
  }
}

export const health = singleton('flopHealth', () => ({ failures: 0, pausedUntil: 0, reason: '' }))

// ---- wallets ---------------------------------------------------------------

export const walletOf = (owner: string): FlopWalletRec | undefined => db().users[owner]?.flop

function secretOf(w: FlopWalletRec): chain.FlopSecret {
  return JSON.parse(decryptSecret(w.enc)) as chain.FlopSecret
}

async function newRecord(secret: chain.FlopSecret): Promise<FlopWalletRec> {
  const pair = await chain.pairOf(secret)
  return {
    address: pair.address,
    enc: encryptSecret(JSON.stringify(secret)),
    createdAt: now(),
    dailyCap: DEFAULT_DAILY_CAP,
    maxPerCall: DEFAULT_MAX_PER_CALL,
    totals: { flop: 0, calls: 0, failed: 0 },
    autoRefill: true,
    spend: {},
    faucet: { grants: [] },
    pausedUntil: 0,
  }
}

const creating = singleton('flopCreating', () => new Map<string, Promise<FlopWalletRec>>())

/** Every player gets their own wallet, so their compute spend is theirs. */
export function ensureWallet(owner: string): Promise<FlopWalletRec> {
  const existing = walletOf(owner)
  if (existing) return Promise.resolve(existing)
  let p = creating.get(owner)
  if (!p) {
    p = (async () => {
      const rec = await newRecord(await chain.newSecret())
      const user = db().users[owner]
      user.flop ??= rec
      save()
      return user.flop
    })().finally(() => creating.delete(owner))
    creating.set(owner, p)
  }
  return p
}

/** Replace the wallet with one the owner brings. The old one is kept (encrypted) so funds are not lost. */
export async function importWallet(owner: string, secret: chain.FlopSecret): Promise<FlopWalletRec> {
  let rec: FlopWalletRec
  try {
    rec = await newRecord(secret)
  } catch {
    throw new FlopError('wallet', 'Could not open that wallet. Check the phrase, or the keystore file and its password.')
  }
  if (Object.values(db().users).some((u) => u.address !== owner && u.flop?.address === rec.address)) {
    throw new FlopError('wallet', 'That wallet is already used by another player here.')
  }
  const user = db().users[owner]
  const old = user.flop
  if (old) {
    if (old.address === rec.address) return old
    user.oldFlopWallets = [...(user.oldFlopWallets ?? []), { address: old.address, enc: old.enc }]
    rec.dailyCap = old.dailyCap
    rec.maxPerCall = old.maxPerCall
    rec.totals = old.totals
    rec.autoRefill = old.autoRefill
    rec.spend = old.spend
  }
  user.flop = rec
  save()
  return rec
}

export async function exportWallet(owner: string, password: string) {
  const w = await ensureWallet(owner)
  return chain.exportKeystore(secretOf(w), password)
}

export async function refreshBalance(owner: string): Promise<number | null> {
  const w = walletOf(owner)
  if (!w) return null
  try {
    w.balance = await withTimeout(chain.balanceOf(secretOf(w)), 120_000, 'Balance check timed out')
    w.balanceAt = now()
    w.balanceError = undefined
  } catch (e) {
    w.balanceError = (e as Error).message.slice(0, 200)
  }
  save()
  return w.balanceError ? null : (w.balance ?? null)
}

export function spentToday(w: FlopWalletRec) {
  return w.spend[today()] ?? { calls: 0, failed: 0, flop: 0 }
}

function addSpend(w: FlopWalletRec, day: string, patch: { calls?: number; failed?: number; flop?: number }) {
  const d = (w.spend[day] ??= { calls: 0, failed: 0, flop: 0 })
  d.calls += patch.calls ?? 0
  d.failed += patch.failed ?? 0
  d.flop = round(Math.max(0, d.flop + (patch.flop ?? 0)))
  const t = (w.totals ??= { flop: 0, calls: 0, failed: 0 })
  t.flop = round(Math.max(0, t.flop + (patch.flop ?? 0)))
  t.calls += patch.calls ?? 0
  t.failed += patch.failed ?? 0
  for (const old of Object.keys(w.spend).sort().slice(0, -30)) delete w.spend[old]
  save()
}

/** Seconds until the pacing allowance covers one more call (0 = now). Keeps agents working all day. */
export function paceWaitSeconds(w: FlopWalletRec): number {
  const burst = Number(env('FLOP_PACE_BURST')) || PACE_BURST
  const allowed = Math.min(w.dailyCap, burst + (w.dailyCap * (now() % 86_400_000)) / 86_400_000)
  const over = spentToday(w).flop + callCost() - allowed
  return over <= 0 ? 0 : Math.ceil((over / w.dailyCap) * 86_400)
}

/** Why this wallet cannot pay right now, from what is already known (no chain reads). */
export function walletState(owner: string): { state: WalletState; message: string } {
  const w = walletOf(owner)
  if (!w) return { state: 'missing', message: 'No FLOP wallet yet.' }
  if (w.pausedUntil > now()) return { state: 'paused', message: w.pauseReason ?? 'Paused after an error.' }
  if (health.pausedUntil > now()) return { state: 'paused', message: `All agents are waiting for the miner. ${health.reason}` }
  if (spentToday(w).flop + callCost() > w.dailyCap) return { state: 'capped', message: `Daily cap of ${w.dailyCap} FLOP reached. It resets at 00:00 UTC.` }
  if (w.balance !== undefined && w.balance < callCost()) return { state: 'low', message: `Not enough FLOP for one call (${round(callCost())}). Refill the wallet.` }
  return { state: 'ok', message: 'Ready' }
}

// ---- instance-wide breaker -------------------------------------------------

export const minerHealth = () => ({ consecutiveFailures: health.failures, pausedUntil: health.pausedUntil > now() ? health.pausedUntil : 0, reason: health.pausedUntil > now() ? health.reason : '' })

export function clearPauses() {
  picked.checkedAt = 0
  picked.badUntil.clear()
  health.failures = 0
  health.pausedUntil = 0
  for (const u of Object.values(db().users)) if (u.flop) u.flop.pausedUntil = 0
  save()
}

// ---- paid call -------------------------------------------------------------

export interface ChatMsg {
  role: 'system' | 'user' | 'assistant'
  content: string
}
export interface ChatResult {
  content: string
  promptTokens: number
  completionTokens: number
  totalTokens: number
  flop: number
}

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  p.catch(() => {})
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

class Gate {
  private active = 0
  private waiters: Array<() => void> = []
  constructor(private max: number) {}
  async acquire() {
    if (this.active >= this.max) await new Promise<void>((r) => this.waiters.push(r))
    else this.active++
  }
  release() {
    const next = this.waiters.shift()
    if (next) next()
    else this.active--
  }
}
const gates = singleton('flopGates', () => new Map<string, Gate>())
const gate = (id: string, max: number) => {
  let g = gates.get(id)
  if (!g) gates.set(id, (g = new Gate(max)))
  return g
}

const MINER_CHECK_MS = 10 * 60_000

/** Picks a miner that still finishes jobs, checked for free, before any money moves. */
async function requireLiveMiner(maxPerCall: number) {
  const tooDear = (c: MinerChoice) => (c.escrowFlop ?? ESCROW_FLOP) + FEE_FLOP > maxPerCall + 1e-9
  if (chain.isMock() || (now() - picked.checkedAt < MINER_CHECK_MS && !(picked.choice && tooDear(picked.choice)))) return
  const fixed = pinned()
  const affordable = (list: MinerChoice[]) => list.filter((c) => !tooDear(c))
  const known = fixed
    ? [fixed]
    : affordable([picked.choice ?? DEFAULT_MINER, DEFAULT_MINER, ...(await discoverMiners(Math.max(0, maxPerCall - FEE_FLOP)))])
  let reason = 'No miner passed the check.'
  const unique = known.filter((c, i) => known.findIndex((k) => k.miner === c.miner) === i)
  // Miners that failed recently go last: another one is preferred, but the only one is still used.
  const recent = (c: MinerChoice) => ((picked.badUntil.get(c.miner) ?? 0) > now() ? 1 : 0)
  for (const candidate of fixed ? unique : [...unique].sort((x, y) => recent(x) - recent(y))) {
    const verdict = await checkMiner(candidate.miner)
    if (verdict.ok) {
      if (candidate.miner !== miner().miner) console.log(`[flop] switching miner to ${candidate.endpoint}`)
      picked.choice = candidate
      picked.checkedAt = now()
      return
    }
    reason = verdict.reason
  }
  if (!known.length) throw new FlopError('price', `No miner serves for ${maxPerCall} FLOP per call or less. Raise the limit on the wallet page, or wait.`)
  health.pausedUntil = now() + MINER_CHECK_MS
  health.reason = reason
  throw new FlopError('paused', reason)
}

const estimateTokens = (messages: ChatMsg[]) => Math.ceil(messages.reduce((n, m) => n + m.content.length, 0) / 4)

async function paidCall(owner: string, req: { messages: ChatMsg[]; maxTokens: number }, signal?: AbortSignal): Promise<ChatResult> {
  const w = await ensureWallet(owner)
  if (signal?.aborted) throw new FlopError('aborted', 'Run cancelled')
  if (health.pausedUntil > now()) throw new FlopError('paused', `The miner is failing, so all agents are waiting. Last error: ${health.reason}`)
  if (w.pausedUntil > now()) throw new FlopError('paused', w.pauseReason ?? 'Paused after an error')

  // A call that provably cost only network fees (the escrow came back) may be repeated once. Anything that
  // may have been paid is never repeated.
  for (let attempt = 0; ; attempt++) {
    try {
      await requireLiveMiner(maxPerCallOf(w))
    } catch (e) {
      if (e instanceof FlopError && e.kind === 'price') {
        w.pausedUntil = now() + PAUSE_UNPAID_MS
        w.pauseReason = e.message
        save()
      }
      throw e
    }
    const cost = callCost()
    if (cost > maxPerCallOf(w) + 1e-9) throw new FlopError('price', `A call costs ${round(cost)} FLOP, above your limit of ${maxPerCallOf(w)}.`)
    if (spentToday(w).flop + cost > w.dailyCap) throw new FlopError('cap', `Daily cap of ${w.dailyCap} FLOP reached`)
    const before = await refreshBalance(owner)
    if (before === null) throw new FlopError('paused', `Could not read the wallet balance: ${w.balanceError}`)
    if (before < cost) throw new FlopError('funds', `Wallet has ${round(before)} FLOP, one call needs ${round(cost)}`)

    const day = today()
    addSpend(w, day, { flop: cost }) // reserve first
    const m = miner()
    // The real cost is what left the wallet. A refill landing mid-call would hide it, then the reservation stays.
    const settle = async (ok: boolean, timedOut = false) => {
      const after = await refreshBalance(owner)
      const diff = after === null ? -1 : before - after
      // A timed-out session can still settle later, so with no visible movement it keeps the full reservation.
      const real = diff > 0 && diff <= cost * 2 ? diff : ok || timedOut ? cost : diff === 0 ? 0 : cost
      addSpend(w, day, { flop: real - cost, calls: ok ? 1 : 0, failed: ok ? 0 : 1 })
      return { real: round(real), known: after !== null }
    }
    let channelId = ''
    try {
      const maxTokens = Math.min(LIMITS.maxOutputTokens, req.maxTokens)
      const onChannel = (id: string) => {
        channelId = id
        w.openChannels = [...(w.openChannels ?? []), id]
        flush() // must survive a crash
      }
      const r = await withTimeout(
        chain.runSession(secretOf(w), { ...m, model: MODEL, messages: req.messages, maxTokens, onChannel }),
        LIMITS.callTimeoutMs,
        `The miner did not finish within ${LIMITS.callTimeoutMs / 1000}s`,
      )
      health.failures = 0
      w.openChannels = w.openChannels?.filter((id) => id !== channelId)
      const { real: flop } = await settle(true)
      const promptTokens = r.promptTokens || estimateTokens(req.messages)
      const completionTokens = r.completionTokens || Math.ceil(r.content.length / 4)
      return { content: r.content, promptTokens, completionTokens, totalTokens: promptTokens + completionTokens, flop }
    } catch (e) {
      const message = `${(e as Error).message.slice(0, 200)} (last step: ${chain.lastMinerStep(m.endpoint)})`
      const timedOut = /did not finish within/.test(message)
      const { real: paid, known } = await settle(false, timedOut)
      // Only fees left the wallet: the SDK got the escrow back, so nothing was bought.
      const unpaid = known && !timedOut && paid < m.escrowFlop / 2
      if (unpaid && attempt === 0 && !signal?.aborted) {
        console.warn(`[flop] call failed without payment, trying once more: ${message}`)
        continue
      }
      const wait = unpaid ? PAUSE_UNPAID_MS : PAUSE_MS
      w.pausedUntil = now() + wait
      // Try a different miner next time, if there is one.
      picked.badUntil.set(m.miner, now() + PAUSE_MS)
      picked.checkedAt = 0
      w.pauseReason = `A FLOP call failed (${unpaid ? 'nothing was paid' : 'it may have been paid'}): ${message}. Waiting ${wait / 60_000} minutes.`
      // Every failed round pauses all agents, longer each time (30 min, 1 h, 2 h ... up to 6 h), so a dead
      // miner costs a few network fees per day instead of a steady drain. One success resets it.
      health.failures++
      health.pausedUntil = now() + Math.min(30 * 2 ** (health.failures - 1), 360) * 60_000
      health.reason = message
      save()
      console.error(`[flop] paid call failed for ${owner.slice(0, 10)}: ${message}`)
      throw new FlopError('call', `Paid FLOP call failed: ${message}`)
    }
  }
}

/** One paid model call. Queued per wallet and limited across the instance. */
export async function chat(owner: string, req: { messages: ChatMsg[]; maxTokens?: number }, signal?: AbortSignal): Promise<ChatResult> {
  const mine = gate(`w:${owner}`, 1)
  await mine.acquire()
  try {
    const all = gate('miner', Math.max(1, Number(env('FLOP_MINER_CONCURRENCY')) || 2))
    await all.acquire()
    try {
      const msgs = req.messages.map((x, i) => (i === 0 && x.role === 'system' ? { ...x, content: `${x.content}\n/no_think` } : x))
      return await paidCall(owner, { messages: msgs, maxTokens: req.maxTokens ?? LIMITS.maxOutputTokens }, signal)
    } finally {
      all.release()
    }
  } finally {
    mine.release()
  }
}

// ---- self-test gate --------------------------------------------------------

const TEST_SYSTEM = [
  'You complete tasks only by calling tools. Reply with exactly ONE JSON object per turn and nothing else:',
  '{"thought": "brief reasoning", "action": "<tool name>", "input": {...}}',
  'Tools:',
  '- calc: exact calculator. Example input: {"expression": "2+3"}',
  '- submit_answer: submit the final answer. Input: {"answer": "<integer>"}',
  'Never write a tool result yourself.',
].join('\n')

type Parsed = { action: string; input: Record<string, unknown> } | null
const SELFTESTS: Array<{ messages: ChatMsg[]; ok: (a: Parsed) => boolean }> = [
  { messages: [{ role: 'user', content: 'Use the calculator to compute 123 * 457.' }], ok: (a) => a?.action === 'calc' && /123/.test(String(a.input.expression)) && /457/.test(String(a.input.expression)) },
  {
    messages: [
      { role: 'user', content: 'What is 17 + 25? Use the calculator, then submit.' },
      { role: 'assistant', content: '{"thought":"compute","action":"calc","input":{"expression":"17+25"}}' },
      { role: 'user', content: 'Observation: 42' },
    ],
    ok: (a) => a?.action === 'submit_answer' && String(a.input.answer).trim() === '42',
  },
  { messages: [{ role: 'user', content: 'You already know the answer is 7. Submit it.' }], ok: (a) => a?.action === 'submit_answer' && String(a.input.answer).trim() === '7' },
]

const testing = singleton('flopSelftest', () => ({ running: null as Promise<void> | null }))

export const selftestView = () => db().settings.selftest ?? null

/**
 * The model must use tools correctly before any agent spends FLOP on a problem.
 * The verdict is shared by the whole instance for 24h; whoever triggers it pays the 3 calls.
 */
export async function ensureSelftest(owner: string, parse: (text: string) => Parsed, log?: (line: string) => void): Promise<void> {
  if (health.pausedUntil > now()) throw new FlopError('paused', health.reason)
  await requireLiveMiner(maxPerCallOf(await ensureWallet(owner)))
  const key = `${miner().miner}|${MODEL}`
  const fresh = () => {
    const s = db().settings.selftest
    return s && s.key === key && now() - s.at < SELFTEST_MS ? s : null
  }
  if (testing.running) await testing.running.catch(() => {})
  const known = fresh()
  if (known) {
    if (!known.ok) throw new FlopError('selftest', `The model failed the tool-use self-test (${known.passed}/${SELFTESTS.length}). Agents wait until the next check.`)
    return
  }
  const job = (async () => {
    let passed = 0
    for (const [i, t] of SELFTESTS.entries()) {
      const r = await chat(owner, { messages: [{ role: 'system', content: TEST_SYSTEM }, ...t.messages], maxTokens: 300 })
      const good = t.ok(parse(r.content))
      if (good) passed++
      log?.(`Self-test ${i + 1}/${SELFTESTS.length}: ${good ? 'passed' : 'failed'} (${r.flop} FLOP)${good ? '' : `. Reply: ${JSON.stringify(r.content.slice(0, 400))}`}`)
      if (!good) break
    }
    db().settings.selftest = { key, at: now(), ok: passed === SELFTESTS.length, passed }
    save()
  })()
  testing.running = job
  try {
    await job
  } finally {
    testing.running = null
  }
  if (!fresh()?.ok) throw new FlopError('selftest', 'The model failed the tool-use self-test. Agents wait until the next check.')
}

// ---- faucet ----------------------------------------------------------------

/**
 * One refill attempt for one wallet. The faucet's own limits apply (per wallet and per IP);
 * a refusal is reported and retried later, never worked around.
 */
export async function claimRefill(owner: string, force = false): Promise<string> {
  const w = await ensureWallet(owner)
  const f = w.faucet
  if (!force && f.nextAt && now() < f.nextAt) return f.last?.text ?? 'Waiting before the next claim'
  if (force && f.last && now() - f.last.at < 60_000) return 'Please wait a minute between claims'
  // A claim left unconfirmed for a day is given up.
  if (f.nonce && now() - Number(f.nonce) > 86_400_000) delete f.nonce
  const nonce = f.nonce ?? String(now())
  f.nonce = nonce
  f.nextAt = now() + 10 * 60_000
  save()
  try {
    const r = await withTimeout(chain.claimFaucet(secretOf(w), nonce), 150_000, 'The faucet did not answer')
    f.last = { at: now(), outcome: r.outcome, text: r.granted ? `Refilled ${r.amount ?? ''} FLOP` : r.text }
    if (r.granted) {
      delete f.nonce
      f.grants = [...f.grants, { at: now(), amount: r.amount, tx: r.tx }].slice(-30)
      f.nextAt = now() + 60 * 60_000
      await refreshBalance(owner)
    } else if (r.outcome === 'refused') {
      delete f.nonce
      f.nextAt = now() + 60 * 60_000
    }
  } catch (e) {
    f.last = { at: now(), outcome: 'error', text: (e as Error).message.slice(0, 240) }
  }
  save()
  return f.last.text
}

// ---- escrow recovery -------------------------------------------------------

/** Takes back the escrow of sessions that never settled. Shares the wallet's queue so transactions cannot collide. */
export async function recoverEscrow(owner: string): Promise<void> {
  const w = walletOf(owner)
  if (!w?.openChannels?.length) return
  const mine = gate(`w:${owner}`, 1)
  await mine.acquire()
  try {
    for (const id of [...w.openChannels]) {
      try {
        const result = await withTimeout(chain.recoverChannel(secretOf(w), id), 240_000, 'Escrow recovery timed out')
        if (result === 'waiting') continue
        w.openChannels = w.openChannels.filter((x) => x !== id)
        save()
        console.log(`[flop] channel ${id.slice(0, 12)} ${result}`)
        await refreshBalance(owner)
      } catch (e) {
        console.error(`[flop] could not recover channel ${id.slice(0, 12)}: ${(e as Error).message.slice(0, 200)}`)
      }
    }
  } finally {
    mine.release()
  }
}
