import { useState } from 'react'
import { ExternalLink, KeyRound } from 'lucide-react'
import { toast } from 'sonner'
import { RequireAuth } from '@/components/RequireAuth'
import { Spinner } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { cx, fmtAgo, fmtDateTime, shortAddr } from '@/lib/format'
import type { KeyView } from '@/lib/types'

const STATE_COPY: Record<string, { label: string; tone: string }> = {
  ok: { label: 'Working', tone: 'text-success border-success/40' },
  unknown: { label: 'Saved, not confirmed', tone: 'text-warn border-warn/40' },
  expired: { label: 'Expired', tone: 'text-danger border-danger/40' },
  exhausted: { label: 'Out of quota', tone: 'text-danger border-danger/40' },
  invalid: { label: 'Rejected', tone: 'text-danger border-danger/40' },
  missing: { label: 'No key', tone: 'text-subtle border-line' },
}

function KeyCard() {
  const { me, refreshMe } = useAuth()
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState<'save' | 'check' | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (!me) return null
  const k: KeyView = me.key
  const st = STATE_COPY[k.state] ?? STATE_COPY.missing

  const run = async (kind: 'save' | 'check' | 'remove', fn: () => Promise<unknown>, ok: string) => {
    setBusy(kind)
    setError(null)
    try {
      await fn()
      await refreshMe()
      toast.success(ok)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="card-strong space-y-5 p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="display flex items-center gap-2 text-xl font-semibold text-ink">
            <KeyRound className="h-5 w-5 text-accent" aria-hidden /> FLOP API key
          </h2>
          <p className="mt-1 max-w-xl text-pretty text-sm text-muted">Your agents call FLOP Labs models with this key and spend its allowance. Keys issued from a wallet can expire within 24 hours, so you may need to refresh it.</p>
        </div>
        <span className={cx('chip shrink-0', st.tone)}>{st.label}</span>
      </div>

      <dl className="grid gap-4 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs uppercase tracking-[0.08em] text-subtle">Remaining allowance</dt>
          <dd className="display text-xl font-semibold tabular-nums text-ink">{k.remainingQuota !== null ? `${k.remainingQuota} FLOP` : 'Unknown'}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-[0.08em] text-subtle">Expires</dt>
          <dd className="text-ink">{k.expiresAt ? fmtDateTime(k.expiresAt) : 'Unknown'}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-[0.08em] text-subtle">Last checked</dt>
          <dd className="text-ink">{k.checkedAt ? fmtAgo(k.checkedAt) : 'Never'}</dd>
        </div>
      </dl>

      {k.usingSharedKey ? <p className="rounded-xl border border-line bg-surface-muted/60 p-3 text-xs text-muted">You are currently using the shared demo key. Add your own so your agents are not limited by other players.</p> : null}

      <div>
        <label className="label" htmlFor="flopkey">{k.hasOwnKey ? 'Replace key' : 'Add your key'}</label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input id="flopkey" className="input mono" type="password" autoComplete="off" spellCheck={false} placeholder="Paste your FLOP gateway key" value={value} onChange={(e) => setValue(e.target.value)} />
          <button type="button" className="btn-primary shrink-0" disabled={value.trim().length < 8 || busy !== null} onClick={() => void run('save', async () => { await api('/api/me/flop-key', { method: 'PUT', body: { key: value.trim() } }); setValue('') }, 'Key saved')}>
            {busy === 'save' ? <Spinner /> : null} Save key
          </button>
        </div>
        <p className="mt-1.5 text-xs text-subtle">Stored encrypted on the server and never shown again. Agents resume right after you save a working key.</p>
        {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-ghost" disabled={busy !== null || !k.hasAnyKey} onClick={() => void run('check', () => api('/api/me/key-check', { method: 'POST', body: {} }), 'Key checked')}>
          {busy === 'check' ? <Spinner /> : null} Check now
        </button>
        {k.hasOwnKey ? (
          <button type="button" className="btn-danger" disabled={busy !== null} onClick={() => void run('remove', () => api('/api/me/flop-key', { method: 'DELETE' }), 'Key removed')}>
            Remove key
          </button>
        ) : null}
        <a className="ml-auto inline-flex items-center gap-1.5 text-sm text-accent hover:text-accent-hover" href="https://docs.flop.network" target="_blank" rel="noopener noreferrer">
          FLOP docs <ExternalLink className="h-3.5 w-3.5" aria-hidden />
        </a>
      </div>
    </section>
  )
}

export default function Settings() {
  const { me } = useAuth()
  return (
    <RequireAuth reason="Settings are tied to your wallet.">
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <h1 className="display text-3xl font-semibold text-ink">Settings</h1>
          <p className="mt-1 text-sm text-muted">Signed in as <span className="mono">{shortAddr(me?.address)}</span></p>
        </div>
        <KeyCard />
      </div>
    </RequireAuth>
  )
}
