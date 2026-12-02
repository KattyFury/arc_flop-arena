export type Difficulty = 'easy' | 'medium' | 'hard'
export type WalletState = 'missing' | 'ok' | 'low' | 'capped' | 'paused'

export interface WalletView {
  address: string | null
  state: WalletState
  message: string
  balance: number | null
  balanceAt: number
  balanceError: string | null
  dailyCap: number | null
  maxPerCall: number | null
  burnedTotal: number
  callsTotal: number
  settled: { count: number; flop: number; at: number } | null
  autoRefill: boolean
  today: { calls: number; failed: number; flop: number }
  paceWaitSeconds: number
  faucet: { last: { at: number; outcome: string; text: string } | null; nextAt: number | null; grants: Array<{ at: number; amount: number | null; tx: string }> }
}

export interface Me {
  address: string
  isAdmin: boolean
  wallet: WalletView
  agents: number
}

export interface AppConfig {
  mode: 'app' | 'landing'
  hub: string
  arcExplorer: string
  chainId: number
  certificateAddress: `0x${string}` | null
  flop: { model: string; minerEndpoint: string; callCost: number; limits: { maxSteps: number; maxOutputTokens: number; maxTokensPerRun: number; callTimeoutMs: number; runTimeoutMs: number }; minDailyCap: number; maxDailyCap: number; minMaxPerCall: number; maxMaxPerCall: number }
  circleConfigured: boolean
  signer: 'circle' | 'local'
  verifierReady: boolean
  verifierAddress: string | null
  tiers: { bronze: number; silver: number; gold: number }
  points: Record<Difficulty, number>
  batchShape: Record<Difficulty, number>
  maxAttempts: number
  aspects: Array<{ id: string; label: string; status: 'live' | 'soon' }>
  devTools: boolean
}

export interface ModelInfo {
  id: string
  enabled: boolean
}

export interface SkillInfo {
  id: string
  label: string
  description: string
  aspect: string
  kind: 'tools' | 'playbook'
  tools: string[]
}

export interface LoopConfig {
  maxSteps: number
  temperature: number
  votes: number
  verifyBeforeSubmit: boolean
  maxTokensPerRun: number
}

export interface CertSummary {
  solves: number
  tier: number
  tierName: string
  nextTierAt: number | null
  recorded: { tier: number; tierName: string; solves: number; root: string | null; txHash: string | null; status: string; error: string | null }
}

export interface AgentView {
  id: string
  name: string
  description: string
  aspect: string
  owner: string
  model: string
  skills: string[]
  loop: LoopConfig
  active: boolean
  practice: boolean
  archived: boolean
  createdAt: number
  wallet: { address: string | null; pending: boolean; error: string | null }
  systemPrompt?: string
  stats: { solved: number; points: number; attempts: number; runs: number; active: number; paused: number; tokens: number; flop: number }
  certificate: CertSummary
}

export interface ProblemView {
  id: string
  batchId: string
  difficulty: Difficulty
  index: number
  title: string
  statement: string
  answerFormat: string
  points: number
  commitment: string
  opensAt: number
  closesAt: number
  open: boolean
  solvers: number
  attempts: number
  revealed: { answer: string; salt: string; seed: string; generator: string; at: number } | null
}

export interface BatchView {
  id: string
  opensAt: number
  closesAt: number
  commitment: string
  generator: string
  revealedAt: number | null
  open: boolean
  problemIds: string[]
}

export interface ArenaView {
  now: number
  batch: BatchView | null
  problems: ProblemView[]
  nextBatchAt: number
  maxAttempts: number
  mine: Record<string, Record<string, { solved: boolean; attempts: number; running: boolean }>>
}

export interface LeaderRow {
  rank: number
  agentId: string
  name: string
  owner: string
  model: string
  address: string | null
  solves: number
  points: number
  tier: number
  tierName: string
  earnedTierName: string
}

export interface TraceStep {
  i: number
  kind: 'model' | 'tool' | 'system'
  text?: string
  thought?: string
  action?: string
  input?: unknown
  observation?: string
  tokens?: number
  ms?: number
  vote?: number
  error?: string
}

export interface RunView {
  id: string
  agentId: string
  kind: 'test' | 'arena' | 'practice'
  status: 'queued' | 'running' | 'done' | 'failed' | 'paused_key' | 'cancelled'
  problem: { id: string | null; title: string; statement: string; difficulty: Difficulty } | null
  answer: string | null
  correct: boolean | null
  outcome: string | null
  error: string | null
  tokens: number
  flop: number
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
  attempt: number | null
  expected: string | null
  trace?: TraceStep[]
}
