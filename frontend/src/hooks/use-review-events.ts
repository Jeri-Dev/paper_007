import { useEffect, useState } from 'react'
import { ApiError, isFinalStatus, readReviewEvents, type ReviewState, type ReviewStatus } from '@/lib/api'
import { normalizeReview } from '@/lib/review'

export type Connection = 'connecting' | 'live' | 'reconnecting' | 'closed'

export type ReviewEventsState = {
  review: ReviewState | null
  connection: Connection
  /** Fatal error (e.g. the review does not exist). */
  error: string | null
  /** Seconds until the next reconnection attempt while `reconnecting`. */
  retryIn: number | null
}

const INITIAL: ReviewEventsState = { review: null, connection: 'connecting', error: null, retryIn: null }

const BACKOFF_MS = [1000, 2000, 4000, 8000, 15000]

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      resolve()
    })
  })

/**
 * Follows a review through its NDJSON event stream. Reload-safe: the server sends the current
 * state first (or a single `end` if it is already final). If the stream drops before the
 * review is final, it reconnects with exponential backoff.
 */
export function useReviewEvents(reviewId: string): ReviewEventsState {
  const [state, setState] = useState<ReviewEventsState & { reviewId: string }>({ ...INITIAL, reviewId })

  // Reset when navigating to another review (derived state instead of an effect).
  if (state.reviewId !== reviewId) setState({ ...INITIAL, reviewId })

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const update = (patch: Partial<ReviewEventsState>) => {
      if (!signal.aborted) setState((s) => (s.reviewId === reviewId ? { ...s, ...patch } : s))
    }

    void (async () => {
      let attempt = 0
      let lastStatus = null as ReviewStatus | null
      while (!signal.aborted) {
        let received = false
        try {
          const ended = await readReviewEvents(reviewId, {
            signal,
            onEvent: (event) => {
              received = true
              attempt = 0
              lastStatus = event.review.status
              update({
                // Reviews stored before v2 lack some fields (checks…) or use the old verdicts.
                review: normalizeReview(event.review),
                connection: event.type === 'end' ? 'closed' : 'live',
                retryIn: null,
              })
            },
          })
          if (ended) return
        } catch (error) {
          if (signal.aborted) return
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
            update({
              connection: 'closed',
              error: error.status === 404 ? 'This review does not exist (it may have been deleted).' : error.message,
            })
            return
          }
        }
        if (signal.aborted) return
        // Dropped before `end`: keep following unless the last snapshot was already final.
        if (received && lastStatus && isFinalStatus(lastStatus)) {
          update({ connection: 'closed' })
          return
        }
        const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]
        attempt += 1
        update({ connection: 'reconnecting', retryIn: Math.round(delay / 1000) })
        await sleep(delay, signal)
        update({ connection: 'connecting', retryIn: null })
      }
    })()

    return () => controller.abort()
  }, [reviewId])

  return state
}
