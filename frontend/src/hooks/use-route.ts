import { useMemo, useSyncExternalStore } from 'react'
import { parseRoute } from '@/lib/router'

const subscribe = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

const getHash = () => window.location.hash

/** Current hash route; re-renders on navigation (links, back/forward, `navigate`). */
export function useRoute() {
  const hash = useSyncExternalStore(subscribe, getHash, () => '')
  return useMemo(() => parseRoute(hash), [hash])
}

export function navigate(href: string) {
  if (window.location.hash !== href) window.location.hash = href
}
