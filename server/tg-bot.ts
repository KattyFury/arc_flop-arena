/** Telegram control: the owner steers their agents and wallet by chatting with their own bot (long polling, no public address needed). */
import { parseLoop, startTestRun } from './actions'
import { MAX_DAILY_CAP, MAX_MAX_PER_CALL, MIN_DAILY_CAP, MIN_MAX_PER_CALL, claimRefill, ensureWallet, maxPerCallOf, spentToday, walletState } from './flop'
import { settledCached } from './settlement'
import { sendTelegram, tg } from './notify'
import { cancelAgentRuns, hooks, resumeOwner } from './queue'
import { db, save, type AgentRec } from './store'
import { HttpError, decryptSecret } from './util'

const HELP = `Commands (N = agent number from /agents)
/status  wallet and what is running
/agents  your agents
/run N [easy|medium|hard]  one test problem
/last N  latest run of agent N
/on N|all  start autoplay
/off N|all  stop autoplay and cancel its runs
/set N steps|votes|verify|practice VALUE
/prompt N TEXT  new system prompt
/claim  ask the faucet for FLOP
/cap X  daily FLOP cap
/maxcall X  highest price per call you accept`

const mine = (owner: string) =>
  Object.values(db().agents)
    .filter((a) => a.owner === owner && !a.archived)
    .sort((a, b) => a.createdAt - b.createdAt)

function pick(owner: string, arg: string | undefined): AgentRec {
  const list = mine(owner)
  const a = /^\d+$/.test(arg ?? '') ? list[Number(arg) - 1] : list.find((x) => x.name.toLowerCase() === (arg ?? '').toLowerCase())
  if (!a) throw new Error('No such agent. Send /agents for the numbers.')
  return a
}

const flopStr = (n: number | null | undefined) => (n == null ? '?' : String(Number(n.toFixed(3))))
const bool = (s: string) => ['on', 'yes', 'true', '1'].includes(s.toLowerCase())

