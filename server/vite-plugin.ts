/**
 * Hosts the Flop Arena API and background workers inside the Vite dev server,
 * so one process serves the app, the API, the run queue and the scheduler.
 * Server modules load through Vite SSR, so edits under server/ reload without
 * restarting the dev server.
 */
import type { Plugin, ViteDevServer } from 'vite'

export function arenaApi(): Plugin {
  let rebootTimer: ReturnType<typeof setTimeout> | undefined

  const boot = async (server: ViteDevServer) => {
    try {
      const mod = (await server.ssrLoadModule('/server/scheduler.ts')) as { startScheduler: () => void }
      mod.startScheduler()
    } catch (e) {
      server.config.logger.error(`[arena] scheduler failed to start: ${(e as Error).message}`)
    }
  }

  return {
    name: 'flop-arena-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next()
        try {
          const mod = (await server.ssrLoadModule('/server/api.ts')) as { handle: (r: typeof req, s: typeof res) => Promise<void> }
          await mod.handle(req, res)
        } catch (e) {
          server.config.logger.error(`[arena] api error: ${(e as Error).message}`)
          if (!res.headersSent) {
            res.statusCode = 500
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ error: 'Server module failed to load', code: 'internal' }))
          }
        }
      })

      server.httpServer?.once('listening', () => void boot(server))
      server.watcher.on('change', (file) => {
        if (!file.includes('/server/')) return
        clearTimeout(rebootTimer)
        rebootTimer = setTimeout(() => void boot(server), 400)
      })
    },
  }
}
