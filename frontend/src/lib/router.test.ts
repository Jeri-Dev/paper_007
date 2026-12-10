import { describe, expect, it } from 'vitest'
import { dossierHref, howItWorksHref, parseRoute, reviewHref, routeHref } from '@/lib/router'

describe('parseRoute', () => {
  it('parses the home page', () => {
    for (const hash of ['', '#', '#/', '#how-it-works']) expect(parseRoute(hash)).toEqual({ name: 'home' })
  })

  it('parses a review and a dossier', () => {
    expect(parseRoute('#/reviews/rv-20261208-143012-ab12')).toEqual({ name: 'review', reviewId: 'rv-20261208-143012-ab12' })
    expect(parseRoute('#/reviews/rv-1/')).toEqual({ name: 'review', reviewId: 'rv-1' })
    expect(parseRoute('#/reviews/rv-1/papers/soil_study')).toEqual({ name: 'dossier', reviewId: 'rv-1', paperId: 'soil_study' })
  })

  it('decodes segments and ignores query strings', () => {
    expect(parseRoute('#/reviews/rv%201/papers/a%2Fb?tab=findings')).toEqual({ name: 'dossier', reviewId: 'rv 1', paperId: 'a/b' })
    expect(parseRoute('#/reviews/%E0%A4%A')).toEqual({ name: 'review', reviewId: '%E0%A4%A' })
  })

  it('parses the how-it-works page', () => {
    expect(parseRoute('#/how-it-works')).toEqual({ name: 'how-it-works' })
    expect(parseRoute('#/how-it-works/')).toEqual({ name: 'how-it-works' })
    expect(parseRoute('#/benchmarks')).toEqual({ name: 'not-found', path: '/benchmarks' })
    expect(parseRoute(howItWorksHref())).toEqual({ name: 'how-it-works' })
  })

  it('reports unknown paths', () => {
    expect(parseRoute('#/nope')).toEqual({ name: 'not-found', path: '/nope' })
    expect(parseRoute('#/reviews')).toEqual({ name: 'not-found', path: '/reviews' })
    expect(parseRoute('#/reviews/a/papers')).toEqual({ name: 'not-found', path: '/reviews/a/papers' })
  })

  it('round-trips hrefs', () => {
    expect(routeHref({ name: 'home' })).toBe('#/')
    expect(reviewHref('rv 1')).toBe('#/reviews/rv%201')
    expect(parseRoute(dossierHref('rv-1', 'a/b'))).toEqual({ name: 'dossier', reviewId: 'rv-1', paperId: 'a/b' })
  })
})
