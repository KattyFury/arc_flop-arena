/**
 * Background loop: daily batches, round closing and reveal, agent autoplay,
 * FLOP wallet health and refills, and certificate writes. Runs every 20 seconds.
 */
import { processPending } from './certificates'
import { createEoaWallet } from './wallets'
import { dailyReports, notifyFaucetBlocked } from './notify'
import { sendTelemetry } from './telemetry'
import { platformInUse, registerAgents, syncProblems } from './platform-client'
import { getAspect } from './aspects/math'
import type { Difficulty } from './aspects/types'
import { claimRefill, ensureWallet, paceWaitSeconds, recoverEscrow, refreshBalance, walletState } from './flop'
import { isOpen, postBatch, revealClosed } from './problems'
import { dropClosedWork, hooks, newRun, pump, recoverRuns, resumeOwner } from './queue'
import { MAX_ATTEMPTS_PER_PROBLEM } from './runner'
import { db, deleteTrace, now, save } from './store'
import { randomHex, singleton } from './util'

const COOLDOWN_MS = 10 * 60_000
const MAX_INFRA_FAILURES = 3
const BALANCE_REFRESH_MS = 5 * 60_000
const KEEP_UNSCORED_RUNS = 100

const state = singleton('scheduler', () => ({ timer: null as ReturnType<typeof setInterval> | null, recovered: false, ticking: false, refilling: false, checking: false, platform: false, lastRecovery: 0 }))

function ensureDailyBatch() {
  const d = db()
  const today = new Date().toISOString().slice(0, 10)
  if (platformInUse()) return // the platform posts the rounds
  const hasOpen = Object.values(d.batches).some((b) => b.closesAt > now())
  if (d.settings.lastBatchDay !== today && !hasOpen) postBatch()
  else if (!Object.keys(d.batches).length) postBatch()
}

/** Gives each paying wallet at most one pending run, so the daily budget is paced run by run. */
function autoplay() {
  const d = db()
  const openProblems = Object.values(d.problems)
    .filter(isOpen)
    .sort((a, b) => a.points - b.points || a.index - b.index)

  const solved = new Set<string>()
  const attempts = new Map<string, number>()
  for (const s of Object.values(d.submissions)) {
    const k = `${s.agentId}|${s.problemId}`
    attempts.set(k, (attempts.get(k) ?? 0) + 1)
    if (s.correct) solved.add(k)
  }
  const busyOwners = new Set<string>()
  const lastStart = new Map<string, number>()
  const lastEnd = new Map<string, number>()
  const infraFails = new Map<string, number>()
  for (const r of Object.values(d.runs)) {
    if (r.status === 'queued' || r.status === 'running' || r.status === 'paused_key') busyOwners.add(r.owner)
    lastStart.set(r.agentId, Math.max(lastStart.get(r.agentId) ?? 0, r.createdAt))
    if (r.kind !== 'arena' || !r.problemId || !r.finishedAt) continue
    const k = `${r.agentId}|${r.problemId}`
    lastEnd.set(k, Math.max(lastEnd.get(k) ?? 0, r.finishedAt))
    if (r.outcome === 'error') infraFails.set(k, (infraFails.get(k) ?? 0) + 1)
  }

  // The agent that has waited longest goes first, so one owner's agents take turns.
  const agents = Object.values(d.agents)
    .filter((a) => a.active && !a.archived)
    .sort((a, b) => (lastStart.get(a.id) ?? 0) - (lastStart.get(b.id) ?? 0))

  for (const a of agents) {
    if (busyOwners.has(a.owner)) continue
    const wallet = d.users[a.owner]?.flop
    if (!wallet || walletState(a.owner).state !== 'ok' || paceWaitSeconds(wallet) > 0) continue
    const connected = Boolean(d.users[a.owner]?.hub)
    if (connected && !a.hubAgentId) continue
    const next = openProblems.find((p) => {
      if (connected !== Boolean(p.remote)) return false
      const k = `${a.id}|${p.id}`
      if (solved.has(k)) return false
      if ((attempts.get(k) ?? 0) >= MAX_ATTEMPTS_PER_PROBLEM) return false
      if ((infraFails.get(k) ?? 0) >= MAX_INFRA_FAILURES) return false
      return !lastEnd.has(k) || now() - lastEnd.get(k)! >= COOLDOWN_MS
    })
    if (next) newRun({ agentId: a.id, owner: a.owner, kind: 'arena', problemId: next.id })
    else if (a.practice) newPracticeRun(a.id, a.owner, a.aspect)
    else continue
    busyOwners.add(a.owner)
  }
}

function newPracticeRun(agentId: string, owner: string, aspect: string) {
  const levels: Difficulty[] = ['easy', 'medium', 'hard']
  const difficulty = levels[Math.floor(Math.random() * levels.length)]
  const g = getAspect(aspect).generate(difficulty, `practice:${randomHex(8)}`)
  newRun({ agentId, owner, kind: 'practice', sample: { title: g.title, statement: g.statement, answerKey: g.answer, difficulty } })
}

