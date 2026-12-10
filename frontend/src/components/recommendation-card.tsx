import { GavelIcon } from 'lucide-react'
import { DossierSection } from '@/components/dossier-sections'
import { ConfidenceMeter, VerdictBar } from '@/components/verdict'
import type { Recommendation } from '@/lib/api'
import { formatShare, MAX_UNASSESSED_SHARE, UNASSESSED_RULE, unassessedRuleApplies, unassessedShare } from '@/lib/dossier'
import { DECISION_ICONS, DECISION_LABELS, DECISION_STYLES } from '@/lib/labels'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** Section 7: the recommendation, its confidence and the rule that bounds it (CONTRACT v4.3). */
export function RecommendationSection({ recommendation }: { recommendation: Recommendation }) {
  const { t } = useT()
  const { decision, confidence, rationale, counts } = recommendation
  const style = DECISION_STYLES[decision]
  const Icon = DECISION_ICONS[decision]
  const share = unassessedShare(recommendation)
  const capped = unassessedRuleApplies(recommendation)

  return (
    <DossierSection n={7}>
      <div className={cn('relative overflow-hidden rounded-2xl border p-4 sm:p-6', style.panel)}>
        <div aria-hidden className={cn('pointer-events-none absolute -top-24 -right-20 size-72 rounded-full blur-3xl', style.glow)} />
        <div aria-hidden className={cn('pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent to-transparent', style.rule)} />

        <div className="relative flex flex-wrap items-start gap-x-6 gap-y-4">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-xs font-medium tracking-[0.14em] text-muted-foreground uppercase">
              <GavelIcon className="size-3.5" aria-hidden />
              {t('Decision')}
            </p>
            <p className={cn('mt-1.5 flex items-center gap-2.5 text-3xl font-semibold tracking-[-0.03em] sm:text-4xl', style.text)}>
              <Icon className="size-7 shrink-0 sm:size-8" aria-hidden />
              {t(DECISION_LABELS[decision])}
            </p>
          </div>
          <dl className="flex shrink-0 gap-6 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">{t('Confidence')}</dt>
              <dd className="mt-1.5">
                <ConfidenceMeter confidence={confidence} className="text-sm text-foreground" />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t('Unassessed')}</dt>
              <dd className={cn('mt-1 text-lg font-semibold tabular-nums', capped ? 'text-amber-200' : 'text-foreground')}>{formatShare(share)}</dd>
            </div>
          </dl>
        </div>

        <p className="relative mt-4 max-w-prose text-[15px] leading-relaxed text-pretty text-foreground/90">{rationale}</p>

        <div className="relative mt-4">
          <VerdictBar counts={counts} size="md" />
          <p className="sr-only">
            {t('{verified} verified · {contradicted} contradicted · {unassessed} cannot be assessed', {
              verified: counts.verified ?? 0,
              contradicted: counts.contradicted ?? 0,
              unassessed: counts.cannot_assess ?? 0,
            })}
          </p>
        </div>

        <p
          className={cn(
            'relative mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-3 py-2 text-xs leading-relaxed',
            capped ? 'border-amber-300/30 bg-amber-300/[0.06] text-amber-100' : 'border-white/10 bg-black/20 text-muted-foreground',
          )}
        >
          <span className="font-medium text-foreground/90">{t('Rule')}</span>
          <span>{t(UNASSESSED_RULE)}</span>
          <span className={cn('rounded-full border px-1.5 py-px text-[10px] tracking-wide uppercase', capped ? 'border-amber-300/40' : 'border-white/15')}>
            {capped ? t('Applied') : t('Not triggered · {share} ≤ {max}', { share: formatShare(share), max: formatShare(MAX_UNASSESSED_SHARE) })}
          </span>
        </p>
      </div>
    </DossierSection>
  )
}
