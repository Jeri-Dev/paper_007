// Labels, colors and icons shared by the review UI (verdicts, severities, checks, stages).

import {
  BookOpenIcon,
  ClipboardCheckIcon,
  CodeIcon,
  FileTextIcon,
  GlobeIcon,
  ScaleIcon,
  type LucideIcon,
} from 'lucide-react'
import type { CheckKind, PaperStatus, ReviewStatus, Severity, StageName, Verdict } from '@/lib/api'

export const VERDICT_LABELS: Record<Verdict, string> = {
  supported: 'Supported',
  partially_supported: 'Partially supported',
  unsupported: 'Unsupported',
  contradicted: 'Contradicted',
  unverifiable: 'Unverifiable',
}

/** Text, border and background tints per verdict; `bar` is the solid fill for charts. */
export const VERDICT_STYLES: Record<Verdict, { text: string; badge: string; bar: string; dot: string; panel: string }> = {
  supported: { panel: 'border-emerald-300/20 bg-emerald-300/[0.04]', text: 'text-emerald-300', badge: 'border-emerald-300/30 bg-emerald-300/10 text-emerald-200', bar: 'bg-emerald-400', dot: 'bg-emerald-400' },
  partially_supported: { panel: 'border-amber-200/20 bg-amber-200/[0.04]', text: 'text-amber-200', badge: 'border-amber-200/30 bg-amber-200/10 text-amber-100', bar: 'bg-amber-300', dot: 'bg-amber-300' },
  unsupported: { panel: 'border-orange-400/20 bg-orange-400/[0.04]', text: 'text-orange-300', badge: 'border-orange-400/30 bg-orange-400/10 text-orange-200', bar: 'bg-orange-500', dot: 'bg-orange-500' },
  contradicted: { panel: 'border-rose-400/20 bg-rose-400/[0.04]', text: 'text-rose-300', badge: 'border-rose-400/35 bg-rose-400/10 text-rose-200', bar: 'bg-rose-500', dot: 'bg-rose-500' },
  unverifiable: { panel: 'border-white/10 bg-white/[0.02]', text: 'text-zinc-400', badge: 'border-white/15 bg-white/[0.04] text-zinc-300', bar: 'bg-zinc-500', dot: 'bg-zinc-500' },
}

export const SEVERITY_LABELS: Record<Severity, string> = { critical: 'Critical', major: 'Major', minor: 'Minor', info: 'Info' }

export const SEVERITY_STYLES: Record<Severity, string> = {
  critical: 'border-rose-400/40 bg-rose-500/15 text-rose-200',
  major: 'border-orange-400/35 bg-orange-400/10 text-orange-200',
  minor: 'border-amber-200/25 bg-amber-200/[0.06] text-amber-100/90',
  info: 'border-sky-300/25 bg-sky-300/[0.06] text-sky-200/90',
}

export const CHECK_LABELS: Record<CheckKind, string> = {
  internal: 'Internal consistency',
  references: 'References',
  data: 'Data & code',
  web: 'Web',
}

export const CHECK_ICONS: Record<CheckKind, LucideIcon> = {
  internal: ScaleIcon,
  references: BookOpenIcon,
  data: CodeIcon,
  web: GlobeIcon,
}

export const STAGE_LABELS: Record<StageName, string> = {
  extract: 'Extract',
  internal: 'Internal',
  references: 'References',
  data: 'Data & code',
  web: 'Web',
  dossier: 'Dossier',
}

export const STAGE_ICONS: Record<StageName, LucideIcon> = {
  extract: FileTextIcon,
  ...CHECK_ICONS,
  dossier: ClipboardCheckIcon,
}

export const CONFIDENCE_LABELS = { low: 'Low confidence', medium: 'Medium confidence', high: 'High confidence' } as const

export const STATUS_STYLES: Record<ReviewStatus | PaperStatus, string> = {
  queued: 'border-white/15 text-muted-foreground',
  running: 'border-teal-300/40 bg-teal-300/10 text-teal-200',
  completed: 'border-emerald-300/30 bg-emerald-300/10 text-emerald-200',
  failed: 'border-rose-400/35 bg-rose-400/10 text-rose-200',
  cancelled: 'border-white/15 bg-white/[0.04] text-muted-foreground',
  interrupted: 'border-amber-200/30 bg-amber-200/10 text-amber-100',
}

