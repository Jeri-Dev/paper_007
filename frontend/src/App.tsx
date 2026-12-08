import type { ReactNode } from 'react'
import { BookOpenIcon, CodeIcon, CrosshairIcon, GlobeIcon, ScaleIcon } from 'lucide-react'
import { AppHeader } from '@/components/app-header'
import { Backdrop } from '@/components/backdrop'
import { DossierPage } from '@/components/dossier-page'
import { PaperDropzone } from '@/components/paper-dropzone'
import { PageMessage, ReviewPage } from '@/components/review-page'
import { navigate, useRoute } from '@/hooks/use-route'
import { createReview } from '@/lib/api'
import { reviewHref } from '@/lib/router'
import type { ReviewSubmission } from '@/lib/submission'

const CHECKS = [
  { icon: ScaleIcon, label: 'Claims vs. the paper' },
  { icon: BookOpenIcon, label: 'References looked up' },
  { icon: CodeIcon, label: 'Data & R code re-run' },
  { icon: GlobeIcon, label: 'Web when needed' },
  { icon: CrosshairIcon, label: 'Exact source for every finding' },
]

function App() {
  const route = useRoute()

  switch (route.name) {
    case 'home':
      return <HomePage />
    case 'review':
      return (
        <PageShell key={route.reviewId}>
          <ReviewPage reviewId={route.reviewId} />
        </PageShell>
      )
    case 'dossier':
      return (
        <PageShell key={`${route.reviewId}/${route.paperId}`}>
          <DossierPage reviewId={route.reviewId} paperId={route.paperId} />
        </PageShell>
      )
    case 'not-found':
      return (
        <PageShell>
          <PageMessage title="Page not found">
            <p>
              Nothing lives at <span className="font-mono">{route.path}</span>.
            </p>
          </PageMessage>
        </PageShell>
      )
  }
}

/** Scrolling layout for the review and dossier pages. */
function PageShell({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <AppHeader />
      <main className="relative z-10 min-h-0 flex-1 overflow-y-auto pt-2">{children}</main>
    </div>
  )
}

async function startReview(submission: ReviewSubmission) {
  const { reviewId } = await createReview(submission)
  navigate(reviewHref(reviewId))
}

function HomePage() {
  return (
    <div className="relative flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <Backdrop />
      <AppHeader />

      <main className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4 pb-6">
        <h1 className="text-center text-4xl font-semibold tracking-[-0.04em] text-balance sm:text-6xl [@media(max-height:720px)]:sm:text-5xl">
          Every claim, checked.
        </h1>
        <p className="mt-4 max-w-xl text-center text-[15px] leading-relaxed text-pretty text-muted-foreground sm:text-lg [@media(max-height:720px)]:mt-3 [@media(max-height:720px)]:sm:text-base">
          Drop one or more papers, with their data and R code. We read them, re-run the analysis, and hand back a review dossier
          where every finding points to its exact source.
        </p>

        <div className="mt-8 w-full max-w-2xl sm:mt-10 [@media(max-height:720px)]:sm:mt-6">
          <PaperDropzone onSubmit={startReview} />
        </div>

        <ul className="flex max-w-2xl flex-wrap justify-center gap-2 [@media(max-height:760px)]:hidden">
          {CHECKS.map(({ icon: Icon, label }) => (
            <li
              key={label}
              className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.02] px-3 py-1 text-xs text-muted-foreground sm:text-sm"
            >
              <Icon className="size-3.5 text-teal-300/80" />
              {label}
            </li>
          ))}
        </ul>
      </main>

      <footer className="relative z-10 px-4 pb-5 text-center text-xs text-muted-foreground/70 [@media(max-height:640px)]:hidden">
        Section, page, figure, table, or file and line — nothing without a source.
      </footer>
    </div>
  )
}

export default App
