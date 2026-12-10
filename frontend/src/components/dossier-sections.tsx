// The seven sections of the v4 dossier (CONTRACT v4.2), in the brief's order.

import type { ReactNode } from 'react'
import { CircleCheckIcon, CircleSlashIcon, CircleXIcon, FileQuestionIcon, LinkIcon, TriangleAlertIcon, type LucideIcon } from 'lucide-react'
import { CitationList, SourceLink } from '@/components/source-link'
import { VerdictBadge, VerdictBar } from '@/components/verdict'
import { useDossier } from '@/hooks/use-dossier'
import { safeHttpUrl, type Citation, type ClaimVerification, type DataCodeCheck, type MainClaim, type ReferenceLookupV4, type ReportingGaps } from '@/lib/api'
import { claimCitation, SECTION_TITLES, sectionId } from '@/lib/dossier'
import { EVIDENCE_KIND_LABELS, VERDICT_STYLES } from '@/lib/labels'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** A numbered section of the dossier: "03 Evidence verification". */
export function DossierSection({ n, note, children, className }: { n: number; note?: ReactNode; children: ReactNode; className?: string }) {
  const { t } = useT()
  const id = sectionId(n)
  return (
    <section aria-labelledby={`${id}-title`} id={id} className={cn('scroll-mt-4 border-t border-white/[0.07] pt-6 sm:pt-7', className)}>
      <header className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-mono text-xs text-teal-300/80 tabular-nums" aria-hidden>
          {String(n).padStart(2, '0')}
        </span>
        <h2 id={`${id}-title`} className="text-lg font-semibold tracking-tight text-foreground sm:text-xl">
          <span className="sr-only">{n}. </span>
          {t(SECTION_TITLES[n - 1])}
        </h2>
        {note && <span className="text-xs text-muted-foreground">{note}</span>}
      </header>
      {children}
    </section>
  )
}

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length

// --- 1 Summary ---

export function SummarySection({ summary }: { summary: string }) {
  const { tp, t } = useT()
  const words = wordCount(summary)
  return (
    <DossierSection n={1} note={tp(words, 'word', 'words')}>
      {summary.trim() ? (
        <p className="max-w-prose text-[15px] leading-relaxed text-pretty text-foreground/85">{summary}</p>
      ) : (
        <Empty>{t('No summary was produced.')}</Empty>
      )}
    </DossierSection>
  )
}

// --- 2 Main claims ---

