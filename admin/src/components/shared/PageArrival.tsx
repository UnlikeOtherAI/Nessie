import { hashKey, useQueryClient, type Query, type QueryClient } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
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

/**
 * Reads the screen already shows from the device's saved reads. A saved
 * projection (`useSavedProductRead`) is a separate query that names its
 * canonical read in `meta.savedReadSource`; the canonical read stays empty
 * until the live answer, by design, so a saved label never becomes an
 * authority. While the projection has data the screen is drawing it, and
 * holding the body for the canonical read would hide restored content.
 */
export const readsShownFromSavedReads = (client: QueryClient): ReadonlySet<string> => {
  const hashes = new Set<string>()
  for (const query of client.getQueryCache().getAll()) {
    const source = query.meta?.savedReadSource
    if (query.state.data !== undefined && Array.isArray(source)) hashes.add(hashKey(source))
  }
  return hashes
}

/** How many first reads are in flight anywhere in the cache that nothing on screen stands in for. */
export const firstReadsInFlight = (client: QueryClient): number => {
  const shown = readsShownFromSavedReads(client)
  return client.getQueryCache()
    .findAll({ predicate: (query) => isFirstRead(query) && !shown.has(query.queryHash) })
    .length
}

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
export const mayHaveFirstReads = (client: QueryClient, before: ReadonlySet<string>): boolean => {
  const shown = readsShownFromSavedReads(client)
  return client.getQueryCache().getAll().some((query) => query.state.data === undefined
    && !shown.has(query.queryHash)
    && (query.state.fetchStatus === 'fetching' || !before.has(query.queryHash)))
}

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

/** How long a hold runs before its placeholder appears; a fast screen never shows one. */
export const PLACEHOLDER_DELAY_MS = 450

/** Long enough on screen to have been seen. */
const PLACEHOLDER_SEEN_MS = 100

/** A placeholder removed this recently was removed by the commit now running. */
const SAME_COMMIT_MS = 50

/**
 * The page-level placeholder that most recently left the screen: the
 * route-chunk fallback (`RouteLoading`) or an arrival's own. It is written by
 * a layout-effect cleanup, which runs in the very commit that removes the
 * placeholder, and read by a body's layout effect in that same commit, so the
 * hand-off is decided before anything is painted. A read while the body
 * renders is not enough: React keeps a Suspense fallback up for at least
 * 300 ms, so the screen replacing it can render long before it is committed,
 * while the fallback still looks brand new. Per tab, like every other client
 * cache in the admin.
 */
const lastPlaceholder = { leftAt: Number.NEGATIVE_INFINITY, since: 0 }

/** Notes that a placeholder first drawn at `since` has just left the screen. */
export const recordPlaceholderLeft = (since: number, now = performance.now()) => {
  const sameCommit = now - lastPlaceholder.leftAt < SAME_COMMIT_MS
  lastPlaceholder.since = sameCommit ? Math.min(lastPlaceholder.since, since) : since
  lastPlaceholder.leftAt = now
}

/**
 * When the placeholder this commit has just removed was first drawn, if it
 * was on screen long enough to be seen: the body replacing it then shows its
 * own placeholder at once, so a wait never reads as placeholder, blank,
 * placeholder.
 */
export const placeholderHandedOver = (now = performance.now()): number | null =>
  now - lastPlaceholder.leftAt < SAME_COMMIT_MS && now - lastPlaceholder.since >= PLACEHOLDER_SEEN_MS
    ? lastPlaceholder.since
    : null

/** Marks a page-level placeholder, first drawn at `since`, for the hand-off. */
export const usePagePlaceholder = (since: number) => {
  useLayoutEffect(() => () => recordPlaceholderLeft(since), [since])
}

const ArrivalPlaceholder = ({ since }: { since: number }) => {
  usePagePlaceholder(since)
  return (
    <div aria-hidden="true" className="page-arrival-placeholder">
      <Skeleton variant="detail" />
    </div>
  )
}

const ContentVisible = createContext(true)

/** A mounted row cannot take focus until every enclosing page has revealed its body. */
export const usePageContentVisible = () => useContext(ContentVisible)

/**
 * The body of a screen, held until its first reads arrive (see
 * {@link useFirstReadsArrival}). The content keeps its layout while hidden, so
 * revealing it moves nothing. The shared skeleton appears only when the wait
 * runs past {@link PLACEHOLDER_DELAY_MS}, which a fast screen never reaches —
 * or at once when it takes over from a placeholder the same commit removed
 * (after a slow route chunk, or as an Organisation page's scope notice hands
 * over to its roster).
 */
export const PageArrival = ({ children, pending = false }: { children: ReactNode; pending?: boolean }) => {
  const phase = useFirstReadsArrival(pending)
  const [continuedSince, setContinuedSince] = useState<number | null>(null)
  const [delayedSince, setDelayedSince] = useState<number | null>(null)
  const holding = phase === 'holding'
  const visible = usePageContentVisible() && (phase === 'shown' || phase === 'revealed')
  const since = continuedSince ?? delayedSince

  useLayoutEffect(() => {
    const handed = placeholderHandedOver()
    if (handed !== null) setContinuedSince(handed)
  }, [])

  useEffect(() => {
    if (!holding || continuedSince !== null) return undefined
    const timer = window.setTimeout(() => setDelayedSince(Math.round(performance.now())), PLACEHOLDER_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [continuedSince, holding])

  return (
    <div
      aria-busy={phase === 'deciding' || holding ? true : undefined}
      className="page-arrival"
      data-arrival={phase}
      data-continues={continuedSince === null ? undefined : 'true'}
    >
      {holding && since !== null ? <ArrivalPlaceholder since={since} /> : null}
      <ContentVisible.Provider value={visible}>
        <div className="page-arrival-content">{children}</div>
      </ContentVisible.Provider>
    </div>
  )
}
