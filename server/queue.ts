/**
 * Concurrency-limited run queue with per-owner fairness.
 * Runs survive restarts: anything left "running" is re-queued on boot.
 */
import { env } from './env'
import { isOpen } from './problems'
import { executeRun } from './runner'
import { db, now, save, type RunRec } from './store'
import { randomHex, singleton } from './util'

const st = singleton('queue', () => ({
  active: new Map<string, AbortController>(),
  ownerActive: new Map<string, number>(),
  rr: 0,
}))

/** The scheduler registers here so finished runs can immediately hand out more work. */
export const hooks = singleton('queueHooks', () => ({ onIdle: null as null | (() => void) }))

// One miner serves the whole instance, and one wallet can only run one paid session at a time.
const maxGlobal = () => Math.max(1, Number(env('ARENA_CONCURRENCY')) || Number(env('FLOP_MINER_CONCURRENCY')) || 2)
const maxOwner = () => 1

export function newRun(init: Omit<RunRec, 'id' | 'status' | 'createdAt' | 'tokens' | 'trace'>): RunRec {
  const run: RunRec = { ...init, id: `r_${randomHex(8)}`, status: 'queued', createdAt: now(), tokens: 0, trace: [] }
  db().runs[run.id] = run
  save()
  pump()
  return run
}

export function pump(): void {
  const d = db()
  if (st.active.size >= maxGlobal()) return
  const byOwner = new Map<string, RunRec[]>()
  for (const r of Object.values(d.runs)) {
    if (r.status !== 'queued') continue
    const list = byOwner.get(r.owner) ?? []
    list.push(r)
    byOwner.set(r.owner, list)
  }
  if (!byOwner.size) return
  const owners = [...byOwner.keys()]
  for (const list of byOwner.values()) list.sort((a, b) => (a.kind === b.kind ? a.createdAt - b.createdAt : a.kind === 'test' ? -1 : b.kind === 'test' ? 1 : a.createdAt - b.createdAt))
  let progress = true
  while (st.active.size < maxGlobal() && progress) {
    progress = false
    for (let k = 0; k < owners.length && st.active.size < maxGlobal(); k++) {
      const owner = owners[(st.rr + k) % owners.length]
      const list = byOwner.get(owner)!
      if (!list.length || (st.ownerActive.get(owner) ?? 0) >= maxOwner()) continue
      start(list.shift()!)
      progress = true
    }
    st.rr++
  }
}

function start(run: RunRec) {
  const ctrl = new AbortController()
  st.active.set(run.id, ctrl)
  st.ownerActive.set(run.owner, (st.ownerActive.get(run.owner) ?? 0) + 1)
  run.status = 'running'
  run.startedAt = now()
  save()
  void executeRun(run, ctrl.signal)
    .catch((e) => {
      run.status = 'failed'
      run.error = (e as Error).message
      run.finishedAt = now()
      save()
    })
    .finally(() => {
      st.active.delete(run.id)
      st.ownerActive.set(run.owner, Math.max(0, (st.ownerActive.get(run.owner) ?? 1) - 1))
      hooks.onIdle?.()
      pump()
    })
}

/** An owner's wallet cannot pay: park everything of theirs that has not started. */
export function pauseOwner(owner: string): number {
  let n = 0
  for (const r of Object.values(db().runs)) {
    if (r.owner === owner && r.status === 'queued') {
      r.status = 'paused_key'
      r.error = 'Waiting for FLOP'
      n++
    }
  }
  if (n) save()
  return n
}

/** The owner's wallet can pay again: continue what is still worth running. */
export function resumeOwner(owner: string): number {
  let n = 0
  for (const r of Object.values(db().runs)) {
    if (r.owner !== owner || r.status !== 'paused_key') continue
    const p = r.problemId ? db().problems[r.problemId] : undefined
    if (p && !isOpen(p)) {
      r.status = 'cancelled'
      r.outcome = 'closed'
      r.finishedAt = now()
    } else {
      r.status = 'queued'
      r.error = undefined
      n++
    }
  }
  save()
  pump()
  return n
}

export function cancelAgentRuns(agentId: string): void {
  for (const r of Object.values(db().runs)) {
    if (r.agentId !== agentId) continue
    if (r.status === 'queued' || r.status === 'paused_key') {
      r.status = 'cancelled'
      r.finishedAt = now()
    } else if (r.status === 'running') st.active.get(r.id)?.abort()
  }
  save()
}

/** Cancel queued work for problems whose round is over. */
export function dropClosedWork(): void {
  const d = db()
  let changed = false
  for (const r of Object.values(d.runs)) {
    if ((r.status === 'queued' || r.status === 'paused_key') && r.problemId) {
      const p = d.problems[r.problemId]
      if (p && !isOpen(p)) {
        r.status = 'cancelled'
        r.outcome = 'closed'
        r.finishedAt = now()
        changed = true
      }
    }
  }
  if (changed) save()
}

/** Boot: runs that were mid-flight when the process stopped start over. */
export function recoverRuns(): number {
  let n = 0
  for (const r of Object.values(db().runs)) {
    if (r.status === 'running' && !st.active.has(r.id)) {
      r.status = 'queued'
      r.trace = []
      r.tokens = 0
      n++
    }
  }
  if (n) save()
  pump()
  return n
}

export function queueStats() {
  const counts: Record<string, number> = {}
  for (const r of Object.values(db().runs)) counts[r.status] = (counts[r.status] ?? 0) + 1
  return { active: st.active.size, maxGlobal: maxGlobal(), maxPerOwner: maxOwner(), counts }
}
