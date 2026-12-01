/**
 * Executes one queued run: resolves the owner's FLOP key, drives the agent
 * loop, then verifies and records the result.
 */
import { getAspect } from './aspects/math'
import { runAgentLoop } from './agent-runtime'
import { onSolve } from './certificates'
import { FlopError, resolveKey, setKeyStatus } from './flop'
import { isOpen } from './problems'
import { archiveTrace, db, now, save, type RunRec, type TraceStep } from './store'
import { randomHex } from './util'

export const MAX_ATTEMPTS_PER_PROBLEM = 3

export const submissionsFor = (agentId: string, problemId: string) =>
  Object.values(db().submissions).filter((s) => s.agentId === agentId && s.problemId === problemId)

function finish(run: RunRec, status: RunRec['status'], patch: Partial<RunRec> = {}) {
  Object.assign(run, patch, { status, finishedAt: now() })
  if (status !== 'queued' && status !== 'paused_key') archiveTrace(run)
  save()
}

export async function executeRun(run: RunRec, signal: AbortSignal): Promise<void> {
  const d = db()
  const agent = d.agents[run.agentId]
  const problem = run.problemId ? d.problems[run.problemId] : undefined
  const sample = run.sample
  if (!agent || (!problem && !sample)) return finish(run, 'failed', { outcome: 'error', error: 'Agent or problem no longer exists' })
  if (agent.archived) return finish(run, 'cancelled', { outcome: 'error', error: 'Agent was archived' })

  const key = resolveKey(run.owner)
  if (!key) {
    setKeyStatus(run.owner, { state: 'missing' })
    return finish(run, 'paused_key', { error: 'Add a FLOP API key in Settings to run this agent.' })
  }

  const aspect = getAspect(agent.aspect)
  const target = problem ? { title: problem.title, statement: problem.statement } : { title: sample!.title, statement: sample!.statement }
  run.trace = []
  run.tokens = 0
  run.error = undefined

  const push = (s: Omit<TraceStep, 'i'>) => {
    run.trace.push({ i: run.trace.length, ...s })
    if (s.tokens) run.tokens += s.tokens
    save()
  }

  try {
    const res = await runAgentLoop({ agent, apiKey: key.key, problem: target, signal: AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)]), push })
    run.tokens = res.tokens
    if (signal.aborted) return finish(run, 'cancelled', { outcome: 'error', error: 'Cancelled' })

    const answerKey = problem ? problem.answerKey : sample!.answerKey
    const verdict = res.answer === null ? null : aspect.verify(answerKey, res.answer)
    const outcome: RunRec['outcome'] = verdict === null ? 'no_answer' : verdict.ok ? 'correct' : verdict.reason === 'malformed' ? 'malformed' : 'wrong'

    if (!problem) return finish(run, 'done', { answer: res.answer, canonical: verdict?.canonical ?? null, correct: Boolean(verdict?.ok), outcome })

    // Scored arena run.
    if (!isOpen(problem)) return finish(run, 'done', { answer: res.answer, outcome: 'closed', error: 'The round closed before this run finished' })
    const prior = submissionsFor(agent.id, problem.id)
    if (prior.some((s) => s.correct)) return finish(run, 'done', { answer: res.answer, outcome: 'closed', error: 'Already solved' })
    if (prior.length >= MAX_ATTEMPTS_PER_PROBLEM) return finish(run, 'done', { answer: res.answer, outcome: 'closed', error: 'Attempt limit reached' })

    const sid = `s_${randomHex(8)}`
    d.submissions[sid] = {
      id: sid,
      runId: run.id,
      agentId: agent.id,
      problemId: problem.id,
      answer: res.answer ?? '',
      canonical: verdict?.canonical ?? null,
      correct: Boolean(verdict?.ok),
      outcome: outcome ?? 'wrong',
      createdAt: now(),
    }
    finish(run, 'done', { answer: res.answer, canonical: verdict?.canonical ?? null, correct: Boolean(verdict?.ok), outcome, attempt: prior.length + 1 })
    if (verdict?.ok) onSolve(agent.id)
  } catch (e) {
    if (signal.aborted) return finish(run, 'cancelled', { outcome: 'error', error: 'Cancelled' })
    if (e instanceof FlopError) {
      if (e.keyBlocked) {
        setKeyStatus(run.owner, { state: e.kind === 'quota' ? 'exhausted' : 'expired' })
        const { pauseOwner } = await import('./queue')
        run.trace.push({ i: run.trace.length, kind: 'system', text: e.kind === 'quota' ? 'FLOP key is out of quota. Run paused.' : 'FLOP key was rejected or expired. Run paused.' })
        finish(run, 'paused_key', { error: e.message })
        pauseOwner(run.owner)
        return
      }
      run.trace.push({ i: run.trace.length, kind: 'system', text: `Gateway error: ${e.message}`, error: e.kind })
      return finish(run, 'failed', { outcome: 'error', error: e.message })
    }
    run.trace.push({ i: run.trace.length, kind: 'system', text: `Run failed: ${(e as Error).message}` })
    finish(run, 'failed', { outcome: 'error', error: (e as Error).message })
  }
}
