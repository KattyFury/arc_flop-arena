/** Telegram notices to the agent's owner. Each owner brings their own bot (token from @BotFather). */
import { db, now, save, type RunRec } from './store'
import { decryptSecret, encryptSecret, randomHex } from './util'

const API = 'https://api.telegram.org'
const PAUSE_NOTICE_GAP = 6 * 3600_000

async function tg<T>(token: string, method: string, body?: unknown): Promise<T> {
  const r = await fetch(`${API}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(15_000),
  })
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string }
  if (!j.ok) throw new Error(j.description ?? `Telegram answered ${r.status}`)
  return j.result as T
}

/** Checks the token, finds the chat (the owner must have sent /start to the bot) and saves both. */
export async function connectTelegram(owner: string, token: string, publicUrl: string, chatId?: string) {
  token = token.trim()
  if (!/^\d{5,}:[\w-]{30,}$/.test(token)) throw new Error('That does not look like a bot token (from @BotFather).')
  const me = await tg<{ username: string }>(token, 'getMe')
  let chat = chatId?.trim()
  if (!chat) {
    const updates = await tg<Array<{ message?: { chat: { id: number } } }>>(token, 'getUpdates', { limit: 20 })
    const last = [...updates].reverse().find((u) => u.message)
    if (!last?.message) throw new Error(`Open @${me.username} in Telegram, send it /start, then press Connect again.`)
    chat = String(last.message.chat.id)
  }
  const hook = randomHex(16)
  const secret = randomHex(24)
  await tg(token, 'setWebhook', { url: `${publicUrl}/api/telegram/${hook}`, secret_token: secret, allowed_updates: ['message'] })
  await tg(token, 'sendMessage', { chat_id: chat, text: 'Flop Arena connected. I message you when an agent solves a problem, fails, or runs out of FLOP. Send /help to control your agents.' })
  db().users[owner].telegram = { tokenEnc: encryptSecret(token), chatId: chat, bot: me.username, hook, secret }
  save()
  return { bot: me.username }
}

/**
 * Operator shortcut: ARENA_BOT_TOKEN + ARENA_BOT_OWNER (wallet address) + ARENA_BOT_CHAT + PUBLIC_URL connect the owner's
 * bot once at start, so the token never has to be typed into a browser. Skipped when that owner already has a bot.
 */
export async function bindOwnerBot() {
  const { ARENA_BOT_TOKEN: token, ARENA_BOT_OWNER: owner, ARENA_BOT_CHAT: chat, PUBLIC_URL: url } = process.env
  if (!token || !owner || !url) return
  const addr = owner.toLowerCase()
  if (!db().users[addr] || db().users[addr].telegram) return
  try {
    const r = await connectTelegram(addr, token, url, chat)
    console.log(`[telegram] bot @${r.bot} connected for ${addr.slice(0, 8)}`)
  } catch (e) {
    console.warn(`[telegram] could not connect the owner bot: ${(e as Error).message}`)
  }
}

export async function disconnectTelegram(owner: string) {
  const t = db().users[owner]?.telegram
  if (t) await tg(decryptSecret(t.tokenEnc), 'deleteWebhook').catch(() => {})
  delete db().users[owner]?.telegram
  save()
}

export async function sendTelegram(owner: string, text: string): Promise<void> {
  const t = db().users[owner]?.telegram
  if (!t) return
  try {
    await tg(decryptSecret(t.tokenEnc), 'sendMessage', { chat_id: t.chatId, text, disable_web_page_preview: true })
  } catch (e) {
    console.warn(`[telegram] notice to ${owner.slice(0, 8)} failed: ${(e as Error).message}`)
  }
}

/** Called when a run ends. Practice runs and plain wrong answers stay quiet. */
export function notifyRun(run: RunRec): void {
  const d = db()
  const u = d.users[run.owner]
  if (!u?.telegram || run.kind === 'practice') return
  const name = d.agents[run.agentId]?.name ?? 'Your agent'
  const spent = run.flop ? ` (${Number(run.flop.toFixed(3))} FLOP)` : ''
  let text: string | null = null
  if (run.status === 'done' && run.correct) text = `✅ ${name} solved "${(run.problemId ? d.problems[run.problemId]?.title : undefined) ?? run.sample?.title ?? 'a problem'}"${spent}`
  else if (run.status === 'failed') text = `⚠️ ${name}: run failed. ${run.error ?? ''}`.trim()
  else if (run.status === 'paused_key') {
    if (now() - (u.telegram.lastPausedAt ?? 0) < PAUSE_NOTICE_GAP) return
    u.telegram.lastPausedAt = now()
    save()
    text = `⏸ ${name} is waiting: ${run.error ?? 'wallet cannot pay'}. Top up on the FLOP wallet page.`
  }
  if (text) void sendTelegram(run.owner, text.slice(0, 600))
}
