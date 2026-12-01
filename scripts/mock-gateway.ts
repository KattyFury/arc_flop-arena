/**
 * Local stand-in for the FLOP gateway, for offline testing of the agent loop.
 * It is NOT a model: it pattern-matches a few problem templates and answers
 * through the same tool-call protocol, so the queue, tools, verification and
 * certificate flow can be exercised without spending FLOP.
 *
 * Run:  node --experimental-strip-types scripts/mock-gateway.ts (or bun run scripts/mock-gateway.ts)            (listens on :9999)
 * Point the app at it:  FLOP_GATEWAY_URL=http://127.0.0.1:9999/v1 FLOP_API_KEY=mock-key
 * A key named "expired-key" is answered with 401 to test the paused-key path.
 */
const PORT = Number(process.env.MOCK_PORT) || 9999

type Msg = { role: string; content: string }

function plan(statement: string): { tool: string; input: Record<string, unknown>; answer: string } | null {
  let m: RegExpExecArray | null
  const calc = (expression: string, answer: string) => ({ tool: 'calc', input: { expression }, answer })
  if ((m = /Let a = (\d+) and b = (\d+)\. Compute gcd/.exec(statement))) {
    const [a, b] = [BigInt(m[1]), BigInt(m[2])]
    const g = (x: bigint, y: bigint): bigint => (y ? g(y, x % y) : x)
    return calc(`gcd(${a},${b})+lcm(${a},${b})`, String(g(a, b) + (a / g(a, b)) * b))
  }
  if ((m = /Solve for x: (-?\d+)x ([+-]) (\d+) = (-?\d+)x ([+-]) (\d+)\./.exec(statement))) {
    const a = Number(m[1])
    const b = (m[2] === '-' ? -1 : 1) * Number(m[3])
    const c = Number(m[4])
    const d = (m[5] === '-' ? -1 : 1) * Number(m[6])
    return calc(`(${d}-(${b}))/(${a}-(${c}))`, String((d - b) / (a - c)))
  }
  if ((m = /first term (-?\d+) and common difference (\d+).*first (\d+) terms/.exec(statement))) {
    const [a, d, n] = [Number(m[1]), Number(m[2]), Number(m[3])]
    return calc(`${n}*(2*(${a})+(${n}-1)*${d})/2`, String((n * (2 * a + (n - 1) * d)) / 2))
  }
  if ((m = /remainder when (\d+)\^(\d+) is divided by (\d+)/.exec(statement))) {
    const [a, e, mod] = [BigInt(m[1]), BigInt(m[2]), BigInt(m[3])]
    let r = 1n
    for (let i = 0n; i < e; i++) r = (r * a) % mod
    return calc(`pow(${a},${e},${mod})`, String(r))
  }
  if ((m = /How many positive divisors does (\d+) have/.exec(statement))) {
    let n = Number(m[1])
    let count = 1
    for (let p = 2; p * p <= n; p++) {
      let e = 0
      while (n % p === 0) {
        n /= p
        e++
      }
      count *= e + 1
    }
    if (n > 1) count *= 2
    return { tool: 'number_theory', input: { op: 'divisor_count', n: m[1] }, answer: String(count) }
  }
  if ((m = /Compute C\((\d+), (\d+)\) mod (\d+)/.exec(statement))) {
    const [n, k, p] = [BigInt(m[1]), BigInt(m[2]), BigInt(m[3])]
    let c = 1n
    for (let i = 1n; i <= k; i++) c = (c * (n - k + i)) / i
    return calc(`mod(binom(${n},${k}),${p})`, String(c % p))
  }
  if ((m = /holds (\d+) red and (\d+) blue/.exec(statement))) {
    const [r, b] = [BigInt(m[1]), BigInt(m[2])]
    const num = r * (r - 1n)
    const den = (r + b) * (r + b - 1n)
    const g = (x: bigint, y: bigint): bigint => (y ? g(y, x % y) : x)
    const d = g(num, den)
    return calc(`${r}*(${r}-1)/((${r}+${b})*(${r}+${b}-1))`, den / d === 1n ? String(num / d) : `${num / d}/${den / d}`)
  }
  if ((m = /Compute (\d+)\^(\d+) mod (\d+)\./.exec(statement))) {
    const [a, e, mod] = [BigInt(m[1]), BigInt(m[2]), BigInt(m[3])]
    let r = 1n
    let b = a % mod
    let x = e
    while (x > 0n) {
      if (x & 1n) r = (r * b) % mod
      b = (b * b) % mod
      x >>= 1n
    }
    return calc(`pow(${a},${e},${mod})`, String(r))
  }
  return null
}

function reply(messages: Msg[]): string {
  const problem = messages.find((m) => m.role === 'user')?.content ?? ''
  const assistantTurns = messages.filter((m) => m.role === 'assistant').length
  const p = plan(problem)
  if (!p) return JSON.stringify({ thought: 'I could not find a method for this one.', action: 'submit_answer', input: { answer: '0' } })
  if (assistantTurns === 0) return JSON.stringify({ thought: `Compute it exactly with ${p.tool}.`, action: p.tool, input: p.input })
  return JSON.stringify({ thought: 'The tool result matches my plan, so I am submitting it.', action: 'submit_answer', input: { answer: p.answer } })
}

import { createServer } from 'node:http'

const send = (res: import('node:http').ServerResponse, body: unknown, status = 200) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

const readBody = async (req: import('node:http').IncomingMessage) => {
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const key = (req.headers.authorization ?? '').replace('Bearer ', '')
    if (url.pathname.endsWith('/models')) {
      return send(res, { object: 'list', data: ['qwen3-4b', 'qwen3-8b', 'qwen3-14b', 'qwen3-30b-a3b-fp8', 'qwen2.5-7b-instruct', 'qwen2.5-14b-instruct'].map((id) => ({ id, object: 'model' })) })
    }
    if (key === 'expired-key') return send(res, { error: { message: 'API key expired' } }, 401)
    if (url.pathname.endsWith('/keys/me')) return send(res, { remaining_quota: 100, expires_at: Date.now() + 3600_000 })
    if (url.pathname.endsWith('/chat/completions') && key === 'quota-key') return send(res, { error: { message: 'allowance exhausted' } }, 402)
    if (url.pathname.endsWith('/chat/completions') && req.method === 'POST') {
      const body = JSON.parse(await readBody(req)) as { messages: Msg[] }
      const content = reply(body.messages)
      const tokens = Math.ceil(content.length / 4) + 120
      return send(res, { id: 'mock', choices: [{ index: 0, message: { role: 'assistant', content } }], usage: { prompt_tokens: 120, completion_tokens: tokens - 120, total_tokens: tokens } })
    }
    return send(res, { error: 'not found' }, 404)
  })()
}).listen(PORT)
console.log(`Mock FLOP gateway on http://127.0.0.1:${PORT}/v1`)
