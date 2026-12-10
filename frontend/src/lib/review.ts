import {
  STAGES,
  CHECK_KINDS,
  VERDICTS,
  type AnyStageName,
  type CheckKind,
  type CollectionSummary,
  type CollectionSummaryV4,
  type PaperDossier,
  type PaperState,
  type ReviewDossierV4,
  type ReviewState,
  type StageState,
  type Verdict,
} from '@/lib/api'
import { pluralize, translate, type Lang } from '@/lib/i18n'
import { NOT_SELECTED, VERDICT_LABELS } from '@/lib/labels'

/** Stages a paper actually has, in pipeline order (reviews made before v4 keep their own stages). */
/** Etapas de un artículo en su orden: v4 (data antes de paper) o el de las revisiones antiguas. */
const LEGACY_ORDER: AnyStageName[] = ['extract', 'evidence', 'internal', 'references', 'data', 'web', 'audit', 'dossier']
export const stagesOf = (paper: Pick<PaperState, 'stages'>): AnyStageName[] => {
  const order: AnyStageName[] = paper.stages?.claims || paper.stages?.paper ? STAGES : LEGACY_ORDER
  return order.filter((name) => paper.stages?.[name])
}

/** 0..1 progress of a paper through its stages (a running stage counts its done/total). */
export function paperProgress(paper: PaperState): number {
  if (paper.status === 'completed') return 1
  const stages = stagesOf(paper)
  if (stages.length === 0) return 0
  let sum = 0
  for (const name of stages) {
    const stage = paper.stages[name]!
    if (stage.status === 'completed' || stage.status === 'skipped' || stage.status === 'failed') sum += 1
    else if (stage.status === 'running') {
      if (name === 'extract' && paper.extraction?.pagesToAnalyze)
        sum += Math.min(1, paper.extraction.pagesAnalyzed / paper.extraction.pagesToAnalyze) * 0.95
      else if (stage.total) sum += Math.min(1, (stage.done ?? 0) / stage.total) * 0.95
    }
  }
  return sum / stages.length
}

/** 0..1 progress of the whole review. */
export function reviewProgress(review: ReviewState): number {
  if (review.papers.length === 0) return 0
  return review.papers.reduce((n, p) => n + paperProgress(p), 0) / review.papers.length
}

/** A check left out of the review by the user: shown as "Not selected", never as a failure. */
export function isNotSelected(state: Pick<StageState, 'status' | 'message'> | undefined): boolean {
  if (!state || state.status !== 'skipped') return false
  return !!state.message && (state.message.trim() === NOT_SELECTED || /^not selected\b/i.test(state.message.trim()))
}

/** Spanish needs the noun for agreement: "3 afirmaciones verificadas". English keeps "3 verified". */
const COUNT_NOUNS: Record<Verdict, [string, string]> = {
  verified: ['verified main claim', 'verified main claims'],
  contradicted: ['contradicted main claim', 'contradicted main claims'],
  cannot_assess: ['main claim that cannot be assessed', 'main claims that cannot be assessed'],
}

/** Accessible description of a verdict distribution: "3 verified, 1 contradicted, 2 cannot be assessed". */
export const describeCounts = (counts: Record<Verdict, number>, lang: Lang = 'en') =>
  VERDICTS.filter((v) => counts[v])
    .map((v) => (lang === 'en' ? `${counts[v]} ${VERDICT_LABELS[v].toLowerCase()}` : pluralize(lang, counts[v], ...COUNT_NOUNS[v])))
    .join(', ') || translate(lang, 'no main claims')

export const totalOf = (counts: Record<Verdict, number> | null | undefined) => VERDICTS.reduce((n, v) => n + (counts?.[v] ?? 0), 0)

const VERDICT_SET = new Set<string>(VERDICTS)

/** Counts with exactly the three verdicts (anything else, e.g. a v3 status, gives null). */
function verdictCounts(value: unknown): Record<Verdict, number> | null {
  if (!value || typeof value !== 'object') return null
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.some(([key]) => !VERDICT_SET.has(key))) return null
  const out: Record<Verdict, number> = { verified: 0, contradicted: 0, cannot_assess: 0 }
  for (const [key, n] of entries) out[key as Verdict] = typeof n === 'number' ? n : 0
  return out
}

// --- Version detection (CONTRACT v4.5: older reviews still load, shown as legacy) ---

/** A dossier of the v4 flow (the seven sections). Anything else is a legacy dossier. */
export const isV4Dossier = (dossier: PaperDossier | null | undefined): dossier is ReviewDossierV4 =>
  !!dossier && (dossier as { version?: unknown }).version === 4

export const isV4Summary = (summary: CollectionSummary | null | undefined): summary is CollectionSummaryV4 =>
  !!summary && (summary as { version?: unknown }).version === 4 && Array.isArray((summary as CollectionSummaryV4).papers)

const V4_ONLY_STAGES: AnyStageName[] = ['claims', 'paper']
const LEGACY_ONLY_STAGES: AnyStageName[] = ['internal', 'web', 'audit']

/** A paper state written by the v4 flow: it has the v4 stages (or v4 result fields) and none of the old ones. */
function isV4Paper(paper: Partial<PaperState>): boolean {
  // Already normalized (detection must give the same answer twice).
  if (paper.legacy) return false
  const stages = paper.stages ?? {}
  if (LEGACY_ONLY_STAGES.some((s) => s in stages)) return false
  if (V4_ONLY_STAGES.some((s) => s in stages)) return true
  return 'decision' in paper || 'mainClaims' in paper
}

/** True for a review made before v4 (v2/v3 auditors): its results are not shown, only a re-evaluate banner. */
export const isLegacyReview = (review: Pick<ReviewState, 'papers' | 'summary'>) =>
  !isV4Summary(review.summary) && review.papers.length > 0 && !review.papers.some(isV4Paper)

/** Fills the fields an older or partial payload may lack, so the UI never meets an unknown shape. */
export function normalizeReview(review: ReviewState): ReviewState {
  const legacy = isLegacyReview(review)
  const papers = review.papers.map((p): PaperState => ({
    ...p,
    stages: p.stages ?? {},
    latestClaims: p.latestClaims ?? [],
    counts: legacy ? null : verdictCounts(p.counts),
    decision: legacy ? null : (p.decision ?? null),
    confidence: legacy ? null : (p.confidence ?? null),
    mainClaims: typeof p.mainClaims === 'number' ? p.mainClaims : 0,
    paperFormat: p.paperFormat ?? paperFormatOf(p.paperFile ?? ''),
    legacy: legacy || undefined,
  }))
  // Older reviews could select checks that no longer exist (internal, web).
  const checks = Array.isArray(review.checks) ? CHECK_KINDS.filter((k) => (review.checks as string[]).includes(k)) : [...CHECK_KINDS]
  return { ...review, checks, papers }
}

/** Markdown papers are located by line, PDFs by page. */
export const paperFormatOf = (path: string) => (/\.(md|markdown)$/i.test(path) ? 'markdown' : 'pdf') as PaperState['paperFormat']

/** Checks of the review, in pipeline order, with whether each one was selected. */
export const selectedChecks = (review: Pick<ReviewState, 'checks'>): { kind: CheckKind; selected: boolean }[] =>
  CHECK_KINDS.map((kind) => ({ kind, selected: review.checks.includes(kind) }))
