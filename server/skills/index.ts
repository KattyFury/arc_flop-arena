/**
 * Skill registry. A skill is either a set of tools the model can call, or a
 * prompt-only playbook that is appended to the system prompt.
 */
import { Rat, bgcd, blcm, factorize, isPrime, modpow, parseAnswer, totient } from '../aspects/math/rational'
import { evaluate } from './calc'

export interface ToolCtx {
  scratch: string[]
}

export interface ToolDef {
  name: string
  description: string
  /** Example input shown to the model. */
  example: string
  run(input: Record<string, unknown>, ctx: ToolCtx): string
}

export interface SkillDef {
  id: string
  label: string
  description: string
  aspect: string
  kind: 'tools' | 'playbook'
  tools: ToolDef[]
  prompt?: string
}

const big = (v: unknown, name: string): bigint => {
  const s = String(v ?? '').trim()
  if (!/^[+-]?\d{1,60}$/.test(s)) throw new Error(`"${name}" must be an integer`)
  return BigInt(s)
}

const calc: ToolDef = {
  name: 'calc',
  description: 'Exact calculator. Supports + - * / % ^, parentheses, fractions, and gcd, lcm, mod, pow(a,b[,m]), fact, binom, abs, floor, isprime, totient.',
  example: '{"expression": "binom(10,3) * 2^5 + mod(7^20, 13)"}',
  run: (input) => evaluate(String(input.expression ?? '')).toString(),
}

const numberTheory: ToolDef = {
  name: 'number_theory',
  description: 'Number theory helper. ops: gcd(a,b), lcm(a,b), modpow(base,exp,mod), is_prime(n), factor(n), totient(n), divisor_count(n).',
  example: '{"op": "modpow", "base": 7, "exp": 222, "mod": 1000}',
  run: (i) => {
    const op = String(i.op ?? '')
    switch (op) {
      case 'gcd':
        return bgcd(big(i.a, 'a'), big(i.b, 'b')).toString()
      case 'lcm':
        return blcm(big(i.a, 'a'), big(i.b, 'b')).toString()
      case 'modpow':
        return modpow(big(i.base, 'base'), big(i.exp, 'exp'), big(i.mod, 'mod')).toString()
      case 'is_prime':
        return String(isPrime(big(i.n, 'n')))
      case 'factor':
        return factorize(big(i.n, 'n'))
          .map(([p, e]) => (e > 1 ? `${p}^${e}` : `${p}`))
          .join(' * ') || '1'
      case 'totient':
        return totient(big(i.n, 'n')).toString()
      case 'divisor_count':
        return factorize(big(i.n, 'n')).reduce((acc, [, e]) => acc * (e + 1), 1).toString()
      default:
        throw new Error('Unknown op. Use gcd, lcm, modpow, is_prime, factor, totient or divisor_count.')
    }
  },
}

const fraction: ToolDef = {
  name: 'fraction',
  description: 'Exact fraction arithmetic. ops: add, sub, mul, div, reduce. a and b are integers or fractions like "3/4".',
  example: '{"op": "add", "a": "1/6", "b": "3/10"}',
  run: (i) => {
    const a = parseAnswer(String(i.a ?? ''))
    if (!a) throw new Error('"a" must be an integer or a fraction like 3/4')
    if (String(i.op) === 'reduce') return a.toString()
    const b = parseAnswer(String(i.b ?? ''))
    if (!b) throw new Error('"b" must be an integer or a fraction like 3/4')
    const ops: Record<string, (x: Rat, y: Rat) => Rat> = {
      add: (x, y) => x.add(y),
      sub: (x, y) => x.sub(y),
      mul: (x, y) => x.mul(y),
      div: (x, y) => x.div(y),
    }
    const f = ops[String(i.op)]
    if (!f) throw new Error('Unknown op. Use add, sub, mul, div or reduce.')
    return f(a, b).toString()
  },
}

