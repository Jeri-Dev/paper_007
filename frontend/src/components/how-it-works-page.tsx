import { Fragment, type ReactNode } from 'react'
import {
  ArrowDownIcon,
  ArrowRightIcon,
  BookOpenIcon,
  ClipboardCheckIcon,
  CodeIcon,
  CrosshairIcon,
  DatabaseIcon,
  FileCodeIcon,
  FileSearchIcon,
  FileSpreadsheetIcon,
  FileTerminalIcon,
  FileTextIcon,
  GitMergeIcon,
  ListOrderedIcon,
  LockIcon,
  NotebookTextIcon,
  UploadIcon,
  type LucideIcon,
} from 'lucide-react'
import { DecisionBadge, VerdictIcon } from '@/components/verdict'
import { VERDICTS, type Decision } from '@/lib/api'
import { SECTION_TITLES, UNASSESSED_RULE } from '@/lib/dossier'
import { VERDICT_LABELS, VERDICT_STYLES } from '@/lib/labels'
import { useT } from '@/lib/i18n'
import { homeHref } from '@/lib/router'
import { cn } from '@/lib/utils'

// --- Content (CONTRACT v4) ---

type Badge = 'always' | 'optional' | 'rules'

type FlowStep = { step: string; title: string; text: string; icon: LucideIcon; badge: Badge }

const FLOW_INPUT: FlowStep = {
  step: '00',
  title: 'Your submission',
  text: 'The paper (PDF or Markdown), plus any supplements, corrections, README, data tables and R or Python code.',
  icon: UploadIcon,
  badge: 'always',
}

const FLOW_CLAIMS: FlowStep = {
  step: '01',
  title: 'Main claims',
  text: 'The model reads the whole paper and lists only its main claims (usually 3 to 8), each with a verbatim quote that software checks against the text.',
  icon: ListOrderedIcon,
  badge: 'always',
}

const FLOW_CHECKS: FlowStep[] = [
  {
    step: '02',
    title: 'Whole paper',
    text: 'Each claim is judged against results, tables, figure captions, methods, supplements and corrections. Every quote is verified: verbatim, not the claim itself, not a summary repeating it.',
    icon: FileSearchIcon,
    badge: 'always',
  },
  {
    step: '03',
    title: 'Data & code',
    text: 'Authors’ scripts are re-run in a sandbox; the model writes a Python script per claim that recomputes its numbers from the tables. A mismatch counts only once confirmed.',
    icon: CodeIcon,
    badge: 'optional',
  },
  {
    step: '04',
    title: 'Reference URLs',
    text: 'Only references cited by the main claims with a URL, DOI or arXiv id are fetched and read against what the claim attributes to them. No free web search.',
    icon: BookOpenIcon,
    badge: 'optional',
  },
]

const FLOW_COMBINE: FlowStep = {
  step: '05',
  title: 'Combine the verdicts',
  text: 'Per claim: a confirmed contradiction makes it Contradicted; otherwise any support makes it Verified; otherwise it cannot be assessed.',
  icon: GitMergeIcon,
  badge: 'rules',
}

const FLOW_DOSSIER: FlowStep = {
  step: '06',
  title: 'Short dossier',
  text: 'Seven sections, every finding citing the paper ID and its exact location; the recommendation follows fixed rules. Then a brief collection summary.',
  icon: ClipboardCheckIcon,
  badge: 'rules',
}

const BADGES: Record<Badge, { label: string; className: string }> = {
  always: { label: 'always', className: 'border-teal-300/20 text-teal-100/80' },
  optional: { label: 'optional check', className: 'border-dashed border-white/15 text-muted-foreground' },
  rules: { label: 'fixed rules', className: 'border-amber-300/25 text-amber-100/80' },
}

const SECTION_TEXT: string[] = [
  'What the paper claims, in at most 150 words.',
  'The main claims, numbered, each linked to where it is stated.',
  'Per claim: Verified, Contradicted or Cannot be assessed, a one- or two-sentence rationale, and its citations.',
  'What the data and code confirmed, what failed, and what could not be run — with the reason.',
  'Documented problems (with evidence) kept apart from information that is simply missing.',
  'Three to six concrete questions, drawn from contradictions, unassessed claims and gaps.',
  'Accept, Minor revision, Major revision or Reject, with a confidence and the reasons.',
]

