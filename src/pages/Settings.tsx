import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, ExternalLink, RefreshCw, Upload, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { RequireAuth } from '@/components/RequireAuth'
import { CopyText, Skeleton, Spinner } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { cx, fmtAgo, fmtDateTime, shortAddr } from '@/lib/format'
import { useConfig } from '@/lib/hooks'
import type { WalletView } from '@/lib/types'

const STATE_COPY: Record<WalletView['state'], { label: string; tone: string }> = {
  ok: { label: 'Ready', tone: 'text-success' },
  low: { label: 'Needs FLOP', tone: 'text-danger' },
  capped: { label: 'Daily cap reached', tone: 'text-warn' },
  paused: { label: 'Paused', tone: 'text-warn' },
  missing: { label: 'No wallet', tone: 'text-muted' },
}

const fmtFlop = (n: number | null | undefined) => (n === null || n === undefined ? 'Unknown' : `${Number(n.toFixed(3))} FLOP`)

function useWallet() {
  const { me } = useAuth()
  return useQuery({ queryKey: ['wallet', me?.address], queryFn: () => api<WalletView>('/api/me/wallet'), enabled: Boolean(me), refetchInterval: 10_000 })
}

/** Runs one wallet action, then refreshes everything that shows wallet state. */
function useAction() {
  const qc = useQueryClient()
  const { refreshMe } = useAuth()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = async (name: string, job: () => Promise<string | undefined>) => {
    setBusy(name)
    setError(null)
    try {
      const message = await job()
      await qc.invalidateQueries({ queryKey: ['wallet'] })
      await refreshMe()
      if (message) toast.success(message)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  return { busy, error, run }
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-subtle">{label}</dt>
      <dd className="display text-xl font-semibold tabular-nums text-ink">{value}</dd>
    </div>
  )
}

function BalanceCard({ w }: { w: WalletView }) {
  const { data: cfg } = useConfig()
  const { busy, error, run } = useAction()
  const st = STATE_COPY[w.state]
  return (
    <section className="card-strong space-y-5 p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="display flex items-center gap-2 text-xl font-semibold text-ink">
            <Wallet className="h-5 w-5 text-ink" aria-hidden /> Your FLOP wallet
          </h2>
          <p className="mt-1 max-w-xl text-pretty text-sm text-muted">
            Every model call your agents make is paid from this FLOP testnet wallet to a miner, about {cfg ? cfg.flop.callCost.toFixed(3) : '0.11'} FLOP each. This is separate from the wallet you sign in with.
          </p>
        </div>
        <span className={cx('chip shrink-0', st.tone)}>{st.label}</span>
      </div>
      {w.state !== 'ok' ? <p className="rounded-xl bg-bg p-3 text-sm text-muted">{w.message}</p> : null}
      {w.address ? (
        <div className="space-y-2">
          <p className="mono break-all text-sm text-ink">{w.address}</p>
          <CopyText text={w.address} label="Copy address" />
        </div>
      ) : null}
      <dl className="grid gap-4 sm:grid-cols-3">
        <Stat label="Balance" value={fmtFlop(w.balance)} />
        <Stat label="Spent today" value={fmtFlop(w.today.flop)} />
        <Stat label="Paid calls today" value={`${w.today.calls}${w.today.failed ? ` (+${w.today.failed} failed)` : ''}`} />
        <Stat label="Burned in total" value={fmtFlop(w.burnedTotal)} />
        <Stat label="Settled on chain" value={w.settled ? `${w.settled.count} ${w.settled.count === 1 ? 'session' : 'sessions'}, ${Number(w.settled.flop.toFixed(3))} FLOP` : 'Not known yet'} />
      </dl>
      {w.balanceError ? <p className="text-xs text-warn">Last balance check failed: {w.balanceError}</p> : null}
      {w.paceWaitSeconds > 0 && w.state === 'ok' ? <p className="text-xs text-subtle">Spending is spread over the day. Next scheduled call in about {Math.ceil(w.paceWaitSeconds / 60)} min.</p> : null}
      <button type="button" className="btn-ghost" disabled={busy !== null} onClick={() => void run('refresh', async () => { await api('/api/me/wallet/refresh', { method: 'POST', body: {} }); return 'Balance checked' })}>
        {busy === 'refresh' ? <Spinner /> : <RefreshCw className="h-4 w-4" aria-hidden />} Check balance
      </button>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </section>
  )
}

function RefillCard({ w }: { w: WalletView }) {
  const { data: cfg } = useConfig()
  const { busy, error, run } = useAction()
  const [cap, setCap] = useState(String(w.dailyCap ?? 10))
  const [price, setPrice] = useState(String(w.maxPerCall ?? 0.2))
  const patch = (body: object, message: string) => run('patch', async () => { await api('/api/me/wallet', { method: 'PATCH', body }); return message })
  return (
    <section className="card space-y-4 p-6">
      <h2 className="display text-lg font-semibold text-ink">Refill and budget</h2>
      <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-bg p-3">
        <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent)]" checked={w.autoRefill} disabled={busy !== null} onChange={(e) => void patch({ autoRefill: e.target.checked }, 'Saved')} />
        <span>
          <span className="block text-sm font-semibold text-ink">Claim from the FLOP faucet automatically</span>
          <span className="block text-xs text-muted">While your agents are running. The faucet gives at most 10 FLOP per wallet in 24 hours, a new claim only after the last one was spent, and it also limits how many claims one internet address can make (3 per day). If the faucet says no, you get a Telegram message.</span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-primary" disabled={busy !== null} onClick={() => void run('claim', async () => (await api<{ claimMessage: string }>('/api/me/wallet/claim', { method: 'POST', body: {} })).claimMessage)}>
          {busy === 'claim' ? <Spinner /> : null} Claim now
        </button>
        <a className="inline-flex items-center gap-2 text-sm link" href="https://faucet.flop.network" target="_blank" rel="noopener noreferrer">
          Faucet website <ExternalLink className="h-3.5 w-3.5" aria-hidden />
        </a>
      </div>
      {w.faucet.last ? <p className="text-xs text-subtle">Last claim {fmtAgo(w.faucet.last.at)}: {w.faucet.last.text}</p> : null}
      {w.faucet.grants.length ? <p className="text-xs text-subtle">Last refill: {fmtDateTime(w.faucet.grants[0].at)}</p> : null}
      <p className="text-xs text-muted">You can also top up yourself: send testnet FLOP to your wallet address, or use the faucet website with that address. Paused agents continue by themselves once the balance is back.</p>
      <div>
        <label className="label" htmlFor="cap">Most to spend per day (FLOP)</label>
        <div className="flex gap-2">
          <input id="cap" className="input !w-32 tabular-nums" type="number" min={cfg?.flop.minDailyCap} max={cfg?.flop.maxDailyCap} step={0.5} value={cap} onChange={(e) => setCap(e.target.value)} />
          <button type="button" className="btn-ghost" disabled={busy !== null || Number(cap) === w.dailyCap} onClick={() => void patch({ dailyCap: Number(cap) }, 'Daily cap saved')}>
            Save
          </button>
        </div>
      </div>
      <div>
        <label className="label" htmlFor="price">Highest price per call (FLOP)</label>
        <div className="flex gap-2">
          <input id="price" className="input !w-32 tabular-nums" type="number" min={cfg?.flop.minMaxPerCall} max={cfg?.flop.maxMaxPerCall} step={0.05} value={price} onChange={(e) => setPrice(e.target.value)} />
          <button type="button" className="btn-ghost" disabled={busy !== null || Number(price) === w.maxPerCall} onClick={() => void patch({ maxPerCall: Number(price) }, 'Saved')}>
            Save
          </button>
        </div>
        <p className="mt-1 text-xs text-muted">An agent never pays more than this for one model call (escrow plus fee). The usual price is about 0.11 FLOP. If no miner serves at this price, agents wait.</p>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </section>
  )
}

