/**
 * JSON-file persistence behind a tiny interface. State lives on globalThis so
 * module reloads (Vite SSR) never fork it. Writes are debounced and atomic.
 */
import { dirname, existsSync, join, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from './node'
import type { Difficulty } from './aspects/types'

export type WalletState = 'missing' | 'ok' | 'low' | 'capped' | 'paused'

/** A player's own FLOP testnet wallet. `enc` is the encrypted key material. */
export interface FlopWalletRec {
  address: string
  enc: string
  createdAt: number
  dailyCap: number
  autoRefill: boolean
  /** Per UTC day. */
  spend: Record<string, { calls: number; failed: number; flop: number }>
  faucet: { nonce?: string; nextAt?: number; last?: { at: number; outcome: string; text: string }; grants: Array<{ at: number; amount: number | null; tx: string }> }
  pausedUntil: number
  pauseReason?: string
  /** Sessions that did not settle yet; their escrow is reclaimed after the channel's time limit. */
  openChannels?: string[]
  /** Highest price this player accepts for one model call (escrow + fee). */
  maxPerCall?: number
  /** All-time totals; the daily ledger above keeps only 30 days. */
  totals?: { flop: number; calls: number; failed: number }
  balance?: number
  balanceAt?: number
  balanceError?: string
}

export interface UserRec {
  address: string
  createdAt: number
  flop?: FlopWalletRec
  oldFlopWallets?: Array<{ address: string; enc: string }>
  /** Keys for scripts and other programs; only the hash is kept. */
  apiKeys?: Array<{ id: string; name: string; prefix: string; hash: string; createdAt: number; lastUsedAt?: number }>
  /** The player's key on the platform (fa_..., encrypted) and the address it belongs to. */
  hub?: { keyEnc: string; address: string }
  telegram?: { tokenEnc: string; chatId: string; bot: string; hook: string; secret: string; lastPausedAt?: number; lastFaucetNoticeAt?: number; lastReportDay?: string }
}

export interface LoopConfig {
  maxSteps: number
  temperature: number
  votes: number
  verifyBeforeSubmit: boolean
  maxTokensPerRun: number
}

export interface AgentRec {
  id: string
  /** The same agent on the platform; answers are sent there. */
  hubAgentId?: string
  owner: string
  name: string
  description: string
  aspect: string
  model: string
  systemPrompt: string
  skills: string[]
  loop: LoopConfig
  active: boolean
  /** When no arena problem is left, keep solving fresh practice problems (spends FLOP, earns no points). */
  practice?: boolean
  wallet: { circleWalletId?: string; address?: string; error?: string }
  createdAt: number
  archived?: boolean
}

export interface ProblemRec {
  id: string
  /** Copied from the platform: the key is not known here, answers are checked there. */
  remote?: boolean
  batchId: string
  aspect: string
  kind: 'answer' | 'proof'
  difficulty: Difficulty
  index: number
  title: string
  statement: string
  answerFormat: string
  points: number
  /** Server-only until revealed. */
  answerKey: string
  seed: string
  salt: string
  commitment: string
  opensAt: number
  closesAt: number
  revealed?: { answer: string; salt: string; seed: string; generator: string; at: number }
}

export interface BatchRec {
  id: string
  aspect: string
  opensAt: number
  closesAt: number
  problemIds: string[]
  commitment: string
  generator: string
  revealedAt?: number
}

export type RunStatus = 'queued' | 'running' | 'done' | 'failed' | 'paused_key' | 'cancelled'

export interface TraceStep {
  i: number
  kind: 'model' | 'tool' | 'system'
  text?: string
  thought?: string
  action?: string
  input?: unknown
  observation?: string
  tokens?: number
  flop?: number
  ms?: number
  vote?: number
  error?: string
}

export interface RunRec {
  id: string
  agentId: string
  owner: string
  kind: 'test' | 'arena' | 'practice'
  problemId?: string
  /** Test runs carry their own ephemeral problem. */
  sample?: { title: string; statement: string; answerKey: string; difficulty: Difficulty }
  status: RunStatus
  createdAt: number
  startedAt?: number
  finishedAt?: number
  answer?: string | null
  canonical?: string | null
  correct?: boolean
  outcome?: 'correct' | 'wrong' | 'malformed' | 'no_answer' | 'error' | 'closed'
  error?: string
  tokens: number
  /** FLOP paid for this run's model calls. */
  flop?: number
  trace: TraceStep[]
  /** Finished traces move to their own file so the main store stays small. */
  traceSaved?: boolean
  attempt?: number
}

export interface SubmissionRec {
  id: string
  runId: string
  agentId: string
  problemId: string
  answer: string
  canonical: string | null
  correct: boolean
  outcome: string
  createdAt: number
}

export interface CertRec {
  agentId: string
  address: string
  /** Highest tier already written onchain. */
  recordedTier: 0 | 1 | 2 | 3
  recordedSolves: number
  root?: string
  snapshot?: Array<{ problemId: string; answer: string }>
  txId?: string
  txHash?: string
  status: 'idle' | 'pending' | 'submitted' | 'failed'
  error?: string
  attempts: number
  updatedAt: number
}

export interface Settings {
  admins: string[]
  circle: { walletSetId?: string; verifierWalletId?: string; verifierAddress?: string }
  lastBatchDay?: string
  selftest?: { key: string; at: number; ok: boolean; passed: number }
  /** Anonymous counters for the public page: a random id and a switch. Never a wallet or a key. */
  telemetry?: { id: string; enabled: boolean; lastSentAt?: number }
}

export interface DB {
  version: 1
  users: Record<string, UserRec>
  sessions: Record<string, { address: string; exp: number }>
  challenges: Record<string, { address: string; exp: number }>
  agents: Record<string, AgentRec>
  batches: Record<string, BatchRec>
  problems: Record<string, ProblemRec>
  runs: Record<string, RunRec>
  submissions: Record<string, SubmissionRec>
  certs: Record<string, CertRec>
  /** Server-held testnet keys (encrypted). Only used when Circle wallets are not configured. */
  wallets: Record<string, { address: string; enc: string; createdAt: number }>
  settings: Settings
}

const emptyDb = (): DB => ({
  version: 1,
  users: {},
  sessions: {},
  challenges: {},
  agents: {},
  batches: {},
  problems: {},
  runs: {},
  submissions: {},
  certs: {},
  wallets: {},
  settings: { admins: [], circle: {} },
})

const FILE = process.env.ARENA_DATA_FILE || join(process.cwd(), '.data', 'store.json')

interface Holder {
  db: DB
  timer?: ReturnType<typeof setTimeout>
}

const g = globalThis as unknown as { __arenaStore?: Holder }

function load(): DB {
  try {
    if (existsSync(FILE)) {
      const parsed = JSON.parse(readFileSync(FILE, 'utf8')) as DB
      return { ...emptyDb(), ...parsed, settings: { ...parsed.settings, admins: parsed.settings?.admins ?? [], circle: parsed.settings?.circle ?? {} } }
    }
  } catch (e) {
    console.error('[store] failed to read store, starting empty:', (e as Error).message)
  }
  return emptyDb()
}

function holder(): Holder {
  if (!g.__arenaStore) g.__arenaStore = { db: load() }
  return g.__arenaStore
}

export const db = (): DB => {
  const d = holder().db
  // Collections added after a store was first written must exist on live state too.
  d.wallets ??= {}
  return d
}

export function save(): void {
  const h = holder()
  if (h.timer) return
  h.timer = setTimeout(() => {
    h.timer = undefined
    flush()
  }, 400)
}

export function flush(): void {
  const h = holder()
  mkdirSync(dirname(FILE), { recursive: true })
  const tmp = `${FILE}.tmp`
  writeFileSync(tmp, JSON.stringify(h.db))
  renameSync(tmp, FILE)
}

export const now = () => Date.now()

const TRACE_DIR = join(dirname(FILE), 'traces')

/** Move a finished run's trace out of the main store. */
export function archiveTrace(run: RunRec): void {
  mkdirSync(TRACE_DIR, { recursive: true })
  writeFileSync(join(TRACE_DIR, `${run.id}.json`), JSON.stringify(run.trace))
  run.trace = []
  run.traceSaved = true
}

export function deleteTrace(runId: string): void {
  rmSync(join(TRACE_DIR, `${runId}.json`), { force: true })
}

export function readTrace(run: RunRec): TraceStep[] {
  if (!run.traceSaved) return run.trace
  try {
    return JSON.parse(readFileSync(join(TRACE_DIR, `${run.id}.json`), 'utf8')) as TraceStep[]
  } catch {
    return []
  }
}
