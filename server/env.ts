/**
 * Reads server configuration from process.env first, then from the project's
 * .env file (re-read at most every 5s). That way credentials added to .env are
 * picked up without restarting the dev server. Values are never logged.
 */
import { existsSync, join, readFileSync } from './node'

let cache: { at: number; vars: Record<string, string> } = { at: 0, vars: {} }

function parseEnvFile(): Record<string, string> {
  const file = join(process.cwd(), '.env')
  if (!existsSync(file)) return {}
  const out: Record<string, string> = {}
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line)
    if (!m) continue
    let v = m[2]
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    out[m[1]] = v
  }
  return out
}

export function env(name: string): string | undefined {
  const fromProc = process.env[name]
  if (fromProc) return fromProc
  if (Date.now() - cache.at > 5000) cache = { at: Date.now(), vars: parseEnvFile() }
  return cache.vars[name] || undefined
}

export const circleApiKey = () => env('CIRCLE_API_KEY') || env('CIRCLE_DEVELOPER_CONTROLLED_API_KEY') || env('CIRCLE_SCP_API_KEY')
export const circleEntitySecret = () => env('CIRCLE_ENTITY_SECRET') || env('ENTITY_SECRET') || env('CIRCLE_SCP_ENTITY_SECRET')
