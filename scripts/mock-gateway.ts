/**
 * Local stand-in for a FLOP miner, for offline testing of the agent loop.
 * It is NOT a model: it pattern-matches a few problem templates and answers
 * through the same tool-call protocol, so the queue, tools, verification and
 * certificate flow can be exercised without spending FLOP.
 *
 * Run:  node --experimental-strip-types scripts/mock-gateway.ts (or bun run scripts/mock-gateway.ts)            (listens on :9999)
 * Point the app at it:  FLOP_MOCK_URL=http://127.0.0.1:9999/v1  (also simulates the chain and faucet)
 * GET /fail-next makes the next completion fail (add ?unpaid=1 to simulate a refunded one); GET /count tells how many were requested.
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
  if ((m = /a_0 = (-?\d+), a_1 = (-?\d+), and a_k = (-?\d+)\*a_\(k-1\) \+ (-?\d+)\*a_\(k-2\) for k >= 2\. Find a_(\d+)/.exec(statement))) {
    let [x, y] = [BigInt(m[1]), BigInt(m[2])]
    for (let i = 1; i < Number(m[5]); i++) [x, y] = [y, BigInt(m[3]) * y + BigInt(m[4]) * x]
    return calc(String(y), String(y))
  }
  if ((m = /roots of x\^2 ([+-]) (\d+)x ([+-]) (\d+) = 0\. Compute r\^2 \+ s\^2/.exec(statement))) {
    const sum = (m[1] === '-' ? 1 : -1) * Number(m[2])
    const prod = (m[3] === '-' ? -1 : 1) * Number(m[4])
    return calc(`(${sum})^2-2*(${prod})`, String(sum * sum - 2 * prod))
  }
  if ((m = /sum of the decimal digits of 2\^(\d+)/.exec(statement))) {
    const digits = (2n ** BigInt(m[1])).toString().split('').reduce((s, c) => s + Number(c), 0)
    return calc(String(digits), String(digits))
  }
  if ((m = /How many integers k with 1 <= k <= (\d+) satisfy gcd\(k, (\d+)\) = 1/.exec(statement))) {
    const g = (x: number, y: number): number => (y ? g(y, x % y) : x)
    let c = 0
    for (let k = 1; k <= Number(m[1]); k++) if (g(k, Number(m[2])) === 1) c++
    return calc(String(c), String(c))
  }
  return null
}

function selftestReply(messages: Msg[]): string {
  const last = messages[messages.length - 1].content
  if (last.includes('123 * 457')) return JSON.stringify({ thought: 'compute', action: 'calc', input: { expression: '123*457' } })
  return JSON.stringify({ thought: 'submit', action: 'submit_answer', input: { answer: last.includes('answer is 7') ? '7' : '42' } })
}

let failNext: false | 'paid' | 'unpaid' = false
let completions = 0

function reply(messages: Msg[]): string {
  if (messages[0]?.content.startsWith('You complete tasks only by calling tools')) return selftestReply(messages)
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
    if (url.pathname.endsWith('/count')) return send(res, { completions })
    if (url.pathname.endsWith('/fail-next')) {
      failNext = url.searchParams.get('unpaid') ? 'unpaid' : 'paid'
      return send(res, { ok: true })
    }
    if (url.pathname.endsWith('/chat/completions') && req.method === 'POST') {
      completions++
      if (failNext) {
        const kind = failNext
        failNext = false
        return send(res, { error: { message: `miner broke (${kind})` } }, 500)
      }
      const body = JSON.parse(await readBody(req)) as { messages: Msg[] }
      const content = reply(body.messages)
      const tokens = Math.ceil(content.length / 4) + 120
      return send(res, { id: 'mock', choices: [{ index: 0, message: { role: 'assistant', content } }], usage: { prompt_tokens: 120, completion_tokens: tokens - 120, total_tokens: tokens } })
    }
    return send(res, { error: 'not found' }, 404)
  })()
}).listen(PORT)
console.log(`Mock FLOP miner on http://127.0.0.1:${PORT}/v1`)
