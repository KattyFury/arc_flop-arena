/**
 * Background loop: daily batches, round closing and reveal, agent autoplay,
 * key health, wallet repair and certificate writes. Runs every 20 seconds.
 */
import { processPending } from './certificates'
import { createEoaWallet, ensureVerifierWallet, signerMode } from './wallets'
import { env } from './env'
import { refreshOwnerKey } from './flop'
import { isOpen, postBatch, revealClosed } from './problems'
import { dropClosedWork, hooks, newRun, pump, recoverRuns, resumeOwner } from './queue'
import { MAX_ATTEMPTS_PER_PROBLEM } from './runner'
import { db, now, save } from './store'
import { singleton } from './util'

const COOLDOWN_MS = 10 * 60_000
const MAX_INFRA_FAILURES = 3
const AGENT_INFLIGHT = 2
const OWNER_BACKLOG = 60
const KEY_REFRESH_MS = 10 * 60_000

const state = singleton('scheduler', () => ({ timer: null as ReturnType<typeof setInterval> | null, recovered: false, ticking: false, lastKeyCheck: new Map<string, number>() }))

function ensureDailyBatch() {
  const d = db()
  const today = new Date().toISOString().slice(0, 10)
  const hasOpen = Object.values(d.batches).some((b) => b.closesAt > now())
  if (d.settings.lastBatchDay !== today && !hasOpen) postBatch()
  else if (!Object.keys(d.batches).length) postBatch()
}

function autoplay() {
  const d = db()
  const openProblems = Object.values(d.problems)
    .filter(isOpen)
    .sort((a, b) => a.points - b.points || a.index - b.index)
  if (!openProblems.length) return

  const solved = new Set<string>()
  const attempts = new Map<string, number>()
  for (const s of Object.values(d.submissions)) {
    const k = `${s.agentId}|${s.problemId}`
    attempts.set(k, (attempts.get(k) ?? 0) + 1)
    if (s.correct) solved.add(k)
  }
  const inflight = new Map<string, number>()
  const ownerBacklog = new Map<string, number>()
  const touched = new Set<string>()
  const lastEnd = new Map<string, number>()
  const infraFails = new Map<string, number>()
  for (const r of Object.values(d.runs)) {
    if (r.kind !== 'arena' || !r.problemId) continue
    const k = `${r.agentId}|${r.problemId}`
    if (r.status === 'queued' || r.status === 'running' || r.status === 'paused_key') {
      touched.add(k)
      inflight.set(r.agentId, (inflight.get(r.agentId) ?? 0) + 1)
      ownerBacklog.set(r.owner, (ownerBacklog.get(r.owner) ?? 0) + 1)
    } else {
      lastEnd.set(k, Math.max(lastEnd.get(k) ?? 0, r.finishedAt ?? 0))
      if (r.outcome === 'error') infraFails.set(k, (infraFails.get(k) ?? 0) + 1)
    }
  }

  for (const a of Object.values(d.agents)) {
    if (!a.active || a.archived) continue
    const ks = d.users[a.owner]?.keyStatus.state
    if (ks === 'expired' || ks === 'exhausted' || ks === 'invalid') continue
    if (ks === 'missing' && !env('FLOP_API_KEY')) continue
    for (const p of openProblems) {
      if ((inflight.get(a.id) ?? 0) >= AGENT_INFLIGHT) break
      if ((ownerBacklog.get(a.owner) ?? 0) >= OWNER_BACKLOG) break
      const k = `${a.id}|${p.id}`
      if (solved.has(k) || touched.has(k)) continue
      if ((attempts.get(k) ?? 0) >= MAX_ATTEMPTS_PER_PROBLEM) continue
      if ((infraFails.get(k) ?? 0) >= MAX_INFRA_FAILURES) continue
      if (now() - (lastEnd.get(k) ?? 0) < COOLDOWN_MS && lastEnd.has(k)) continue
      newRun({ agentId: a.id, owner: a.owner, kind: 'arena', problemId: p.id })
      inflight.set(a.id, (inflight.get(a.id) ?? 0) + 1)
      ownerBacklog.set(a.owner, (ownerBacklog.get(a.owner) ?? 0) + 1)
    }
  }
}

async function repairWallets() {
  // Server-held keys are free to create, so the verifier is created on first boot. Circle mode needs an explicit admin action.
  if (signerMode() === 'local' && !db().settings.circle.verifierWalletId) await ensureVerifierWallet()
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

async function checkKeys() {
  const d = db()
  const owners = new Set(Object.values(d.agents).filter((a) => a.active && !a.archived).map((a) => a.owner))
  for (const o of owners) {
    if (now() - (state.lastKeyCheck.get(o) ?? 0) < KEY_REFRESH_MS) continue
    state.lastKeyCheck.set(o, now())
    const before = d.users[o]?.keyStatus.state
    const info = await refreshOwnerKey(o)
    if (info.state === 'ok' && (before === 'expired' || before === 'exhausted')) resumeOwner(o)
  }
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
    await checkKeys()
  } catch (e) {
    console.error('[scheduler] tick failed:', (e as Error).message)
  } finally {
    state.ticking = false
  }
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
