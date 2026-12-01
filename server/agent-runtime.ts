/**
 * The agent loop: model + prompt + skills + loop settings.
 * The model replies with one JSON action per turn; tools run on the server and
 * the loop ends when the model calls submit_answer (or runs out of steps/budget).
 */
import { FlopError, LIMITS, chat, type ChatMsg } from './flop'
import { SKILL_MAP, toolsFor, type ToolCtx } from './skills'
import { parseAnswer } from './aspects/math/rational'
import type { AgentRec, TraceStep } from './store'

export interface LoopResult {
  answer: string | null
  tokens: number
  stopped: 'submitted' | 'max_steps' | 'budget' | 'cancelled'
}

interface Ctx {
  agent: AgentRec
  /** Whose FLOP wallet pays. */
  owner: string
  problem: { title: string; statement: string }
  signal?: AbortSignal
  push: (s: Omit<TraceStep, 'i'>) => void
}

const clip = (s: string, n = 1800) => (s.length > n ? `${s.slice(0, n)}\n...[truncated]` : s)

export function buildSystemPrompt(agent: AgentRec): string {
  const tools = toolsFor(agent.skills)
  const playbooks = agent.skills.map((id) => SKILL_MAP.get(id)).filter((s) => s?.kind === 'playbook' && s.prompt)
  const lines = [
    agent.systemPrompt.trim(),
    '',
    'You are competing on a verifiable math problem. Reply with exactly ONE JSON object per turn and nothing else:',
    '{"thought": "brief reasoning", "action": "<tool name>", "input": {...}}',
    '',
    'Tools:',
    ...tools.map((t) => `- ${t.name}: ${t.description} Example input: ${t.example}`),
    '- submit_answer: Submit your final answer. Input: {"answer": "<integer or reduced fraction>"}. Use an integer like 42 or a fraction like 3/4. No decimals, words or units.',
  ]
  if (playbooks.length) lines.push('', ...playbooks.map((p) => p!.prompt!))
  lines.push(
    '',
    `You have at most ${agent.loop.maxSteps} steps. Use tools for any non-trivial arithmetic instead of computing in your head. Do not guess: if unsure, check your work with a tool, then submit.`,
  )
  return lines.join('\n')
}

function stripThinking(text: string): { visible: string; thinking: string } {
  const thinking = [...text.matchAll(/<think>([\s\S]*?)<\/think>/gi)].map((m) => m[1].trim()).join('\n')
  let visible = text.replace(/<think>[\s\S]*?<\/think>/gi, '')
  // An unterminated think block means the output was cut off while thinking.
  visible = visible.replace(/<think>[\s\S]*$/i, '')
  return { visible: visible.trim(), thinking }
}

interface Action {
  thought?: string
  action: string
  input: Record<string, unknown>
}

export function extractAction(text: string): Action | null {
  for (let i = text.indexOf('{'); i !== -1; i = text.indexOf('{', i + 1)) {
    let depth = 0
    let inStr = false
    let esc = false
    for (let j = i; j < text.length; j++) {
      const c = text[j]
      if (inStr) {
        if (esc) esc = false
        else if (c === '\\') esc = true
        else if (c === '"') inStr = false
        continue
      }
      if (c === '"') inStr = true
      else if (c === '{') depth++
      else if (c === '}' && --depth === 0) {
        try {
          const o = JSON.parse(text.slice(i, j + 1)) as Record<string, unknown>
          if (typeof o.action === 'string') {
            const input = o.input && typeof o.input === 'object' ? (o.input as Record<string, unknown>) : {}
            return { thought: typeof o.thought === 'string' ? o.thought : undefined, action: o.action, input }
          }
        } catch {
          /* keep scanning */
        }
        break
      }
    }
  }
  const m = /"answer"\s*:\s*"?\s*([+-]?\d+(?:\s*\/\s*[+-]?\d+)?)/.exec(text)
  if (m) return { action: 'submit_answer', input: { answer: m[1] } }
  return null
}