async function command(owner: string, text: string): Promise<string> {
  const [raw, ...args] = text.trim().split(/\s+/)
  const cmd = raw.toLowerCase().replace(/@\w+$/, '')
  const d = db()
  switch (cmd) {
    case '/start':
    case '/help':
      return HELP
    case '/status': {
      const w = await ensureWallet(owner)
      const ws = walletState(owner)
      const running = Object.values(d.runs).filter((r) => r.owner === owner && (r.status === 'running' || r.status === 'queued')).length
      const waiting = Object.values(d.runs).filter((r) => r.owner === owner && r.status === 'paused_key').length
      return [
        `Wallet: ${ws.state}. ${ws.message}`,
        `Balance ${flopStr(w.balance)} FLOP. Today ${flopStr(spentToday(w).flop)} of ${w.dailyCap} FLOP. Burned in total ${flopStr(w.totals?.flop ?? 0)}.`,
        `Settled on chain: ${settledCached(w.address) ? `${settledCached(w.address)!.count} sessions, ${flopStr(settledCached(w.address)!.flop)} FLOP` : "not known yet"}. Price limit ${maxPerCallOf(w)} per call.`,
        `Agents ${mine(owner).length}, running ${running}, waiting for FLOP ${waiting}.`,
      ].join('\n')
    }
    case '/agents': {
      const list = mine(owner)
      if (!list.length) return 'No agents yet. Create one on the website or through the API.'
      return list.map((a, i) => `${i + 1}. ${a.name}: autoplay ${a.active ? 'on' : 'off'}${a.practice ? ', practice' : ''}, steps ${a.loop.maxSteps}, votes ${a.loop.votes}, verify ${a.loop.verifyBeforeSubmit ? 'on' : 'off'}`).join('\n')
    }
    case '/run': {
      const a = pick(owner, args[0])
      startTestRun(a, args[1])
      return `Started a ${args[1] ?? 'easy'} test for ${a.name}. I will message you when it ends.`
    }
    case '/last': {
      const a = pick(owner, args[0])
      const r = Object.values(d.runs).filter((x) => x.agentId === a.id).sort((x, y) => y.createdAt - x.createdAt)[0]
      if (!r) return `${a.name} has no runs yet.`
      return `${a.name}: ${r.status}${r.correct === undefined || r.correct === null ? '' : r.correct ? ', correct' : ', wrong'}${r.answer ? `, answer ${r.answer}` : ''}, ${flopStr(r.flop ?? 0)} FLOP${r.error ? `. ${r.error}` : ''}`
    }
    case '/on':
    case '/off': {
      const on = cmd === '/on'
      const list = args[0] === 'all' ? mine(owner) : [pick(owner, args[0])]
      for (const a of list) {
        a.active = on
        if (!on) cancelAgentRuns(a.id)
      }
      save()
      if (on) hooks.onIdle?.()
      return `${list.map((a) => a.name).join(', ')}: autoplay ${on ? 'on' : 'off'}`
    }
    case '/set': {
      const a = pick(owner, args[0])
      const key = (args[1] ?? '').toLowerCase()
      const val = args[2] ?? ''
      if (key === 'steps') a.loop = parseLoop({ maxSteps: val }, a.loop)
      else if (key === 'votes') a.loop = parseLoop({ votes: val }, a.loop)
      else if (key === 'verify') a.loop = parseLoop({ verifyBeforeSubmit: bool(val) }, a.loop)
      else if (key === 'practice') a.practice = bool(val)
      else throw new Error('Use: /set N steps|votes|verify|practice VALUE')
      save()
      return `${a.name}: steps ${a.loop.maxSteps}, votes ${a.loop.votes}, verify ${a.loop.verifyBeforeSubmit ? 'on' : 'off'}, practice ${a.practice ? 'on' : 'off'}`
    }
    case '/prompt': {
      const a = pick(owner, args[0])
      const p = args.slice(1).join(' ').trim()
      if (p.length < 10 || p.length > 4000) throw new Error('The prompt must be 10-4000 characters.')
      a.systemPrompt = p
      save()
      return `${a.name}: new prompt saved.`
    }
    case '/claim': {
      await ensureWallet(owner)
      const msg = await claimRefill(owner, true)
      if (walletState(owner).state === 'ok') resumeOwner(owner)
      return msg
    }
    case '/cap': {
      const w = await ensureWallet(owner)
      const cap = Number(args[0])
      if (!Number.isFinite(cap) || cap < MIN_DAILY_CAP || cap > MAX_DAILY_CAP) throw new Error(`Daily cap must be ${MIN_DAILY_CAP}-${MAX_DAILY_CAP} FLOP.`)
      w.dailyCap = cap
      save()
      if (walletState(owner).state === 'ok') resumeOwner(owner)
      return `Daily cap is now ${cap} FLOP.`
    }
    case '/maxcall': {
      const w = await ensureWallet(owner)
      const m = Number(args[0])
      if (!Number.isFinite(m) || m < MIN_MAX_PER_CALL || m > MAX_MAX_PER_CALL) throw new Error(`The price limit must be ${MIN_MAX_PER_CALL}-${MAX_MAX_PER_CALL} FLOP per call.`)
      w.maxPerCall = m
      w.pausedUntil = 0
      save()
      if (walletState(owner).state === 'ok') resumeOwner(owner)
      return `Price limit is now ${m} FLOP per call.`
    }
    default:
      return 'Unknown command. Send /help.'
  }
}

/** One incoming Telegram update from an owner's own chat. */
export async function handleTelegramUpdate(owner: string, update: any): Promise<void> {
  const t = db().users[owner]?.telegram
  const msg = update?.message
  if (!t || !msg?.text || String(msg.chat?.id) !== t.chatId) return
  let reply: string
  try {
    reply = await command(owner, String(msg.text).slice(0, 4500))
  } catch (e) {
    reply = e instanceof HttpError || e instanceof Error ? e.message : 'Something went wrong.'
  }
  await sendTelegram(owner, reply.slice(0, 3500)).catch(() => {})
}

const polling = new Set<string>()

async function pollOwner(owner: string) {
  polling.add(owner)
  let wait = 2000
  while (db().users[owner]?.telegram) {
    const t = db().users[owner].telegram!
    try {
      const updates = await tg<Array<{ update_id: number }>>(decryptSecret(t.tokenEnc), 'getUpdates', { offset: t.offset, timeout: 25, allowed_updates: ['message'] }, 40_000)
      wait = 2000
      for (const u of updates) {
        t.offset = u.update_id + 1
        save()
        await handleTelegramUpdate(owner, u)
      }
    } catch (e) {
      if (/webhook/i.test((e as Error).message)) await tg(decryptSecret(t.tokenEnc), 'deleteWebhook').catch(() => {})
      await new Promise((r) => setTimeout(r, wait))
      wait = Math.min(wait * 2, 60_000)
    }
  }
  polling.delete(owner)
}

/** Long-polls Telegram for every owner with a bot (new connections are picked up within 5 s). */
export function startTelegramPolling() {
  setInterval(() => {
    for (const [owner, u] of Object.entries(db().users)) if (u.telegram && !polling.has(owner)) void pollOwner(owner)
  }, 5000).unref?.()
}
