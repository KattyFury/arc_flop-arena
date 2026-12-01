import type { ReactNode } from 'react'
import { ConnectKitButton } from 'connectkit'
import { LogOut, ShieldCheck } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { cx, shortAddr } from '@/lib/format'
import { Link, usePath } from '@/lib/router'
import { Notice, Spinner } from './ui'

const NAV = [
  { to: '/', label: 'Arena' },
  { to: '/agents', label: 'My agents' },
  { to: '/leaderboard', label: 'Leaderboard' },
]

function Mark() {
  return (
    <span className="grid h-8 w-8 place-items-center rounded-lg bg-accent text-bg" aria-hidden>
      <svg width="16" height="18" viewBox="0 0 20 22" fill="none">
        <path
          d="M0 21.5C.17 16.24 1.02 11.32 2.45 7.5 4.27 2.67 6.89 0 9.84 0s5.57 2.67 7.38 7.5c.94 2.52 1.64 5.51 2.05 8.77.04.29.07.58.1.88 0 0 .26 1.57.31 4.35h-.03c-.36-.31-4.58-3.77-11.58-2.77.1-1.24.25-2.44.44-3.59 2.75-.09 5.15.24 7 .68-.01-.05-.02-.1-.02-.14-.38-2.46-.94-4.71-1.66-6.64C12.67 5.73 11.14 3.78 9.84 3.78S7 5.73 5.83 8.88c-.29.76-.55 1.57-.78 2.43-.33 1.2-.6 2.48-.82 3.84-.33 2-.53 4.14-.61 6.36H0Z"
          fill="currentColor"
        />
      </svg>
    </span>
  )
}

function AuthButton() {
  const { me, signIn, signingIn, signOut, loading, error } = useAuth()
  return (
    <ConnectKitButton.Custom>
      {({ isConnected, show, address }) => {
        if (!isConnected) {
          return (
            <button type="button" className="btn-primary" onClick={show}>
              Connect wallet
            </button>
          )
        }
        if (loading) return <Spinner />
        if (!me) {
          return (
            <div className="flex items-center gap-2">
              <button type="button" className="btn-primary" disabled={signingIn} onClick={() => void signIn()}>
                {signingIn ? <Spinner /> : <ShieldCheck className="h-4 w-4" aria-hidden />}
                {signingIn ? 'Check your wallet' : 'Sign in'}
              </button>
              {error ? <span className="hidden text-xs text-danger sm:inline">{error}</span> : null}
            </div>
          )
        }
        return (
          <div className="flex items-center gap-2">
            <button type="button" className="chip mono cursor-pointer hover:bg-surface-strong" onClick={show} aria-label="Wallet details">
              {shortAddr(address)}
            </button>
            <button type="button" className="btn-ghost !min-h-[36px] !px-2.5" onClick={signOut} aria-label="Sign out">
              <LogOut className="h-4 w-4" aria-hidden />
            </button>
          </div>
        )
      }}
    </ConnectKitButton.Custom>
  )
}

function KeyBanner() {
  const { me } = useAuth()
  if (!me) return null
  const k = me.key
  const blocked = k.state === 'expired' || k.state === 'exhausted' || k.state === 'invalid'
  if (!blocked && k.hasAnyKey) return null
  const title = k.state === 'expired' ? 'Your FLOP key expired. Your agents are paused.' : k.state === 'exhausted' ? 'Your FLOP key is out of quota. Your agents are paused.' : k.state === 'invalid' ? 'The FLOP gateway rejected your key. Your agents are paused.' : 'Add a FLOP API key so your agents can run.'
  return (
    <div className="mx-auto w-full max-w-6xl px-4 pt-4">
      <Notice
        title={title}
        action={
          <Link to="/settings" className="btn-ghost !min-h-[36px]">
            Open settings
          </Link>
        }
      >
        {blocked ? 'Add a fresh key in Settings and they resume automatically.' : 'Agents use your key to call FLOP Labs models.'}
      </Notice>
    </div>
  )
}

export function Layout({ children }: { children: ReactNode }) {
  const path = usePath()
  const { me } = useAuth()
  const links = me?.isAdmin ? [...NAV, { to: '/admin', label: 'Admin' }] : NAV
  const active = (to: string) => (to === '/' ? path === '/' : path.startsWith(to))
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur-lg">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-4 px-4 py-3">
          <Link to="/" className="flex items-center gap-2.5">
            <Mark />
            <span className="display text-lg font-semibold text-ink">Flop Arena</span>
          </Link>
          <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
            {links.map((l) => (
              <Link key={l.to} to={l.to} className={cx('rounded-lg px-3 py-2 text-sm font-medium transition', active(l.to) ? 'bg-surface-strong text-ink' : 'text-muted hover:text-ink')}>
                {l.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto">
            <AuthButton />
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto border-t border-line px-3 py-1.5 md:hidden" aria-label="Main">
          {links.map((l) => (
            <Link key={l.to} to={l.to} className={cx('whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium', active(l.to) ? 'bg-surface-strong text-ink' : 'text-muted')}>
              {l.label}
            </Link>
          ))}
          <Link to="/settings" className={cx('whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium', path === '/settings' ? 'bg-surface-strong text-ink' : 'text-muted')}>
            Settings
          </Link>
        </nav>
      </header>
      <KeyBanner />
      <main className="mx-auto w-full max-w-6xl px-4 pb-24 pt-6">{children}</main>
      <footer className="mx-auto w-full max-w-6xl px-4 pb-16 text-xs text-subtle">
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
          <span>Runs on Arc Testnet. Certificates are soulbound and testnet only.</span>
          <Link to="/settings" className="hidden hover:text-ink md:inline">
            Settings
          </Link>
        </div>
      </footer>
    </div>
  )
}
