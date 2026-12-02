import type { IncomingMessage } from 'node:http'
import { verifyMessage } from 'viem'
import { env } from './env'
import { db, now, save } from './store'
import { HttpError, isAddress, lc, randomHex, sha256Hex } from './util'

const CHALLENGE_TTL = 5 * 60_000
const SESSION_TTL = 7 * 24 * 3600_000

export function createChallenge(address: string) {
  if (!isAddress(address)) throw new HttpError(400, 'Invalid address', 'bad_address')
  const nonce = randomHex(16)
  const exp = now() + CHALLENGE_TTL
  const message = [
    'Sign in to Flop Arena',
    '',
    `Address: ${address}`,
    `Nonce: ${nonce}`,
    `Expires: ${new Date(exp).toISOString()}`,
    '',
    'This signature proves you own this wallet. It does not move funds.',
  ].join('\n')
  db().challenges[nonce] = { address: lc(address), exp }
  // prune
  for (const [k, v] of Object.entries(db().challenges)) if (v.exp < now()) delete db().challenges[k]
  save()
  return { message, nonce, expiresAt: exp }
}

export async function verifyChallenge(address: string, message: string, signature: string) {
  if (!isAddress(address)) throw new HttpError(400, 'Invalid address', 'bad_address')
  const nonce = /Nonce: ([0-9a-f]{32})/.exec(message)?.[1]
  const ch = nonce ? db().challenges[nonce] : undefined
  if (!nonce || !ch || ch.exp < now() || ch.address !== lc(address)) {
    throw new HttpError(401, 'Challenge expired. Try signing in again.', 'challenge_expired')
  }
  if (!message.includes(`Address: ${address}`)) throw new HttpError(401, 'Message does not match address', 'bad_message')
  const ok = await verifyMessage({ address: address as `0x${string}`, message, signature: signature as `0x${string}` }).catch(() => false)
  if (!ok) throw new HttpError(401, 'Signature did not match this wallet', 'bad_signature')
  delete db().challenges[nonce]

  const d = db()
  const addr = lc(address)
  const firstUser = Object.keys(d.users).length === 0
  if (!d.users[addr]) {
    d.users[addr] = { address: addr, createdAt: now() }
  }
  // First account on a fresh deployment becomes the admin (can be changed with ADMIN_ADDRESSES).
  if (firstUser && d.settings.admins.length === 0 && !env('ADMIN_ADDRESSES')) d.settings.admins.push(addr)
  const token = randomHex(32)
  d.sessions[token] = { address: addr, exp: now() + SESSION_TTL }
  for (const [k, v] of Object.entries(d.sessions)) if (v.exp < now()) delete d.sessions[k]
  save()
  return { token, address: addr, isAdmin: isAdmin(addr) }
}

export const API_KEY_PREFIX = 'fa_'
export const MAX_API_KEYS = 10

function addressForApiKey(key: string): string | null {
  const hash = sha256Hex(key)
  for (const u of Object.values(db().users)) {
    const k = u.apiKeys?.find((x) => x.hash === hash)
    if (k) {
      if (!k.lastUsedAt || now() - k.lastUsedAt > 60_000) {
        k.lastUsedAt = now()
        save()
      }
      return u.address
    }
  }
  return null
}

export const isApiKeyRequest = (req: IncomingMessage) => Boolean(req.headers.authorization?.startsWith(`Bearer ${API_KEY_PREFIX}`))

export function createApiKey(owner: string, name: string) {
  const u = db().users[owner]
  u.apiKeys ??= []
  if (u.apiKeys.length >= MAX_API_KEYS) throw new HttpError(400, `At most ${MAX_API_KEYS} keys. Delete one first.`, 'too_many_keys')
  const key = API_KEY_PREFIX + randomHex(24)
  const rec = { id: 'k_' + randomHex(6), name, prefix: key.slice(0, 7), hash: sha256Hex(key), createdAt: now() }
  u.apiKeys.push(rec)
  save()
  return { key, id: rec.id }
}

export function sessionAddress(req: IncomingMessage): string | null {
  const h = req.headers.authorization
  if (!h?.startsWith('Bearer ')) return null
  const bearer = h.slice(7)
  if (bearer.startsWith(API_KEY_PREFIX)) return addressForApiKey(bearer)
  const s = db().sessions[bearer]
  if (!s || s.exp < now()) return null
  return s.address
}

export function requireUser(req: IncomingMessage): string {
  const a = sessionAddress(req)
  if (!a) throw new HttpError(401, 'Sign in with your wallet to continue', 'unauthorized')
  return a
}

export function isAdmin(address: string): boolean {
  const fromEnv = (env('ADMIN_ADDRESSES') || '')
    .split(',')
    .map((s) => lc(s.trim()))
    .filter(Boolean)
  return fromEnv.includes(lc(address)) || db().settings.admins.includes(lc(address))
}

export function requireAdmin(req: IncomingMessage): string {
  const a = requireUser(req)
  if (!isAdmin(a)) throw new HttpError(403, 'Admin only', 'forbidden')
  return a
}
