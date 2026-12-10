// Labels, colors and icons shared by the review UI (verdicts, decisions, checks, stages).

import {
  BanIcon,
  BookOpenIcon,
  CircleCheckIcon,
  CircleHelpIcon,
  CircleXIcon,
  ClipboardCheckIcon,
  CodeIcon,
  DatabaseIcon,
  FileSearchIcon,
  FileTextIcon,
  GlobeIcon,
  ListChecksIcon,
  ListOrderedIcon,
  PencilLineIcon,
  ScaleIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from 'lucide-react'
import type { AnyStageName, CheckKind, Confidence, Decision, EvidenceKind, PaperStatus, ReviewStatus, Verdict } from '@/lib/api'

/** The three verdicts of a main claim. Color never carries the meaning alone: every use pairs it with the icon or the label. */
export const VERDICT_LABELS: Record<Verdict, string> = {
  verified: 'Verified',
  contradicted: 'Contradicted',
  cannot_assess: 'Cannot be assessed',
}

/** Short form for tight spots (chips on a 390px screen). */
export const VERDICT_SHORT: Record<Verdict, string> = {
  verified: 'Verified',
  contradicted: 'Contradicted',
  cannot_assess: 'Unassessed',
}

/** One-letter column headers of the collection table (V / C / U). */
export const VERDICT_LETTER: Record<Verdict, string> = { verified: 'V', contradicted: 'C', cannot_assess: 'U' }

export const VERDICT_HINTS: Record<Verdict, string> = {
  verified: 'The paper’s results, tables, figures, data or cited source support the claim.',
  contradicted: 'Counter-evidence about the same quantity: a different value or a source stating the opposite.',
  cannot_assess: 'No evidence either way in the material available (it says where it looked).',
}

export const VERDICT_ICONS: Record<Verdict, LucideIcon> = {
  verified: CircleCheckIcon,
  contradicted: CircleXIcon,
  cannot_assess: CircleHelpIcon,
}

/** Hatched fill for "cannot be assessed": a second channel besides hue (print, color blindness). */
export const HATCH = 'bg-[repeating-linear-gradient(135deg,rgb(255_255_255/0.16)_0_2px,transparent_2px_5px)]'

type VerdictStyle = {
  /** Colored text (icons, numbers). */
  text: string
  /** Pill: border + tint + text. */
  badge: string
  /** Solid fill for bars. */
  bar: string
  /** Tinted container. */
  panel: string
  /** Left ribbon of a card. */
  ribbon: string
}

export const VERDICT_STYLES: Record<Verdict, VerdictStyle> = {
  verified: {
    text: 'text-emerald-300',
    badge: 'border-emerald-300/30 bg-emerald-300/10 text-emerald-200',
    bar: 'bg-emerald-400',
    panel: 'border-emerald-300/15 bg-emerald-300/[0.035]',
    ribbon: 'bg-emerald-400',
  },
  contradicted: {
    text: 'text-rose-300',
    badge: 'border-rose-400/40 bg-rose-400/10 text-rose-200',
    bar: 'bg-rose-500',
    panel: 'border-rose-400/20 bg-rose-400/[0.045]',
    ribbon: 'bg-rose-500',
  },
  cannot_assess: {
    text: 'text-zinc-400',
    badge: 'border-white/15 bg-white/[0.04] text-zinc-300',
    bar: `bg-zinc-500 ${HATCH}`,
    panel: 'border-white/10 bg-white/[0.02]',
    ribbon: `bg-zinc-600 ${HATCH}`,
  },
}

// --- Recommendation (CONTRACT v4.3) ---

export const DECISION_LABELS: Record<Decision, string> = {
  accept: 'Accept',
  minor_revision: 'Minor revision',
  major_revision: 'Major revision',
  reject: 'Reject',
}

export const DECISION_ICONS: Record<Decision, LucideIcon> = {
  accept: CircleCheckIcon,
  minor_revision: PencilLineIcon,
  major_revision: TriangleAlertIcon,
  reject: BanIcon,
}

export const DECISION_STYLES: Record<Decision, { text: string; badge: string; panel: string; glow: string; rule: string }> = {
  accept: {
    text: 'text-emerald-300',
    badge: 'border-emerald-300/30 bg-emerald-300/10 text-emerald-100',
    panel: 'border-emerald-300/25 bg-emerald-300/[0.04]',
    glow: 'bg-emerald-400/[0.10]',
    rule: 'via-emerald-300/50',
  },
  minor_revision: {
    text: 'text-sky-300',
    badge: 'border-sky-300/30 bg-sky-300/10 text-sky-100',
    panel: 'border-sky-300/25 bg-sky-300/[0.04]',
    glow: 'bg-sky-400/[0.10]',
    rule: 'via-sky-300/50',
  },
  major_revision: {
    text: 'text-amber-300',
    badge: 'border-amber-300/35 bg-amber-300/10 text-amber-100',
    panel: 'border-amber-300/25 bg-amber-300/[0.04]',
    glow: 'bg-amber-400/[0.10]',
    rule: 'via-amber-300/50',
  },
  reject: {
    text: 'text-rose-300',
    badge: 'border-rose-400/40 bg-rose-400/10 text-rose-100',
    panel: 'border-rose-400/25 bg-rose-400/[0.045]',
    glow: 'bg-rose-500/[0.10]',
    rule: 'via-rose-400/50',
  },
}

export const CONFIDENCE_LABELS: Record<Confidence, string> = { low: 'Low confidence', medium: 'Medium confidence', high: 'High confidence' }

// --- Checks and stages ---

export const CHECK_LABELS: Record<CheckKind, string> = {
  references: 'Reference URLs',
  data: 'Data & code',
}

export const CHECK_ICONS: Record<CheckKind, LucideIcon> = {
  references: BookOpenIcon,
  data: CodeIcon,
}

export const STAGE_LABELS: Record<AnyStageName, string> = {
  extract: 'Read',
  claims: 'Main claims',
  evidence: 'Evidence',
  paper: 'Vs. paper',
  references: 'References',
  data: 'Data & code',
  dossier: 'Dossier',
  // Reviews made before v4.
  internal: 'Internal',
  web: 'Web',
  audit: 'Audit',
}

export const STAGE_ICONS: Record<AnyStageName, LucideIcon> = {
  extract: FileTextIcon,
  claims: ListOrderedIcon,
  evidence: DatabaseIcon,
  paper: FileSearchIcon,
  ...CHECK_ICONS,
  dossier: ClipboardCheckIcon,
  internal: ScaleIcon,
  web: GlobeIcon,
  audit: ListChecksIcon,
}

export const STATUS_STYLES: Record<ReviewStatus | PaperStatus, string> = {
  queued: 'border-white/15 text-muted-foreground',
  running: 'border-teal-300/40 bg-teal-300/10 text-teal-200',
  completed: 'border-teal-300/25 bg-teal-300/[0.06] text-teal-100',
  failed: 'border-rose-400/35 bg-rose-400/10 text-rose-200',
  cancelled: 'border-white/15 bg-white/[0.04] text-muted-foreground',
  interrupted: 'border-amber-200/30 bg-amber-200/10 text-amber-100',
}

/** Message the backend uses for a check left out of the review (CONTRACT v2.3). */
export const NOT_SELECTED = 'Not selected for this review'

export const EVIDENCE_KIND_LABELS: Record<EvidenceKind, string> = {
  paper: 'Paper',
  supplement: 'Supplement',
  correction: 'Correction',
  data: 'Data',
  code: 'Code',
  reference: 'Reference',
}
