/**
 * One-time bootstrap: generates a Circle entity secret, registers its ciphertext,
 * saves the recovery file under .circle/ and appends the secret to .env.
 * The secret is never printed. Run: bun run scripts/register-entity-secret.ts
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { initiateDeveloperControlledWalletsClient, registerEntitySecretCiphertext } from '@circle-fin/developer-controlled-wallets'

const apiKey = process.env.CIRCLE_API_KEY
if (!apiKey) throw new Error('CIRCLE_API_KEY is not set')
if (process.env.CIRCLE_ENTITY_SECRET || process.env.ENTITY_SECRET || process.env.CIRCLE_SCP_ENTITY_SECRET) {
  throw new Error('An entity secret is already configured. Refusing to register another.')
}

const root = process.cwd()
const gitignore = fs.existsSync(path.join(root, '.gitignore')) ? fs.readFileSync(path.join(root, '.gitignore'), 'utf8') : ''
if (!gitignore.includes('.env') || !gitignore.includes('.circle')) throw new Error('.gitignore must cover .env and .circle before registering')

const entitySecret = crypto.randomBytes(32).toString('hex')
const recoveryDir = path.join(root, '.circle')
fs.mkdirSync(recoveryDir, { recursive: true })

const res = await registerEntitySecretCiphertext({ apiKey, entitySecret, recoveryFileDownloadPath: recoveryDir })
const recoveryPath = path.join(recoveryDir, 'recovery_file.dat')
if (res.data?.recoveryFile && !fs.existsSync(recoveryPath)) fs.writeFileSync(recoveryPath, res.data.recoveryFile)
if (!fs.existsSync(recoveryPath)) throw new Error('Registration succeeded but no recovery file was written. Stop and do not retry.')

fs.appendFileSync(path.join(root, '.env'), `\nCIRCLE_ENTITY_SECRET=${entitySecret}\n`, 'utf8')

const client = initiateDeveloperControlledWalletsClient({ apiKey, entitySecret })
await client.listWalletSets({ pageSize: 1 })
console.log('Entity secret registered and verified. Recovery file saved at .circle/recovery_file.dat')
