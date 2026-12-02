/** Telegram control: the owner steers their agents and wallet by chatting with their own bot (webhook). */
import { timingSafeEqual } from 'node:crypto'
import { parseLoop, startTestRun } from './actions'
import { MAX_DAILY_CAP, MAX_MAX_PER_CALL, MIN_DAILY_CAP, MIN_MAX_PER_CALL, claimRefill, ensureWallet, maxPerCallOf, spentToday, walletState } from './flop'
import { settledCached } from './settlement'
import { sendTelegram } from './notify'
import { cancelAgentRuns, hooks, resumeOwner } from './queue'
import { db, save, type AgentRec } from './store'
import { HttpError } from './util'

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

/** Entry point for POST /api/telegram/:hook. Only the secret path, the secret header and the saved chat are accepted. */
export async function handleTelegramUpdate(hook: string, secretHeader: string | undefined, update: any): Promise<{ ok: true }> {
  const owner = Object.values(db().users).find((u) => u.telegram?.hook === hook)
  const t = owner?.telegram
  const a = Buffer.from(secretHeader ?? '')
  const b = Buffer.from(t?.secret ?? '')
  if (!owner || !t || a.length !== b.length || !timingSafeEqual(a, b)) throw new HttpError(404, 'Not found', 'not_found')
  const msg = update?.message
  if (!msg?.text || String(msg.chat?.id) !== t.chatId) return { ok: true }
  let reply: string
  try {
    reply = await command(owner.address, String(msg.text).slice(0, 4500))
  } catch (e) {
    reply = e instanceof HttpError || e instanceof Error ? e.message : 'Something went wrong.'
  }
  await sendTelegram(owner.address, reply.slice(0, 3500))
  return { ok: true }
}
