import { ChevronDownIcon, LayersIcon } from 'lucide-react'
import { Popover } from 'radix-ui'
import { CLAIM_DEPTHS, DEFAULT_DEPTH, type ClaimDepth } from '@/lib/claim-depth'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

type DepthSelectorProps = {
  value: ClaimDepth
  onChange: (depth: ClaimDepth) => void
  disabled?: boolean
}

/** A compact "Claims ≤ 8" pill that opens the choice of how many main claims to extract per paper. */
export function DepthSelector({ value, onChange, disabled }: DepthSelectorProps) {
  const { t } = useT()
  const current = CLAIM_DEPTHS.find((d) => d.value === value) ?? CLAIM_DEPTHS[0]!
  const deeper = value !== DEFAULT_DEPTH

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={t('Claims per paper: {label}, up to {n}. Change', { label: t(current.label), n: value })}
          className={cn(
            'group flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-teal-300/50 disabled:opacity-50 data-[state=open]:border-teal-300/40 data-[state=open]:bg-teal-300/[0.06]',
            deeper
              ? 'border-sky-300/30 bg-sky-300/[0.06] text-sky-100 hover:border-sky-300/50'
              : 'border-white/10 bg-white/[0.03] text-muted-foreground hover:border-white/20 hover:text-foreground',
          )}
        >
          <LayersIcon className={cn('size-3.5', deeper ? 'text-sky-300' : 'text-teal-300')} aria-hidden />
          <span className="hidden sm:inline">{t('Claims')}</span>
          <span className="font-medium tabular-nums">≤{value}</span>
          <ChevronDownIcon className="size-3 opacity-60 transition-transform group-data-[state=open]:rotate-180" aria-hidden />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="z-50 w-[min(24rem,calc(100vw-1.5rem))] rounded-xl border border-white/10 bg-neutral-950 p-1.5 text-sm shadow-[0_24px_60px_-20px_rgba(0,0,0,0.95)] backdrop-blur-md outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          <div role="radiogroup" aria-labelledby="depth-selector-title">
            <p id="depth-selector-title" className="px-2 pt-1 pb-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {t('Claims per paper')}
            </p>
            <ul className="space-y-0.5">
              {CLAIM_DEPTHS.map((d) => {
                const on = d.value === value
                const hintId = `depth-hint-${d.value}`
                return (
                  <li key={d.value}>
                    <label
                      className={cn(
                        'relative flex cursor-pointer items-start gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-white/[0.04] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-teal-300/50',
                        !on && 'opacity-75',
                      )}
                    >
                      <input
                        type="radio"
                        name="claim-depth"
                        checked={on}
                        onChange={() => onChange(d.value)}
                        aria-describedby={hintId}
                        className="sr-only"
                      />
                      <span
                        aria-hidden
                        className={cn(
                          'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors',
                          on ? 'border-teal-300' : 'border-white/25',
                        )}
                      >
                        {on && <span className="size-2 rounded-full bg-teal-300" />}
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-baseline gap-2 leading-tight font-medium text-foreground">
                          {t(d.label)}
                          <span className="font-mono text-xs font-normal text-muted-foreground tabular-nums">≤{d.value}</span>
                        </span>
                        <span id={hintId} className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                          {t(d.hint)}
                        </span>
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </div>
          <p className="mt-1 border-t border-white/[0.06] px-2 pt-2 pb-1 text-xs leading-snug text-muted-foreground">
            {t('It is a maximum: papers with fewer main findings get fewer claims.')}
          </p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
