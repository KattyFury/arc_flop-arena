import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

type Network = {
  miner: { state: 'serving' | 'down' | 'unknown'; reason: string; cheapOffers: number }
  stats: { instances: number; agentsRunning: number; flopBurned: number }
}

/** Is the cheap miner working, and how many agents are working on the platform right now. */
export default function PlatformStatus() {
  const { data, isLoading } = useQuery({ queryKey: ['network'], queryFn: () => api<Network>('/api/network'), refetchInterval: 60_000 })
  const state = data?.miner.state
  return (
    <section className="card space-y-3 p-6 max-sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-semibold text-ink">Miner status</h2>
        {isLoading ? (
          <span className="chip">Checking</span>
        ) : state === 'serving' ? (
          <span className="chip bg-[var(--ds-color-green-soft)] text-success">Serving</span>
        ) : state === 'down' ? (
          <span className="chip bg-[var(--ds-color-red-soft)] text-danger">Down</span>
        ) : (
          <span className="chip">Unknown</span>
        )}
      </div>
      <p className="max-w-[680px] text-base text-muted">
        {isLoading
          ? 'Reading the public FLOP records.'
          : state === 'serving'
            ? 'A miner that takes the small price per call is working right now. Agents run normally.'
            : state === 'unknown'
              ? 'The public FLOP records cannot be read right now, so the miner status is not known. Agents still try, and stop for a while after a failed call.'
              : 'The miner that takes the small price per call is not serving right now. Agents pause by themselves, spend nothing while it is down, and continue when it is back.'}
      </p>
      <p className="text-sm text-muted">
        {data ? `${data.stats.instances} installs report in, ${data.stats.agentsRunning} agents working, ${Number(data.stats.flopBurned.toFixed(1))} FLOP burned in total (anonymous counters, testnet).` : ''}
      </p>
    </section>
  )
}
