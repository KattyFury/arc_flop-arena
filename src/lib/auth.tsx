import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useAccount, useDisconnect, useSignMessage } from 'wagmi'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, errorMessage, tokenStore } from './api'
import type { Me } from './types'

interface AuthState {
  me: Me | null
  loading: boolean
  signingIn: boolean
  error: string | null
  address: string | undefined
  signIn: () => Promise<void>
  signOut: () => void
  refreshMe: () => Promise<void>
}

const Ctx = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const { address, status } = useAccount()
  const { disconnect } = useDisconnect()
  const { signMessageAsync } = useSignMessage()
  const qc = useQueryClient()
  const [token, setToken] = useState<string | null>(() => tokenStore.get())
  const [signingIn, setSigningIn] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const meQuery = useQuery({
    queryKey: ['me', token],
    queryFn: () => api<Me>('/api/me'),
    enabled: Boolean(token),
    retry: false,
    refetchInterval: 20_000,
  })

  // The server rejected the session token.
  useEffect(() => {
    const onUnauth = () => setToken(null)
    window.addEventListener('arena:unauthorized', onUnauth)
    return () => window.removeEventListener('arena:unauthorized', onUnauth)
  }, [])

  const walletPending = status === 'connecting' || status === 'reconnecting'
  const raw = token ? (meQuery.data ?? null) : null
  // A different wallet (or a disconnect) is not signed in.
  const me = raw && status === 'connected' && address?.toLowerCase() === raw.address.toLowerCase() ? raw : null
  const loading = Boolean(token) && (meQuery.isPending || walletPending)

  const signIn = useCallback(async () => {
    if (!address) return
    setSigningIn(true)
    setError(null)
    try {
      const ch = await api<{ message: string }>(`/api/auth/challenge?address=${address}`)
      const signature = await signMessageAsync({ message: ch.message })
      const res = await api<{ token: string }>('/api/auth/verify', { method: 'POST', body: { address, message: ch.message, signature } })
      tokenStore.set(res.token)
      qc.clear()
      setToken(res.token)
    } catch (e) {
      const msg = errorMessage(e)
      setError(/reject|denied/i.test(msg) ? 'Signature cancelled.' : msg)
    } finally {
      setSigningIn(false)
    }
  }, [address, signMessageAsync, qc])

  const signOut = useCallback(() => {
    tokenStore.clear()
    setToken(null)
    qc.clear()
    disconnect()
  }, [qc, disconnect])

  const refreshMe = useCallback(async () => {
    await meQuery.refetch()
  }, [meQuery])

  const value = useMemo(() => ({ me, loading, signingIn, error, address, signIn, signOut, refreshMe }), [me, loading, signingIn, error, address, signIn, signOut, refreshMe])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAuth(): AuthState {
  const v = useContext(Ctx)
  if (!v) throw new Error('useAuth must be used inside AuthProvider')
  return v
}