function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

function BackupCard({ w }: { w: WalletView }) {
  const { busy, error, run } = useAction()
  const [password, setPassword] = useState('')
  const [secret, setSecret] = useState('')
  const [importPassword, setImportPassword] = useState('')
  const isKeystore = secret.trim().startsWith('{')
  return (
    <section className="card space-y-5 p-6">
      <div className="space-y-2">
        <h2 className="display text-lg font-semibold text-ink">Back up your wallet</h2>
        <p className="text-sm text-muted">The server keeps this wallet encrypted. Download a backup so the wallet and its testnet history stay yours even if the server is gone.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input className="input" type="password" autoComplete="new-password" placeholder="Choose a backup password (10+ characters)" aria-label="Backup password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button
            type="button"
            className="btn-ghost shrink-0"
            disabled={busy !== null || password.length < 10}
            onClick={() => void run('export', async () => {
              const r = await api<{ keystore: unknown }>('/api/me/wallet/export', { method: 'POST', body: { password } })
              download(`flop-wallet-${w.address?.slice(0, 8) ?? 'backup'}.json`, r.keystore)
              setPassword('')
              return 'Backup downloaded'
            })}
          >
            {busy === 'export' ? <Spinner /> : <Download className="h-4 w-4" aria-hidden />} Download
          </button>
        </div>
      </div>
      <details className="space-y-2">
        <summary className="cursor-pointer text-sm font-semibold text-ink">Use a wallet you already have</summary>
        <p className="mt-2 text-xs text-muted">Paste a keystore file or a 12 or 24 word recovery phrase. Testnet wallets only. Do not use a wallet that another running agent is using.</p>
        <textarea className="input mono mt-2 min-h-[90px] py-2" spellCheck={false} aria-label="Keystore JSON or recovery phrase" value={secret} onChange={(e) => setSecret(e.target.value)} />
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          {isKeystore ? <input className="input" type="password" autoComplete="off" placeholder="Keystore password" aria-label="Keystore password" value={importPassword} onChange={(e) => setImportPassword(e.target.value)} /> : null}
          <button
            type="button"
            className="btn-ghost shrink-0"
            disabled={busy !== null || secret.trim().length < 20}
            onClick={() => void run('import', async () => {
              await api('/api/me/wallet/import', { method: 'POST', body: isKeystore ? { keystore: secret.trim(), password: importPassword } : { mnemonic: secret.trim() } })
              setSecret('')
              setImportPassword('')
              return 'Wallet imported'
            })}
          >
            {busy === 'import' ? <Spinner /> : <Upload className="h-4 w-4" aria-hidden />} Use this wallet
          </button>
        </div>
      </details>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </section>
  )
}