const VERDICT_TEXT: Record<(typeof VERDICTS)[number], string> = {
  verified: 'The paper’s results, tables, figures, data or the cited source support the claim.',
  contradicted: 'Counter-evidence about the same quantity: a different value, or a source stating the opposite.',
  cannot_assess: 'Nothing in the available material settles it. Absence of evidence is not a contradiction.',
}

// A rule's text may hold a `{highlight}` slot, filled with the highlighted (translated) fragment.
const RULES: { when: string; highlight?: string; decision: Decision }[] = [
  { when: 'no main claims could be identified', decision: 'major_revision' },
  { when: 'half or more of the main claims contradicted', decision: 'reject' },
  {
    when: 'any contradiction, {highlight}, or a major documented problem (a failing analysis script, data contradicting a reported value, data that cannot be regenerated)',
    highlight: 'more than half of the claims unassessed',
    decision: 'major_revision',
  },
  { when: 'some claims unassessed, or any documented problem or relevant missing information', decision: 'minor_revision' },
  { when: 'otherwise', decision: 'accept' },
]

const CITATIONS: { kind: string; example: string }[] = [
  { kind: 'Paper', example: 'P001 · p. 5 · § Results · Table 2' },
  { kind: 'Table cell', example: 'P001 · p. 6 · Table 2 · row Drought' },
  { kind: 'Supplement', example: 'P001 · supplement/SI.pdf · p. 3' },
  { kind: 'Code', example: 'P001 · analysis/model.R:12' },
  { kind: 'Data', example: 'P001 · data/yield.csv · column yield' },
  { kind: 'Reference', example: 'P001 · ref. [12] (https://doi.org/…)' },
]

const INPUTS: { icon: LucideIcon; color: string; title: string; types: string; text: string }[] = [
  { icon: FileTextIcon, color: 'text-teal-300', title: 'Papers', types: '.pdf · .md', text: 'The main paper as a PDF or Markdown; extra PDFs are read as supplements or corrections.' },
  { icon: FileSpreadsheetIcon, color: 'text-sky-300', title: 'Data', types: '.csv · .tsv · .xlsx', text: 'Turned into clean tables (each Excel sheet on its own) and used to recompute the numbers in the main claims.' },
  { icon: FileCodeIcon, color: 'text-violet-300', title: 'R code', types: '.R · .Rmd', text: 'Re-run with Rscript in an isolated copy; outputs are traced to the line that printed them.' },
  { icon: FileTerminalIcon, color: 'text-lime-300', title: 'Python code', types: '.py', text: 'Re-run like the R scripts, with missing packages installed privately.' },
  { icon: NotebookTextIcon, color: 'text-amber-200', title: 'Context', types: '.md', text: 'A README or notes describing the data and code, read alongside the paper.' },
  { icon: DatabaseIcon, color: 'text-sky-200/70', title: 'R data & other', types: '.rda · .rds · .RData · .json', text: 'R data objects are exported to tables and recomputed like the rest; other files are stored for the scripts.' },
]

/** Renders a translated text, replacing each `{name}` slot with its node. */
function fill(text: string, nodes: Record<string, ReactNode>): ReactNode {
  return text.split(/\{(\w+)\}/).map((part, i) => <Fragment key={i}>{i % 2 === 1 ? (nodes[part] ?? `{${part}}`) : part}</Fragment>)
}

