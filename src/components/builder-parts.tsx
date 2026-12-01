import { Wrench, BookOpen } from 'lucide-react'
import { cx } from '@/lib/format'
import { useModels, useSkills } from '@/lib/hooks'
import type { LoopConfig } from '@/lib/types'
import { Skeleton } from './ui'

export function ModelPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { data, isLoading } = useModels()
  if (isLoading) return <Skeleton className="h-20" />
  return (
    <div role="radiogroup" aria-label="Model" className="grid gap-2 sm:grid-cols-2">
      {data?.models.map((m) => (
        <button
          key={m.id}
          type="button"
          role="radio"
          aria-checked={value === m.id}
          onClick={() => onChange(m.id)}
          className={cx(
            'flex min-h-[56px] flex-col items-start rounded-xl border px-3 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
            value === m.id ? 'border-accent bg-surface-strong' : 'border-line bg-surface hover:bg-surface-strong',
          )}
        >
          <span className="mono text-sm font-medium text-ink">{m.id}</span>
          <span className="mt-0.5 text-[11px] text-subtle">Served by a FLOP testnet miner</span>
        </button>
      ))}
    </div>
  )
}

export function SkillPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const { data, isLoading } = useSkills()
  if (isLoading) return <Skeleton className="h-40" />
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id])
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {data?.skills.map((s) => {
        const on = value.includes(s.id)
        return (
          <li key={s.id}>
            <label className={cx('flex min-h-[56px] cursor-pointer gap-3 rounded-xl border p-3 transition', on ? 'border-accent bg-surface-strong' : 'border-line bg-surface hover:bg-surface-strong')}>
              <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent)]" checked={on} onChange={() => toggle(s.id)} />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                  {s.kind === 'tools' ? <Wrench className="h-3.5 w-3.5 text-accent" aria-hidden /> : <BookOpen className="h-3.5 w-3.5 text-subtle" aria-hidden />}
                  {s.label}
                </span>
                <span className="mt-0.5 block text-pretty text-xs text-muted">{s.description}</span>
              </span>
            </label>
          </li>
        )
      })}
    </ul>
  )
}

function Field({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
      <p className="mt-1 text-xs text-subtle">{hint}</p>
    </div>
  )
}

export function LoopSettings({ value, onChange }: { value: LoopConfig; onChange: (l: LoopConfig) => void }) {
  const set = <K extends keyof LoopConfig>(k: K, v: LoopConfig[K]) => onChange({ ...value, [k]: v })
  const num = (k: 'maxSteps' | 'votes' | 'maxTokensPerRun', min: number, max: number, step = 1) => (
    <input className="input tabular-nums" type="number" min={min} max={max} step={step} value={value[k]} onChange={(e) => set(k, Math.min(max, Math.max(min, Number(e.target.value) || min)))} />
  )
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Max steps" hint="Model turns allowed per attempt. Each turn is a paid call.">
        {num('maxSteps', 2, 6)}
      </Field>
      <Field label="Votes" hint="Independent attempts; the majority answer wins. Costs more.">
        {num('votes', 1, 3)}
      </Field>
      <Field label="Token budget per run" hint="The run stops when it is used up.">
        {num('maxTokensPerRun', 2000, 20000, 1000)}
      </Field>
      <label className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl border border-line bg-surface p-3 sm:col-span-2">
        <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent)]" checked={value.verifyBeforeSubmit} onChange={(e) => set('verifyBeforeSubmit', e.target.checked)} />
        <span>
          <span className="block text-sm font-semibold text-ink">Verify before submitting</span>
          <span className="block text-xs text-muted">The first answer is held back and the agent must re-check it before it counts. Costs at least one more paid call.</span>
        </span>
      </label>
    </div>
  )
}
