import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export const cx = (...inputs: ClassValue[]) => twMerge(clsx(inputs))

export const shortAddr = (a: string | null | undefined) => (a ? `${a.slice(0, 6)}...${a.slice(-4)}` : 'No wallet yet')

export function fmtCountdown(ms: number): string {
  if (ms <= 0) return '00:00:00'
  const s = Math.floor(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return [h, m, s % 60].map((n) => String(n).padStart(2, '0')).join(':')
}

export function fmtAgo(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - ts) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

export const fmtDateTime = (ts: number) =>
  new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

export const fmtNum = (n: number) => new Intl.NumberFormat('en-US').format(n)

export const TIER_NAMES = ['None', 'Bronze', 'Silver', 'Gold'] as const

/** Filled chip per tier: black text on the metal colour. */
export const tierColor = (tier: number) => (tier >= 3 ? 'bg-gold text-ink' : tier === 2 ? 'bg-silver text-ink' : tier === 1 ? 'bg-bronze text-ink' : 'bg-bg text-muted')
export const tierBorder = (tier: number) => (tier >= 3 ? 'border-gold/50' : tier === 2 ? 'border-silver/50' : tier === 1 ? 'border-bronze/50' : 'border-line')

export const difficultyLabel = { easy: 'Easy', medium: 'Medium', hard: 'Hard' } as const
