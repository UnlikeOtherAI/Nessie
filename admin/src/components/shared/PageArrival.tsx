import { useQueryClient, type Query, type QueryClient } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Skeleton } from '../primitives/Skeleton'

/**
 * Longest a screen's body waits for its first reads. Past it the body shows
 * whatever has arrived, and each section still loading keeps its own
 * placeholder, exactly as before this existed — so the cap bounds how much
 * later a slow screen appears, never whether it does. The shared skeleton is
 * on screen from 450 ms, so a slow read is a calm placeholder for this long
 * rather than half a page that then moves.
 */
export const ARRIVAL_LIMIT_MS = 2000

/** How long the cache must stay without a first read in flight to count as settled. */
export const ARRIVAL_QUIET_MS = 80

/** A read the screen has no answer for yet and is fetching now. */
export const isFirstRead = (query: Query): boolean =>
  query.state.data === undefined && query.state.fetchStatus === 'fetching'

/** How many first reads are in flight anywhere in the cache. */
export const firstReadsInFlight = (client: QueryClient): number =>
  client.getQueryCache().findAll({ predicate: isFirstRead }).length

/**
 * Whether a body should wait at all, decided before the first paint from what
 * its children asked the cache for while they rendered.
 *
 * A query is built into the cache during the render that asks for it, but it
 * only starts fetching when its observer subscribes, after the paint. So at
 * layout time a child's new read is visible only as a cache entry with no
 * data. A body whose children built nothing without data (every read was
 * already cached, or it reads nothing) has nothing to wait for and shows on
 * its first frame; anything else waits for the fetch check below.
 */
export const mayHaveFirstReads = (client: QueryClient, before: ReadonlySet<string>): boolean =>
  client.getQueryCache().getAll().some((query) => query.state.data === undefined
    && (query.state.fetchStatus === 'fetching' || !before.has(query.queryHash)))

/**
 * A screen arrives once.
 *
 * A body made of several sections, each with its own read, used to draw a
 * "Loading…" line per section and let each one grow into its content as its
 * read landed — so everything under the first section moved once for every
 * read above it. The audit behind this measured a settings page's last
 * section travelling 346 px and then 67 px more while the page loaded.
 *
 * Instead the body is laid out from its first render, so every read starts at
 * once, but kept invisible until the reads it started have answered (or
 * {@link ARRIVAL_LIMIT_MS} passes), and then it appears whole. A screen whose
 * reads are already cached shows on its first frame. After arrival nothing is
 * held again: a tab, a filter or a second page loads inline as it always did.
 *
 * Only first reads hold it — a background refresh of data already on screen
 * never hides anything.
 *
 * Phases: `deciding` is the one render before layout, never painted; `shown`
 * arrived on its first frame, so it has no entrance; `revealed` was held and
 * fades in.
 */
export type ArrivalPhase = 'deciding' | 'holding' | 'shown' | 'revealed'

/**
 * `pending` is the page saying it is still deciding what to show — a scope it
 * has not resolved, an address it is about to replace — which no read in
 * flight can tell this hook. It holds the body exactly like a first read does,
 * under the same limit counted from the body's first render.
 */
export const useFirstReadsArrival = (pending = false): ArrivalPhase => {
  const client = useQueryClient()
  // Taken during the body's own render, before its children render and build
  // their reads into the cache.
  const before = useRef<ReadonlySet<string> | null>(null)
  if (before.current === null) {
    before.current = new Set(client.getQueryCache().getAll().map((query) => query.queryHash))
  }
  const mountedAt = useRef(0)
  // The first frame is decided once; later changes of `pending` are the effect's.
  const pendingAtMount = useRef(pending)
  const [phase, setPhase] = useState<ArrivalPhase>('deciding')

  useLayoutEffect(() => {
    mountedAt.current = performance.now()
    setPhase(pendingAtMount.current || mayHaveFirstReads(client, before.current ?? new Set()) ? 'holding' : 'shown')
  }, [client])

  useEffect(() => {
    if (phase !== 'holding') return undefined
    // Children's observers have subscribed by now (their effects run before
    // this one), so a read they started is fetching and one they disabled is not.
    // A read that waits on another (a roster on its team list) starts only in
    // the render after the first answers, so a quiet moment is confirmed
    // before the body is shown rather than taken at its first instant.
    let quiet: number | undefined
    const check = () => {
      if (pending || firstReadsInFlight(client) > 0) {
        window.clearTimeout(quiet)
        quiet = undefined
      } else if (quiet === undefined) {
        quiet = window.setTimeout(() => setPhase('revealed'), ARRIVAL_QUIET_MS)
      }
    }
    const unsubscribe = client.getQueryCache().subscribe(check)
    const remaining = Math.max(0, ARRIVAL_LIMIT_MS - (performance.now() - mountedAt.current))
    const limit = window.setTimeout(() => setPhase('revealed'), remaining)
    check()
    return () => {
      unsubscribe()
      window.clearTimeout(limit)
      window.clearTimeout(quiet)
    }
  }, [phase, client, pending])

  return phase
}

/**
 * The body of a screen, held until its first reads arrive (see
 * {@link useFirstReadsArrival}). The content keeps its layout while hidden, so
 * revealing it moves nothing. The shared skeleton fades in only when the wait
 * runs long enough to be noticed, which a fast screen never reaches.
 */
export const PageArrival = ({ children, pending = false }: { children: ReactNode; pending?: boolean }) => {
  const phase = useFirstReadsArrival(pending)
  const waiting = phase === 'deciding' || phase === 'holding'
  return (
    <div aria-busy={waiting ? true : undefined} className="page-arrival" data-arrival={phase}>
      {phase === 'holding'
        ? <div aria-hidden="true" className="page-arrival-placeholder"><Skeleton variant="detail" /></div>
        : null}
      <div className="page-arrival-content">{children}</div>
    </div>
  )
}
