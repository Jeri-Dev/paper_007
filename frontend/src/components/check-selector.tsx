import { CheckIcon, ChevronDownIcon, ListChecksIcon } from 'lucide-react'
import { Popover } from 'radix-ui'
import { CHECK_KINDS, type CheckKind } from '@/lib/api'
import { ALWAYS_ON, CHECK_OPTIONS, toggleCheck } from '@/lib/check-selection'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

type CheckSelectorProps = {
  value: CheckKind[]
  onChange: (checks: CheckKind[]) => void
  disabled?: boolean
}

/** A compact "Checks 2/2" pill that opens the list of optional checks to include. */
export function CheckSelector({ value, onChange, disabled }: CheckSelectorProps) {
  const { t } = useT()
  const all = value.length === CHECK_KINDS.length
  const n = CHECK_KINDS.length
  const summary = all
    ? t('All {n} optional checks', { n })
    : value.length === 0
      ? t('Paper verification only')
      : t('{count} of {n} optional checks', { count: value.length, n })

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={t('Checks to run: {summary}. Change', { summary })}
          className={cn(
            'group flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-teal-300/50 disabled:opacity-50 data-[state=open]:border-teal-300/40 data-[state=open]:bg-teal-300/[0.06]',
            all
              ? 'border-white/10 bg-white/[0.03] text-muted-foreground hover:border-white/20 hover:text-foreground'
              : 'border-amber-200/30 bg-amber-200/[0.06] text-amber-100 hover:border-amber-200/50',
          )}
        >
          <ListChecksIcon className={cn('size-3.5', all ? 'text-teal-300' : 'text-amber-200')} aria-hidden />
          <span className="hidden sm:inline">{t('Checks')}</span>
          <span className="font-medium tabular-nums">
            {value.length}/{n}
          </span>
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
          <div role="group" aria-labelledby="check-selector-title">
            <div className="flex items-center justify-between gap-2 px-2 pt-1 pb-1.5">
              <p id="check-selector-title" className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {t('Optional checks')}
              </p>
              <button
                type="button"
                onClick={() => onChange(all ? [] : [...CHECK_KINDS])}
                className="rounded-sm text-xs text-teal-300/90 outline-none hover:text-teal-200 focus-visible:ring-2 focus-visible:ring-teal-300/50"
              >
                {all ? t('Clear all') : t('Select all')}
              </button>
            </div>
            <ul className="space-y-0.5">
              {CHECK_KINDS.map((kind) => {
                const { label, hint, icon: Icon } = CHECK_OPTIONS[kind]
                const on = value.includes(kind)
                const hintId = `check-hint-${kind}`
                return (
                  <li key={kind}>
                    <label
                      className={cn(
                        'relative flex cursor-pointer items-start gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-white/[0.04] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-teal-300/50',
                        !on && 'opacity-70',
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={(e) => onChange(toggleCheck(value, kind, e.target.checked))}
                        aria-describedby={hintId}
                        className="sr-only"
                      />
                      <span
                        aria-hidden
                        className={cn(
                          'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-[5px] border transition-colors',
                          on ? 'border-teal-300 bg-teal-300 text-neutral-950' : 'border-white/25 bg-transparent',
                        )}
                      >
                        {on && <CheckIcon className="size-3" strokeWidth={3} />}
                      </span>
                      <Icon className={cn('mt-0.5 size-4 shrink-0', on ? 'text-teal-300' : 'text-muted-foreground')} aria-hidden />
                      <span className="min-w-0">
                        <span className="block leading-tight font-medium text-foreground">{t(label)}</span>
                        <span id={hintId} className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                          {t(hint)}
                        </span>
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </div>
          <p className="mt-1 border-t border-white/[0.06] px-2 pt-2 pb-1 text-xs leading-snug text-muted-foreground" aria-live="polite">
            {t(ALWAYS_ON)}
          </p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
