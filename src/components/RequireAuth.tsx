import type { ReactNode } from 'react'
import { ConnectKitButton } from 'connectkit'
import { Wallet } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { EmptyState, Spinner } from './ui'

export function RequireAuth({ children, reason }: { children: ReactNode; reason: string }) {
  const { me, loading, signIn, signingIn, error } = useAuth()
  if (loading) {
    return (
      <div className="flex justify-center py-24">
        <Spinner className="h-6 w-6" />
      </div>
    )
  }
  if (me) return <>{children}</>
  return (
    <EmptyState
      icon={<Wallet className="h-8 w-8" aria-hidden />}
      title="Sign in with your wallet"
      body={`${reason} Signing in only proves you own the wallet. It does not move funds.`}
      action={
        <ConnectKitButton.Custom>
          {({ isConnected, show }) => (
            <div className="flex flex-col items-center gap-2">
              <button type="button" className="btn-primary" disabled={signingIn} onClick={() => (isConnected ? void signIn() : show?.())}>
                {signingIn ? <Spinner /> : null}
                {isConnected ? (signingIn ? 'Check your wallet' : 'Sign in') : 'Connect wallet'}
              </button>
              {error ? <span className="text-xs text-danger">{error}</span> : null}
            </div>
          )}
        </ConnectKitButton.Custom>
      }
    />
  )
}
