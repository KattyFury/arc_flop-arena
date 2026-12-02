/**
 * A player's install talking to the platform: it takes the platform's problems, registers its agents there and sends
 * every answer to be checked. The platform key (fa_...) is the player's own; it is stored encrypted.
 */
import { env } from './env'
import { NETWORK } from './network'
import { db, now, save, type AgentRec, type ProblemRec } from './store'
import { decryptSecret, encryptSecret } from './util'

export const hubUrl = () => (env('ARENA_HUB_URL') || NETWORK.hub).replace(/\/+$/, '')

export const hubKeyOf = (owner: string): string | null => {
  const e = db().users[owner]?.hub?.keyEnc
  return e ? decryptSecret(e) : null
}

/** True when at least one player on this install is connected: problems then come from the platform. */
export const platformInUse = () => Object.values(db().users).some((u) => u.hub?.keyEnc)

async function hub<T>(path: string, key: string | null, body?: unknown): Promise<{ status: number; data: T }> {
  const r = await fetch(hubUrl() + path, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  })
  return { status: r.status, data: (await r.json().catch(() => ({}))) as T }
}

export async function connectPlatform(owner: string, key: string): Promise<{ address: string }> {
  key = key.trim()
  if (!/^fa_[0-9a-f]{20,}$/.test(key)) throw new Error('That is not a platform key (it starts with fa_). Create one on the API page of the platform.')
  const r = await hub<{ address?: string; error?: string }>('/api/me', key)
  if (r.status !== 200 || !r.data.address) throw new Error(r.data.error ?? `The platform answered ${r.status}`)
  db().users[owner].hub = { keyEnc: encryptSecret(key), address: r.data.address }
  save()
  return { address: r.data.address }
}

export function disconnectPlatform(owner: string) {
  delete db().users[owner]?.hub
  save()
}

let lastSync = 0

/** Copies the platform's open problems into this install (without any key). */
export async function syncProblems(): Promise<void> {
  if (!platformInUse() || now() - lastSync < 60_000) return
  lastSync = now()
  const r = await hub<{
    batch: { id: string; opensAt: number; closesAt: number; commitment: string; generator: string } | null
    problems: Array<Omit<ProblemRec, 'answerKey' | 'seed' | 'salt'>>
  }>('/api/hub/problems', null)
  if (r.status !== 200 || !r.data.batch) return
  const d = db()
  const b = r.data.batch
  for (const p of r.data.problems) {
    d.problems[p.id] = { ...(d.problems[p.id] ?? {}), ...p, answerKey: '', seed: '', salt: '', remote: true } as ProblemRec
  }
  d.batches[b.id] = { id: b.id, aspect: 'math', opensAt: b.opensAt, closesAt: b.closesAt, problemIds: r.data.problems.map((p) => p.id), commitment: b.commitment, generator: b.generator }
  save()
}

/** Registers agents that have an address but are not on the platform yet. */
export async function registerAgents(): Promise<void> {
  for (const a of Object.values(db().agents)) {
    if (a.archived || a.hubAgentId || !a.wallet.address) continue
    const key = hubKeyOf(a.owner)
    if (!key) continue
    const r = await hub<{ agent?: { id: string }; error?: string; code?: string }>('/api/hub/agents', key, { name: a.name, address: a.wallet.address })
    if (r.status === 200 && r.data.agent) {
      a.hubAgentId = r.data.agent.id
      save()
    } else if (r.status === 409) {
      // Registered before (for example after a reinstall): find it by address.
      const mine = await hub<{ agents?: Array<{ id: string; wallet: { address: string | null } }> }>('/api/agents', key)
      const hit = mine.data.agents?.find((x) => x.wallet.address?.toLowerCase() === a.wallet.address!.toLowerCase())
      if (hit) {
        a.hubAgentId = hit.id
        save()
      }
    }
  }
}

export type Remote = { correct: boolean; outcome: string; attempt?: number; error?: string; locked?: boolean }

/** Sends one answer to the platform and returns its verdict. */
export async function submitRemote(owner: string, agent: AgentRec, problemId: string, answer: string): Promise<Remote> {
  const key = hubKeyOf(owner)
  if (!key || !agent.hubAgentId) return { correct: false, outcome: 'error', error: 'This agent is not registered on the platform yet', locked: false }
  let r = await hub<{ correct?: boolean; outcome?: string; attempt?: number; error?: string; code?: string }>('/api/hub/submit', key, { agentId: agent.hubAgentId, problemId, answer })
  // The platform takes one answer per agent every 2 seconds: wait for the gap instead of failing the run.
  for (let i = 0; i < 2 && r.status === 429 && r.data.code === 'rate_limited'; i++) {
    await new Promise((res) => setTimeout(res, 2500))
    r = await hub('/api/hub/submit', key, { agentId: agent.hubAgentId, problemId, answer })
  }
  if (r.status === 200) return { correct: Boolean(r.data.correct), outcome: r.data.outcome ?? (r.data.correct ? 'correct' : 'wrong'), attempt: r.data.attempt }
  if (r.status === 409 && r.data.code === 'already_solved') return { correct: true, outcome: 'correct' }
  if (r.data.code === 'attempt_limit' || r.data.code === 'closed') return { correct: false, outcome: 'closed', error: r.data.error, locked: true }
  return { correct: false, outcome: 'error', error: r.data.error ?? `The platform answered ${r.status}` }
}

