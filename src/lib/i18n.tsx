/**
 * English / Vietnamese. The pages are written in English; every visible text node and a few attributes
 * are translated at runtime from the dictionary in vi.ts (exact sentences first, then patterns).
 * Text that has no entry stays English. Switching back restores the original text.
 */
import { useEffect, useState } from 'react'
import { PATTERNS, VI } from './vi'

export type Lang = 'en' | 'vi'
const KEY = 'arena.lang'
const ATTRS = ['placeholder', 'aria-label', 'title', 'alt'] as const

const initial = (): Lang => {
  const saved = localStorage.getItem(KEY)
  if (saved === 'en' || saved === 'vi') return saved
  return navigator.language?.toLowerCase().startsWith('vi') ? 'vi' : 'en'
}

let lang: Lang = 'en'
const listeners = new Set<() => void>()
const norm = (s: string) => s.replace(/\s+/g, ' ').trim()

/** The Vietnamese text for one English string, or null. Leading and trailing spaces are kept by the caller. */
export function translate(en: string): string | null {
  const core = norm(en)
  if (!core) return null
  const hit = VI[core]
  if (hit) return hit
  for (const [re, out] of PATTERNS) {
    const m = re.exec(core)
    if (m) return out.replace(/\$(\d)/g, (_, i) => m[Number(i)] ?? '')
  }
  return null
}

function keepSpace(original: string, text: string) {
  const lead = /^\s*/.exec(original)?.[0] ?? ''
  const tail = /\s*$/.exec(original)?.[0] ?? ''
  return lead + text + tail
}

/** English text and what is shown now, per text node / attribute. */
const textState = new WeakMap<Node, { en: string; shown: string }>()
const attrState = new WeakMap<Element, Record<string, { en: string; shown: string }>>()

function skip(n: Node) {
  const p = n.parentElement
  return !p || /^(SCRIPT|STYLE|TEXTAREA|INPUT|CODE|PRE)$/.test(p.tagName) || p.closest('[data-no-i18n]') !== null
}

function applyText(n: Text) {
  if (skip(n)) return
  const st = textState.get(n)
  if (st && n.data === st.shown) {
    const want = lang === 'vi' ? (translate(st.en) ?? null) : null
    const next = want ? keepSpace(st.en, want) : st.en
    if (next !== n.data) {
      n.data = next
      st.shown = next
    }
    return
  }
  const en = n.data
  if (!/[A-Za-z]/.test(en)) return
  const vi = lang === 'vi' ? translate(en) : null
  const shown = vi ? keepSpace(en, vi) : en
  textState.set(n, { en, shown })
  if (shown !== en) n.data = shown
}

function applyAttrs(el: Element) {
  let rec = attrState.get(el)
  for (const a of ATTRS) {
    const v = el.getAttribute(a)
    if (v === null) continue
    const cur = rec?.[a]
    if (cur && v === cur.shown) {
      const vi = lang === 'vi' ? translate(cur.en) : null
      const next = vi ?? cur.en
      if (next !== v) {
        el.setAttribute(a, next)
        cur.shown = next
      }
      continue
    }
    const vi = lang === 'vi' ? translate(v) : null
    rec ??= {}
    rec[a] = { en: v, shown: vi ?? v }
    if (vi) el.setAttribute(a, vi)
  }
  if (rec) attrState.set(el, rec)
}

function walk(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) return applyText(root as Text)
  if (root.nodeType !== Node.ELEMENT_NODE) return
  const el = root as Element
  applyAttrs(el)
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) applyText(n as Text)
    else applyAttrs(n as Element)
  }
}

let started = false
export function startI18n() {
  if (started) return
  started = true
  lang = initial()
  document.documentElement.lang = lang
  const obs = new MutationObserver((records) => {
    obs.disconnect()
    for (const r of records) {
      if (r.type === 'characterData') applyText(r.target as Text)
      else if (r.type === 'attributes') applyAttrs(r.target as Element)
      else r.addedNodes.forEach((n) => walk(n))
    }
    obs.observe(document.body, config)
  })
  const config: MutationObserverInit = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: [...ATTRS] }
  walk(document.body)
  obs.observe(document.body, config)
}

export function setLang(next: Lang) {
  lang = next
  localStorage.setItem(KEY, next)
  document.documentElement.lang = next
  walk(document.body)
  listeners.forEach((l) => l())
}

export const getLang = () => lang

export function useLang(): Lang {
  const [, force] = useState(0)
  useEffect(() => {
    const l = () => force((n) => n + 1)
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  }, [])
  return lang
}

/** Plain JS text (toasts, errors) that never passes through the DOM walker. */
export const t = (en: string) => (lang === 'vi' ? (translate(en) ?? en) : en)

export function LangSwitch() {
  const current = useLang()
  const btn = (l: Lang, label: string) => (
    <button
      type="button"
      data-no-i18n
      aria-pressed={current === l}
      onClick={() => setLang(l)}
      className={`rounded-md px-2 py-1 text-xs font-semibold ${current === l ? 'bg-surface-strong text-ink' : 'text-muted hover:text-ink'}`}
    >
      {label}
    </button>
  )
  return (
    <div className="flex items-center rounded-lg border border-line p-0.5" role="group" aria-label="Language">
      {btn('en', 'EN')}
      {btn('vi', 'VI')}
    </div>
  )
}
