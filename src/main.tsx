import './tracing'
import './console-capture'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { WagmiProvider } from 'wagmi'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ConnectKitProvider } from 'connectkit'
import { Toaster } from 'sonner'
import { config } from './config'
import App from './App'
import { AuthProvider } from './lib/auth'
import { startI18n } from './lib/i18n'
import { installShareSync } from './lib/share'
import './index.css'

const queryClient = new QueryClient()

installShareSync()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <ConnectKitProvider
          mode="light"
          customTheme={{ '--ck-font-family': 'system-ui, sans-serif', '--ck-primary-button-background': '#161616', '--ck-body-background': '#ffffff' }}
        >
          <AuthProvider>
            <App />
          </AuthProvider>
          <Toaster position="top-center" />
        </ConnectKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
)

startI18n()
