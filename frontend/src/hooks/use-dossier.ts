import { createContext, useContext } from 'react'
import type { CitationContext } from '@/lib/dossier'

/** What citation links need: the review and the paper's own file (PDF or Markdown). */
export type DossierContextValue = CitationContext & { paperId: string }

export const DossierContext = createContext<DossierContextValue | null>(null)

export function useDossier(): DossierContextValue {
  const value = useContext(DossierContext)
  if (!value) throw new Error('useDossier must be used inside a dossier page')
  return value
}
