/**
 * Safe exact expression evaluator (no eval). Supports + - * / % ^, parentheses,
 * integers and fractions, and a small set of named functions.
 */
import { Rat, binom, bgcd, blcm, factorial, isPrime, modpow, totient } from '../aspects/math/rational'

type Tok = { t: 'num'; v: bigint } | { t: 'id'; v: string } | { t: 'op'; v: string }

function tokenize(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (/\s/.test(c)) {
      i++
    } else if (/\d/.test(c)) {
      let j = i
      while (j < src.length && /\d/.test(src[j])) j++
      if (src[j] === '.') throw new Error('Decimals are not supported. Use fractions such as 3/4.')
      out.push({ t: 'num', v: BigInt(src.slice(i, j)) })
      i = j
    } else if (/[a-z_]/i.test(c)) {
      let j = i
      while (j < src.length && /[a-z0-9_]/i.test(src[j])) j++
      out.push({ t: 'id', v: src.slice(i, j).toLowerCase() })
      i = j
    } else if ('+-*/%^(),'.includes(c)) {
      out.push({ t: 'op', v: c })
      i++
    } else if (c === '×' || c === '·') {
      out.push({ t: 'op', v: '*' })
      i++
    } else {
      throw new Error(`Unexpected character "${c}"`)
    }
  }
  return out
}

const int = (r: Rat, what: string): bigint => {
  if (!r.isInt()) throw new Error(`${what} must be an integer`)
  return r.n
}

const FUNCS: Record<string, (a: Rat[]) => Rat> = {
  gcd: (a) => Rat.int(bgcd(int(a[0], 'gcd arg'), int(a[1], 'gcd arg'))),
  lcm: (a) => Rat.int(blcm(int(a[0], 'lcm arg'), int(a[1], 'lcm arg'))),
  mod: (a) => {
    const m = int(a[1], 'modulus')
    if (m === 0n) throw new Error('modulus is zero')
    return Rat.int(((int(a[0], 'mod arg') % m) + m) % m)
  },
  pow: (a) => {
    if (a.length === 3) return Rat.int(modpow(int(a[0], 'base'), int(a[1], 'exponent'), int(a[2], 'modulus')))
    return a[0].pow(int(a[1], 'exponent'))
  },
  fact: (a) => Rat.int(factorial(int(a[0], 'fact arg'))),
  binom: (a) => Rat.int(binom(int(a[0], 'n'), int(a[1], 'k'))),
  abs: (a) => (a[0].n < 0n ? a[0].neg() : a[0]),
  floor: (a) => {
    const q = a[0].n / a[0].d
    return Rat.int(a[0].n < 0n && a[0].n % a[0].d !== 0n ? q - 1n : q)
  },
  isprime: (a) => Rat.int(isPrime(int(a[0], 'n')) ? 1 : 0),
  totient: (a) => Rat.int(totient(int(a[0], 'n'))),
}

export function evaluate(src: string): Rat {
  if (src.length > 400) throw new Error('Expression too long')
  const toks = tokenize(src)
  let pos = 0
  let ops = 0
  const peek = () => toks[pos]
  const eat = (v?: string) => {
    const t = toks[pos]
    if (!t || (v !== undefined && !(t.t === 'op' && t.v === v))) throw new Error(v ? `Expected "${v}"` : 'Unexpected end')
    pos++
    return t
  }
  const tick = () => {
    if (++ops > 2000) throw new Error('Expression too complex')
  }

  function expr(): Rat {
    let v = term()
    for (let t = peek(); t?.t === 'op' && (t.v === '+' || t.v === '-'); t = peek()) {
      pos++
      tick()
      const r = term()
      v = t.v === '+' ? v.add(r) : v.sub(r)
    }
    return v
  }
  function term(): Rat {
    let v = unary()
    for (let t = peek(); t?.t === 'op' && (t.v === '*' || t.v === '/' || t.v === '%'); t = peek()) {
      pos++
      tick()
      const r = unary()
      if (t.v === '*') v = v.mul(r)
      else if (t.v === '/') v = v.div(r)
      else v = FUNCS.mod([v, r])
    }
    return v
  }
  function unary(): Rat {
    const t = peek()
    if (t?.t === 'op' && (t.v === '-' || t.v === '+')) {
      pos++
      const v = unary()
      return t.v === '-' ? v.neg() : v
    }
    return power()
  }
  function power(): Rat {
    const base = atom()
    const t = peek()
    if (t?.t === 'op' && t.v === '^') {
      pos++
      tick()
      const e = unary()
      return powRat(base, int(e, 'exponent'))
    }
    return base
  }
  function atom(): Rat {
    const t = peek()
    if (!t) throw new Error('Unexpected end of expression')
    if (t.t === 'num') {
      pos++
      return Rat.int(t.v)
    }
    if (t.t === 'id') {
      pos++
      const fn = FUNCS[t.v]
      if (!fn) throw new Error(`Unknown function "${t.v}". Available: ${Object.keys(FUNCS).join(', ')}`)
      eat('(')
      const args: Rat[] = []
      if (!(peek()?.t === 'op' && (peek() as { v: string }).v === ')')) {
        args.push(expr())
        while (peek()?.t === 'op' && (peek() as { v: string }).v === ',') {
          pos++
          args.push(expr())
        }
      }
      eat(')')
      const need = t.v === 'pow' ? [2, 3] : ['gcd', 'lcm', 'mod', 'binom'].includes(t.v) ? [2] : [1]
      if (!need.includes(args.length)) throw new Error(`${t.v} takes ${need.join(' or ')} argument(s)`)
      return fn(args)
    }
    if (t.v === '(') {
      pos++
      const v = expr()
      eat(')')
      return v
    }
    throw new Error(`Unexpected "${t.v}"`)
  }

  const v = expr()
  if (pos < toks.length) throw new Error('Unexpected trailing input')
  return v
}

function powRat(base: Rat, e: bigint): Rat {
  if (e < 0n) return Rat.int(1).div(powRat(base, -e))
  if (e > 20000n) throw new Error('Exponent too large. Use pow(base, exp, modulus) for modular powers.')
  const n = base.n ** e
  const d = base.d ** e
  if (n.toString().length > 20000) throw new Error('Result too large')
  return new Rat(n, d)
}
