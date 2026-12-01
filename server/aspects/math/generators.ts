/**
 * Seeded MATH problem templates. Each template is pure: the same RNG seed
 * always yields the same statement and the same exact answer.
 * Bump GENERATOR_VERSION whenever a template changes.
 */
import type { Difficulty, GeneratedProblem } from '../types'
import { Rat, Rng, binom, bgcd, blcm, factorial, modpow } from './rational'

export const GENERATOR_VERSION = 'math-v1'

type Template = (r: Rng) => GeneratedProblem

const INT = 'Give the answer as an integer.'
const FRAC = 'Give the answer as a fully reduced fraction p/q (or an integer if it is whole).'

const gcdPlusLcm: Template = (r) => {
  const g = r.int(2, 12)
  let a = r.int(2, 14)
  let b = r.int(2, 14)
  while (bgcd(BigInt(a), BigInt(b)) !== 1n || a === b) b = r.int(2, 14)
  a *= g
  b *= g
  const A = BigInt(a)
  const B = BigInt(b)
  return {
    title: 'GCD plus LCM',
    statement: `Let a = ${a} and b = ${b}. Compute gcd(a, b) + lcm(a, b). ${INT}`,
    answer: (bgcd(A, B) + blcm(A, B)).toString(),
    answerFormat: 'integer',
  }
}

const linearEquation: Template = (r) => {
  const x = r.int(-12, 12)
  let a = r.int(2, 9)
  const c = r.int(-6, 1)
  if (a === c) a += 1
  const b = r.int(-20, 20)
  const d = (a - c) * x + b
  const sign = (n: number) => (n < 0 ? `- ${-n}` : `+ ${n}`)
  return {
    title: 'Linear equation',
    statement: `Solve for x: ${a}x ${sign(b)} = ${c}x ${sign(d)}. ${INT}`,
    answer: x.toString(),
    answerFormat: 'integer',
  }
}

const arithmeticSeries: Template = (r) => {
  const a1 = r.int(-9, 25)
  const d = r.int(2, 9)
  const n = r.int(12, 60)
  const sum = (n * (2 * a1 + (n - 1) * d)) / 2
  return {
    title: 'Arithmetic series',
    statement: `An arithmetic sequence has first term ${a1} and common difference ${d}. What is the sum of its first ${n} terms? ${INT}`,
    answer: String(sum),
    answerFormat: 'integer',
  }
}

const smallModPow: Template = (r) => {
  const a = r.int(2, 9)
  const e = r.int(20, 90)
  const m = r.pick([7, 11, 13, 17, 19, 23, 29, 31])
  return {
    title: 'Remainder of a power',
    statement: `What is the remainder when ${a}^${e} is divided by ${m}? ${INT}`,
    answer: modpow(BigInt(a), BigInt(e), BigInt(m)).toString(),
    answerFormat: 'integer',
  }
}

const divisorCount: Template = (r) => {
  const primes = [2, 3, 5, 7, 11]
  const k = r.int(2, 3)
  const chosen = [...primes].sort(() => r.next() - 0.5).slice(0, k).sort((x, y) => x - y)
  const exps = chosen.map(() => r.int(1, 4))
  const n = chosen.reduce((acc, p, i) => acc * p ** exps[i], 1)
  const count = exps.reduce((acc, e) => acc * (e + 1), 1)
  return {
    title: 'Number of divisors',
    statement: `How many positive divisors does ${n} have? ${INT}`,
    answer: String(count),
    answerFormat: 'integer',
  }
}

const binomMod: Template = (r) => {
  const n = r.int(30, 70)
  const k = r.int(8, Math.min(30, n - 5))
  const p = r.pick([97, 101, 103, 107, 109, 113])
  return {
    title: 'Binomial modulo a prime',
    statement: `Compute C(${n}, ${k}) mod ${p}, where C(n, k) is the binomial coefficient. ${INT}`,
    answer: (binom(BigInt(n), BigInt(k)) % BigInt(p)).toString(),
    answerFormat: 'integer',
  }
}

