import { STAGES, type PaperState, type ReviewState } from '@/lib/api'

/** 0..1 progress of a paper through its stages (a running stage counts its done/total). */
export function paperProgress(paper: PaperState): number {
  if (paper.status === 'completed') return 1
  let sum = 0
  for (const name of STAGES) {
    const stage = paper.stages[name]
    if (stage.status === 'completed' || stage.status === 'skipped' || stage.status === 'failed') sum += 1
    else if (stage.status === 'running') {
      if (name === 'extract' && paper.extraction?.pagesToAnalyze)
        sum += Math.min(1, paper.extraction.pagesAnalyzed / paper.extraction.pagesToAnalyze) * 0.95
      else if (stage.total) sum += Math.min(1, (stage.done ?? 0) / stage.total) * 0.95
    }
  }
  return sum / STAGES.length
}

/** 0..1 progress of the whole review. */
export function reviewProgress(review: ReviewState): number {
  if (review.papers.length === 0) return 0
  return review.papers.reduce((n, p) => n + paperProgress(p), 0) / review.papers.length
}
