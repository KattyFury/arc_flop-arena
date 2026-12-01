import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import { useAuth } from './auth'
import type { AgentView, AppConfig, ArenaView, BatchView, CertSummary, LeaderRow, ModelInfo, ProblemView, RunView, SkillInfo, LoopConfig } from './types'

export const useConfig = () => useQuery({ queryKey: ['config'], queryFn: () => api<AppConfig>('/api/config'), refetchInterval: 30_000 })

export const useSiteStats = () =>
  useQuery({ queryKey: ['stats'], queryFn: () => api<{ agents: number; activeAgents: number; verifiedSolves: number; certificates: number; batches: number }>('/api/stats'), refetchInterval: 15_000 })

export function useArena() {
  const { address } = useAuth()
  return useQuery({ queryKey: ['arena', address ?? null], queryFn: () => api<ArenaView>('/api/arena'), refetchInterval: 8_000 })
}

export const useArenaHistory = () =>
  useQuery({ queryKey: ['arena-history'], queryFn: () => api<{ history: Array<{ batch: BatchView; problems: ProblemView[] }> }>('/api/arena/history'), refetchInterval: 60_000 })

export function useMyAgents() {
  const { me } = useAuth()
  return useQuery({ queryKey: ['my-agents', me?.address], queryFn: () => api<{ agents: AgentView[] }>('/api/agents'), enabled: Boolean(me), refetchInterval: 5_000 })
}

export const useAgent = (id: string | undefined) =>
  useQuery({ queryKey: ['agent', id], queryFn: () => api<{ agent: AgentView }>(`/api/agents/${id}`), enabled: Boolean(id), refetchInterval: 6_000, retry: false })

export const useAgentRuns = (id: string | undefined) =>
  useQuery({ queryKey: ['agent-runs', id], queryFn: () => api<{ runs: RunView[] }>(`/api/agents/${id}/runs?limit=30`), enabled: Boolean(id), refetchInterval: 6_000 })

export const useRun = (id: string | null) =>
  useQuery({
    queryKey: ['run', id],
    queryFn: () => api<{ run: RunView }>(`/api/runs/${id}`),
    enabled: Boolean(id),
    refetchInterval: (q) => {
      const s = q.state.data?.run.status
      return s === 'done' || s === 'failed' || s === 'cancelled' ? false : 1_500
    },
  })

export const useModels = () => useQuery({ queryKey: ['models'], queryFn: () => api<{ models: ModelInfo[]; gateway: string; liveOk: boolean; error: string | null }>('/api/models'), staleTime: 60_000 })

export const useSkills = () =>
  useQuery({
    queryKey: ['skills'],
    queryFn: () => api<{ skills: SkillInfo[]; templates: Array<{ id: string; label: string; prompt: string }>; defaults: { loop: LoopConfig; skills: string[] } }>('/api/skills'),
    staleTime: 300_000,
  })

export const useLeaderboard = () => useQuery({ queryKey: ['leaderboard'], queryFn: () => api<{ rows: LeaderRow[] }>('/api/leaderboard'), refetchInterval: 15_000 })

export const useCertificate = (id: string | undefined) =>
  useQuery({
    queryKey: ['certificate', id],
    queryFn: () => api<CertSummary & { agentId: string; name: string; address: string | null; contract: string | null }>(`/api/agents/${id}/certificate`),
    enabled: Boolean(id),
    refetchInterval: 8_000,
    retry: false,
  })

export const useEvidence = (id: string | undefined) =>
  useQuery({
    queryKey: ['evidence', id],
    queryFn: () => api<{ evidence: { root: `0x${string}`; total: number; leaves: Array<{ problemId: string; answer: string; proof: `0x${string}`[] }> } | null }>(`/api/agents/${id}/evidence`),
    enabled: Boolean(id),
  })
