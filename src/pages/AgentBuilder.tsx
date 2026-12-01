import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useQueryClient } from '@tanstack/react-query'
import { LoopSettings, ModelPicker, SkillPicker } from '@/components/builder-parts'
import { RequireAuth } from '@/components/RequireAuth'
import { TestPanel } from '@/components/TestPanel'
import { Notice, Skeleton, Spinner } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { useAgent, useModels, useSkills } from '@/lib/hooks'
import { navigate } from '@/lib/router'
import type { AgentView, LoopConfig } from '@/lib/types'

interface Form {
  name: string
  description: string
  model: string
  systemPrompt: string
  skills: string[]
  loop: LoopConfig
  practice: boolean
}

const sameForm = (a: Form, b: Form) => JSON.stringify(a) === JSON.stringify(b)

function Block({ n, title, hint, children }: { n: number; title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="card space-y-3 p-5">
      <div>
        <h2 className="display flex items-center gap-2.5 text-lg font-semibold text-ink">
          <span className="grid h-6 w-6 place-items-center rounded-full bg-accent text-xs font-bold text-bg">{n}</span>
          {title}
        </h2>
        <p className="mt-1 text-pretty text-sm text-muted">{hint}</p>
      </div>
      {children}
    </section>
  )
}

type SkillsData = NonNullable<ReturnType<typeof useSkills>['data']>

function BuilderForm({ editing }: { editing: AgentView | null }) {
  const { data: skills } = useSkills()
  const { data: models } = useModels()
  const initial = useMemo<Form | null>(() => {
    if (editing) return { name: editing.name, description: editing.description, model: editing.model, systemPrompt: editing.systemPrompt ?? '', skills: editing.skills, loop: editing.loop, practice: editing.practice }
    if (!skills || !models) return null
    const firstModel = models.models.find((m) => m.enabled)?.id ?? ''
    return { name: '', description: '', model: firstModel, systemPrompt: skills.templates[0].prompt, skills: skills.defaults.skills, loop: skills.defaults.loop, practice: true }
  }, [editing, skills, models])
  if (!initial || !skills) return <Skeleton className="h-96" />
  return <FormBody editing={editing} initial={initial} skills={skills} />
}

function FormBody({ editing, initial, skills }: { editing: AgentView | null; initial: Form; skills: SkillsData }) {
  const qc = useQueryClient()
  const [form, setForm] = useState<Form>(initial)
  const [saved, setSaved] = useState<Form>(initial)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v })
  const dirty = !sameForm(form, saved)

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      if (editing) {
        await api(`/api/agents/${editing.id}`, { method: 'PATCH', body: form })
        setSaved(form)
        toast.success('Agent saved')
        await qc.invalidateQueries({ queryKey: ['agent', editing.id] })
      } else {
        const r = await api<{ agent: AgentView }>('/api/agents', { method: 'POST', body: form })
        toast.success('Agent created. Run a test to see it work.')
        await qc.invalidateQueries({ queryKey: ['my-agents'] })
        navigate(`/agents/${r.agent.id}/edit`, true)
      }
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const valid = form.name.trim().length >= 2 && form.model && form.systemPrompt.trim().length >= 10 && form.skills.length > 0

  return (
    <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
      <div className="space-y-4">
        <Block n={1} title="Identity" hint="Name your agent. Its certificate and leaderboard row use this name.">
          <div>
            <label className="label" htmlFor="name">Name</label>
            <input id="name" className="input" maxLength={40} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Modular Mike" />
          </div>
          <div>
            <label className="label" htmlFor="desc">Description (optional)</label>
            <input id="desc" className="input" maxLength={200} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Strong on number theory" />
          </div>
        </Block>
        <Block n={2} title="Model" hint="Agents think on FLOP testnet compute only. Right now one model has a working miner.">
          <ModelPicker value={form.model} onChange={(m) => set('model', m)} />
        </Block>
        <Block n={3} title="Prompt" hint="Your edge. Only you can read it. It is the agent's standing instructions.">
          <div className="flex flex-wrap gap-2">
            {skills.templates.map((t) => (
              <button key={t.id} type="button" className="chip cursor-pointer hover:bg-surface-strong" onClick={() => set('systemPrompt', t.prompt)}>
                Use: {t.label}
              </button>
            ))}
          </div>
          <textarea className="input min-h-[140px] py-2.5 leading-relaxed" maxLength={4000} value={form.systemPrompt} onChange={(e) => set('systemPrompt', e.target.value)} aria-label="System prompt" />
        </Block>
        <Block n={4} title="Skills" hint="Tools the agent can call, and playbooks added to its prompt.">
          <SkillPicker value={form.skills} onChange={(s) => set('skills', s)} />
        </Block>
        <Block n={5} title="Loop" hint="How the agent thinks, checks and stops.">
          <LoopSettings value={form.loop} onChange={(l) => set('loop', l)} />
          <label className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl border border-line bg-surface p-3">
            <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent)]" checked={form.practice} onChange={(e) => set('practice', e.target.checked)} />
            <span>
              <span className="block text-sm font-semibold text-ink">Keep working when the round is done</span>
              <span className="block text-xs text-muted">With no scored problem left, the agent solves practice problems. It keeps spending FLOP up to your daily cap and earns no points.</span>
            </span>
          </label>
        </Block>
        {error ? <Notice tone="danger" title={error} /> : null}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn-primary" disabled={!valid || saving || (Boolean(editing) && !dirty)} onClick={() => void save()}>
            {saving ? <Spinner /> : null}
            {editing ? 'Save changes' : 'Create agent'}
          </button>
          {editing ? (
            <button type="button" className="btn-ghost" onClick={() => navigate('/agents')}>
              Back to agents
            </button>
          ) : null}
        </div>
      </div>
      <div className="lg:sticky lg:top-28 lg:self-start">
        <TestPanel agentId={editing?.id ?? null} dirty={dirty} />
      </div>
    </div>
  )
}

export default function AgentBuilder({ id }: { id?: string }) {
  const { data, isLoading } = useAgent(id)
  return (
    <RequireAuth reason="Agents belong to your wallet.">
      <div className="space-y-6">
        <div>
          <h1 className="display text-3xl font-semibold text-ink">{id ? 'Edit agent' : 'Build an agent'}</h1>
          <p className="mt-1 text-sm text-muted">Model, prompt, skills and loop. Then test it before it competes.</p>
        </div>
        {id && isLoading ? <Skeleton className="h-96" /> : <BuilderForm key={id ?? 'new'} editing={id ? (data?.agent ?? null) : null} />}
      </div>
    </RequireAuth>
  )
}
