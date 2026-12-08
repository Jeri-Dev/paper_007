import { createContext, useContext } from 'react'
import type { BibliographyEntry, Claim, ClaimAssessment, Finding } from '@/lib/api'

/** What source links and finding cards need to resolve ids and jump between tabs. */
export type DossierContextValue = {
  reviewId: string
  paperId: string
  /** Path of the main PDF inside the paper's folder. */
  paperFile: string
  claimsById: Map<string, Claim>
  entriesById: Map<string, BibliographyEntry>
  findingsById: Map<string, Finding>
  assessmentsById: Map<string, ClaimAssessment>
  /** Opens the Bibliography tab on that entry. */
  showEntry: (entryId: string) => void
  /** Opens the Claims tab on that claim. */
  showClaim: (claimId: string) => void
}

export const DossierContext = createContext<DossierContextValue | null>(null)

export function useDossier(): DossierContextValue {
  const value = useContext(DossierContext)
  if (!value) throw new Error('useDossier must be used inside a dossier page')
  return value
}
