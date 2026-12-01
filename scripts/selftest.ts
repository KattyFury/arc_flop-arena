/**
 * Offline self-test for the math engine, calculator and evidence tree.
 * Run: bun run scripts/selftest.ts
 */
import { buildTree, proofFor, verifyProof } from '../src/lib/merkle'
import { TEMPLATES, generateMathProblem } from '../server/aspects/math/generators'
import { mathAspect } from '../server/aspects/math'
import { Rng, canonicalAnswer, parseAnswer } from '../server/aspects/math/rational'
import { evaluate } from '../server/skills/calc'

let failures = 0
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) {
    failures++
    console.error(`FAIL ${name} ${detail}`)
  }
}

// 1. every template, many seeds: parses, canonical, deterministic
for (const diff of ['easy', 'medium', 'hard'] as const) {
  TEMPLATES[diff].forEach((tpl, ti) => {
    for (let s = 0; s < 300; s++) {
      const a = tpl(new Rng(`t:${diff}:${ti}:${s}`))
      const b = tpl(new Rng(`t:${diff}:${ti}:${s}`))
      check(`${diff}/${ti} deterministic`, a.answer === b.answer && a.statement === b.statement)
      check(`${diff}/${ti} canonical`, canonicalAnswer(a.answer) === a.answer, a.answer)
      check(`${diff}/${ti} statement`, a.statement.length > 20 && !a.statement.includes('undefined') && !a.statement.includes('NaN'), a.statement)
      const v = mathAspect.verify(a.answer, a.answer)
      check(`${diff}/${ti} verifies own answer`, v.ok)
    }
  })
}

// 2. verification edge cases
check('wrong answer rejected', !mathAspect.verify('12', '13').ok)
check('equivalent fraction accepted', mathAspect.verify('3/4', '6/8').ok)
check('integer as fraction accepted', mathAspect.verify('5', '10/2').ok)
check('decimal rejected as malformed', mathAspect.verify('1/2', '0.5').reason === 'malformed')
check('words rejected', mathAspect.verify('4', 'four').reason === 'malformed')
check('zero denominator rejected', parseAnswer('3/0') === null)
check('negative fraction canonical', canonicalAnswer('3/-6') === '-1/2')

// 3. calculator
const calc = (s: string) => evaluate(s).toString()
check('calc binom/pow', calc('binom(10,3) * 2^5 + mod(7^20, 13)') === String(120 * 32 + Number(7n ** 20n % 13n)))
check('calc fraction', calc('1/6 + 3/10') === '7/15')
check('calc modpow', calc('pow(7, 222, 1000)') === String(7n ** 222n % 1000n))
check('calc gcd', calc('gcd(84, 36) + lcm(4, 6)') === '24')
check('calc unary minus', calc('-3^2') === '-9' || calc('-3^2') === '9')
for (const bad of ['1.5 + 2', '2 ^ 99999', '1 / 0', 'foo(3)', '(1 + 2', '1 + * 2']) {
  let threw = false
  try {
    evaluate(bad)
  } catch {
    threw = true
  }
  check(`calc rejects "${bad}"`, threw)
}

// 4. evidence tree
for (const n of [1, 2, 3, 5, 8, 13]) {
  const leaves = Array.from({ length: n }, (_, i) => ({ problemId: `b-20261201-e${i + 1}`, answer: String(i * 7 - 3) }))
  const { root, layers } = buildTree(leaves)
  leaves.forEach((l, i) => check(`merkle n=${n} leaf ${i}`, verifyProof(l, proofFor(layers, i), root)))
  check(`merkle n=${n} tamper`, !verifyProof({ ...leaves[0], answer: '999999' }, proofFor(layers, 0), root))
}

// 5. generator coverage + timing
const t0 = Date.now()
const seen = new Set<string>()
for (let i = 0; i < 400; i++) seen.add(generateMathProblem(['easy', 'medium', 'hard'][i % 3] as 'easy', `cov:${i}`).title)
check('title variety', seen.size >= 12, String(seen.size))
check('generation is fast', Date.now() - t0 < 5000, `${Date.now() - t0}ms`)

console.log(failures ? `\n${failures} check(s) failed` : `All self-tests passed (${seen.size} problem types, ${Date.now() - t0}ms)`)
process.exit(failures ? 1 : 0)