export function MainClaimsSection({ claims, verdicts }: { claims: MainClaim[]; verdicts: Map<string, ClaimVerification> }) {
  const { paperFormat } = useDossier()
  const { t, tp } = useT()
  return (
    <DossierSection n={2} note={tp(claims.length, 'main claim', 'main claims')}>
      {claims.length === 0 ? (
        <Empty>{t('No main claims could be identified in the paper.')}</Empty>
      ) : (
        <ol className="space-y-2.5">
          {claims.map((claim) => {
            const verification = verdicts.get(claim.id)
            return (
              <li key={claim.id} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3">
                <Numeral n={claim.number} />
                <div className="min-w-0">
                  <p className="text-[15px] leading-snug text-pretty text-foreground">{claim.statement}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <SourceLink citation={claimCitation(claim, paperFormat)} />
                    {verification && <VerdictBadge verdict={verification.verdict} short />}
                  </div>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </DossierSection>
  )
}

function Numeral({ n, className }: { n: number; className?: string }) {
  return (
    <span
      className={cn(
        'flex size-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] font-mono text-xs text-foreground/80 tabular-nums',
        className,
      )}
    >
      {n}
    </span>
  )
}

// --- 3 Evidence verification ---

export function EvidenceSection({
  verification,
  claims,
  references,
  counts,
}: {
  verification: ClaimVerification[]
  claims: Map<string, MainClaim>
  references: ReferenceLookupV4[]
  counts: Record<ClaimVerification['verdict'], number>
}) {
  const { t } = useT()
  const rows = [...verification].sort((a, b) => a.number - b.number)
  return (
    <DossierSection n={3} note={t('each claim against the whole paper, its data and cited sources')}>
      {rows.length > 0 && <VerdictBar counts={counts} size="md" className="mb-4" />}
      {rows.length === 0 ? (
        <Empty>{t('No main claims to verify.')}</Empty>
      ) : (
        <ol className="space-y-2.5">
          {rows.map((v) => (
            <VerificationCard key={v.claimId} verification={v} claim={claims.get(v.claimId)} />
          ))}
        </ol>
      )}
      <ReferenceLookups references={references} />
    </DossierSection>
  )
}

function VerificationCard({ verification, claim }: { verification: ClaimVerification; claim: MainClaim | undefined }) {
  const { t } = useT()
  const style = VERDICT_STYLES[verification.verdict]
  return (
    <li className={cn('relative overflow-hidden rounded-xl border py-3 pr-3 pl-4 sm:pr-4', style.panel)}>
      <span aria-hidden className={cn('absolute inset-y-0 left-0 w-1', style.ribbon)} />
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs text-muted-foreground tabular-nums">{t('Claim {number}', { number: verification.number })}</span>
        <VerdictBadge verdict={verification.verdict} />
        {verification.evidenceKinds.length > 0 && (
          <span className="ml-auto flex flex-wrap gap-1" aria-label={t('Evidence used')}>
            {verification.evidenceKinds.map((k) => (
              <span key={k} className="rounded border border-white/10 px-1.5 py-px text-[10px] tracking-wide text-muted-foreground uppercase">
                {t(EVIDENCE_KIND_LABELS[k] ?? k)}
              </span>
            ))}
          </span>
        )}
      </div>
      {claim && <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{claim.statement}</p>}
      <p className="mt-1.5 text-sm leading-relaxed text-pretty text-foreground/90">{verification.rationale}</p>
      {verification.citations.length > 0 ? (
        <CitationList citations={verification.citations} className="mt-2.5" />
      ) : (
        <p className="mt-2 text-xs text-muted-foreground/80">{t('No citation: nothing in the available material addresses this claim.')}</p>
      )}
    </li>
  )
}

const LOOKUP_STATUS: Record<ReferenceLookupV4['status'], { label: string; className: string }> = {
  fetched: { label: 'Fetched', className: 'border-teal-300/25 text-teal-100' },
  failed: { label: 'Failed', className: 'border-rose-400/30 text-rose-200' },
  no_url: { label: 'No URL', className: 'border-dashed border-white/15 text-muted-foreground' },
}

/** References cited by the main claims and read through their URL (or why they could not be). */
function ReferenceLookups({ references }: { references: ReferenceLookupV4[] }) {
  const { t } = useT()
  if (references.length === 0) return null
  const fetched = references.filter((r) => r.status === 'fetched').length
  return (
    <details className="group mt-4 rounded-xl border border-white/[0.08] bg-white/[0.015] text-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-3.5 py-2.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50">
        <LinkIcon className="size-3.5 shrink-0 text-teal-300/80" aria-hidden />
        <span>{t('Reference URLs consulted · {fetched} of {total} fetched', { fetched, total: references.length })}</span>
        <span className="ml-auto text-xs group-open:hidden">{t('Show')}</span>
        <span className="ml-auto hidden text-xs group-open:inline">{t('Hide')}</span>
      </summary>
      <ul className="space-y-1.5 border-t border-white/[0.06] px-3.5 py-3">
        {references.map((r) => {
          const href = safeHttpUrl(r.url)
          const status = LOOKUP_STATUS[r.status] ?? LOOKUP_STATUS.failed
          return (
            <li key={r.entryId} className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
              <span className="shrink-0 font-mono text-foreground/85">{r.key}</span>
              <span className={cn('shrink-0 rounded-full border px-1.5 py-px text-[10px]', status.className)}>{t(status.label)}</span>
              {href ? (
                <a href={href} target="_blank" rel="noreferrer" className="min-w-0 truncate text-teal-200/90 underline decoration-teal-300/30 underline-offset-2 hover:decoration-teal-300">
                  {r.url}
                  <span className="sr-only"> {t('(opens in a new tab)')}</span>
                </a>
              ) : null}
              {r.note && <span className="min-w-0 basis-full text-muted-foreground">{r.note}</span>}
            </li>
          )
        })}
      </ul>
    </details>
  )
}

// --- 4 Data and code check ---

export function DataCodeSection({ data }: { data: DataCodeCheck }) {
  const { t, tp } = useT()
  const provided = data.provided.data.length + data.provided.code.length
  const nothing = provided === 0 && data.verified.length === 0 && data.failed.length === 0 && data.notRun.length === 0
  return (
    <DossierSection n={4} note={provided ? `${tp(data.provided.data.length, 'data file', 'data files')} · ${tp(data.provided.code.length, 'script', 'scripts')}` : undefined}>
      {nothing ? (
        <Empty>{t('No data or code were submitted with this paper.')}</Empty>
      ) : (
        <>
          {provided > 0 && (
            <dl className="mb-4 grid grid-cols-[3rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
              <ProvidedRow label={t('Data')} files={data.provided.data} />
              <ProvidedRow label={t('Code')} files={data.provided.code} />
            </dl>
          )}
          <div className="grid gap-2.5">
            <Outcome title={t('Verified', undefined, 'data')} icon={CircleCheckIcon} tone="text-emerald-300" count={data.verified.length}>
              {data.verified.map((item, i) => (
                <OutcomeItem key={i} text={item.text} citations={item.citations} />
              ))}
            </Outcome>
            <Outcome title={t('Failed', undefined, 'data')} icon={CircleXIcon} tone="text-rose-300" count={data.failed.length}>
              {data.failed.map((item, i) => (
                <OutcomeItem key={i} text={item.text} citations={item.citations} />
              ))}
            </Outcome>
            <Outcome title={t('Not run', undefined, 'data')} icon={CircleSlashIcon} tone="text-zinc-400" count={data.notRun.length} hatched>
              {data.notRun.map((item, i) => (
                <li key={i} className="text-sm leading-relaxed text-foreground/85">
                  {item.text}
                  <span className="mt-0.5 block text-xs text-muted-foreground">{t('Reason: {reason}', { reason: item.reason })}</span>
                </li>
              ))}
            </Outcome>
          </div>
        </>
      )}
    </DossierSection>
  )
}

function ProvidedRow({ label, files }: { label: string; files: string[] }) {
  const { t } = useT()
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words font-mono text-foreground/80">{files.length ? files.join(', ') : <span className="font-sans text-muted-foreground/70">{t('none')}</span>}</dd>
    </>
  )
}

function Outcome({
  title,
  icon: Icon,
  tone,
  count,
  hatched = false,
  children,
}: {
  title: string
  icon: LucideIcon
  tone: string
  count: number
  hatched?: boolean
  children: ReactNode
}) {
  const { t } = useT()
  return (
    <div className={cn('min-w-0 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3', hatched && 'border-dashed')}>
      <h3 className="flex items-center gap-1.5 text-xs font-medium tracking-[0.1em] text-muted-foreground uppercase">
        <Icon className={cn('size-3.5', tone)} aria-hidden />
        {title}
        <span className="ml-auto font-sans text-sm font-semibold tracking-normal text-foreground tabular-nums">{count}</span>
      </h3>
      {count > 0 ? <ul className="mt-2.5 space-y-2.5">{children}</ul> : <p className="mt-2.5 text-xs text-muted-foreground/70">{t('None.')}</p>}
    </div>
  )
}

function OutcomeItem({ text, citations }: { text: string; citations?: Citation[] }) {
  return (
    <li className="min-w-0 text-sm leading-relaxed text-foreground/85">
      {text}
      <CitationList citations={citations} className="mt-1.5" />
    </li>
  )
}

// --- 5 Reporting gaps ---

export function ReportingGapsSection({ gaps }: { gaps: ReportingGaps }) {
  const { t } = useT()
  return (
    <DossierSection n={5} note={t('documented problems are kept apart from missing information')}>
      <div className="grid gap-2.5 md:grid-cols-2">
        <GapList
          title={t('Documented problems')}
          hint={t('with evidence')}
          icon={TriangleAlertIcon}
          tone="text-orange-300"
          items={gaps.documentedProblems}
          empty={t('No documented problems.')}
        />
        <GapList
          title={t('Missing information')}
          hint={t('not provided or not reported')}
          icon={FileQuestionIcon}
          tone="text-zinc-400"
          items={gaps.missingInformation}
          empty={t('Nothing missing.')}
          dashed
        />
      </div>
    </DossierSection>
  )
}

function GapList({
  title,
  hint,
  icon: Icon,
  tone,
  items,
  empty,
  dashed = false,
}: {
  title: string
  hint: string
  icon: LucideIcon
  tone: string
  items: { text: string; citations?: Citation[] }[]
  empty: string
  dashed?: boolean
}) {
  return (
    <div className={cn('min-w-0 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3', dashed && 'border-dashed')}>
      <h3 className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium text-foreground">
        <Icon className={cn('size-3.5 shrink-0 self-center', tone)} aria-hidden />
        {title}
        <span className="text-xs font-normal text-muted-foreground">{hint}</span>
        <span className="ml-auto text-sm font-semibold tabular-nums">{items.length}</span>
      </h3>
      {items.length > 0 ? (
        <ul className="mt-2.5 space-y-2.5">
          {items.map((item, i) => (
            <OutcomeItem key={i} text={item.text} citations={item.citations} />
          ))}
        </ul>
      ) : (
        <p className="mt-2.5 text-xs text-muted-foreground/70">{empty}</p>
      )}
    </div>
  )
}

// --- 6 Questions for the authors ---

export function QuestionsSection({ questions }: { questions: string[] }) {
  const { t } = useT()
  return (
    <DossierSection n={6}>
      {questions.length === 0 ? (
        <Empty>{t('No questions.')}</Empty>
      ) : (
        <ol className="space-y-2">
          {questions.map((q, i) => (
            <li key={i} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 text-[15px] leading-relaxed text-pretty text-foreground/90">
              <Numeral n={i + 1} className="size-6 rounded-md text-[11px]" />
              <span className="min-w-0">{q}</span>
            </li>
          ))}
        </ol>
      )}
    </DossierSection>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-white/10 px-4 py-3 text-sm text-muted-foreground">{children}</p>
}
