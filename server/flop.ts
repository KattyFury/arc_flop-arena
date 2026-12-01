/**
 * FLOP Labs gateway client (OpenAI-style HTTP API).
 * Default base: https://gateway.devnet.flop.network/v1 (override with FLOP_GATEWAY_URL).
 * Model listing needs no key; chat completions need a bearer key. Keys never
 * leave the server and are never logged.
 */
import { env } from './env'
import { createHash } from './node'
import { db, now, save, type KeyState } from './store'
import { decryptSecret, singleton, sleep } from './util'

export const gatewayUrl = () => (env('FLOP_GATEWAY_URL') || 'https://gateway.devnet.flop.network/v1').replace(/\/+$/, '')

// ---- model catalog ---------------------------------------------------------

interface CatalogEntry {
  id: string
  enabled: boolean
  colA: number
  colB: number
}

/** Fallback catalog. The two numeric columns are carried as given until their labels are confirmed. */
export const STATIC_CATALOG: CatalogEntry[] = [
  { id: 'qwen3-30b-a3b-fp8', enabled: true, colA: 1, colB: 7 },
  { id: 'qwen3-4b', enabled: true, colA: 67, colB: 9 },
  { id: 'qwen2.5-7b-instruct', enabled: true, colA: 79, colB: 16 },
  { id: 'qwen2.5-coder-7b-instruct', enabled: false, colA: 3, colB: 16 },
  { id: 'qwen3-8b', enabled: true, colA: 341, colB: 17 },
  { id: 'qwen2.5-14b-instruct', enabled: true, colA: 6, colB: 30 },
  { id: 'qwen3-14b', enabled: true, colA: 91, colB: 30 },
]

export interface ModelInfo {
  id: string
  enabled: boolean
  /** true/false when the live gateway catalog answered, null when it could not be reached. */
  live: boolean | null
  colA: number | null
  colB: number | null
}

