import { useId, useState } from 'react'
import { BookOpenIcon, ExternalLinkIcon, FileCodeIcon, FileTextIcon, GlobeIcon, QuoteIcon, type LucideIcon } from 'lucide-react'
import { useDossier } from '@/hooks/use-dossier'
import type { Citation, PaperFormat } from '@/lib/api'
import { citationHref, citationLabel, citationQuote, type CitationKind } from '@/lib/dossier'
import { useT, type Params } from '@/lib/i18n'
import { cn } from '@/lib/utils'

const KIND_ICONS: Record<CitationKind, { icon: LucideIcon; className: string }> = {
  paper: { icon: FileTextIcon, className: 'text-teal-300' },
  supplement: { icon: FileTextIcon, className: 'text-sky-300' },
  file: { icon: FileCodeIcon, className: 'text-violet-300' },
  reference: { icon: BookOpenIcon, className: 'text-teal-300/90' },
  web: { icon: GlobeIcon, className: 'text-sky-300' },
}

const chipClass =
  'inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[11px] text-foreground/85 transition-colors outline-none'

/** Splits "P001 · p. 5 · § Results" into the paper ID and the location, so the ID can be set apart. */
function splitLabel(label: string, paperId: string): [string | null, string] {
  const prefix = `${paperId} · `
  return label.startsWith(prefix) ? [paperId, label.slice(prefix.length)] : [null, label]
}

/** Accessible description of a citation link, in the interface language (mirrors `citationTitle`). */
function localCitationTitle(citation: Citation, format: PaperFormat, t: (text: string, params?: Params) => string): string {
  const loc = citation.location
  switch (loc.type) {
    case 'paper':
      if (format === 'markdown') return loc.line ? t('Open the paper (line {line})', { line: loc.line }) : t('Open the paper')
      return t('Open the paper at page {page}', { page: loc.page })
    case 'supplement':
      return t('Open {path} at page {page}', { path: loc.path, page: loc.page })
    case 'file':
      return loc.line ? t('Open {path} (line {line})', { path: loc.path, line: loc.line }) : t('Open {path}', { path: loc.path })
    case 'reference':
      return t('Open reference {key}', { key: loc.key })
    case 'web':
      return t('Open {path}', { path: loc.url })
  }
}

/**
 * One citation of the dossier: paper ID + exact location, linked to the uploaded file (PDFs open at
 * their page) or to the reference's URL. The verbatim quote shows on hover and expands on demand.
 */
export function SourceLink({ citation, className }: { citation: Citation; className?: string }) {
  const ctx = useDossier()
  const { t } = useT()
  const [open, setOpen] = useState(false)
  const quoteId = useId()
  const label = citationLabel(citation, ctx.paperFormat)
  const href = citationHref(citation, ctx)
  const quote = citationQuote(citation)
  const { icon: Icon, className: iconClass } = KIND_ICONS[citation.location.type] ?? KIND_ICONS.paper
  const [id, where] = splitLabel(label, citation.paperId)

  const inner = (
    <>
      <Icon className={cn('size-3 shrink-0', iconClass)} aria-hidden />
      {id && <span className="shrink-0 font-mono text-teal-200/90">{id}</span>}
      {id && <span className="shrink-0 text-white/25" aria-hidden>·</span>}
      <span className="min-w-0 truncate">{where}</span>
    </>
  )
  const title = localCitationTitle(citation, ctx.paperFormat, t)
  const hoverTitle = quote ? `“${quote}”` : title

  return (
    <div className={cn('inline-flex max-w-full min-w-0 flex-col align-top', className)}>
      <span className="inline-flex max-w-full min-w-0 items-center gap-1">
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            title={hoverTitle}
            className={cn(chipClass, 'hover:border-white/25 hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50')}
          >
            {inner}
            <ExternalLinkIcon className="size-3 shrink-0 opacity-60" aria-hidden />
            <span className="sr-only"> — {title} {t('(opens in a new tab)')}</span>
          </a>
        ) : (
          <span className={chipClass} title={hoverTitle}>
            {inner}
          </span>
        )}
        {quote && (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls={quoteId}
            aria-label={open ? t('Hide the quote') : t('Show the quote')}
            title={open ? t('Hide the quote') : t('Show the quote')}
            className={cn(
              'flex size-5 shrink-0 items-center justify-center rounded-md border text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50',
              open ? 'border-teal-300/40 bg-teal-300/10 text-teal-200' : 'border-transparent',
            )}
          >
            <QuoteIcon className="size-3" aria-hidden />
          </button>
        )}
      </span>
      {quote && open && (
        <blockquote
          id={quoteId}
          className="mt-1.5 max-w-prose rounded-r-lg border-l-2 border-teal-300/30 bg-white/[0.025] px-2.5 py-1.5 text-xs leading-relaxed text-muted-foreground animate-in fade-in motion-reduce:animate-none"
        >
          <p className="break-words">“{quote}”</p>
        </blockquote>
      )}
    </div>
  )
}

/** Citations of one finding, wrapped on as many lines as needed. */
export function CitationList({ citations, className }: { citations: Citation[] | undefined; className?: string }) {
  const { t } = useT()
  if (!citations?.length) return null
  return (
    <ul className={cn('flex flex-wrap items-start gap-1.5', className)} aria-label={t('Citations')}>
      {citations.map((c, i) => (
        <li key={`${c.label}-${i}`} className="max-w-full min-w-0">
          <SourceLink citation={c} />
        </li>
      ))}
    </ul>
  )
}
