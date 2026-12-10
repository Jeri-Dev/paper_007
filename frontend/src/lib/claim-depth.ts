// How many main claims to extract per paper (sent as `maxClaims` in the manifest; the backend accepts 1–15).
// Above 8, the model also lists important secondary findings that the paper reports with numbers.

export type ClaimDepth = 8 | 12 | 15

export const CLAIM_DEPTHS: { value: ClaimDepth; label: string; hint: string }[] = [
  { value: 8, label: 'Main claims', hint: 'Only what the abstract and conclusions headline (up to 8). The shortest dossier.' },
  { value: 12, label: 'Extended', hint: 'The headline claims plus important secondary results reported with numbers (up to 12).' },
  { value: 15, label: 'Thorough', hint: 'As many key findings as the paper supports (up to 15). A longer dossier and more model calls.' },
]

export const DEFAULT_DEPTH: ClaimDepth = 8
const STORAGE_KEY = 'paper007.maxClaims'

export function isClaimDepth(value: unknown): value is ClaimDepth {
  return CLAIM_DEPTHS.some((d) => d.value === value)
}

export function loadDepth(): ClaimDepth {
  try {
    const n = Number(localStorage.getItem(STORAGE_KEY))
    return isClaimDepth(n) ? n : DEFAULT_DEPTH
  } catch {
    return DEFAULT_DEPTH
  }
}

export function saveDepth(depth: ClaimDepth): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(depth))
  } catch {
    // Not persisted; the choice still applies to this visit.
  }
}
