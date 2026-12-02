// Owner-only: ship the committed code to the VPS and (re)start the containers (the public hub, ARENA_MODE=landing).
// Reads VPS_* from <code root>/.secrets/keys.env (never printed, never in git).
//   node deploy/deploy.mjs                → push HEAD, rebuild, restart
//   node deploy/deploy.mjs --logs         → last 60 log lines
//   node deploy/deploy.mjs --exec "cmd"   → run one command on the VPS
// A redeploy interrupts running agents; an unfinished run starts again (and pays again).
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from 'ssh2'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const KEYS_FILE = path.resolve(ROOT, '..', '..', '.secrets', 'keys.env')
const DIR = '/opt/flop-arena'

const readKeys = () =>
  Object.fromEntries(
    fs.readFileSync(KEYS_FILE, 'utf8').split(/\r?\n/).map((l) => l.match(/^([A-Z_0-9]+)=(.*)$/)).filter(Boolean)
      .map((m) => [m[1], m[2].trim().replace(/^['"]|['"]$/g, '')]),
  )
let keys = readKeys()
// The secret that opens the players' wallets also lives in keys.env, so a rebuilt server can still open them.
if (!keys.FLOP_ARENA_APP_SECRET) {
  fs.appendFileSync(KEYS_FILE, `\n# arc_flop-arena: encrypts player wallets on the VPS. IN USE - DO NOT DELETE\nFLOP_ARENA_APP_SECRET=${randomBytes(32).toString('hex')}\n`)
  keys = readKeys()
  console.log('✓ FLOP_ARENA_APP_SECRET added to keys.env')
}

const argv = process.argv.slice(2)
const c = new Client()
const run = (cmd, stdin) =>
  new Promise((resolve, reject) =>
    c.exec(cmd, (err, s) => {
      if (err) return reject(err)
      s.on('data', (d) => process.stdout.write(d)).stderr.on('data', (d) => process.stderr.write(d))
      s.on('close', (code) => (code ? reject(new Error(`exit ${code}: ${cmd.slice(0, 80)}`)) : resolve()))
      if (stdin != null) s.end(stdin)
    }),
  )
const compose = `cd ${DIR} && docker compose --profile https`

c.on('ready', async () => {
  try {
    if (argv.includes('--exec')) return await run(argv[argv.indexOf('--exec') + 1])
    if (argv.includes('--logs')) return await run(`${compose} logs --tail 60 app 2>&1`)

    const domain = keys.FLOP_ARENA_DOMAIN || `${keys.VPS_HOST.replace(/\./g, '-')}.sslip.io`
    await run(`mkdir -p ${DIR} && chmod 700 ${DIR}`)
    await run(`tar xzf - -C ${DIR}`, execFileSync('git', ['archive', '--format=tar.gz', 'HEAD'], { cwd: ROOT, maxBuffer: 1 << 28 }))
    // The web app is built here (the VPS is small); dist/ is shipped next to the code.
    execFileSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'ignore', shell: true })
    // The installers download this ready-made bundle (served at /app.tgz), so players never build the web app.
    execFileSync('tar', ['czf', '.app.tgz', '--exclude=dist/claim.mjs', 'dist', 'server', 'src', 'package.json', 'bun.lock', 'tsconfig.json', 'Dockerfile.deploy', 'Dockerfile.deploy.dockerignore'], { cwd: ROOT })
    fs.renameSync(path.join(ROOT, '.app.tgz'), path.join(ROOT, 'dist', 'app.tgz'))
    await run(`tar xzf - -C ${DIR}`, execFileSync('tar', ['czf', '-', 'dist'], { cwd: ROOT, maxBuffer: 1 << 28 }))
    console.log('✓ code')
    // The VPS serves only the public hub: landing page, install scripts, counters, certificate service.
    if (!keys.FLOP_ARENA_VERIFIER_KEY) throw new Error('FLOP_ARENA_VERIFIER_KEY is missing in keys.env (the hub needs it to write certificates)')
    await run(`cat > ${DIR}/.env && chmod 600 ${DIR}/.env`,
      `ARENA_MODE=landing
ARENA_DOCKERFILE=Dockerfile.deploy
ADMIN_ADDRESSES=${keys.FLOP_ARENA_ADMIN_ADDRESSES || keys.FLOP_ARENA_BOT_OWNER || ''}
APP_SECRET=${keys.FLOP_ARENA_APP_SECRET}
HUB_VERIFIER_KEY=${keys.FLOP_ARENA_VERIFIER_KEY}
TRUST_PROXY=${keys.FLOP_ARENA_TRUST_PROXY ?? 1}
DOMAIN=${domain}
PUBLIC_URL=https://${domain}
`)
    console.log('✓ .env')
    await run(`${compose} up -d --build 2>&1 | tail -15 && sleep 20 && docker compose ps && docker compose logs --tail 8 app 2>&1`)
    console.log(`✓ https://${domain}`)
  } catch (e) {
    console.error('✗', e.message)
    process.exitCode = 1
  } finally {
    c.end()
  }
})
  .on('error', (e) => {
    console.error('SSH:', e.message)
    process.exit(1)
  })
  .connect({ host: keys.VPS_HOST, port: Number(keys.VPS_PORT) || 22, username: keys.VPS_USER, password: keys.VPS_PASSWORD, readyTimeout: Number(process.env.SSH_TIMEOUT) || 20000 })