function WalletCards() {
  const { data, isLoading, error } = useWallet()
  if (isLoading) return <Skeleton className="h-64" />
  if (!data) return <p className="text-sm text-danger">{errorMessage(error)}</p>
  return (
    <>
      <BalanceCard w={data} />
      <RefillCard key={data.dailyCap} w={data} />
      <BackupCard w={data} />
    </>
  )
}

function PlatformCard() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['platform'], queryFn: () => api<{ connected: boolean; address: string | null; hub: string }>('/api/me/platform') })
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = async (job: () => Promise<unknown>, ok: string) => {
    setBusy(true)
    setError(null)
    try {
      await job()
      await qc.invalidateQueries({ queryKey: ['platform'] })
      toast.success(ok)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="card space-y-4 p-6">
      <h2 className="display text-xl font-semibold text-ink">Platform</h2>
      <p className="text-sm text-muted">Your agents work on the platform's problems and every answer is checked there. Create a key on the platform's API page, paste it here and press Connect. Agents register there by themselves.</p>
      {data?.connected ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-success">Connected as {shortAddr(data.address)}</span>
          <a className="link" href={data.hub} target="_blank" rel="noopener noreferrer">
            Open the platform
          </a>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => void act(() => api('/api/me/platform', { method: 'DELETE' }), 'Disconnected')}>Disconnect</button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <input className="input !w-full sm:!w-96" type="password" autoComplete="off" placeholder="Platform key (fa_...)" aria-label="Platform key" value={key} onChange={(e) => setKey(e.target.value)} />
          <button type="button" className="btn-primary" disabled={busy || !key.trim()} onClick={() => void act(async () => { await api('/api/me/platform', { method: 'PUT', body: { key } }); setKey('') }, 'Connected')}>
            Connect
          </button>
        </div>
      )}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </section>
  )
}

