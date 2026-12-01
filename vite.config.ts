import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { arenaApi } from './server/vite-plugin'

// Browser polyfills must not apply to server modules loaded through SSR (they use real node:crypto, fs, etc.).
const browserPolyfills: Plugin = { ...(nodePolyfills() as Plugin), applyToEnvironment: (env) => env.name === 'client' }

export default defineConfig({
  plugins: [react(), browserPolyfills, arenaApi()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
    dedupe: ['react', 'react-dom'],
  },
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react/jsx-runtime',
      '@tanstack/react-query',
      'wagmi',
      'wagmi/chains',
      'wagmi/connectors',
      'viem',
      'viem/chains',
      'connectkit',
      'framer-motion',
      'lucide-react',
      'sonner',
      'clsx',
      'tailwind-merge',
      'vite-plugin-node-polyfills/shims/buffer',
      'vite-plugin-node-polyfills/shims/global',
      'vite-plugin-node-polyfills/shims/process',
    ],
  },
  server: {
    allowedHosts: true,
    cors: true,
    watch: {
      // Runtime data and build output must not trigger reloads.
      ignored: ['**/.data/**', '**/contracts/out/**', '**/contracts/cache/**', '**/arc-studio-plans/**'],
    },
  },
})
