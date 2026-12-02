/** Telegram notices to the agent's owner. Each owner brings their own bot (token from @BotFather). */
import { callCost, ensureWallet, refreshBalance } from './flop'
import { refreshSettled } from './settlement'
import { db, now, save, type RunRec } from './store'
import { decryptSecret, encryptSecret } from './util'

const API = 'https://api.telegram.org'
const PAUSE_NOTICE_GAP = 6 * 3600_000

export async function tg<T>(token: string, method: string, body?: unknown, timeoutMs = 15_000): Promise<T> {
  const r = await fetch(`${API}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string }
  if (!j.ok) throw new Error(j.description ?? `Telegram answered ${r.status}`)
  return j.result as T
}

/** Checks the token, finds the chat (the owner must have sent /start to the bot) and saves both. */
export async function connectTelegram(owner: string, token: string, chatId?: string) {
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
  // The install asks Telegram for new messages itself, so it needs no public address.
  await tg(token, 'deleteWebhook').catch(() => {})
  const seen = await tg<Array<{ update_id: number }>>(token, 'getUpdates', { limit: 100 }).catch(() => [])
  const offset = seen.length ? Math.max(...seen.map((u) => u.update_id)) + 1 : undefined
  await tg(token, 'sendMessage', { chat_id: chat, text: 'Flop Arena connected. I message you when an agent solves a problem, fails, or runs out of FLOP. Send /help to control your agents.' })
  db().users[owner].telegram = { tokenEnc: encryptSecret(token), chatId: chat, bot: me.username, offset }
  save()
  return { bot: me.username }
}

/**
 * Operator shortcut: ARENA_BOT_TOKEN + ARENA_BOT_OWNER (wallet address) + ARENA_BOT_CHAT connect the owner's
 * bot once at start, so the token never has to be typed into a browser. Skipped when that owner already has a bot.
 */
export async function bindOwnerBot() {
  const { ARENA_BOT_TOKEN: token, ARENA_BOT_OWNER: owner, ARENA_BOT_CHAT: chat } = process.env
  if (!token || !owner) return
  const addr = owner.toLowerCase()
  if (!db().users[addr] || db().users[addr].telegram) return
  try {
    const r = await connectTelegram(addr, token, chat)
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

const day = (t: number) => new Date(t).toISOString().slice(0, 10)
const flop = (n: number | null | undefined) => (n == null ? '?' : String(Number(n.toFixed(3))))

/** Once a day, shortly after 01:00 UTC: what was burned yesterday, what is left, what the chain settled. */
export async function dailyReports(): Promise<void> {
  const t = new Date(now())
  if (t.getUTCHours() < 1) return
  const today = day(now())
  for (const u of Object.values(db().users)) {
    const tg = u.telegram
    if (!tg || tg.lastReportDay === today || !u.flop) continue
    tg.lastReportDay = today
    save()
    const w = await ensureWallet(u.address)
    const y = w.spend[day(now() - 86_400_000)] ?? { calls: 0, failed: 0, flop: 0 }
    await refreshBalance(u.address)
    const s = await refreshSettled(w.address)
    await sendTelegram(
      u.address,
      [
        `Daily report (UTC ${day(now() - 86_400_000)})`,
        `Burned yesterday: ${flop(y.flop)} FLOP in ${y.calls} calls${y.failed ? ` (+${y.failed} failed)` : ''}`,
        `Burned in total: ${flop(w.totals?.flop ?? 0)} FLOP`,
        `Settled on chain: ${s ? `${s.count} sessions, ${flop(s.flop)} FLOP` : 'not known yet'}`,
        `Balance: ${flop(w.balance)} FLOP`,
      ].join('\n'),
    )
  }
}

/** The faucet could not refill an empty wallet: say so (at most every 6 hours). */
export async function notifyFaucetBlocked(owner: string): Promise<void> {
  const u = db().users[owner]
  const w = u?.flop
  if (!u?.telegram || !w || w.balance === undefined || w.balance >= callCost()) return
  if (w.faucet.last?.outcome === 'accepted') return
  if (now() - (u.telegram.lastFaucetNoticeAt ?? 0) < PAUSE_NOTICE_GAP) return
  u.telegram.lastFaucetNoticeAt = now()
  save()
  await sendTelegram(owner, `Your wallet is empty and the faucet did not refill it: ${w.faucet.last?.text ?? 'no answer'}. Agents wait. Send FLOP to ${w.address} or try /claim later.`)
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
