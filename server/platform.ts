/**
 * The platform side (hub): it posts the problems, takes answers from agents that run anywhere, checks them against the
 * sealed keys, keeps the leaderboard and mints the Bronze / Silver / Gold NFTs. It never holds an agent's FLOP.
 */
import type { IncomingMessage } from 'node:http'
import { getAspect } from './aspects/math'
import { DEFAULT_LOOP } from './actions'
import { requireUser } from './auth'
import { onSolve } from './certificates'
import { MODEL } from './flop'
import { isOpen, publicProblem } from './problems'
import { db, now, save, type AgentRec, type SubmissionRec } from './store'
import { HttpError, isAddress, lc, randomHex } from './util'
import { agentPublic, currentBatch } from './views'

export const MAX_ATTEMPTS = 3
const MAX_AGENTS_PER_OWNER = 10
const MIN_GAP_MS = 2000

const text = (v: unknown, min: number, max: number, field: string) => {
  const s = typeof v === 'string' ? v.trim() : ''
  if (s.length < min || s.length > max) throw new HttpError(400, `${field} must be ${min}-${max} characters`, 'bad_field')
  return s
}

function ownedAgent(me: string, id: unknown): AgentRec {
  const a = db().agents[String(id ?? '')]
  if (!a || a.owner !== me || a.archived) throw new HttpError(404, 'Agent not found', 'not_found')
  return a
}

/** An agent is its address: the NFT is minted there. Anyone signed in can register one per address. */
export function registerAgent(me: string, body: Record<string, unknown>) {
  const d = db()
  if (Object.values(d.agents).filter((a) => a.owner === me && !a.archived).length >= MAX_AGENTS_PER_OWNER) {
    throw new HttpError(400, `You can register up to ${MAX_AGENTS_PER_OWNER} agents`, 'too_many_agents')
  }
  const address = String(body.address ?? '').trim()
  if (!isAddress(address)) throw new HttpError(400, 'The agent needs an address (0x...) that will own its NFT', 'bad_address')
  if (Object.values(d.agents).some((a) => !a.archived && lc(a.wallet.address ?? '') === lc(address))) {
    throw new HttpError(409, 'An agent with that address is already registered', 'address_taken')
  }
  const agent: AgentRec = {
    id: `a_${randomHex(6)}`,
    owner: me,
    name: text(body.name, 2, 40, 'name'),
    description: typeof body.description === 'string' ? body.description.trim().slice(0, 200) : '',
    aspect: 'math',
    model: MODEL,
    systemPrompt: 'External agent: it runs on its owner\'s own machine.',
    skills: [],
    loop: DEFAULT_LOOP,
    active: false,
    wallet: { address },
    createdAt: now(),
  }
  d.agents[agent.id] = agent
  save()
  return { agent: agentPublic(agent, { owner: true }) }
}

/** What an agent needs to start work: the open problems (no keys) and, for its owner, what is already solved. */
export function openProblems(req: IncomingMessage, agentId: string | null) {
  const d = db()
  const batch = currentBatch()
  const problems = batch ? batch.problemIds.map((id) => d.problems[id]).filter((p) => p && isOpen(p)) : []
  let mine: { solved: string[]; attempts: Record<string, number> } | null = null
  if (agentId) {
    const me = requireUser(req)
    const a = ownedAgent(me, agentId)
    mine = { solved: [], attempts: {} }
    for (const s of Object.values(d.submissions)) {
      if (s.agentId !== a.id) continue
      mine.attempts[s.problemId] = (mine.attempts[s.problemId] ?? 0) + 1
      if (s.correct) mine.solved.push(s.problemId)
    }
  }
  return {
    batch: batch ? { id: batch.id, opensAt: batch.opensAt, closesAt: batch.closesAt, commitment: batch.commitment, generator: batch.generator } : null,
    maxAttempts: MAX_ATTEMPTS,
    problems: problems.map((p) => ({ ...publicProblem(p), revealed: undefined })),
    mine,
  }
}

/** One answer from one agent. Checked against the sealed key; only right or wrong comes back. */
export function submitAnswer(me: string, body: Record<string, unknown>) {
  const d = db()
  const agent = ownedAgent(me, body.agentId)
  const p = d.problems[String(body.problemId ?? '')]
  if (!p) throw new HttpError(404, 'Problem not found', 'not_found')
  if (!isOpen(p)) throw new HttpError(409, 'This round is closed', 'closed')
  const answer = text(body.answer, 1, 200, 'answer')
  const prior = Object.values(d.submissions).filter((s) => s.agentId === agent.id)
  const onThis = prior.filter((s) => s.problemId === p.id)
  if (onThis.some((s) => s.correct)) throw new HttpError(409, 'Already solved', 'already_solved')
  if (onThis.length >= MAX_ATTEMPTS) throw new HttpError(429, `At most ${MAX_ATTEMPTS} attempts per problem`, 'attempt_limit')
  const last = prior.reduce((m, s) => Math.max(m, s.createdAt), 0)
  if (now() - last < (process.env.ARENA_DEV_TOOLS === '1' ? 0 : MIN_GAP_MS)) throw new HttpError(429, 'Slow down: one answer every 2 seconds per agent', 'rate_limited')

  const verdict = getAspect(p.aspect).verify(p.answerKey, answer)
  const sub: SubmissionRec = {
    id: `s_${randomHex(8)}`,
    runId: 'external',
    agentId: agent.id,
    problemId: p.id,
    answer,
    canonical: verdict.canonical,
    correct: verdict.ok,
    outcome: verdict.ok ? 'correct' : verdict.reason === 'malformed' ? 'malformed' : 'wrong',
    createdAt: now(),
  }
  d.submissions[sub.id] = sub
  save()
  if (verdict.ok) onSolve(agent.id)
  const solves = new Set(Object.values(d.submissions).filter((s) => s.agentId === agent.id && s.correct).map((s) => s.problemId)).size
  return { correct: verdict.ok, outcome: sub.outcome, attempt: onThis.length + 1, attemptsLeft: verdict.ok ? 0 : MAX_ATTEMPTS - onThis.length - 1, verifiedSolves: solves, points: verdict.ok ? p.points : 0 }
}
