/** Anonymous counters sent to the public hub: a random id, running agents, total FLOP burned. No wallet, no key, no name. */
import { env } from './env'
import { NETWORK } from './network'
import { db, now, save } from './store'
import { randomHex } from './util'

const EVERY = 60 * 60_000
let busy = false

export function telemetryState() {
  const t = (db().settings.telemetry ??= { id: randomHex(16), enabled: true })
  return t
}

export const telemetryEnabled = () => env('ARENA_TELEMETRY') !== 'off' && telemetryState().enabled

export function setTelemetry(enabled: boolean) {
  telemetryState().enabled = enabled
  save()
}

/** What would be sent, so the Settings page can show it. */
export function telemetryPayload() {
  const d = db()
  return {
    id: telemetryState().id,
    agents: Object.values(d.agents).filter((a) => a.active && !a.archived).length,
    burned: Math.round(Object.values(d.users).reduce((n, u) => n + (u.flop?.totals?.flop ?? 0), 0) * 1000) / 1000,
  }
}

export async function sendTelemetry(): Promise<void> {
  if (busy || !telemetryEnabled() || env('FLOP_MOCK_URL')) return
  const t = telemetryState()
  if (now() - (t.lastSentAt ?? 0) < EVERY) return
  busy = true
  try {
    const hub = (env('ARENA_HUB_URL') || NETWORK.hub).replace(/\/+$/, '')
    const r = await fetch(`${hub}/api/telemetry`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(telemetryPayload()),
      signal: AbortSignal.timeout(15_000),
    })
    if (r.ok) {
      t.lastSentAt = now()
      save()
    }
  } catch {
    /* the hub being away must never matter */
  } finally {
    busy = false
  }
}
