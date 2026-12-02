import type { ReactNode } from 'react'
import { ConnectKitButton } from 'connectkit'
import { Bot, Download, KeyRound, LogOut, ShieldCheck, Swords, Trophy, Wallet, type LucideIcon } from 'lucide-react'
import { useConfig } from '@/lib/hooks'
import { LangSwitch } from '@/lib/i18n'
import { GITHUB } from '@/lib/links'
import { useAuth } from '@/lib/auth'
import { cx, shortAddr } from '@/lib/format'
import { Link, usePath } from '@/lib/router'
import { Notice, Spinner } from './ui'

const NAV: NavLink[] = [
  { to: '/', label: 'Arena', icon: Swords },
  { to: '/agents', label: 'My agents', icon: Bot },
  { to: '/leaderboard', label: 'Leaderboard', icon: Trophy },
  { to: '/settings', label: 'FLOP wallet', icon: Wallet },
  { to: '/api', label: 'API', icon: KeyRound },
]

function Mark() {
  return (
    <span className="grid h-8 w-8 place-items-center rounded-full bg-accent text-ink max-sm:h-7 max-sm:w-7" aria-hidden>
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

function WalletBanner() {
  const { me } = useAuth()
  const path = usePath()
  if (!me || me.agents === 0 || path === '/settings') return null
  const w = me.wallet
  if (w.state === 'ok' || w.state === 'missing') return null
  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 pt-4 sm:px-6">
      <Notice
        title={w.state === 'low' ? 'Your FLOP wallet is empty. Your agents are waiting.' : w.state === 'capped' ? 'Your agents used today\'s FLOP budget.' : 'Your agents are paused for now.'}
        action={
          <Link to="/settings" className="btn-ghost !min-h-[36px]">
            Open wallet
          </Link>
        }
      >
        {w.message}
      </Notice>
    </div>
  )
}

const HUB_NAV: NavLink[] = [
  { to: '/', label: 'Arena', icon: Swords },
  { to: '/leaderboard', label: 'Leaderboard', icon: Trophy },
  { to: '/agents', label: 'My agents', icon: Bot },
  { to: '/api', label: 'API', icon: KeyRound },
  { to: '/install', label: 'Run an agent', icon: Download },
]

export type NavLink = { to: string; label: string; icon: LucideIcon }

/** Web shell of the design system: top bar (radius 0 0 20 20, tile white), brand circle + name, pill tabs, icons only on mobile. */
export function Shell({ links, right, children, banner }: { links: NavLink[]; right: ReactNode; children: ReactNode; banner?: ReactNode }) {
  const path = usePath()
  const active = (to: string) => (to === '/' ? path === '/' : path.startsWith(to))
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 mx-auto w-full max-w-[1280px] px-0 sm:px-6">
        <div className="flex h-[52px] items-center gap-4 rounded-b-2xl bg-surface pl-4 pr-2 shadow-bar max-sm:gap-2 max-sm:pl-3">
          <Link to="/" className="flex shrink-0 items-center gap-2" aria-label="Home">
            <Mark />
            <span className="text-lg font-semibold text-ink">Flop Arena</span>
          </Link>
          <nav className="flex items-center gap-2 max-sm:gap-1" aria-label="Main">
            {links.map((l) => (
              <Link
                key={l.to}
                to={l.to}
                title={l.label}
                aria-label={l.label}
                className={cx(
                  'inline-flex h-10 items-center gap-2 rounded-full px-4 text-btn font-semibold text-ink transition hover:bg-accent max-sm:h-[34px] max-sm:w-[34px] max-sm:justify-center max-sm:px-0',
                  active(l.to) ? 'bg-accent' : 'bg-bg',
                )}
              >
                <l.icon className="h-[18px] w-[18px] shrink-0 max-sm:h-5 max-sm:w-5" aria-hidden />
                <span className="max-sm:hidden">{l.label}</span>
              </Link>
            ))}
          </nav>
          <div className="flex-1" />
          <div className="flex items-center gap-2">{right}</div>
        </div>
      </header>
      {banner}
      <main className="mx-auto w-full max-w-[1280px] px-4 pb-24 pt-6 sm:px-6">{children}</main>
      <footer className="mx-auto w-full max-w-[1280px] px-4 pb-16 text-xs text-muted sm:px-6">
        <span>Runs on Arc Testnet. Certificates are soulbound and testnet only.</span>
      </footer>
    </div>
  )
}

export function Layout({ children }: { children: ReactNode }) {
  const { me } = useAuth()
  const { data: cfg } = useConfig()
  const hub = cfg?.mode === 'landing'
  const base = hub ? HUB_NAV : NAV
  const links = me?.isAdmin ? [...base, { to: '/admin', label: 'Admin', icon: ShieldCheck }] : base
  return (
    <Shell
      links={links}
      banner={<WalletBanner />}
      right={
        <>
          <LangSwitch />
          {hub ? (
            <a className="link hidden px-2 lg:inline" href={GITHUB} target="_blank" rel="noopener noreferrer">
              GitHub
            </a>
          ) : null}
          <AuthButton />
        </>
      }
    >
      {children}
    </Shell>
  )
}
