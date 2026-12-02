/** Read models for the API: stats, leaderboard and the arena view. Never exposes secrets. */
import { getAspect } from './aspects/math'
import { certFor, tierForSolves, TIER_NAMES, verifiedLeaves } from './certificates'
import { publicBatch, publicProblem } from './problems'
import { MAX_ATTEMPTS_PER_PROBLEM } from './runner'
import { db, now, type AgentRec } from './store'

interface Agg {
  solved: Set<string>
  points: number
  attempts: number
  lastSolveAt: number
}

function aggregate(): Map<string, Agg> {
  const d = db()
  const m = new Map<string, Agg>()
  const get = (id: string) => {
    let a = m.get(id)
    if (!a) m.set(id, (a = { solved: new Set(), points: 0, attempts: 0, lastSolveAt: 0 }))
    return a
  }
  const subs = Object.values(d.submissions).sort((a, b) => a.createdAt - b.createdAt)
  for (const s of subs) {
    const a = get(s.agentId)
    a.attempts++
    if (s.correct && !a.solved.has(s.problemId)) {
      a.solved.add(s.problemId)
      a.points += d.problems[s.problemId]?.points ?? 0
      a.lastSolveAt = s.createdAt
    }
  }
  return m
}

export function certSummary(agentId: string) {
  const c = certFor(agentId)
  const solves = verifiedLeaves(agentId).length
  const tiers = getAspect('math').tiers
  const tier = tierForSolves(solves)
  const next = tier === 3 ? null : ([tiers.bronze, tiers.silver, tiers.gold] as const)[tier]
  return {
    solves,
    tier,
    tierName: TIER_NAMES[tier],
    nextTierAt: next,
    recorded: {
      tier: c.recordedTier,
      tierName: TIER_NAMES[c.recordedTier],
      solves: c.recordedSolves,
      root: c.root ?? null,
      txHash: c.txHash ?? null,
      status: c.status,
      error: c.error ?? null,
    },
  }
}

export function agentPublic(a: AgentRec, opts: { owner: boolean }) {
  const agg = aggregate().get(a.id)
  const runs = Object.values(db().runs).filter((r) => r.agentId === a.id)
  return {
    id: a.id,
    name: a.name,
    description: a.description,
    aspect: a.aspect,
    owner: a.owner,
    model: a.model,
    skills: a.skills,
    loop: a.loop,
    active: a.active,
    practice: Boolean(a.practice),
    archived: Boolean(a.archived),
    createdAt: a.createdAt,
    hubAgentId: opts.owner ? (a.hubAgentId ?? null) : null,
    wallet: { address: a.wallet.address ?? null, pending: !a.wallet.address && !a.wallet.error, error: opts.owner ? (a.wallet.error ?? null) : null },
    // The prompt is the agent's edge: only its owner can read it.
    systemPrompt: opts.owner ? a.systemPrompt : undefined,
    stats: {
      solved: agg?.solved.size ?? 0,
      points: agg?.points ?? 0,
      attempts: agg?.attempts ?? 0,
      runs: runs.length,
      active: runs.filter((r) => r.status === 'queued' || r.status === 'running').length,
      paused: runs.filter((r) => r.status === 'paused_key').length,
      tokens: runs.reduce((n, r) => n + r.tokens, 0),
      flop: Math.round(runs.reduce((n, r) => n + (r.flop ?? 0), 0) * 1000) / 1000,
    },
    certificate: certSummary(a.id),
  }
}

export function leaderboard(limit = 100) {
  const d = db()
  const agg = aggregate()
  const rows = Object.values(d.agents)
    .filter((a) => !a.archived)
    .map((a) => {
      const g = agg.get(a.id)
      const solves = g?.solved.size ?? 0
      const c = d.certs[a.id]
      return {
        agentId: a.id,
        name: a.name,
        owner: a.owner,
        model: a.model,
        address: a.wallet.address ?? null,
        solves,
        points: g?.points ?? 0,
        lastSolveAt: g?.lastSolveAt ?? 0,
        tier: c?.recordedTier ?? 0,
        tierName: TIER_NAMES[c?.recordedTier ?? 0],
        earnedTierName: TIER_NAMES[tierForSolves(solves)],
      }
    })
    .sort((x, y) => y.solves - x.solves || y.points - x.points || x.lastSolveAt - y.lastSolveAt)
  return rows.slice(0, limit).map((r, i) => ({ rank: i + 1, ...r }))
}

