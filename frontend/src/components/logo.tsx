import { cn } from '@/lib/utils'

export function Logo({ className }: { className?: string }) {
  return (
    <a href="#/" className={cn('flex items-center gap-2.5 text-foreground', className)}>
      <svg viewBox="0 0 32 32" fill="none" className="size-7" aria-hidden>
        <rect x="0.5" y="0.5" width="31" height="31" rx="8" className="fill-white/[0.04] stroke-white/10" />
        <path d="M10 7h8l5 5v13H10z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        <path
          d="m13.5 18.5 2.5 2.5 4.5-5"
          className="stroke-teal-300"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="text-[15px] font-semibold tracking-tight">
        Paper <span className="text-muted-foreground">007</span>
      </span>
    </a>
  )
}
