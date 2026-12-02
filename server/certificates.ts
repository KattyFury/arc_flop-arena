/**
 * Verified-solve counting, evidence trees and the serialized onchain writes
 * that mint or upgrade an agent's soulbound certificate.
 */
import { buildTree, proofFor, type EvidenceLeaf } from '../src/lib/merkle'
import { getAspect } from './aspects/math'
import { mintCertificate } from './cert-chain'
import { db, now, save, type CertRec } from './store'
import { singleton } from './util'

export type TierNum = 0 | 1 | 2 | 3
export const TIER_NAMES = ['None', 'Bronze', 'Silver', 'Gold'] as const

export function tierForSolves(n: number): TierNum {
  const t = getAspect('math').tiers
  return n >= t.gold ? 3 : n >= t.silver ? 2 : n >= t.bronze ? 1 : 0
}

/** Distinct problems this agent has solved, in stable order. */
export function verifiedLeaves(agentId: string): EvidenceLeaf[] {
  const seen = new Map<string, string>()
  for (const s of Object.values(db().submissions)) {
    if (s.agentId === agentId && s.correct && s.canonical && !seen.has(s.problemId)) seen.set(s.problemId, s.canonical)
  }
  return [...seen.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([problemId, answer]) => ({ problemId, answer }))
}

export function certFor(agentId: string): CertRec {
  const d = db()
  let c = d.certs[agentId]
  if (!c) {
    const a = d.agents[agentId]
    c = d.certs[agentId] = { agentId, address: a?.wallet.address ?? '', recordedTier: 0, recordedSolves: 0, status: 'idle', attempts: 0, updatedAt: now() }
  }
  return c
}

/** Called after every verified solve. */
export function onSolve(agentId: string) {
  const solves = verifiedLeaves(agentId).length
  const tier = tierForSolves(solves)
  const c = certFor(agentId)
  if (tier > c.recordedTier && c.status !== 'submitted' && c.status !== 'pending') {
    c.status = 'pending'
    c.error = undefined
    c.updatedAt = now()
    save()
  }
  void processPending()
}

const chain = singleton('chainLock', () => ({ busy: false }))

/** Evidence snapshot for the agent's currently recorded root (for proofs). */
export function evidenceFor(agentId: string) {
  const c = db().certs[agentId]
  if (!c?.snapshot || !c.root) return null
  const { layers } = buildTree(c.snapshot)
  return {
    root: c.root,
    leaves: c.snapshot.map((l, i) => ({ ...l, proof: proofFor(layers, i) })),
  }
}

/** Write pending certificates onchain, one transaction at a time. Only the platform (hub) does this. */
export async function processPending(): Promise<void> {
  if (process.env.ARENA_MODE !== 'landing' || chain.busy) return
  chain.busy = true
  try {
    const d = db()
    for (const c of Object.values(d.certs)) {
      if (c.status !== 'pending' && c.status !== 'submitted' && c.status !== 'failed') continue
      if (c.status === 'failed' && (c.attempts >= 8 || now() - c.updatedAt < Math.min(2 ** c.attempts, 30) * 60_000)) continue
      const agent = d.agents[c.agentId]
      if (!agent) continue
      try {
        if (!agent.wallet.address) continue
        c.address = agent.wallet.address

        const leaves = verifiedLeaves(c.agentId)
        const solves = leaves.length
        const tier = tierForSolves(solves)
        if (tier <= c.recordedTier) {
          c.status = 'idle'
          c.updatedAt = now()
          save()
          continue
        }
        const { root } = buildTree(leaves)
        c.status = 'submitted'
        c.updatedAt = now()
        save()
        const res = await mintCertificate(c.address, leaves.length, root)
        c.root = root
        c.snapshot = leaves
        c.txHash = res.txHash ?? c.txHash
        c.recordedTier = tierForSolves(leaves.length)
        c.recordedSolves = leaves.length
        c.status = 'idle'
        c.txId = undefined
        c.error = undefined
        c.attempts = 0
        c.updatedAt = now()
        save()
        // More solves may have landed while the transaction confirmed.
        if (tierForSolves(verifiedLeaves(c.agentId).length) > c.recordedTier) {
          c.status = 'pending'
          save()
        }
      } catch (e) {
        c.status = 'failed'
        c.error = (e as Error).message.slice(0, 300)
        c.attempts += 1
        // A terminal failure means the transaction is dead; a fresh one is needed.
        // (a timeout keeps the id so the next attempt resumes waiting instead of sending twice).
        if (/reached terminal state/.test(c.error)) c.txId = undefined
        c.updatedAt = now()
        save()
      }
    }
  } finally {
    chain.busy = false
  }
}