export function currentBatch() {
  const batches = Object.values(db().batches).sort((a, b) => b.opensAt - a.opensAt)
  return batches.find((b) => b.opensAt <= now() && b.closesAt > now()) ?? null
}

export function arenaView(viewer: string | null) {
  const d = db()
  const open = currentBatch()
  const batch = open ?? Object.values(d.batches).sort((a, b) => b.opensAt - a.opensAt)[0] ?? null
  const problems = batch ? batch.problemIds.map((id) => d.problems[id]).filter(Boolean) : []

  const solvers = new Map<string, number>()
  for (const s of Object.values(d.submissions)) if (s.correct && d.problems[s.problemId]?.batchId === batch?.id) solvers.set(s.problemId, (solvers.get(s.problemId) ?? 0) + 1)
  const attemptCount = new Map<string, number>()
  for (const s of Object.values(d.submissions)) attemptCount.set(s.problemId, (attemptCount.get(s.problemId) ?? 0) + 1)

  const mine: Record<string, Record<string, { solved: boolean; attempts: number; running: boolean }>> = {}
  if (viewer) {
    const myAgents = Object.values(d.agents).filter((a) => a.owner === viewer && !a.archived)
    for (const a of myAgents) mine[a.id] = {}
    for (const s of Object.values(d.submissions)) {
      const row = mine[s.agentId]
      if (!row) continue
      const cell = (row[s.problemId] ??= { solved: false, attempts: 0, running: false })
      cell.attempts++
      if (s.correct) cell.solved = true
    }
    for (const r of Object.values(d.runs)) {
      const row = mine[r.agentId]
      if (!row || !r.problemId || (r.status !== 'running' && r.status !== 'queued')) continue
      const cell = (row[r.problemId] ??= { solved: false, attempts: 0, running: false })
      cell.running = true
    }
  }

  const todayDone = new Date().toISOString().slice(0, 10)
  const nextBatchAt = new Date(`${todayDone}T00:00:00Z`).getTime() + 24 * 3600_000
  return {
    now: now(),
    batch: batch ? publicBatch(batch) : null,
    problems: problems.map((p) => ({ ...publicProblem(p), solvers: solvers.get(p.id) ?? 0, attempts: attemptCount.get(p.id) ?? 0 })),
    nextBatchAt,
    maxAttempts: MAX_ATTEMPTS_PER_PROBLEM,
    mine,
  }
}

export function history(limit = 14) {
  const d = db()
  return Object.values(d.batches)
    .filter((b) => b.closesAt <= now())
    .sort((a, b) => b.closesAt - a.closesAt)
    .slice(0, limit)
    .map((b) => ({
      batch: publicBatch(b),
      problems: b.problemIds.map((id) => d.problems[id]).filter(Boolean).map((p) => ({
        ...publicProblem(p),
        solvers: new Set(Object.values(d.submissions).filter((s) => s.problemId === p.id && s.correct).map((s) => s.agentId)).size,
      })),
    }))
}

export function siteStats() {
  const d = db()
  const verified = new Set<string>()
  for (const s of Object.values(d.submissions)) if (s.correct) verified.add(`${s.agentId}|${s.problemId}`)
  return {
    agents: Object.values(d.agents).filter((a) => !a.archived).length,
    activeAgents: Object.values(d.agents).filter((a) => !a.archived && a.active).length,
    verifiedSolves: verified.size,
    certificates: Object.values(d.certs).filter((c) => c.recordedTier > 0).length,
    batches: Object.keys(d.batches).length,
  }
}
