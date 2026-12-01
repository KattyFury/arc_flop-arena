import { chmodSync, createCipheriv, createDecipheriv, createHash, existsSync, join, mkdirSync, randomBytes, readFileSync, writeFileSync } from './node'
import type { IncomingMessage, ServerResponse } from 'node:http'

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = 'error',
  ) {
    super(message)
  }
}

export const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex')
export const randomHex = (bytes = 16) => randomBytes(bytes).toString('hex')

const SECRET_FILE = join(process.cwd(), '.data', 'secret.key')

function secretKey(): Buffer {
  const fromEnv = process.env.APP_SECRET
  if (fromEnv && fromEnv.length >= 16) return createHash('sha256').update(fromEnv).digest()
  const dir = join(process.cwd(), '.data')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  if (!existsSync(SECRET_FILE)) {
    writeFileSync(SECRET_FILE, randomBytes(32).toString('hex'), { mode: 0o600 })
    chmodSync(SECRET_FILE, 0o600)
  }
  return createHash('sha256').update(readFileSync(SECRET_FILE, 'utf8')).digest()
}

/** AES-256-GCM. Output: iv.tag.ciphertext (hex). Used for owners' FLOP keys at rest. */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', secretKey(), iv)
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return [iv.toString('hex'), c.getAuthTag().toString('hex'), enc.toString('hex')].join('.')
}

export function decryptSecret(blob: string): string {
  const [iv, tag, enc] = blob.split('.')
  const d = createDecipheriv('aes-256-gcm', secretKey(), Buffer.from(iv, 'hex'))
  d.setAuthTag(Buffer.from(tag, 'hex'))
  return Buffer.concat([d.update(Buffer.from(enc, 'hex')), d.final()]).toString('utf8')
}

export async function readJson<T = unknown>(req: IncomingMessage, limit = 64 * 1024): Promise<T> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > limit) throw new HttpError(413, 'Request body too large', 'too_large')
    chunks.push(chunk as Buffer)
  }
  if (!chunks.length) return {} as T
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T
  } catch {
    throw new HttpError(400, 'Invalid JSON body', 'bad_json')
  }
}

export function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(text)
}

export const isAddress = (s: unknown): s is string => typeof s === 'string' && /^0x[0-9a-fA-F]{40}$/.test(s)
export const lc = (s: string) => s.toLowerCase()
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Process-wide singleton that survives Vite SSR module reloads. */
export function singleton<T>(name: string, init: () => T): T {
  const g = globalThis as unknown as Record<string, unknown>
  const key = `__arena_${name}`
  if (!g[key]) g[key] = init()
  return g[key] as T
}
