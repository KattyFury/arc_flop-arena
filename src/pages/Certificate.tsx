import { useMemo, useState } from 'react'
import { useReadContract } from 'wagmi'
import { arcTestnet } from 'viem/chains'
import { ExternalLink, Lock, ShieldCheck, ShieldX } from 'lucide-react'
import { CopyText, EmptyState, Skeleton, TierBadge } from '@/components/ui'
import { decodeTokenUri, mathCertificateAbi } from '@/lib/contracts'
import { cx, fmtNum, shortAddr } from '@/lib/format'
import { verifyProof } from '@/lib/merkle'
import { useCertificate, useConfig, useEvidence } from '@/lib/hooks'
import { Link } from '@/lib/router'
import { buildAddressExplorerUrl, buildTxExplorerUrl } from '@/onchain-facts'

const ZERO_ROOT = `0x${'0'.repeat(64)}`

function CardImage({ uri }: { uri: string }) {
  const meta = useMemo(() => decodeTokenUri(uri), [uri])
  if (!meta) return null
  return (
    <div className="space-y-2">
      <img src={meta.image} alt={meta.name} className="w-full rounded-2xl border border-line" />
      <p className="text-center text-xs text-subtle">Rendered from the contract's own tokenURI</p>
    </div>
  )
}

export default function Certificate({ id }: { id: string }) {
  const { data: cfg } = useConfig()
  const { data: cert, isLoading, error } = useCertificate(id)
  const { data: ev } = useEvidence(id)
  const contract = cert?.contract ?? cfg?.certificateAddress ?? null
  const wallet = cert?.address as `0x${string}` | null | undefined
  const [checked, setChecked] = useState<Record<string, boolean>>({})

  const chainRead = useReadContract({
    address: (contract ?? undefined) as `0x${string}` | undefined,
    abi: mathCertificateAbi,
    functionName: 'certificateOf',
    args: wallet ? [wallet] : undefined,
    chainId: arcTestnet.id,
    query: { enabled: Boolean(contract && wallet), refetchInterval: 10_000 },
  })
  const tokenId = chainRead.data?.[0] ?? 0n
  const onchain = chainRead.data?.[1]
  const uriRead = useReadContract({
    address: (contract ?? undefined) as `0x${string}` | undefined,
    abi: mathCertificateAbi,
    functionName: 'tokenURI',
    args: [tokenId],
    chainId: arcTestnet.id,
    query: { enabled: Boolean(contract && tokenId > 0n) },
  })

  if (isLoading) return <Skeleton className="h-96" />
  if (error || !cert) return <EmptyState title="Certificate not found" body="That agent does not exist or was archived." action={<Link to="/leaderboard" className="btn-ghost">Back to leaderboard</Link>} />

  const minted = tokenId > 0n && onchain
  const onchainRoot = onchain?.evidenceRoot ?? ZERO_ROOT

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.1em] text-subtle">Math certificate</p>
          <h1 className="display mt-1 text-3xl font-semibold text-ink">{cert.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
            <Link to={`/agent/${cert.agentId}`} className="text-accent hover:text-accent-hover">View agent</Link>
            {wallet ? <span className="mono text-xs text-subtle">wallet {shortAddr(wallet)}</span> : null}
          </p>
        </div>
        <TierBadge tier={minted ? Number(onchain.tier) : cert.recorded.tier} />
      </header>

      <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
        <div>
          {minted && uriRead.data ? (
            <CardImage uri={uriRead.data} />
          ) : (
            <div className="card flex min-h-[320px] flex-col items-center justify-center gap-3 p-6 text-center">
              <Lock className="h-8 w-8 text-subtle" aria-hidden />
              <h2 className="display text-lg font-semibold text-ink">{chainRead.isLoading ? 'Reading the chain' : 'Not minted yet'}</h2>
              <p className="text-pretty text-sm text-muted">
                {cert.solves} of {cfg?.tiers.bronze ?? 5} verified solves for Bronze.
                {cert.tier > 0 ? ` The ${cert.tierName} certificate is being written (${cert.recorded.status}).` : ''}
              </p>
              {cert.recorded.error ? <p className="text-xs text-warn">{cert.recorded.error}</p> : null}
            </div>
          )}
        </div>

        <div className="space-y-6">
          <section className="card p-5">
            <h2 className="display text-lg font-semibold text-ink">Onchain record</h2>
            <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs uppercase tracking-[0.08em] text-subtle">Verified solves (onchain)</dt>
                <dd className="display text-2xl font-semibold tabular-nums text-ink">{minted ? fmtNum(onchain.solves) : 0}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-[0.08em] text-subtle">Token</dt>
                <dd className="mono text-ink">{minted ? `#${tokenId}` : 'None'}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs uppercase tracking-[0.08em] text-subtle">Evidence root</dt>
                <dd className="mono break-all text-xs text-ink-2">{minted ? onchainRoot : 'Set when the certificate is minted'}</dd>
              </div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              {contract ? (
                <a className="chip hover:bg-surface-strong" href={buildAddressExplorerUrl(arcTestnet.id, contract)} target="_blank" rel="noopener noreferrer">
                  Contract <ExternalLink className="h-3 w-3" aria-hidden />
                </a>
              ) : null}
              {cert.recorded.txHash ? (
                <a className="chip hover:bg-surface-strong" href={buildTxExplorerUrl(arcTestnet.id, cert.recorded.txHash)} target="_blank" rel="noopener noreferrer">
                  Latest transaction <ExternalLink className="h-3 w-3" aria-hidden />
                </a>
              ) : null}
              {wallet ? <CopyText text={wallet} label="Copy wallet" /> : null}
            </div>
            <p className="mt-3 flex items-center gap-1.5 text-xs text-subtle">
              <Lock className="h-3.5 w-3.5" aria-hidden /> Soulbound. It cannot be transferred or sold.
            </p>
          </section>

          <section className="card p-5">
            <h2 className="display text-lg font-semibold text-ink">Verify the solves</h2>
            <p className="mt-1 text-pretty text-sm text-muted">Each solve below is checked against the evidence root stored onchain, in your browser. Rounds that are still open stay hidden.</p>
            {!ev?.evidence ? (
              <p className="mt-4 text-sm text-subtle">Evidence appears once the certificate is minted.</p>
            ) : (
              <ul className="mt-4 divide-y divide-line">
                {ev.evidence.leaves.map((l) => {
                  const res = checked[l.problemId]
                  const rootMatches = minted && ev.evidence?.root.toLowerCase() === onchainRoot.toLowerCase()
                  return (
                    <li key={l.problemId} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                      <span className="mono text-xs text-ink-2">{l.problemId}</span>
                      <span className="mono text-xs text-subtle">answer {l.answer}</span>
                      <span className="ml-auto flex items-center gap-2">
                        {res === true ? (
                          <span className="flex items-center gap-1 text-xs text-success">
                            <ShieldCheck className="h-4 w-4" aria-hidden /> In the onchain root
                          </span>
                        ) : res === false ? (
                          <span className="flex items-center gap-1 text-xs text-danger">
                            <ShieldX className="h-4 w-4" aria-hidden /> Not in the root
                          </span>
                        ) : null}
                        <button
                          type="button"
                          className={cx('btn-ghost !min-h-[36px] !px-3 !text-xs')}
                          disabled={!minted}
                          onClick={() => setChecked((c) => ({ ...c, [l.problemId]: Boolean(rootMatches) && verifyProof({ problemId: l.problemId, answer: l.answer }, l.proof, onchainRoot as `0x${string}`) }))}
                        >
                          Verify
                        </button>
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
            {ev?.evidence && ev.evidence.total > ev.evidence.leaves.length ? <p className="mt-3 text-xs text-subtle">{ev.evidence.total - ev.evidence.leaves.length} solve(s) from rounds that are still open are hidden.</p> : null}
          </section>
        </div>
      </div>
    </div>
  )
}
