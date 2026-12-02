// Lists visible English text in src/ that has no Vietnamese entry in src/lib/vi.ts.
//   node scripts/i18n-check.mjs          (prints the missing strings; exit 1 when any is missing)
import fs from 'node:fs'
import path from 'node:path'
import { parse } from '@babel/parser'

const viSrc = fs.readFileSync('src/lib/vi.ts', 'utf8')
const norm = (s) => s.replace(/\s+/g, ' ').trim()
const known = new Set()
for (const m of viSrc.matchAll(/^\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|([A-Za-z_]\w*)):\s*['"`]/gm)) known.add((m[1] ?? m[2] ?? m[3]).replace(/\\'/g, "'"))
const patterns = [...viSrc.matchAll(/^\s*\[\/(.+)\/,\s*'/gm)].map((m) => new RegExp(m[1]))

const ATTRS = new Set(['placeholder', 'aria-label', 'title', 'alt', 'label', 'body', 'text', 'message', 'reason', 'description', 'desc', 'hint'])
const PROPS = new Set(['label', 'title', 'body', 'message', 'reason', 'desc', 'description', 'text', 'hint'])
const missing = new Map()
const visible = (s) => {
  const v = norm(s)
  if (!/[A-Za-z]{2}/.test(v)) return null
  if (!/\s/.test(v) && /^[\w./:@#?&=%$-]+$/.test(v) && !/^[A-Z][a-z]+$/.test(v)) return null
  if (/^(https?:|\/|#)/.test(v)) return null
  if (/^(curl|docker|ssh|irm|Authorization:|FLOP Arena$|… …|bg-|chip )/.test(v)) return null // commands, brand, number templates
  // Tailwind class names
  if (v.split(' ').every((w) => /^[a-z0-9!:/[\].%_-]+$/.test(w) || w === '…') && /[-:[]/.test(v)) return null
  return v
}
const note = (s, file, line) => {
  const v = visible(s)
  if (!v || known.has(v) || patterns.some((re) => re.test(v.replace(/…/g, '1')))) return
  if (!missing.has(v)) missing.set(v, `${file}:${line}`)
}

function walkDir(dir, out = []) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f)
    if (fs.statSync(p).isDirectory()) walkDir(p, out)
    else if (/\.tsx$/.test(p) && !/(console-capture|tracing|vi\.ts|Admin)/.test(p)) out.push(p)
  }
  return out
}

for (const file of walkDir('src')) {
  const ast = parse(fs.readFileSync(file, 'utf8'), { sourceType: 'module', plugins: ['jsx', 'typescript'] })
  const visit = (n, parents) => {
    if (!n || typeof n.type !== 'string') return
    const p = parents[parents.length - 1]
    const inJsx = parents.some((x) => x.type === 'JSXElement' || x.type === 'JSXFragment')
    const inCode = parents.some((x) => x.type === 'JSXElement' && /^(code|pre)$/.test(x.openingElement.name.name ?? ''))
    const line = n.loc?.start.line
    if (n.type === 'JSXText' && !inCode) note(n.value, file, line)
    else if (n.type === 'JSXAttribute' && n.value?.type === 'StringLiteral' && ATTRS.has(n.name.name)) note(n.value.value, file, line)
    else if (n.type === 'StringLiteral' || (n.type === 'TemplateLiteral' && n.expressions.length === 0)) {
      const text = n.type === 'StringLiteral' ? n.value : n.quasis[0].value.cooked
      const isImport = p?.type === 'ImportDeclaration' || p?.type === 'ExportNamedDeclaration' || p?.type === 'TSLiteralType'
      const cmp = p?.type === 'BinaryExpression' && /^[=!]=/.test(p.operator)
      const key = p?.type === 'ObjectProperty' && p.key === n
      const asProp = p?.type === 'ObjectProperty' && !key && PROPS.has(p.key.name ?? p.key.value)
      const toast = p?.type === 'CallExpression' && p.callee.type === 'MemberExpression' && p.callee.object.name === 'toast'
      const underJsxExpr = inJsx && (p?.type === 'JSXExpressionContainer' || p?.type === 'ConditionalExpression' || p?.type === 'LogicalExpression')
      if (!isImport && !cmp && (asProp || toast || underJsxExpr)) note(text, file, line)
    } else if (n.type === 'TemplateLiteral' && n.expressions.length) {
      const toast = p?.type === 'CallExpression' && p.callee.type === 'MemberExpression' && p.callee.object.name === 'toast'
      if (toast || (inJsx && (p?.type === 'JSXExpressionContainer' || p?.type === 'ConditionalExpression'))) note(n.quasis.map((q) => q.value.cooked).join('…'), file, line)
    }
    for (const k of Object.keys(n)) {
      if (k === 'loc' || k === 'extra') continue
      const c = n[k]
      if (Array.isArray(c)) c.forEach((x) => visit(x, [...parents, n]))
      else if (c && typeof c.type === 'string') visit(c, [...parents, n])
    }
  }
  visit(ast.program, [])
}

for (const [s, where] of missing) console.log(`${where}\t${s}`)
console.log(`\n${missing.size} missing`)
process.exit(missing.size ? 1 : 0)
