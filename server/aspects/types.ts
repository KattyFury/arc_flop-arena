/**
 * Aspect plug-in interface. MATH is the first aspect; RESEARCH, TRADING,
 * PREDICTION, CODE and SECURITY plug in by implementing `Aspect`.
 */
export type Difficulty = 'easy' | 'medium' | 'hard'
export type ProblemKind = 'answer' | 'proof'

export interface GeneratedProblem {
  title: string
  statement: string
  /** Canonical answer key (server-only until the round closes). */
  answer: string
  answerFormat: 'integer' | 'fraction'
}

export interface VerifyResult {
  ok: boolean
  /** Canonical form of the submission when it parsed. */
  canonical: string | null
  reason?: 'malformed' | 'wrong'
}

export interface Aspect {
  id: string
  label: string
  /** Problem kinds this aspect can verify today. `proof` is reserved for a later formal track. */
  kinds: ProblemKind[]
  /** Skill ids that make sense for this aspect. */
  skillIds: string[]
  /** Deterministic generator: same (difficulty, seed) always yields the same problem. */
  generate(difficulty: Difficulty, seed: string): GeneratedProblem
  /** Check a raw submission against the canonical answer key. */
  verify(answerKey: string, submitted: string): VerifyResult
  /** Points awarded per verified solve. */
  points: Record<Difficulty, number>
  /** Verified solves needed for each certificate tier. */
  tiers: { bronze: number; silver: number; gold: number }
  /** Problems per daily batch. */
  batchShape: Record<Difficulty, number>
}
