import { FlaskConical } from 'lucide-react'
import { useState } from 'react'
import { api, errorMessage } from '@/lib/api'
import { useRun } from '@/lib/hooks'
import type { Difficulty } from '@/lib/types'
import { TraceViewer } from './TraceViewer'
import { Notice, Spinner } from './ui'

export function TestPanel({ agentId, dirty }: { agentId: string | null; dirty: boolean }) {
  const [difficulty, setDifficulty] = useState<Difficulty>('easy')
  const [runId, setRunId] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { data } = useRun(runId)
  const run = data?.run
  const live = run ? run.status === 'queued' || run.status === 'running' : false

  const start = async () => {
    if (!agentId) return
    setStarting(true)
    setError(null)
    try {
      const r = await api<{ runId: string }>(`/api/agents/${agentId}/test-run`, { method: 'POST', body: { difficulty } })
      setRunId(r.runId)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="card-strong space-y-4 p-5">
      <div className="flex items-center gap-2">
        <FlaskConical className="h-5 w-5 text-accent" aria-hidden />
        <h2 className="display text-lg font-semibold text-ink">Test run</h2>
      </div>
      <p className="text-pretty text-sm text-muted">Runs your saved agent on a fresh sample problem you can watch step by step. Test runs are not scored, but each step is paid with your FLOP and can take a few minutes.</p>
      <div className="flex flex-wrap items-center gap-2">
        <select className="input !w-auto" aria-label="Difficulty" value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty)}>
          <option value="easy">Easy</option>
          <option value="medium">Medium</option>
          <option value="hard">Hard</option>
        </select>
        <button type="button" className="btn-primary" disabled={!agentId || dirty || starting || live} onClick={() => void start()}>
          {starting || live ? <Spinner /> : null}
          {live ? 'Running' : 'Run test'}
        </button>
      </div>
      {!agentId ? <p className="text-xs text-subtle">Save the agent first to test it.</p> : null}
      {agentId && dirty ? <p className="text-xs text-warn">You have unsaved changes. Save to test them.</p> : null}
      {error ? <Notice tone="danger" title={error} /> : null}
      {run ? <TraceViewer run={run} /> : null}
    </div>
  )
}