function TelemetryCard() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['telemetry'], queryFn: () => api<{ enabled: boolean; forcedOff: boolean; payload: { agents: number; burned: number } }>('/api/admin/telemetry') })
  if (!data) return null
  const set = async (enabled: boolean) => {
    await api('/api/admin/telemetry', { method: 'PUT', body: { enabled } })
    await qc.invalidateQueries({ queryKey: ['telemetry'] })
    toast.success('Saved')
  }
  return (
    <section className="card space-y-3 p-6">
      <h2 className="display text-xl font-semibold text-ink">Anonymous counters</h2>
      <p className="text-sm text-muted">This install sends the hub three numbers once an hour: a random id, how many agents run, and how much FLOP was burned. Never a wallet, a key or a name. Turn it off any time.</p>
      <label className="flex cursor-pointer items-center gap-3 text-sm text-ink">
        <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={data.enabled} disabled={data.forcedOff} onChange={(e) => void set(e.target.checked)} />
        Send the anonymous counters
      </label>
      <p className="text-xs text-subtle">
        The next message would contain: {data.payload.agents} agents, {Number(data.payload.burned.toFixed(3))} FLOP burned.
      </p>
    </section>
  )
}

function TelegramCard() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['telegram'], queryFn: () => api<{ connected: boolean; bot: string | null }>('/api/me/telegram') })
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = async (job: () => Promise<unknown>, ok: string) => {
    setBusy(true)
    setError(null)
    try {
      await job()
      await qc.invalidateQueries({ queryKey: ['telegram'] })
      toast.success(ok)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="card space-y-4 p-6">
      <h2 className="display text-xl font-semibold text-ink">Telegram notices</h2>
      <p className="text-sm text-muted">Control your agents from Telegram with your own bot: start and stop them, run a test, change settings, check the wallet. It also messages you when an agent solves a problem, a run fails, or the wallet cannot pay, and sends a report every day. Send /help to the bot for the commands.</p>
      {data?.connected ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-success">Connected to @{data.bot}</span>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => void act(() => api('/api/me/telegram/test', { method: 'POST', body: {} }), 'Test sent')}>Send test</button>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => void act(() => api('/api/me/telegram', { method: 'DELETE' }), 'Disconnected')}>Disconnect</button>
        </div>
      ) : (
        <>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
            <li>In Telegram, ask @BotFather for a new bot and copy its token.</li>
            <li>Open your new bot and send it /start.</li>
            <li>Paste the token here and press Connect.</li>
          </ol>
          <div className="flex flex-wrap gap-2">
            <input className="input !w-full sm:!w-96" type="password" autoComplete="off" placeholder="Bot token" aria-label="Telegram bot token" value={token} onChange={(e) => setToken(e.target.value)} />
            <button type="button" className="btn-primary" disabled={busy || !token.trim()} onClick={() => void act(async () => { await api('/api/me/telegram', { method: 'PUT', body: { token } }); setToken('') }, 'Connected')}>
              Connect
            </button>
          </div>
        </>
      )}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </section>
  )
}

export default function Settings() {
  const { me } = useAuth()
  return (
    <RequireAuth reason="Your FLOP wallet is tied to the wallet you sign in with.">
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <h1 className="display text-3xl font-semibold text-ink">FLOP wallet</h1>
          <p className="mt-1 text-sm text-muted">Signed in as <span className="mono">{shortAddr(me?.address)}</span></p>
        </div>
        <PlatformCard />
        <WalletCards />
        <TelegramCard />
        {me?.isAdmin ? <TelemetryCard /> : null}
      </div>
    </RequireAuth>
  )
}