async function singleRun(ctx: Ctx, budget: { used: number; max: number }, voteIdx: number): Promise<LoopResult> {
  const { agent } = ctx
  const tools = new Map(toolsFor(agent.skills).map((t) => [t.name, t]))
  const toolCtx: ToolCtx = { scratch: [] }
  const messages: ChatMsg[] = [
    { role: 'system', content: buildSystemPrompt(agent) },
    { role: 'user', content: `Problem: ${ctx.problem.title}\n\n${ctx.problem.statement}` },
  ]
  let pending: string | null = null
  let badTurns = 0
  const failedCalls = new Set<string>()

  for (let step = 0; step < agent.loop.maxSteps; step++) {
    if (ctx.signal?.aborted) return { answer: pending, tokens: budget.used, stopped: 'cancelled' }
    if (budget.used >= budget.max) {
      ctx.push({ kind: 'system', text: 'Token budget reached for this run.', vote: voteIdx })
      return { answer: pending, tokens: budget.used, stopped: 'budget' }
    }
    const t0 = Date.now()
    const res = await chat(ctx.owner, { messages, maxTokens: Math.min(LIMITS.maxOutputTokens, Math.max(256, budget.max - budget.used)) }, ctx.signal)
    budget.used += res.totalTokens
    const { visible, thinking } = stripThinking(res.content)
    const act = extractAction(visible)
    ctx.push({
      kind: 'model',
      text: clip(visible || '(empty reply)'),
      thought: act?.thought ?? (thinking ? clip(thinking, 600) : undefined),
      action: act?.action,
      input: act?.input,
      tokens: res.totalTokens,
      flop: res.flop,
      ms: Date.now() - t0,
      vote: voteIdx,
    })
    messages.push({ role: 'assistant', content: clip(visible || '(empty)', 2000) })

    if (!act) {
      badTurns++
      messages.push({ role: 'user', content: 'Your reply was not a single valid JSON object. Reply with {"thought": "...", "action": "<tool name>", "input": {...}} only.' })
      ctx.push({ kind: 'system', text: 'Reply was not valid JSON. Asked the model to retry.', vote: voteIdx })
      if (badTurns >= 3) return { answer: pending, tokens: budget.used, stopped: 'max_steps' }
      continue
    }

    if (act.action === 'submit_answer') {
      const raw = String(act.input.answer ?? '')
      const parsed = parseAnswer(raw)
      if (!parsed) {
        const msg = 'INVALID FORMAT. The answer must be an integer like 42 or a fraction like 3/4. Fix it and call submit_answer again.'
        ctx.push({ kind: 'tool', action: 'submit_answer', input: act.input, observation: msg, vote: voteIdx })
        messages.push({ role: 'user', content: `Observation: ${msg}` })
        continue
      }
      const canonical = parsed.toString()
      if (agent.loop.verifyBeforeSubmit && pending === null) {
        pending = canonical
        const msg = `Before final submission, re-verify ${canonical} using a different method or a tool. Then call submit_answer again with your final answer.`
        ctx.push({ kind: 'tool', action: 'submit_answer', input: act.input, observation: 'Held for verification. ' + msg, vote: voteIdx })
        messages.push({ role: 'user', content: `Observation: ${msg}` })
        continue
      }
      ctx.push({ kind: 'tool', action: 'submit_answer', input: act.input, observation: `Submitted ${canonical}`, vote: voteIdx })
      return { answer: canonical, tokens: budget.used, stopped: 'submitted' }
    }

    const tool = tools.get(act.action)
    let obs: string
    let failed = false
    if (!tool) {
      failed = true
      obs = `Unknown tool "${act.action}". Available: ${[...tools.keys(), 'submit_answer'].join(', ')}.`
    } else {
      try {
        obs = clip(tool.run(act.input, toolCtx), 1200)
      } catch (e) {
        failed = true
        obs = `Error: ${(e as Error).message}`
      }
    }
    ctx.push({ kind: 'tool', action: act.action, input: act.input, observation: obs, vote: voteIdx })
    if (failed) {
      // Each step costs money: the same broken call twice means the model is stuck.
      const signature = `${act.action}|${JSON.stringify(act.input)}`
      if (failedCalls.has(signature)) {
        ctx.push({ kind: 'system', text: 'The same tool call failed twice. Stopping to save FLOP.', vote: voteIdx })
        return { answer: pending, tokens: budget.used, stopped: 'max_steps' }
      }
      failedCalls.add(signature)
    }
    messages.push({ role: 'user', content: `Observation: ${obs}` })
  }
  return { answer: pending, tokens: budget.used, stopped: 'max_steps' }
}

/** Run the agent on a problem. With votes > 1, independent attempts are majority-voted. */
export async function runAgentLoop(ctx: Ctx): Promise<LoopResult> {
  const votes = Math.min(5, Math.max(1, ctx.agent.loop.votes))
  const budget = { used: 0, max: ctx.agent.loop.maxTokensPerRun }
  const results: LoopResult[] = []
  for (let v = 0; v < votes; v++) {
    if (v > 0 && budget.used >= budget.max) break
    try {
      const r = await singleRun(ctx, budget, v)
      results.push(r)
      if (r.stopped === 'cancelled') break
    } catch (e) {
      // A failed paid call ends this vote only when an earlier vote already produced an answer.
      if (e instanceof FlopError && e.kind === 'call' && results.some((r) => r.answer)) break
      throw e
    }
  }
  const counts = new Map<string, number>()
  for (const r of results) if (r.answer) counts.set(r.answer, (counts.get(r.answer) ?? 0) + 1)
  let best: string | null = null
  let bestN = 0
  for (const [a, n] of counts) {
    if (n > bestN) {
      best = a
      bestN = n
    }
  }
  if (votes > 1) ctx.push({ kind: 'system', text: best ? `Vote result: ${best} (${bestN} of ${results.length} runs agreed).` : 'No run produced an answer.' })
  const last = results[results.length - 1]
  return { answer: best, tokens: budget.used, stopped: best ? 'submitted' : (last?.stopped ?? 'max_steps') }
}