const norm = (s: string) => s.toLowerCase().replace(/^.*\//, '')

const cache = singleton('flopModels', () => ({ at: 0, ids: null as string[] | null, error: null as string | null }))

export async function listModels(force = false): Promise<{ models: ModelInfo[]; gateway: string; liveOk: boolean; error: string | null }> {
  if (force || now() - cache.at > 60_000) {
    try {
      const r = await fetch(`${gatewayUrl()}/models`, { signal: AbortSignal.timeout(10_000) })
      if (!r.ok) throw new Error(`Gateway answered ${r.status}`)
      const j = (await r.json()) as { data?: Array<{ id?: string }> } | Array<{ id?: string }>
      const arr = Array.isArray(j) ? j : (j.data ?? [])
      cache.ids = arr.map((m) => m.id).filter((x): x is string => typeof x === 'string')
      cache.error = null
    } catch (e) {
      cache.ids = null
      cache.error = (e as Error).message
    }
    cache.at = now()
  }
  const liveIds = cache.ids
  const models: ModelInfo[] = []
  const seen = new Set<string>()
  for (const c of STATIC_CATALOG) {
    const match = liveIds?.find((id) => norm(id) === c.id)
    models.push({
      id: match ?? c.id,
      enabled: c.enabled,
      live: liveIds ? Boolean(match) : null,
      colA: c.colA,
      colB: c.colB,
    })
    seen.add(norm(match ?? c.id))
  }
  for (const id of liveIds ?? []) {
    if (!seen.has(norm(id))) models.push({ id, enabled: true, live: true, colA: null, colB: null })
  }
  return { models, gateway: gatewayUrl(), liveOk: Boolean(liveIds), error: cache.error }
}

export async function isModelSelectable(id: string): Promise<boolean> {
  const { models } = await listModels()
  const m = models.find((x) => x.id === id)
  return Boolean(m && m.enabled && m.live !== false)
}

// ---- errors ----------------------------------------------------------------

export type FlopErrorKind = 'auth' | 'quota' | 'rate' | 'server' | 'bad_request' | 'network' | 'timeout' | 'aborted'

export class FlopError extends Error {
  constructor(
    public kind: FlopErrorKind,
    message: string,
    public status = 0,
    public retryAfterMs?: number,
  ) {
    super(message)
  }
  /** The owner's key cannot be used until they act. */
  get keyBlocked() {
    return this.kind === 'auth' || this.kind === 'quota'
  }
}

function classify(status: number, body: string): FlopErrorKind {
  const b = body.toLowerCase()
  if (status === 401) return 'auth'
  if (status === 402) return 'quota'
  if (status === 403) return /quota|exhaust|budget|limit|allowance|insufficient/.test(b) ? 'quota' : 'auth'
  if (status === 429) return /quota|exhaust|allowance|insufficient/.test(b) ? 'quota' : 'rate'
  if (status >= 500) return 'server'
  return 'bad_request'
}

// ---- per-key gate (concurrency + spacing) ----------------------------------

class Gate {
  private active = 0
  private waiters: Array<() => void> = []
  constructor(private max: number) {}
  async acquire() {
    if (this.active < this.max) {
      this.active++
      return
    }
    await new Promise<void>((r) => this.waiters.push(r))
    this.active++
  }
  release() {
    this.active--
    this.waiters.shift()?.()
  }
}

const gates = singleton('flopGates', () => new Map<string, Gate>())
const gateFor = (key: string) => {
  const id = createHash('sha256').update(key).digest('hex').slice(0, 16)
  let g = gates.get(id)
  if (!g) {
    g = new Gate(Math.max(1, Number(env('FLOP_KEY_CONCURRENCY')) || 4))
    gates.set(id, g)
  }
  return g
}

// ---- chat ------------------------------------------------------------------

export interface ChatMsg {
  role: 'system' | 'user' | 'assistant'
  content: string
}
export interface ChatResult {
  content: string
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

export async function chat(
  apiKey: string,
  req: { model: string; messages: ChatMsg[]; temperature?: number; maxTokens?: number },
  signal?: AbortSignal,
): Promise<ChatResult> {
  const gate = gateFor(apiKey)
  await gate.acquire()
  try {
    let lastErr: FlopError | null = null
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal?.aborted) throw new FlopError('aborted', 'Run cancelled')
      try {
        const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(120_000)]) : AbortSignal.timeout(120_000)
        const r = await fetch(`${gatewayUrl()}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model: req.model,
            messages: req.messages,
            temperature: req.temperature ?? 0.2,
            max_tokens: req.maxTokens ?? 1024,
            stream: false,
          }),
          signal: sig,
        })
        const text = await r.text()
        if (!r.ok) {
          const retry = Number(r.headers.get('retry-after'))
          throw new FlopError(classify(r.status, text), `Gateway answered ${r.status}${text ? `: ${text.slice(0, 200)}` : ''}`, r.status, retry ? retry * 1000 : undefined)
        }
        const j = JSON.parse(text) as {
          choices?: Array<{ message?: { content?: string | null } }>
          usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
        }
        const content = j.choices?.[0]?.message?.content
        if (typeof content !== 'string') throw new FlopError('server', 'Gateway returned no message content', r.status)
        return {
          content,
          promptTokens: j.usage?.prompt_tokens ?? 0,
          completionTokens: j.usage?.completion_tokens ?? 0,
          totalTokens: j.usage?.total_tokens ?? (j.usage?.prompt_tokens ?? 0) + (j.usage?.completion_tokens ?? 0),
        }
      } catch (e) {
        const err =
          e instanceof FlopError
            ? e
            : (e as Error).name === 'TimeoutError'
              ? new FlopError('timeout', 'Gateway timed out')
              : (e as Error).name === 'AbortError'
                ? new FlopError('aborted', 'Run cancelled')
                : new FlopError('network', `Network error: ${(e as Error).message}`)
        lastErr = err
        if (!['rate', 'server', 'network', 'timeout'].includes(err.kind) || attempt === 2) throw err
        await sleep(err.retryAfterMs ?? 1000 * 2 ** attempt + Math.random() * 400)
      }
    }
    throw lastErr ?? new FlopError('network', 'Unknown gateway failure')
  } finally {
    gate.release()
  }
}

// ---- keys ------------------------------------------------------------------

export interface KeyInfo {
  state: KeyState
  remainingQuota?: number
  expiresAt?: number
  message?: string
}

export async function fetchKeyInfo(apiKey: string): Promise<KeyInfo> {
  try {
    const r = await fetch(`${gatewayUrl()}/keys/me`, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (r.status === 401 || r.status === 403) return { state: 'invalid', message: 'The gateway rejected this key' }
    if (!r.ok) return { state: 'unknown', message: `Gateway answered ${r.status}` }
    const j = (await r.json()) as { remaining_quota?: number | string; expires_at?: number | string }
    const remaining = j.remaining_quota === undefined ? undefined : Number(j.remaining_quota)
    const exp = j.expires_at === undefined ? undefined : Number(j.expires_at)
    let state: KeyState = 'ok'
    if (exp !== undefined && Number.isFinite(exp) && exp < now()) state = 'expired'
    else if (remaining !== undefined && Number.isFinite(remaining) && remaining <= 0) state = 'exhausted'
    return {
      state,
      remainingQuota: remaining !== undefined && Number.isFinite(remaining) ? remaining : undefined,
      expiresAt: exp !== undefined && Number.isFinite(exp) ? exp : undefined,
    }
  } catch (e) {
    return { state: 'unknown', message: (e as Error).message }
  }
}

export interface ResolvedKey {
  key: string
  source: 'owner' | 'shared'
}

/** The owner's own key, or the shared demo key when the owner has none. */
export function resolveKey(owner: string): ResolvedKey | null {
  const u = db().users[owner]
  if (u?.flopKeyEnc) {
    try {
      return { key: decryptSecret(u.flopKeyEnc), source: 'owner' }
    } catch {
      return null
    }
  }
  const shared = env('FLOP_API_KEY')
  return shared ? { key: shared, source: 'shared' } : null
}

export function setKeyStatus(owner: string, info: KeyInfo) {
  const u = db().users[owner]
  if (!u) return
  u.keyStatus = { state: info.state, checkedAt: now(), remainingQuota: info.remainingQuota, expiresAt: info.expiresAt }
  save()
}

/** Re-check an owner's key and record the result. */
export async function refreshOwnerKey(owner: string): Promise<KeyInfo> {
  const k = resolveKey(owner)
  if (!k) {
    const info: KeyInfo = { state: 'missing' }
    setKeyStatus(owner, info)
    return info
  }
  const info = await fetchKeyInfo(k.key)
  setKeyStatus(owner, info)
  return info
}
