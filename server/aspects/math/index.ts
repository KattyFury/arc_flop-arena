import type { Aspect, VerifyResult } from '../types'
import { generateMathProblem } from './generators'
import { parseAnswer } from './rational'

export const mathAspect: Aspect = {
  id: 'math',
  label: 'Math',
  kinds: ['answer'],
  skillIds: ['calculator', 'number_theory', 'fractions', 'scratchpad', 'self_check', 'playbook_algebra', 'playbook_counting', 'playbook_modular'],
  generate: generateMathProblem,
  verify(answerKey: string, submitted: string): VerifyResult {
    const parsed = parseAnswer(submitted)
    if (!parsed) return { ok: false, canonical: null, reason: 'malformed' }
    const canonical = parsed.toString()
    // answerKey is already canonical; compare exact reduced forms.
    return canonical === answerKey ? { ok: true, canonical } : { ok: false, canonical, reason: 'wrong' }
  },
  points: { easy: 10, medium: 25, hard: 60 },
  tiers: { bronze: 10, silver: 25, gold: 100 },
  batchShape: { easy: 6, medium: 4, hard: 2 },
}

export const ASPECTS = { math: mathAspect } as const
export type AspectId = keyof typeof ASPECTS
export const getAspect = (id: string): Aspect => {
  const a = (ASPECTS as Record<string, Aspect>)[id]
  if (!a) throw new Error(`Unknown aspect: ${id}`)
  return a
}
