/**
 * Offline check of the Telegram bot: fake Telegram (global fetch), real command handler, throwaway store.
 *   ARENA_DATA_FILE=<temp>/tg-store.json FLOP_MOCK_URL=http://127.0.0.1:9999/v1 bun run scripts/tg-test.ts
 */
import { db, save } from '../server/store'
import { encryptSecret } from '../server/util'
import { handleTelegramUpdate } from '../server/tg-bot'

const sent: string[] = []
globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
  const b = JSON.parse(init?.body ?? '{}')
  if (b.text) sent.push(b.text)
  return new Response(JSON.stringify({ ok: true, result: {} }), { headers: { 'content-type': 'application/json' } })
}) as typeof fetch

let failures = 0
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`)
  if (!ok) failures++
}

const owner = '0x' + 'ab'.repeat(20)
const d = db()
d.users[owner] = { address: owner, createdAt: Date.now(), telegram: { tokenEnc: encryptSecret('1:' + 'x'.repeat(35)), chatId: '42', bot: 'testbot', hook: 'hook1', secret: 'sec1' } }
d.agents.a_t1 = {
  id: 'a_t1', owner, name: 'Alpha', description: '', aspect: 'math', model: 'qwen/qwen3-8b', systemPrompt: 'You are a careful solver.', skills: ['calculator'],
  loop: { maxSteps: 4, temperature: 0.2, votes: 1, verifyBeforeSubmit: false, maxTokensPerRun: 8000 }, active: false, wallet: {}, createdAt: Date.now(),
}
save()

const say = async (text: string, chat = 42) => {
  sent.length = 0
  await handleTelegramUpdate('hook1', 'sec1', { message: { chat: { id: chat }, text } })
  return sent.join('\n')
}

check('wrong secret is refused', await handleTelegramUpdate('hook1', 'nope', { message: { chat: { id: 42 }, text: '/status' } }).then(() => false, () => true))
check('wrong hook is refused', await handleTelegramUpdate('zzz', 'sec1', {}).then(() => false, () => true))
check('other chats are ignored', (await say('/status', 7)) === '')
check('/help lists commands', (await say('/help')).includes('/run N'))
check('/agents lists the agent', (await say('/agents')).includes('1. Alpha: autoplay off'))
check('/on turns autoplay on', (await say('/on 1')).includes('autoplay on') && d.agents.a_t1.active === true)
check('/off turns it off', (await say('/off alpha')).includes('autoplay off') && d.agents.a_t1.active === false)
check('/set votes clamps to 3', (await say('/set 1 votes 9')).includes('votes 3') && d.agents.a_t1.loop.votes === 3)
check('/set verify on', (await say('/set 1 verify on')).includes('verify on') && d.agents.a_t1.loop.verifyBeforeSubmit)
check('/prompt saves text', (await say('/prompt 1 Always check results with the calculator tool.')).includes('saved') && d.agents.a_t1.systemPrompt.startsWith('Always'))
check('short /prompt is refused', (await say('/prompt 1 hi')).includes('10-4000'))
check('/cap rejects nonsense', (await say('/cap 99999')).includes('Daily cap must be'))
check('unknown agent is explained', (await say('/run 9')).includes('No such agent'))
check('/status answers', (await say('/status')).includes('Agents 1'))
console.log(failures ? `\n${failures} check(s) failed` : '\nTelegram checks passed')
process.exit(failures ? 1 : 0)
