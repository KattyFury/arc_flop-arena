/**
 * Exact arithmetic for the MATH aspect: BigInt rationals, a seeded RNG and
 * answer parsing. Nothing here uses floating point, so checks are exact.
 */
import { createHash } from '../../node'

export function bgcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a
  b = b < 0n ? -b : b
  while (b) [a, b] = [b, a % b]
  return a
}

export function blcm(a: bigint, b: bigint): bigint {
  if (a === 0n || b === 0n) return 0n
  const g = bgcd(a, b)
  return (a / g) * b < 0n ? -((a / g) * b) : (a / g) * b
}

export function modpow(base: bigint, exp: bigint, mod: bigint): bigint {
  if (mod === 1n) return 0n
  if (exp < 0n) throw new Error('negative exponent')
  let result = 1n
  let b = ((base % mod) + mod) % mod
  let e = exp
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod
    b = (b * b) % mod
    e >>= 1n
  }
  return result
}

export function factorial(n: bigint): bigint {
  if (n < 0n || n > 2000n) throw new Error('factorial out of range')
  let r = 1n
  for (let i = 2n; i <= n; i++) r *= i
  return r
}

export function binom(n: bigint, k: bigint): bigint {
  if (k < 0n || n < 0n || k > n) return 0n
  if (n > 5000n) throw new Error('binomial out of range')
  let kk = k > n - k ? n - k : k
  let r = 1n
  for (let i = 1n; i <= kk; i++) r = (r * (n - kk + i)) / i
  return r
}

export function isPrime(n: bigint): boolean {
  if (n < 2n) return false
  if (n < 4n) return true
  if (n % 2n === 0n) return false
  if (n > 10n ** 12n) throw new Error('number too large for primality check')
  for (let i = 3n; i * i <= n; i += 2n) if (n % i === 0n) return false
  return true
}

export function factorize(n: bigint): Array<[bigint, number]> {
  if (n < 2n) return []
  if (n > 10n ** 14n) throw new Error('number too large to factor')
  const out: Array<[bigint, number]> = []
  let m = n
  for (let p = 2n; p * p <= m; p += p === 2n ? 1n : 2n) {
    let c = 0
    while (m % p === 0n) {
      m /= p
      c++
    }
    if (c) out.push([p, c])
  }
  if (m > 1n) out.push([m, 1])
  return out
}

export function totient(n: bigint): bigint {
  let r = n
  for (const [p] of factorize(n)) r = (r / p) * (p - 1n)
  return r
}

export class Rat {
  readonly n: bigint
  readonly d: bigint
  constructor(n: bigint, d: bigint = 1n) {
    if (d === 0n) throw new Error('division by zero')
    if (d < 0n) {
      n = -n
      d = -d
    }
    const g = bgcd(n, d) || 1n
    this.n = n / g
    this.d = d / g
  }
  static int(n: bigint | number) {
    return new Rat(BigInt(n), 1n)
  }
  add(o: Rat) {
    return new Rat(this.n * o.d + o.n * this.d, this.d * o.d)
  }
  sub(o: Rat) {
    return new Rat(this.n * o.d - o.n * this.d, this.d * o.d)
  }
  mul(o: Rat) {
    return new Rat(this.n * o.n, this.d * o.d)
  }
  div(o: Rat) {
    if (o.n === 0n) throw new Error('division by zero')
    return new Rat(this.n * o.d, this.d * o.n)
  }
  neg() {
    return new Rat(-this.n, this.d)
  }
  isInt() {
    return this.d === 1n
  }
  eq(o: Rat) {
    return this.n === o.n && this.d === o.d
  }
  pow(e: bigint): Rat {
    if (e < 0n) return Rat.int(1).div(this.pow(-e))
    if (e > 4000n) throw new Error('exponent too large')
    let r = Rat.int(1)
    for (let i = 0n; i < e; i++) r = r.mul(this)
    return r
  }
  /** Canonical text form: "n" for integers, "n/d" otherwise (reduced, d > 0). */
  toString() {
    return this.d === 1n ? this.n.toString() : `${this.n}/${this.d}`
  }
}

/**
 * Parse a submitted answer. Accepts an integer or a fraction "p/q" with
 * optional surrounding whitespace/sign. Decimals and expressions are rejected
 * on purpose so every answer has exactly one canonical form.
 */
export function parseAnswer(raw: string): Rat | null {
  const s = raw.trim().replace(/\s+/g, '')
  const m = /^([+-]?\d{1,200})(?:\/([+-]?\d{1,200}))?$/.exec(s)
  if (!m) return null
  try {
    const n = BigInt(m[1])
    const d = m[2] === undefined ? 1n : BigInt(m[2])
    if (d === 0n) return null
    return new Rat(n, d)
  } catch {
    return null
  }
}

export function canonicalAnswer(raw: string): string | null {
  return parseAnswer(raw)?.toString() ?? null
}

/** Deterministic RNG seeded from a string (sha256 -> mulberry32). */
export class Rng {
  private s: number
  constructor(seed: string) {
    this.s = createHash('sha256').update(seed).digest().readUInt32LE(0)
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) | 0
    let t = this.s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  /** Inclusive integer in [lo, hi]. */
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.next() * (hi - lo + 1))
  }
  pick<T>(items: readonly T[]): T {
    return items[this.int(0, items.length - 1)]
  }
}
