import { ArrowRightIcon, DownloadIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ConfidenceMeter, DecisionBadge, StatusBadge, VerdictCounts, VerdictIcon } from '@/components/verdict'
import { DECISIONS, summaryMdUrl, VERDICTS, type CollectionSummaryV4, type Verdict } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { DECISION_LABELS, VERDICT_LABELS, VERDICT_LETTER } from '@/lib/labels'
import { dossierHref } from '@/lib/router'
import { cn } from '@/lib/utils'

/** Brief collection summary (CONTRACT v4.4): one row per paper and a short overview. */
export function CollectionSummary({ summary, reviewId }: { summary: CollectionSummaryV4; reviewId: string }) {
  const { t, tp, locale } = useT()
  const completed = summary.papers.filter((p) => p.status === 'completed').length
  const tally = DECISIONS.map((d) => ({ decision: d, n: summary.papers.filter((p) => p.decision === d).length })).filter((t) => t.n > 0)
  const totals = VERDICTS.reduce(
    (acc, v) => ({ ...acc, [v]: summary.papers.reduce((n, p) => n + (p.counts?.[v] ?? 0), 0) }),
    {} as Record<Verdict, number>,
  )

  return (
    <section
      aria-labelledby="collection-summary"
      className="relative overflow-hidden rounded-3xl border border-white/10 bg-neutral-950/70 p-4 animate-in duration-500 fade-in slide-in-from-bottom-2 sm:p-7 motion-reduce:animate-none"
    >
      <div aria-hidden className="pointer-events-none absolute -top-40 -right-24 size-96 rounded-full bg-teal-400/[0.06] blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-teal-300/40 to-transparent" />

      <div className="relative flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium tracking-[0.14em] text-teal-200/90 uppercase">{t('Results')}</p>
          <h2 id="collection-summary" className="mt-1 text-xl font-semibold tracking-tight sm:text-2xl">
            {t('Collection summary')}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('{completed} of {papers} reviewed', { completed, papers: tp(summary.papers.length, 'paper', 'papers') })} · {t('generated')}{' '}
            <time dateTime={summary.generatedAt}>{formatDateTime(summary.generatedAt, locale)}</time>
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <a href={summaryMdUrl(reviewId)} download={`${reviewId}-summary.md`}>
            <DownloadIcon />
            summary.md
          </a>
        </Button>
      </div>

      {summary.overview && <p className="relative mt-5 max-w-prose text-[15px] leading-relaxed text-pretty text-foreground/85">{summary.overview}</p>}

      {(tally.length > 0 || completed > 0) && (
        <p className="relative mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
          {tally.map(({ decision, n }) => (
            <span key={decision} className="inline-flex items-center gap-1.5">
              <DecisionBadge decision={decision} />
              <span className="tabular-nums">× {n}</span>
              <span className="sr-only">{`${n} ${t(DECISION_LABELS[decision])}`}</span>
            </span>
          ))}
          <span className="inline-flex items-center gap-2 sm:ml-auto">
            <span>{t('Main claims')}</span>
            <VerdictCounts counts={totals} />
          </span>
        </p>
      )}

      <div className="relative mt-5 overflow-hidden rounded-2xl border border-white/[0.08]">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{t('Papers of the collection with their recommendation')}</caption>
          <thead className="bg-white/[0.03] text-[11px] tracking-wide text-muted-foreground uppercase">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium sm:px-4">
                {t('Paper')}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t('Decision')}
              </th>
              <th scope="col" className="hidden px-3 py-2 font-medium sm:table-cell">
                {t('Confidence')}
              </th>
              <th scope="col" className="hidden px-3 py-2 font-medium sm:table-cell">
                <span className="flex gap-2.5" aria-label={t('Verified, contradicted, cannot be assessed')}>
                  {VERDICTS.map((v) => (
                    <span key={v} className="inline-flex items-center gap-1" title={t(VERDICT_LABELS[v])}>
                      <VerdictIcon verdict={v} className="size-3" />
                      {t(VERDICT_LETTER[v])}
                    </span>
                  ))}
                </span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {summary.papers.map((paper) => (
              <tr key={paper.paperId} className="align-top transition-colors hover:bg-white/[0.015]">
                <td className="min-w-0 px-3 py-3 sm:px-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-teal-300/80">{paper.paperId}</span>
                    {paper.status !== 'completed' && <StatusBadge status={paper.status} />}
                  </div>
                  {paper.status === 'completed' ? (
                    <a
                      href={dossierHref(reviewId, paper.paperId)}
                      className="group mt-0.5 block rounded-sm leading-snug font-medium text-pretty text-foreground outline-none hover:text-teal-100 focus-visible:ring-2 focus-visible:ring-teal-300/50"
                    >
                      {paper.title ?? paper.paperId}
                      <ArrowRightIcon className="ml-1 inline size-3 align-[-1px] opacity-50 transition-transform group-hover:translate-x-0.5" aria-hidden />
                      <span className="sr-only"> — {t('open the dossier')}</span>
                    </a>
                  ) : (
                    <p className="mt-0.5 leading-snug font-medium text-pretty text-foreground/80">{paper.title ?? paper.paperId}</p>
                  )}
                  {paper.oneLine && <p className="mt-1 text-xs leading-relaxed text-pretty text-muted-foreground">{paper.oneLine}</p>}
                </td>
                <td className="px-3 py-3">
                  <div className="flex flex-col items-start gap-1.5">
                    {paper.decision ? <DecisionBadge decision={paper.decision} /> : <span className="text-xs text-muted-foreground">—</span>}
                    {/* On phones confidence and counts sit under the decision. */}
                    <span className="flex flex-col items-start gap-1.5 sm:hidden">
                      {paper.confidence && <ConfidenceMeter confidence={paper.confidence} />}
                      {paper.counts && <VerdictCounts counts={paper.counts} />}
                    </span>
                  </div>
                </td>
                <td className="hidden px-3 py-3 sm:table-cell">{paper.confidence ? <ConfidenceMeter confidence={paper.confidence} /> : <Dash />}</td>
                <td className={cn('hidden px-3 py-3 sm:table-cell')}>{paper.counts ? <VerdictCounts counts={paper.counts} /> : <Dash />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

const Dash = () => <span className="text-xs text-muted-foreground">—</span>
