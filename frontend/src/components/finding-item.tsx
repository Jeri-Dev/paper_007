import { ArrowRightLeftIcon } from 'lucide-react'
import { SourceList } from '@/components/source-link'
import { CheckLabel, SeverityBadge, VerdictBadge } from '@/components/verdict'
import { useDossier } from '@/hooks/use-dossier'
import type { Claim, Finding } from '@/lib/api'
import { cn } from '@/lib/utils'

/** Clickable claim id that opens the claim in the Claims tab. */
export function ClaimRef({ claimId, className }: { claimId: string; className?: string }) {
  const { claimsById, showClaim } = useDossier()
  const claim = claimsById.get(claimId)
  return (
    <button
      type="button"
      onClick={() => showClaim(claimId)}
      title={claim?.statement ?? 'Show the claim'}
      className={cn(
        'rounded-sm font-mono text-[11px] text-teal-300/90 underline decoration-teal-300/30 underline-offset-4 outline-none hover:decoration-teal-300 focus-visible:ring-2 focus-visible:ring-teal-300/50',
        className,
      )}
    >
      {claimId}
    </button>
  )
}

/** A contradiction between two claims, shown side by side. */
const isContradiction = (finding: Finding) => finding.verdict === 'contradicted' && finding.claimIds.length >= 2

type FindingItemProps = {
  finding: Finding
  /** Show which claims it affects (hidden inside a claim card, where it's obvious). */
  showClaims?: boolean
  compact?: boolean
}

export function FindingItem({ finding, showClaims = true, compact = false }: FindingItemProps) {
  const { claimsById } = useDossier()
  const pairs = isContradiction(finding)
    ? finding.claimIds.slice(0, 2).map((id) => ({ id, claim: claimsById.get(id) }))
    : null

  return (
    <article
      id={`finding-${finding.id}`}
      aria-label={finding.title}
      className={cn('min-w-0 scroll-mt-28 rounded-xl border border-white/10 bg-white/[0.02]', compact ? 'p-3' : 'p-4')}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <CheckLabel check={finding.check} />
        <SeverityBadge severity={finding.severity} />
        <VerdictBadge verdict={finding.verdict} />
        <span className="ml-auto font-mono text-[11px] text-muted-foreground/70">{finding.id}</span>
      </div>
      <h4 className="mt-2 text-sm leading-snug font-medium text-pretty text-foreground">{finding.title}</h4>
      <p className="mt-1 text-sm leading-relaxed text-pretty text-muted-foreground">{finding.detail}</p>

      {pairs && <ContradictionPair pairs={pairs} />}

      {showClaims && !pairs && (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {finding.claimIds.length === 0 ? (
            <span className="rounded-md border border-white/10 px-1.5 py-px text-[11px]">Paper-level</span>
          ) : (
            <>
              <span>{finding.claimIds.length === 1 ? 'Claim' : 'Claims'}</span>
              {finding.claimIds.map((id) => (
                <ClaimRef key={id} claimId={id} />
              ))}
            </>
          )}
        </p>
      )}

      <SourceList sources={finding.sources} className="mt-3" />
    </article>
  )
}

function ContradictionPair({ pairs }: { pairs: { id: string; claim: Claim | undefined }[] }) {
  return (
    <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-stretch">
      {pairs.map(({ id, claim }, i) => (
        <div key={id} className={cn('contents')}>
          {i === 1 && (
            <span className="flex items-center justify-center text-rose-300/80" aria-hidden>
              <ArrowRightLeftIcon className="size-4 rotate-90 sm:rotate-0" />
            </span>
          )}
          <div className="min-w-0 rounded-lg border border-rose-400/20 bg-rose-400/[0.04] p-3">
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <ClaimRef claimId={id} />
              {claim && <span>p. {claim.page}</span>}
            </p>
            <p className="mt-1 text-sm leading-snug text-pretty text-foreground/90">{claim?.statement ?? 'Claim not found in the report.'}</p>
          </div>
        </div>
      ))}
    </div>
  )
}
