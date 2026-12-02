/** Things an owner can do, shared by the HTTP API and the Telegram bot. */
import { getAspect } from './aspects/math'
import type { Difficulty } from './aspects/types'
import { LIMITS, walletState } from './flop'
import { newRun } from './queue'
import { db, now, type AgentRec, type LoopConfig } from './store'
import { HttpError, randomHex } from './util'

export const DEFAULT_LOOP: LoopConfig = { maxSteps: LIMITS.maxSteps, temperature: 0.2, votes: 1, verifyBeforeSubmit: false, maxTokensPerRun: LIMITS.maxTokensPerRun }

export function clampInt(v: unknown, lo: number, hi: number, fallback: number) {
  if (v === null || v === undefined || v === '') return fallback
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback
}

export function parseLoop(raw: unknown, base: LoopConfig = DEFAULT_LOOP): LoopConfig {
  const l = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const t = Number(l.temperature)
  return {
    maxSteps: clampInt(l.maxSteps, 2, LIMITS.maxSteps, Math.min(base.maxSteps, LIMITS.maxSteps)),
    temperature: Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : base.temperature,
    votes: clampInt(l.votes, 1, 3, base.votes),
    verifyBeforeSubmit: typeof l.verifyBeforeSubmit === 'boolean' ? l.verifyBeforeSubmit : base.verifyBeforeSubmit,
    maxTokensPerRun: clampInt(l.maxTokensPerRun, 2000, LIMITS.maxTokensPerRun, Math.min(base.maxTokensPerRun, LIMITS.maxTokensPerRun)),
  }
}

/** Queues one test problem for the agent. Throws HttpError when the wallet cannot pay or the hourly limit is hit. */
export function startTestRun(a: AgentRec, difficulty: unknown): string {
  const recent = Object.values(db().runs).filter((r) => r.owner === a.owner && r.kind === 'test' && now() - r.createdAt < 3600_000).length
  if (recent >= 12) throw new HttpError(429, 'Test run limit reached (12 per hour). Try again later.', 'rate_limited')
  const ws = walletState(a.owner)
  if (ws.state !== 'ok') throw new HttpError(400, `${ws.message} Open the Wallet page.`, 'wallet_blocked')
  const diff = (['easy', 'medium', 'hard'] as Difficulty[]).includes(difficulty as Difficulty) ? (difficulty as Difficulty) : 'easy'
  const gen = getAspect(a.aspect).generate(diff, `test:${randomHex(8)}`)
  return newRun({ agentId: a.id, owner: a.owner, kind: 'test', sample: { title: gen.title, statement: gen.statement, answerKey: gen.answer, difficulty: diff } }).id
}
