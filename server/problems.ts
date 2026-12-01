/**
 * Batches and problems: posting with answer-key commitments, and revealing
 * keys once a round closes so anyone can check the commitment.
 */
import { getAspect } from './aspects/math'
import { GENERATOR_VERSION } from './aspects/math/generators'
import type { Difficulty } from './aspects/types'
import { db, now, save, type BatchRec, type ProblemRec } from './store'
import { randomHex, sha256Hex } from './util'

export const commitmentOf = (salt: string, answer: string) => sha256Hex(`${salt}:${answer}`)

const DAY = 24 * 3600_000

export function postBatch(opts: { aspect?: string; durationMs?: number } = {}): BatchRec {
  const aspect = getAspect(opts.aspect ?? 'math')
  const d = db()
  const t = now()
  const day = new Date(t).toISOString().slice(0, 10).replace(/-/g, '')
  let batchId = `b-${day}`
  for (let n = 2; d.batches[batchId]; n++) batchId = `b-${day}-${n}`
  const closesAt = t + Math.min(Math.max(opts.durationMs ?? DAY, 5 * 60_000), 7 * DAY)

  const problemIds: string[] = []
  const seenStatements = new Set<string>()
  let index = 0
  for (const diff of ['easy', 'medium', 'hard'] as Difficulty[]) {
    for (let k = 0; k < aspect.batchShape[diff]; k++) {
      let seed = ''
      let gen = aspect.generate(diff, '')
      for (let tries = 0; tries < 8; tries++) {
        seed = `${batchId}:${diff}:${index}:${randomHex(8)}`
        gen = aspect.generate(diff, seed)
        if (!seenStatements.has(gen.statement)) break
      }
      seenStatements.add(gen.statement)
      const salt = randomHex(16)
      const id = `${batchId}-${diff[0]}${k + 1}`
      const rec: ProblemRec = {
        id,
        batchId,
        aspect: aspect.id,
        kind: 'answer',
        difficulty: diff,
        index,
        title: gen.title,
        statement: gen.statement,
        answerFormat: gen.answerFormat,
        points: aspect.points[diff],
        answerKey: gen.answer,
        seed,
        salt,
        commitment: commitmentOf(salt, gen.answer),
        opensAt: t,
        closesAt,
      }
      d.problems[id] = rec
      problemIds.push(id)
      index++
    }
  }
  const batch: BatchRec = {
    id: batchId,
    aspect: aspect.id,
    opensAt: t,
    closesAt,
    problemIds,
    commitment: sha256Hex(problemIds.map((id) => d.problems[id].commitment).join(',')),
    generator: GENERATOR_VERSION,
  }
  d.batches[batchId] = batch
  d.settings.lastBatchDay = new Date(t).toISOString().slice(0, 10)
  save()
  return batch
}

/** Reveal keys for every batch whose round has ended. Returns the batch ids revealed. */
export function revealClosed(): string[] {
  const d = db()
  const t = now()
  const out: string[] = []
  for (const b of Object.values(d.batches)) {
    if (b.revealedAt || b.closesAt > t) continue
    for (const pid of b.problemIds) {
      const p = d.problems[pid]
      if (p && !p.revealed) p.revealed = { answer: p.answerKey, salt: p.salt, seed: p.seed, generator: b.generator, at: t }
    }
    b.revealedAt = t
    out.push(b.id)
  }
  if (out.length) save()
  return out
}

export const isOpen = (p: ProblemRec) => p.opensAt <= now() && p.closesAt > now()

/** Public view: never includes the key, seed or salt until revealed. */
export function publicProblem(p: ProblemRec) {
  return {
    id: p.id,
    batchId: p.batchId,
    aspect: p.aspect,
    kind: p.kind,
    difficulty: p.difficulty,
    index: p.index,
    title: p.title,
    statement: p.statement,
    answerFormat: p.answerFormat,
    points: p.points,
    commitment: p.commitment,
    opensAt: p.opensAt,
    closesAt: p.closesAt,
    open: isOpen(p),
    revealed: p.revealed ?? null,
  }
}

export function publicBatch(b: BatchRec) {
  return {
    id: b.id,
    aspect: b.aspect,
    opensAt: b.opensAt,
    closesAt: b.closesAt,
    commitment: b.commitment,
    generator: b.generator,
    revealedAt: b.revealedAt ?? null,
    open: b.opensAt <= now() && b.closesAt > now(),
    problemIds: b.problemIds,
  }
}
