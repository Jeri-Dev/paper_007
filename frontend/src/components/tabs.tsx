import type { KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'

export type TabDef<T extends string> = { value: T; label: string; count?: string }

/** WAI-ARIA tabs: arrow keys / Home / End move between tabs, Tab moves into the panel. */
export function Tabs<T extends string>({
  value,
  onChange,
  tabs,
  label,
  idPrefix = 'tab',
}: {
  value: T
  onChange: (tab: T) => void
  tabs: TabDef<T>[]
  label: string
  idPrefix?: string
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const index = tabs.findIndex((t) => t.value === value)
    const keys: Record<string, number> = {
      ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }
    const next = keys[e.key]
    if (next === undefined) return
    e.preventDefault()
    onChange(tabs[next].value)
    document.getElementById(`${idPrefix}-${tabs[next].value}`)?.focus()
  }

  return (
    <div
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="grid grid-cols-3 gap-0.5 rounded-lg border border-white/10 p-0.5 sm:flex sm:w-fit"
    >
      {tabs.map((t) => {
        const selected = t.value === value
        return (
          <button
            key={t.value}
            id={`${idPrefix}-${t.value}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(t.value)}
            className={cn(
              'flex min-w-0 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-teal-300/50 sm:px-3 sm:text-sm',
              selected ? 'bg-white/10 text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <span className="truncate">{t.label}</span>
            {t.count !== undefined && <span className="shrink-0 font-normal tabular-nums opacity-60">{t.count}</span>}
          </button>
        )
      })}
    </div>
  )
}
