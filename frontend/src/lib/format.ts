export function formatDateTime(iso: string, locale = 'en-US'): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(locale, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`
  const seconds = Math.round(ms / 1000)
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

/** Compact number for stats tables: integers as is, others with up to 3 significant decimals. */
export function formatNumber(value: number | undefined, locale = 'en-US'): string {
  if (value === undefined || Number.isNaN(value)) return '—'
  if (Number.isInteger(value)) return value.toLocaleString(locale)
  const abs = Math.abs(value)
  const digits = abs >= 100 ? 1 : abs >= 1 ? 2 : 3
  return value.toLocaleString(locale, { maximumFractionDigits: digits })
}

/** Saves text as a file in the browser. */
export function downloadText(text: string, fileName: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  URL.revokeObjectURL(url)
}