const sumSquaresRoots: Template = (r) => {
  const r1 = r.int(-9, 12)
  const r2 = r.int(-9, 12)
  const s = r1 + r2
  const p = r1 * r2
  const ans = s * s - 2 * p
  const term = (n: number, v: string) => (n === 0 ? '' : n < 0 ? ` - ${-n}${v}` : ` + ${n}${v}`)
  return {
    title: 'Sum of squares of roots',
    statement: `Let r and s be the two roots of x^2${term(-s, 'x')}${term(p, '')} = 0. Compute r^2 + s^2. ${INT}`,
    answer: String(ans),
    answerFormat: 'integer',
  }
}

const drawTwo: Template = (r) => {
  const red = r.int(3, 11)
  const blue = r.int(3, 11)
  const total = red + blue
  const prob = new Rat(BigInt(red * (red - 1)), BigInt(total * (total - 1)))
  return {
    title: 'Two draws without replacement',
    statement: `A bag holds ${red} red and ${blue} blue marbles. Two marbles are drawn at random without replacement. What is the probability that both are red? ${FRAC}`,
    answer: prob.toString(),
    answerFormat: 'fraction',
  }
}

const recurrence: Template = (r) => {
  const p = r.int(1, 4)
  const q = r.int(-3, 3)
  const a0 = r.int(0, 5)
  const a1 = r.int(1, 6)
  const n = r.int(9, 16)
  let x = BigInt(a0)
  let y = BigInt(a1)
  for (let i = 1; i < n; i++) [x, y] = [y, BigInt(p) * y + BigInt(q) * x]
  return {
    title: 'Linear recurrence',
    statement: `A sequence satisfies a_0 = ${a0}, a_1 = ${a1}, and a_k = ${p}*a_(k-1) ${q < 0 ? '-' : '+'} ${Math.abs(q)}*a_(k-2) for k >= 2. Find a_${n}. ${INT}`,
    answer: y.toString(),
    answerFormat: 'integer',
  }
}

const productDerivative: Template = (r) => {
  const a = r.int(1, 6)
  const b = r.int(-6, 6)
  const c = r.int(1, 5)
  const d = r.int(-7, 7)
  const k = r.int(-3, 4)
  // f(x) = (a x + b)(c x^2 + d); f'(x) = a(c x^2 + d) + (a x + b)(2 c x)
  const val = a * (c * k * k + d) + (a * k + b) * (2 * c * k)
  const sg = (n: number) => (n < 0 ? `- ${-n}` : `+ ${n}`)
  return {
    title: 'Derivative at a point',
    statement: `Let f(x) = (${a}x ${sg(b)})(${c}x^2 ${sg(d)}). Find f'(${k}). ${INT}`,
    answer: String(val),
    answerFormat: 'integer',
  }
}

const coprimeCount: Template = (r) => {
  const m = r.pick([30, 42, 60, 66, 70, 78, 84, 90, 105, 110, 130, 210])
  const n = r.int(300, 2400)
  let count = 0
  for (let i = 1; i <= n; i++) if (bgcd(BigInt(i), BigInt(m)) === 1n) count++
  return {
    title: 'Coprime count',
    statement: `How many integers k with 1 <= k <= ${n} satisfy gcd(k, ${m}) = 1? ${INT}`,
    answer: String(count),
    answerFormat: 'integer',
  }
}

const crt: Template = (r) => {
  const sets = [
    [5, 7, 9],
    [4, 7, 11],
    [5, 8, 9],
    [7, 9, 11],
    [3, 8, 13],
    [5, 11, 12],
  ]
  const [m1, m2, m3] = r.pick(sets)
  const x0 = r.int(20, m1 * m2 * m3 - 1)
  const a1 = x0 % m1
  const a2 = x0 % m2
  const a3 = x0 % m3
  let x = 1
  while (!(x % m1 === a1 && x % m2 === a2 && x % m3 === a3)) x++
  return {
    title: 'Chinese remainder',
    statement: `Find the smallest positive integer x such that x ≡ ${a1} (mod ${m1}), x ≡ ${a2} (mod ${m2}) and x ≡ ${a3} (mod ${m3}). ${INT}`,
    answer: String(x),
    answerFormat: 'integer',
  }
}