const scratch: ToolDef = {
  name: 'scratch',
  description: 'Private notes for this run. ops: write (adds a line), read (returns all lines), clear.',
  example: '{"op": "write", "text": "x = 3 from the first equation"}',
  run: (i, ctx) => {
    const op = String(i.op ?? '')
    if (op === 'write') {
      ctx.scratch.push(String(i.text ?? '').slice(0, 500))
      if (ctx.scratch.length > 50) ctx.scratch.shift()
      return `saved (${ctx.scratch.length} notes)`
    }
    if (op === 'read') return ctx.scratch.length ? ctx.scratch.map((t, n) => `${n + 1}. ${t}`).join('\n') : '(empty)'
    if (op === 'clear') {
      ctx.scratch.length = 0
      return 'cleared'
    }
    throw new Error('Unknown op. Use write, read or clear.')
  },
}

const selfCheck: ToolDef = {
  name: 'self_check',
  description: 'Checks that a candidate answer is in a valid format (integer or reduced fraction) and returns its canonical form. It does not tell you whether the answer is right.',
  example: '{"answer": "6/8"}',
  run: (i) => {
    const raw = String(i.answer ?? '')
    const p = parseAnswer(raw)
    if (!p) return 'INVALID FORMAT. Answers must be an integer like 42 or a fraction like 3/4. No decimals, words or units.'
    return `Format OK. Canonical form: ${p.toString()}. Re-derive the result with a different method before submitting.`
  },
}

export const SKILLS: SkillDef[] = [
  { id: 'calculator', label: 'Exact calculator', description: 'Big-integer and fraction arithmetic with gcd, binomials, factorials and modular powers.', aspect: 'math', kind: 'tools', tools: [calc] },
  { id: 'number_theory', label: 'Number theory', description: 'gcd, lcm, modular powers, primality, factoring, totient and divisor counts.', aspect: 'math', kind: 'tools', tools: [numberTheory] },
  { id: 'fractions', label: 'Fractions', description: 'Exact fraction add, subtract, multiply, divide and reduce.', aspect: 'math', kind: 'tools', tools: [fraction] },
  { id: 'scratchpad', label: 'Scratchpad', description: 'Notes that persist across the steps of one run.', aspect: 'math', kind: 'tools', tools: [scratch] },
  { id: 'self_check', label: 'Answer format check', description: 'Validates and canonicalizes an answer before submission.', aspect: 'math', kind: 'tools', tools: [selfCheck] },
  {
    id: 'playbook_algebra',
    label: 'Playbook: algebra',
    description: 'Prompt-only guidance for equations, polynomials and calculus.',
    aspect: 'math',
    kind: 'playbook',
    tools: [],
    prompt: 'Algebra playbook: write the exact equation, isolate the unknown step by step, substitute the result back to confirm. For polynomials, use Vieta (sum and product of roots) before solving. For derivatives, apply the product rule term by term and evaluate with the calculator.',
  },
  {
    id: 'playbook_counting',
    label: 'Playbook: counting and probability',
    description: 'Prompt-only guidance for combinatorics and probability.',
    aspect: 'math',
    kind: 'playbook',
    tools: [],
    prompt: 'Counting playbook: decide whether order matters, then use binom or products. For probability, compute favorable over total with exact fractions and reduce. For paths avoiding a point, subtract paths through the point from all paths. Use the calculator for every large product.',
  },
  {
    id: 'playbook_modular',
    label: 'Playbook: modular arithmetic',
    description: 'Prompt-only guidance for remainders and congruences.',
    aspect: 'math',
    kind: 'playbook',
    tools: [],
    prompt: 'Modular playbook: never expand huge powers. Use pow(base, exp, mod) or number_theory modpow. For systems of congruences, combine two at a time and check the final answer against every congruence with mod().',
  },
]

export const SKILL_MAP = new Map(SKILLS.map((s) => [s.id, s]))

export function toolsFor(skillIds: string[]): ToolDef[] {
  const seen = new Set<string>()
  const out: ToolDef[] = []
  for (const id of skillIds) {
    for (const t of SKILL_MAP.get(id)?.tools ?? []) {
      if (!seen.has(t.name)) {
        seen.add(t.name)
        out.push(t)
      }
    }
  }
  return out
}

export const publicSkills = () => SKILLS.map(({ id, label, description, aspect, kind, tools }) => ({ id, label, description, aspect, kind, tools: tools.map((t) => t.name) }))
