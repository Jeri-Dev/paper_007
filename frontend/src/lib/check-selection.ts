// Which optional checks a review runs (CONTRACT v4). The paper verification always runs.
// The last choice is remembered in localStorage.

import { BookOpenIcon, CodeIcon, type LucideIcon } from 'lucide-react'
import { CHECK_KINDS, type CheckKind } from '@/lib/api'

/** The two optional checks as the upload form and the How it works page describe them. */
export const CHECK_OPTIONS: Record<CheckKind, { label: string; hint: string; icon: LucideIcon }> = {
  references: {
    label: 'References (URLs in the paper’s bibliography)',
    hint: 'Only references cited by the main claims with a URL, DOI or arXiv id: fetched and read. No web search.',
    icon: BookOpenIcon,
  },
  data: { label: 'Data & code', hint: 'Re-runs R and Python scripts and checks the data against the main claims', icon: CodeIcon },
}

/** Always runs, whatever is selected. */
export const ALWAYS_ON = 'Main claims are always checked against the whole paper (results, tables, figures, supplements).'

export const CHECKS_STORAGE_KEY = 'paper007.checks'

/** Keeps the known kinds, in pipeline order, without duplicates. Null if the value isn't a list. */
export function normalizeChecks(value: unknown): CheckKind[] | null {
  if (!Array.isArray(value)) return null
  const wanted = new Set(value.filter((v): v is CheckKind => typeof v === 'string' && (CHECK_KINDS as string[]).includes(v)))
  return CHECK_KINDS.filter((kind) => wanted.has(kind))
}

/** Parses what was stored; anything unreadable falls back to both checks. */
export function parseStoredChecks(raw: string | null): CheckKind[] {
  if (raw === null) return [...CHECK_KINDS]
  try {
    return normalizeChecks(JSON.parse(raw)) ?? [...CHECK_KINDS]
  } catch {
    return [...CHECK_KINDS]
  }
}

export function loadChecks(): CheckKind[] {
  try {
    return parseStoredChecks(window.localStorage.getItem(CHECKS_STORAGE_KEY))
  } catch {
    // Storage disabled (private mode, sandboxed iframe…).
    return [...CHECK_KINDS]
  }
}

export function saveChecks(checks: readonly CheckKind[]) {
  try {
    window.localStorage.setItem(CHECKS_STORAGE_KEY, JSON.stringify(checks))
  } catch {
    // Not remembering the choice is fine.
  }
}

/** Adds or removes one check, keeping pipeline order. */
export function toggleCheck(checks: readonly CheckKind[], kind: CheckKind, on: boolean): CheckKind[] {
  return normalizeChecks(on ? [...checks, kind] : checks.filter((k) => k !== kind)) ?? []
}
