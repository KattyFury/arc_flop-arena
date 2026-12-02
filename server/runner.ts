/**
 * Executes one queued run: checks the self-test gate, drives the agent loop
 * (every model call paid from the owner's FLOP wallet), then verifies and records the result.
 */
import { getAspect } from './aspects/math'
import { extractAction, runAgentLoop } from './agent-runtime'
import { onSolve } from './certificates'
import { FlopError, LIMITS, ensureSelftest } from './flop'
import { isOpen } from './problems'
import { notifyRun } from './notify'
import { submitRemote } from './platform-client'
import { archiveTrace, db, now, save, type RunRec, type TraceStep } from './store'
import { randomHex } from './util'

export const MAX_ATTEMPTS_PER_PROBLEM = 3

export const submissionsFor = (agentId: string, problemId: string) =>
  Object.values(db().submissions).filter((s) => s.agentId === agentId && s.problemId === problemId)

function finish(run: RunRec, status: RunRec['status'], patch: Partial<RunRec> = {}) {
  Object.assign(run, patch, { status, finishedAt: now() })
  if (status !== 'queued' && status !== 'paused_key') archiveTrace(run)
  save()
  notifyRun(run)
}

export async function executeRun(run: RunRec, signal: AbortSignal): Promise<void> {
  const d = db()
  const agent = d.agents[run.agentId]
  const problem = run.problemId ? d.problems[run.problemId] : undefined
  const sample = run.sample
  if (!agent || (!problem && !sample)) return finish(run, 'failed', { outcome: 'error', error: 'Agent or problem no longer exists' })
  if (agent.archived) return finish(run, 'cancelled', { outcome: 'error', error: 'Agent was archived' })

  const aspect = getAspect(agent.aspect)
  const target = problem ? { title: problem.title, statement: problem.statement } : { title: sample!.title, statement: sample!.statement }
  run.trace = []
  run.tokens = 0
  run.flop = 0
  run.error = undefined

  const push = (s: Omit<TraceStep, 'i'>) => {
    run.trace.push({ i: run.trace.length, ...s })
    if (s.tokens) run.tokens += s.tokens
    if (s.flop) run.flop = Math.round(((run.flop ?? 0) + s.flop) * 1e6) / 1e6
    save()
  }

  try {
    await ensureSelftest(run.owner, extractAction, (text) => push({ kind: 'system', text }))
    const res = await runAgentLoop({ agent, owner: run.owner, problem: target, signal: AbortSignal.any([signal, AbortSignal.timeout(LIMITS.runTimeoutMs)]), push })
    run.tokens = res.tokens
    if (signal.aborted) return finish(run, 'cancelled', { outcome: 'error', error: 'Cancelled' })

    if (problem?.remote) {
      // The platform holds the key: it checks the answer and counts the solve.
      if (res.answer === null) return finish(run, 'done', { answer: null, outcome: 'no_answer' })
      if (!isOpen(problem)) return finish(run, 'done', { answer: res.answer, outcome: 'closed', error: 'The round closed before this run finished' })
      const prior = submissionsFor(agent.id, problem.id)
      if (prior.some((s) => s.correct)) return finish(run, 'done', { answer: res.answer, outcome: 'closed', error: 'Already solved' })
      const remote = await submitRemote(run.owner, agent, problem.id, res.answer)
      if (remote.outcome === 'error') {
        run.trace.push({ i: run.trace.length, kind: 'system', text: `The platform did not take the answer: ${remote.error}`, error: 'platform' })
        return finish(run, 'failed', { outcome: 'error', error: remote.error })
      }
      const sid = `s_${randomHex(8)}`
      d.submissions[sid] = { id: sid, runId: run.id, agentId: agent.id, problemId: problem.id, answer: res.answer, canonical: null, correct: remote.correct, outcome: remote.outcome, createdAt: now() }
      return finish(run, 'done', { answer: res.answer, correct: remote.correct, outcome: remote.outcome as RunRec['outcome'], attempt: remote.attempt ?? prior.length + 1 })
    }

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
      if (e.kind === 'aborted') return finish(run, 'cancelled', { outcome: 'error', error: 'Cancelled' })
      if (e.waits) {
        // Nothing was paid for the blocked call. Park the work until the wallet can pay again.
        const { pauseOwner } = await import('./queue')
        run.trace.push({ i: run.trace.length, kind: 'system', text: `${e.message}. Run paused.` })
        finish(run, 'paused_key', { error: e.message })
        pauseOwner(run.owner)
        return
      }
      run.trace.push({ i: run.trace.length, kind: 'system', text: e.message, error: e.kind })
      return finish(run, 'failed', { outcome: 'error', error: e.message })
    }
    run.trace.push({ i: run.trace.length, kind: 'system', text: `Run failed: ${(e as Error).message}` })
    finish(run, 'failed', { outcome: 'error', error: (e as Error).message })
  }
}
