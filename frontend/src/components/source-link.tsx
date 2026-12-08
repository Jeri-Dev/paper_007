import type { ReactNode } from 'react'
import { BookOpenIcon, ExternalLinkIcon, FileCodeIcon, FileTextIcon, GlobeIcon, QuoteIcon } from 'lucide-react'
import { useDossier } from '@/hooks/use-dossier'
import { fileUrl, safeHttpUrl, type SourceLocation } from '@/lib/api'
import { entryLinks } from '@/lib/bibliography'
import { fileSourceLabel, paperSourceLabel } from '@/lib/sources'
import { cn } from '@/lib/utils'

const linkClass =
  'inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[11px] text-foreground/85 transition-colors outline-none hover:border-white/25 hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50'

function External({ href, children, label, className }: { href: string; children: ReactNode; label?: string; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" title={label} className={cn(linkClass, className)}>
      {children}
      <ExternalLinkIcon className="size-3 shrink-0 opacity-60" aria-hidden />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  )
}

/** One piece of evidence, rendered the same way everywhere in the dossier. */
export function SourceLink({ source, showQuote = true }: { source: SourceLocation; showQuote?: boolean }) {
  const { reviewId, paperId, paperFile, entriesById, showEntry } = useDossier()
  let chip: ReactNode

  switch (source.type) {
    case 'paper': {
      const label = paperSourceLabel(source)
      chip = (
        <External href={fileUrl(reviewId, paperId, paperFile, source.page)} label={`Open the paper at page ${source.page}`}>
          <FileTextIcon className="size-3 shrink-0 text-teal-300" aria-hidden />
          <span className="truncate">{label}</span>
        </External>
      )
      break
    }
    case 'supplement':
      chip = (
        <External href={fileUrl(reviewId, paperId, source.path, source.page)} label={`Open ${source.path} at page ${source.page}`}>
          <FileTextIcon className="size-3 shrink-0 text-sky-300" aria-hidden />
          <span className="truncate font-mono">{source.path}</span>
          <span className="shrink-0 text-muted-foreground">p. {source.page}</span>
        </External>
      )
      break
    case 'file':
      chip = (
        <External href={fileUrl(reviewId, paperId, source.path)} label={`Open ${source.path}${source.line ? ` (line ${source.line})` : ''}`}>
          <FileCodeIcon className="size-3 shrink-0 text-violet-300" aria-hidden />
          <span className="truncate font-mono">{fileSourceLabel(source)}</span>
        </External>
      )
      break
    case 'reference': {
      const entry = entriesById.get(source.entryId)
      const title = source.title ?? entry?.title
      const external = safeHttpUrl(source.url) ?? (entry ? (entryLinks(entry)[0]?.href ?? null) : null)
      chip = (
        <span className="inline-flex max-w-full min-w-0 items-center gap-1">
          <button
            type="button"
            onClick={() => showEntry(source.entryId)}
            title="Show in the bibliography"
            className={cn(linkClass, 'border-teal-300/25 bg-teal-300/[0.05]')}
          >
            <BookOpenIcon className="size-3 shrink-0 text-teal-300/90" aria-hidden />
            <span className="shrink-0 font-mono">{source.key}</span>
            {title && <span className="truncate text-muted-foreground">{title}</span>}
          </button>
          {external && (
            <a
              href={external}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open ${source.key} externally (opens in a new tab)`}
              className="flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
            >
              <ExternalLinkIcon className="size-3" aria-hidden />
            </a>
          )}
        </span>
      )
      break
    }
    case 'web': {
      const href = safeHttpUrl(source.url)
      const host = href ? new URL(href).host.replace(/^www\./, '') : source.url
      const inner = (
        <>
          <GlobeIcon className="size-3 shrink-0 text-sky-300" aria-hidden />
          <span className="truncate">{source.title ?? host}</span>
          {source.title && <span className="hidden shrink-0 text-muted-foreground sm:inline">{host}</span>}
        </>
      )
      chip = href ? <External href={href}>{inner}</External> : <span className={linkClass}>{inner}</span>
      break
    }
  }

  return (
    <div className="min-w-0">
      {chip}
      {showQuote && source.quote && (
        <blockquote className="mt-1.5 flex gap-2 rounded-lg bg-white/[0.03] px-2.5 py-2 text-xs leading-relaxed text-muted-foreground">
          <QuoteIcon className="mt-0.5 size-3 shrink-0 text-white/25" aria-hidden />
          <p className="min-w-0 break-words">{source.quote}</p>
        </blockquote>
      )}
    </div>
  )
}

export function SourceList({ sources, className }: { sources: SourceLocation[]; className?: string }) {
  if (sources.length === 0) return null
  return (
    <ul className={cn('space-y-2', className)} aria-label="Sources">
      {sources.map((source, i) => (
        <li key={i} className="min-w-0">
          <SourceLink source={source} />
        </li>
      ))}
    </ul>
  )
}
