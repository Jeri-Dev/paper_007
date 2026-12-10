// Hash routing: `#/` home, `#/reviews/:id` review, `#/reviews/:id/papers/:paperId` dossier,
// `#/how-it-works`.

export type Route =
  | { name: 'home' }
  | { name: 'review'; reviewId: string }
  | { name: 'dossier'; reviewId: string; paperId: string }
  | { name: 'how-it-works' }
  | { name: 'not-found'; path: string }

const decode = (segment: string) => {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#/, '')
  // Plain anchors (e.g. "#how-it-works") and the empty hash are the home page.
  if (!raw.startsWith('/')) return { name: 'home' }
  const path = raw.split(/[?#]/)[0]
  const segments = path.split('/').filter(Boolean).map(decode)
  if (segments.length === 0) return { name: 'home' }
  if (segments.length === 1 && segments[0] === 'how-it-works') return { name: 'how-it-works' }
  if (segments[0] === 'reviews' && segments.length === 2) return { name: 'review', reviewId: segments[1] }
  if (segments[0] === 'reviews' && segments.length === 4 && segments[2] === 'papers')
    return { name: 'dossier', reviewId: segments[1], paperId: segments[3] }
  return { name: 'not-found', path }
}

const enc = encodeURIComponent

export function routeHref(route: Route): string {
  switch (route.name) {
    case 'home':
      return '#/'
    case 'review':
      return `#/reviews/${enc(route.reviewId)}`
    case 'dossier':
      return `#/reviews/${enc(route.reviewId)}/papers/${enc(route.paperId)}`
    case 'how-it-works':
      return '#/how-it-works'
    case 'not-found':
      return `#${route.path}`
  }
}

export const homeHref = () => routeHref({ name: 'home' })
export const reviewHref = (reviewId: string) => routeHref({ name: 'review', reviewId })
export const howItWorksHref = () => routeHref({ name: 'how-it-works' })
export const dossierHref = (reviewId: string, paperId: string) => routeHref({ name: 'dossier', reviewId, paperId })