const bigModPow: Template = (r) => {
  const a = r.int(3, 99)
  const e = r.int(10 ** 6, 10 ** 9)
  const m = r.int(10 ** 4, 10 ** 6)
  return {
    title: 'Large modular power',
    statement: `Compute ${a}^${e} mod ${m}. ${INT}`,
    answer: modpow(BigInt(a), BigInt(e), BigInt(m)).toString(),
    answerFormat: 'integer',
  }
}

const expectedMax: Template = (r) => {
  const n = r.int(4, 12)
  // E[max of two fair n-sided dice] = sum k(2k-1) / n^2
  let num = 0n
  for (let k = 1n; k <= BigInt(n); k++) num += k * (2n * k - 1n)
  const e = new Rat(num, BigInt(n * n))
  return {
    title: 'Expected maximum of two dice',
    statement: `Two fair ${n}-sided dice, numbered 1 to ${n}, are rolled. What is the expected value of the larger of the two results? ${FRAC}`,
    answer: e.toString(),
    answerFormat: 'fraction',
  }
}

const latticePaths: Template = (r) => {
  const n = r.int(6, 12)
  const m = r.int(6, 12)
  const a = r.int(2, n - 2)
  const b = r.int(2, m - 2)
  const total = binom(BigInt(n + m), BigInt(n))
  const through = binom(BigInt(a + b), BigInt(a)) * binom(BigInt(n - a + (m - b)), BigInt(n - a))
  return {
    title: 'Lattice paths avoiding a point',
    statement: `A walker moves from (0, 0) to (${n}, ${m}) taking only unit steps right or up. How many such paths avoid the point (${a}, ${b})? ${INT}`,
    answer: (total - through).toString(),
    answerFormat: 'integer',
  }
}

const digitSumPower: Template = (r) => {
  const e = r.int(60, 220)
  const digits = (2n ** BigInt(e)).toString()
  const sum = [...digits].reduce((acc, c) => acc + Number(c), 0)
  return {
    title: 'Digit sum of a power of two',
    statement: `What is the sum of the decimal digits of 2^${e}? ${INT}`,
    answer: String(sum),
    answerFormat: 'integer',
  }
}

const trailingZeros: Template = (r) => {
  const n = r.int(60, 400)
  const base = r.pick([10, 12, 15, 20, 24])
  // largest k such that base^k divides n!
  const f = factorial(BigInt(n))
  let k = 0
  let rem = f
  const b = BigInt(base)
  while (rem % b === 0n) {
    rem /= b
    k++
  }
  return {
    title: 'Highest power dividing a factorial',
    statement: `What is the largest integer k such that ${base}^k divides ${n}!? ${INT}`,
    answer: String(k),
    answerFormat: 'integer',
  }
}

export const TEMPLATES: Record<Difficulty, Template[]> = {
  easy: [gcdPlusLcm, linearEquation, arithmeticSeries, smallModPow, divisorCount],
  medium: [binomMod, sumSquaresRoots, drawTwo, recurrence, productDerivative],
  hard: [coprimeCount, crt, bigModPow, expectedMax, latticePaths, digitSumPower, trailingZeros],
}

/** Generate the problem for a seed. The seed is secret until the round closes. */
export function generateMathProblem(difficulty: Difficulty, seed: string): GeneratedProblem {
  const rng = new Rng(`${GENERATOR_VERSION}:${difficulty}:${seed}`)
  const list = TEMPLATES[difficulty]
  return list[rng.int(0, list.length - 1)](rng)
}
