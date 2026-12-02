/**
 * Production server (VPS / Docker): serves the built app from dist/, the API, and runs the
 * scheduler. Never expose the Vite dev server publicly: it can serve files from the project,
 * including the data folder with encrypted wallets and the secret that opens them.
 *
 *   bun run build && bun run start
 */
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { handle } from './api'
import { handleHub } from './hub'
import { bindOwnerBot } from './notify'
import { startHubScheduler, startScheduler } from './scheduler'
import { flush } from './store'

const PORT = Number(process.env.PORT) || 8787
const HOST = process.env.HOST || '127.0.0.1'
const DIST = resolve(process.cwd(), 'dist')
/**
 * Set only behind a proxy you run: "1" trusts X-Forwarded-For (Caddy overwrites it),
 * "cloudflare" trusts CF-Connecting-IP (Cloudflare Tunnel). Otherwise visitors could fake them.
 */
const TRUST_PROXY = process.env.TRUST_PROXY

/** Writes and sign-ins allowed per client per minute. */
/** ARENA_MODE=landing: the public page and services only (no wallets, no agents). */
const LANDING = process.env.ARENA_MODE === 'landing'
const WRITE_LIMIT = Number(process.env.ARENA_WRITE_LIMIT) || 40

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.sh': 'text/plain; charset=utf-8',
  '.ps1': 'text/plain; charset=utf-8',
  '.yml': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
}

// Simple per-client limit so one visitor cannot flood sign-in or write routes.
const hits = new Map<string, { at: number; n: number }>()
function limited(req: IncomingMessage): boolean {
  const header = TRUST_PROXY === 'cloudflare' ? req.headers['cf-connecting-ip'] : TRUST_PROXY === '1' ? req.headers['x-forwarded-for'] : undefined
  const ip = String(header ?? req.socket.remoteAddress ?? '').split(',').pop()!.trim()
  if (req.url?.startsWith('/api/telegram/')) return false // Telegram's shared IPs; the path is secret
  const write = req.method !== 'GET' || req.url?.startsWith('/api/auth/')
  const key = `${write ? 'w' : 'r'}:${ip}`
  const t = Date.now()
  if (hits.size > 5000) hits.clear()
  const h = hits.get(key)
  if (!h || t - h.at > 60_000) {
    hits.set(key, { at: t, n: 1 })
    return false
  }
  return ++h.n > (write ? WRITE_LIMIT : 600)
}

function serveStatic(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    return res.end()
  }
  let path: string
  try {
    path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname)
  } catch {
    res.statusCode = 400
    return res.end()
  }
  let file = resolve(DIST, `.${path}`)
  const inside = file === DIST || file.startsWith(DIST + sep)
  // Unknown paths belong to the client-side router.
  if (!inside || !existsSync(file) || !statSync(file).isFile()) file = join(DIST, 'index.html')
  res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream')
  res.setHeader('cache-control', file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache')
  if (req.method === 'HEAD') return res.end()
  createReadStream(file).pipe(res)
}

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('dist/index.html is missing. Run "bun run build" first.')
  process.exit(1)
}

createServer((req, res) => {
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('x-frame-options', 'DENY')
  res.setHeader('referrer-policy', 'strict-origin-when-cross-origin')
  if (!req.url?.startsWith('/api/')) return serveStatic(req, res)
  if (limited(req)) {
    res.statusCode = 429
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({ error: 'Too many requests. Wait a minute.', code: 'rate_limited' }))
  }
  void (LANDING ? handleHub : handle)(req, res)
}).listen(PORT, HOST, () => {
  console.log(`Flop Arena on http://${HOST}:${PORT}`)
  if (LANDING) startHubScheduler()
  else {
    startScheduler()
    void bindOwnerBot()
  }
})

// A dropped chain socket must not take every agent down.
process.on('unhandledRejection', (e) => console.error('[server] unhandled rejection:', (e as Error)?.message ?? e))
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    flush()
    process.exit(0)
  })
}