export function HowItWorksPage() {
  const { t } = useT()
  return (
    <article className="mx-auto w-full max-w-4xl px-4 pt-6 pb-20 sm:px-8 sm:pt-10">
      <header className="max-w-3xl">
        <p className="font-mono text-xs tracking-[0.2em] text-teal-300/90 uppercase">{t('How it works')}</p>
        <h1 className="mt-3 text-4xl font-semibold tracking-[-0.04em] text-balance sm:text-5xl">{t('From a paper to a short, sourced dossier.')}</h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-pretty text-muted-foreground sm:text-lg">
          {t(
            'For each paper of a collection, Paper 007 reads the paper, its data and its code, checks whether the evidence supports the main claims, and writes a short dossier where every finding cites the paper ID and the exact location.',
          )}
        </p>
      </header>

      <Section id="flow" eyebrow={t('The flow')} title={t('From your files to a dossier')}>
        <div role="group" aria-label={t('Review flow')} className="flex flex-col items-stretch">
          <div className="mx-auto w-full max-w-xl">
            <FlowNode {...FLOW_INPUT} muted />
          </div>
          <Arrow />
          <div className="mx-auto w-full max-w-xl">
            <FlowNode {...FLOW_CLAIMS} />
          </div>
          <Split />
          <div>
            <ol aria-label={t('Checks run per claim')} className="grid gap-3 sm:grid-cols-3">
              {FLOW_CHECKS.map((s, i) => (
                <li key={s.step} className="flex flex-col">
                  {i > 0 && <Arrow className="sm:hidden" />}
                  <FlowNode {...s} compact />
                </li>
              ))}
            </ol>
          </div>
          <Split merge />
          <div className="mx-auto w-full max-w-xl">
            <FlowNode {...FLOW_COMBINE} />
          </div>
          <Arrow />
          <div className="mx-auto w-full max-w-xl">
            <FlowNode {...FLOW_DOSSIER} />
          </div>
        </div>
        <p className="mt-5 text-sm text-pretty text-muted-foreground">
          {fill(
            t(
              'Choose the optional checks per review in the {selector} selector next to the upload button. Comparing the main claims with the paper always runs.',
            ),
            { selector: <span className="rounded-full border border-white/10 px-1.5 py-px font-mono text-xs text-foreground">2/2</span> },
          )}
        </p>
      </Section>

      <Section id="dossier" eyebrow={t('The dossier')} title={t('Seven sections, kept short')}>
        <ol className="grid gap-2 sm:grid-cols-2">
          {SECTION_TITLES.map((title, i) => (
            <li
              key={title}
              className={cn('flex gap-3 rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3', i === SECTION_TITLES.length - 1 && 'sm:col-span-2')}
            >
              <span className="font-mono text-xs leading-6 text-teal-300/80">{String(i + 1).padStart(2, '0')}</span>
              <div className="min-w-0">
                <h3 className="font-medium text-foreground">{t(title)}</h3>
                <p className="mt-0.5 text-sm leading-relaxed text-pretty text-muted-foreground">{t(SECTION_TEXT[i])}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-sm text-pretty text-muted-foreground">
          {t(
            'The collection gets a brief summary too: one row per paper (decision, confidence, verdict counts, one line) and a short overview. Both download as Markdown.',
          )}
        </p>
      </Section>

      <Section id="verdicts" eyebrow={t('Verdicts')} title={t('Three answers per main claim')}>
        <div className="grid gap-3 sm:grid-cols-3">
          {VERDICTS.map((v) => (
            <div key={v} className={cn('rounded-xl border p-4', VERDICT_STYLES[v].panel)}>
              <p className={cn('flex items-center gap-2 font-medium', VERDICT_STYLES[v].text)}>
                <VerdictIcon verdict={v} className="size-4" />
                {t(VERDICT_LABELS[v])}
              </p>
              <p className="mt-2 text-sm leading-relaxed text-pretty text-muted-foreground">{t(VERDICT_TEXT[v])}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-sm leading-relaxed text-pretty text-muted-foreground">
          {fill(
            t(
              'The paper, the data and the references are combined per claim: a contradiction about the same quantity makes it {contradicted}; otherwise any support makes it {verified}; otherwise it {unassessed}, and the dossier says where it looked.',
            ),
            {
              contradicted: <span className="text-rose-200">{t('Contradicted')}</span>,
              verified: <span className="text-emerald-200">{t('Verified')}</span>,
              unassessed: <span className="text-zinc-300">{t('cannot be assessed')}</span>,
            },
          )}
        </p>
      </Section>

      <Section id="recommendation" eyebrow={t('Recommendation')} title={t('Decided by rules, not by mood')}>
        <ol className="space-y-1.5">
          {RULES.map(({ when, highlight, decision }, i) => (
            <li
              key={i}
              className="grid grid-cols-[1.25rem_minmax(0,1fr)] items-start gap-x-2 gap-y-1.5 rounded-lg border border-white/[0.08] bg-neutral-950/50 px-3 py-2 text-sm sm:grid-cols-[1.25rem_minmax(0,1fr)_9.5rem] sm:items-center"
            >
              <span className="font-mono text-xs leading-5 text-teal-300/70">{i + 1}</span>
              <span className="min-w-0 text-pretty text-muted-foreground">
                {highlight ? fill(t(when), { highlight: <span className="text-amber-100">{t(highlight)}</span> }) : t(when)}
              </span>
              <span className="col-start-2 sm:col-start-3 sm:justify-self-end">
                <DecisionBadge decision={decision} />
              </span>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-xs text-muted-foreground">{t('The first rule that matches wins.')}</p>
        <div className="mt-4 rounded-xl border border-amber-300/25 bg-amber-300/[0.05] px-4 py-3 text-sm leading-relaxed text-pretty text-amber-50/90">
          <span className="font-medium text-amber-100">{t(UNASSESSED_RULE)}</span>{' '}
          {t('A paper whose main claims mostly cannot be checked is never recommended for acceptance or a minor revision.')}
        </div>
        <p className="mt-4 text-sm leading-relaxed text-pretty text-muted-foreground">
          {fill(
            t(
              '{confidence} is low when more than half of the claims are unassessed or there are fewer than three main claims; high when at most 20% are unassessed, there are at least three, and any submitted data or code was actually checked; medium otherwise.',
            ),
            { confidence: <span className="text-foreground">{t('Confidence')}</span> },
          )}
        </p>
      </Section>

      <Section id="citations" eyebrow={t('Traceability')} title={t('Every finding cites paper ID + location')}>
        <ul className="grid gap-2 sm:grid-cols-2">
          {CITATIONS.map(({ kind, example }) => (
            <li key={kind} className="flex min-w-0 flex-col gap-1 rounded-lg border border-dashed border-white/15 bg-neutral-950/60 px-3 py-2.5">
              <span className="text-[11px] tracking-wide text-muted-foreground uppercase">{t(kind)}</span>
              <span className="flex min-w-0 items-center gap-1.5 font-mono text-[13px] text-teal-200">
                <CrosshairIcon className="size-3.5 shrink-0 text-teal-300/70" aria-hidden />
                <span className="truncate">{example}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-sm text-pretty text-muted-foreground">
          {t('Quotes are checked to be verbatim before they are shown. In the dossier, each citation opens the file at that page, or the reference’s URL.')}
        </p>
      </Section>

      <Section id="inputs" eyebrow={t('Inputs')} title={t('What you can drop')}>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {INPUTS.map(({ icon: Icon, color, title, types, text }) => (
            <li key={title} className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
              <div className="flex items-center gap-2">
                <Icon className={cn('size-4', color)} aria-hidden />
                <h3 className="font-medium text-foreground">{t(title)}</h3>
                <span className="ml-auto truncate font-mono text-[11px] text-muted-foreground">{types}</span>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-pretty text-muted-foreground">{t(text)}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="privacy" eyebrow={t('Privacy')} title={t('Runs on your machine')}>
        <div className="flex gap-4 rounded-2xl border border-teal-300/20 bg-teal-300/[0.04] p-5">
          <LockIcon className="mt-0.5 size-5 shrink-0 text-teal-300" aria-hidden />
          <div className="space-y-2 text-sm leading-relaxed text-pretty text-muted-foreground">
            <p>
              <span className="font-medium text-foreground">{t('Your files stay local.')}</span>{' '}
              {t(
                'The backend stores and runs them on this machine; the language model runs locally (Ollama) unless an API provider is configured, in which case the paper’s text is sent to it.',
              )}
            </p>
            <p>
              {fill(
                t(
                  'The {references} check only opens the URLs, DOIs and arXiv ids written in the paper’s bibliography (through Tavily Extract when a key is set and a direct fetch fails). Turn it off to keep a review fully offline.',
                ),
                { references: <span className="text-foreground">{t('References')}</span> },
              )}
            </p>
          </div>
        </div>
      </Section>

      <div className="mt-16 flex flex-col items-center gap-3 text-center sm:flex-row sm:justify-center">
        <a
          href={homeHref()}
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-opacity outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-teal-300/60"
        >
          {t('Review a paper')} <ArrowRightIcon className="size-4" aria-hidden />
        </a>
      </div>
    </article>
  )
}

function FlowNode({ step, title, text, icon: Icon, badge, compact, muted }: FlowStep & { compact?: boolean; muted?: boolean }) {
  const { t } = useT()
  const b = BADGES[badge]
  return (
    <div
      className={cn(
        'relative h-full min-w-0 rounded-xl border bg-neutral-950/80 px-4 py-3',
        muted ? 'border-dashed border-white/15' : badge === 'optional' ? 'border-dashed border-white/15' : 'border-white/10',
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-teal-300/25 bg-teal-300/[0.06]">
          <Icon className="size-3.5 text-teal-300" aria-hidden />
        </span>
        <span className="font-mono text-xs text-teal-300/80">{step}</span>
        <h3 className="font-medium text-foreground">{t(title)}</h3>
        {!muted && <span className={cn('rounded-full border px-2 py-px text-[11px] font-normal', b.className, !compact && 'ml-auto')}>{t(b.label)}</span>}
      </div>
      <p className={cn('mt-2 leading-relaxed text-pretty text-muted-foreground', compact ? 'text-[13px]' : 'text-sm')}>{t(text)}</p>
    </div>
  )
}

/** Flecha vertical entre dos pasos. */
function Arrow({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn('flex h-8 flex-col items-center', className)}>
      <span className="w-px flex-1 bg-white/20" />
      <ArrowDownIcon className="-mt-1 size-3.5 text-white/40" />
    </div>
  )
}

/** Bifurcación (de un paso a tres en paralelo) o unión (de tres a uno). En móvil, una flecha. */
function Split({ merge = false }: { merge?: boolean }) {
  return (
    <>
      <Arrow className="sm:hidden" />
      <div aria-hidden className="relative hidden h-10 sm:block">
        {/* tramo central */}
        <span className={cn('absolute left-1/2 w-px bg-white/20', merge ? 'top-1/2 bottom-0' : 'top-0 bottom-1/2')} />
        {/* barra horizontal entre los centros de las tres columnas */}
        <span className="absolute top-1/2 right-[calc(100%/6)] left-[calc(100%/6)] h-px bg-white/20" />
        {/* tramos de las columnas */}
        {['left-[calc(100%/6)]', 'left-1/2', 'left-[calc(500%/6)]'].map((left) => (
          <span key={left} className={cn('absolute w-px bg-white/20', left, merge ? 'top-0 bottom-1/2' : 'top-1/2 bottom-0')} />
        ))}
        {merge ? (
          <ArrowDownIcon className="absolute -bottom-1.5 left-1/2 size-3.5 -translate-x-1/2 text-white/40" />
        ) : (
          ['left-[calc(100%/6)]', 'left-1/2', 'left-[calc(500%/6)]'].map((left) => (
            <ArrowDownIcon key={left} className={cn('absolute -bottom-1.5 size-3.5 -translate-x-1/2 text-white/40', left)} />
          ))
        )}
      </div>
    </>
  )
}

function Section({ id, eyebrow, title, children }: { id: string; eyebrow: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} className="mt-14 scroll-mt-6 sm:mt-16">
      <div className="mb-5 flex flex-col gap-1 border-b border-dashed border-white/10 pb-3 sm:flex-row sm:items-baseline sm:gap-3">
        <p className="font-mono text-[11px] tracking-[0.2em] text-teal-300/80 uppercase">{eyebrow}</p>
        <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
          {title}
        </h2>
      </div>
      {children}
    </section>
  )
}