/** Agents run forever, so unscored runs must not pile up. Scored runs are kept. */
function pruneRuns() {
  const d = db()
  const seen = new Map<string, number>()
  const done = Object.values(d.runs)
    .filter((r) => r.kind !== 'arena' && r.finishedAt)
    .sort((a, b) => b.createdAt - a.createdAt)
  for (const r of done) {
    const n = (seen.get(r.agentId) ?? 0) + 1
    seen.set(r.agentId, n)
    if (n > KEEP_UNSCORED_RUNS) {
      deleteTrace(r.id)
      delete d.runs[r.id]
      save()
    }
  }
}

async function repairWallets() {
  // Server-held keys are free to create, so the verifier is created on first boot. Circle mode needs an explicit admin action.
  for (const a of Object.values(db().agents)) {
    if (a.archived || a.wallet.address) continue
    try {
      const w = await createEoaWallet(a.name, a.id)
      a.wallet = { circleWalletId: w.id, address: w.address }
      save()
    } catch (e) {
      a.wallet = { ...a.wallet, error: (e as Error).message.slice(0, 200) }
    }
  }
}

/** Owners with a running agent or parked work. */
function payingOwners(): string[] {
  const d = db()
  const out = new Set(Object.values(d.agents).filter((a) => a.active && !a.archived).map((a) => a.owner))
  for (const r of Object.values(d.runs)) if (r.status === 'paused_key') out.add(r.owner)
  return [...out]
}

/** Notices top-ups and resumes parked work. Runs in the background: the chain RPC is slow. */
async function checkWallets() {
  if (now() - state.lastRecovery >= BALANCE_REFRESH_MS) {
    state.lastRecovery = now()
    for (const u of Object.values(db().users)) if (u.flop?.openChannels?.length) await recoverEscrow(u.address)
  }
  for (const o of payingOwners()) {
    const w = await ensureWallet(o)
    if (now() - (w.balanceAt ?? 0) >= BALANCE_REFRESH_MS) await refreshBalance(o)
    if (walletState(o).state === 'ok' && Object.values(db().runs).some((r) => r.owner === o && r.status === 'paused_key')) resumeOwner(o)
  }
}

/** One faucet claim at a time, poorest wallet first. The faucet enforces its own per-wallet and per-IP limits. */
async function refill() {
  const d = db()
  const next = payingOwners()
    .map((o) => ({ o, w: d.users[o]?.flop }))
    .filter(({ w }) => w && w.autoRefill && w.balance !== undefined && w.balance < w.dailyCap && now() >= (w.faucet.nextAt ?? 0))
    .sort((a, b) => a.w!.balance! - b.w!.balance!)[0]
  if (next) {
    await claimRefill(next.o)
    await notifyFaucetBlocked(next.o)
  }
}

function background(flag: 'checking' | 'refilling' | 'platform', job: () => Promise<void>) {
  if (state[flag]) return
  state[flag] = true
  void job()
    .catch((e: Error) => console.error(`[scheduler] ${flag} failed:`, e.message))
    .finally(() => {
      state[flag] = false
    })
}

export async function tick() {
  if (state.ticking) return
  state.ticking = true
  try {
    revealClosed()
    dropClosedWork()
    ensureDailyBatch()
    autoplay()
    pump()
    await processPending()
    await repairWallets()
    background('checking', checkWallets)
    background('refilling', refill)
    background('platform', async () => {
      await syncProblems()
      await registerAgents()
    })
    void sendTelemetry()
    void dailyReports()
    pruneRuns()
  } catch (e) {
    console.error('[scheduler] tick failed:', (e as Error).message)
  } finally {
    state.ticking = false
  }
}

/** The platform only posts rounds, reveals their keys and mints certificates. */
export async function hubTick() {
  try {
    revealClosed()
    ensureDailyBatch()
    await processPending()
  } catch (e) {
    console.error('[hub] tick failed:', (e as Error).message)
  }
}

export function startHubScheduler() {
  setInterval(() => void hubTick(), 20_000)
  setTimeout(() => void hubTick(), 1500)
}

let kickTimer: ReturnType<typeof setTimeout> | undefined

export function startScheduler() {
  if (state.timer) clearInterval(state.timer)
  // When a run finishes, hand out more work right away instead of waiting for the next tick.
  hooks.onIdle = () => {
    clearTimeout(kickTimer)
    kickTimer = setTimeout(() => {
      try {
        autoplay()
        pump()
      } catch (e) {
        console.error('[scheduler] kick failed:', (e as Error).message)
      }
    }, 300)
  }
  if (!state.recovered) {
    state.recovered = true
    recoverRuns()
  }
  state.timer = setInterval(() => void tick(), 20_000)
  setTimeout(() => void tick(), 1500)
}
