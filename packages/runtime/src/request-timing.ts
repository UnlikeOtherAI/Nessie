import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * Where one API request's time went: the auth gate, the UOA calls it made and
 * the database operations it ran. The API roots every request in one of these
 * and reports it as the `Server-Timing` response header
 * (docs/deployment/request-timing.md).
 *
 * The store is request-scoped through AsyncLocalStorage, never module state, so
 * concurrent requests on one replica never share a counter. Work outside a
 * request (the worker, boot, a sweep) finds no store and records nothing.
 */

/** Summed duration and count of one kind of work inside a request. */
export type TimingTotal = { count: number; durationMs: number }

/** One UOA call inside a request, for the slow-request log. Never a query string, body or identifier. */
export type UoaCallTrace = {
  /** The UOA path with identifiers replaced, e.g. `/org/organisations/:id/teams/:id`. */
  path: string
  /** Milliseconds from the start of the request to the start of the call. */
  atMs: number
  durationMs: number
  /** The HTTP status; absent when the call failed before UOA answered. */
  status?: number
  /** UOA's own `Server-Timing` spans for the call (`queue`, `total`), when it sent them. */
  upstream?: Record<string, number>
}

export type RequestTiming = {
  /** The UOA origin, e.g. `https://authentication.unlikeotherai.com`; outbound calls to it count as `uoa`. */
  readonly uoaOrigin: string | null
  /** The route pattern, e.g. `/api/v1/messaging/channels/:id`, never the concrete URL. */
  readonly route: string | undefined
  readonly method: string
  /** Time spent in the auth gate (`preHandler`), including its own UOA and database work. */
  readonly admission: TimingTotal
  readonly uoa: TimingTotal
  readonly db: TimingTotal
  /** `performance.now()` when the request was rooted; call offsets are measured from it. */
  readonly startedAt: number
  /** Each UOA call in the order it finished, capped at `MAX_TRACED_UOA_CALLS`. */
  readonly uoaCalls: UoaCallTrace[]
  /** Database operations by `Model.operation` (`raw.$queryRaw` for raw queries). */
  readonly dbOperations: Map<string, TimingTotal>
}

/** A request that makes more UOA calls than this is traced up to here; the `uoa` total still counts all. */
export const MAX_TRACED_UOA_CALLS = 64

const timingStore = new AsyncLocalStorage<RequestTiming>()

export const createRequestTiming = (input: {
  uoaOrigin: string | null
  route: string | undefined
  method: string
}): RequestTiming => ({
  ...input,
  admission: { count: 0, durationMs: 0 },
  uoa: { count: 0, durationMs: 0 },
  db: { count: 0, durationMs: 0 },
  startedAt: performance.now(),
  uoaCalls: [],
  dbOperations: new Map(),
})

/** Run `operation` with `timing` as the current request's store. */
export const runWithRequestTiming = <T>(timing: RequestTiming, operation: () => T): T =>
  timingStore.run(timing, operation)

export const currentRequestTiming = (): RequestTiming | undefined => timingStore.getStore()

const add = (total: TimingTotal, durationMs: number): void => {
  total.count += 1
  total.durationMs += durationMs
}

/** Record time spent in the auth gate against the current request. */
export const recordAdmission = (durationMs: number): void => {
  const timing = timingStore.getStore()
  if (timing) add(timing.admission, durationMs)
}

// A UUID, a cuid, a number, or any long opaque token.
const IDENTIFIER_SEGMENT =
  /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|c[a-z0-9]{20,}|[0-9]+|[A-Za-z0-9_-]{22,})$/i

/** A URL path with every identifier-looking segment replaced, so a trace names an endpoint and nobody's record. */
export const pathShape = (pathname: string): string =>
  pathname.split('/').map(segment => (IDENTIFIER_SEGMENT.test(segment) ? ':id' : segment)).join('/')

/** `queue;dur=12.5, total;dur=140` -> `{ queue: 12.5, total: 140 }`; anything else is dropped. */
export const parseServerTiming = (header: string | null | undefined): Record<string, number> | undefined => {
  if (!header) return undefined
  const spans: Record<string, number> = {}
  for (const part of header.split(',').slice(0, 8)) {
    const match = /^\s*([a-z][a-z0-9_-]{0,23})\s*;\s*dur=([0-9]+(?:\.[0-9]+)?)/i.exec(part)
    if (match) spans[match[1]!.toLowerCase()] = Number(match[2])
  }
  return Object.keys(spans).length > 0 ? spans : undefined
}

/**
 * Record one outbound HTTP call. Called by `safeFetch` for every call it makes;
 * only a call to the request's UOA origin is counted, so the `uoa` span covers
 * every UOA endpoint without each caller timing itself. `answer` is the
 * response's status and `Server-Timing` header, absent when the call threw.
 */
export const recordOutboundCall = (
  url: string | URL, durationMs: number, answer?: { status: number; serverTiming: string | null },
): void => {
  const timing = timingStore.getStore()
  const href = String(url)
  if (!timing?.uoaOrigin || !URL.canParse(href)) return
  const target = new URL(href)
  if (target.origin !== timing.uoaOrigin) return
  add(timing.uoa, durationMs)
  if (timing.uoaCalls.length >= MAX_TRACED_UOA_CALLS) return
  const upstream = parseServerTiming(answer?.serverTiming)
  timing.uoaCalls.push({
    path: pathShape(target.pathname),
    atMs: Math.max(0, Math.round(performance.now() - durationMs - timing.startedAt)),
    durationMs: Math.round(durationMs),
    ...(answer ? { status: answer.status } : {}),
    ...(upstream ? { upstream } : {}),
  })
}

/** One Prisma operation, as `@nessie/db` reports it. Arguments are never part of it. */
export type DatabaseOperation = {
  /** The model, e.g. `Message`; absent for raw queries. */
  model: string | undefined
  /** The operation, e.g. `findMany` or `$queryRaw`. */
  operation: string
  durationMs: number
}

/** What a slow operation logs: the statement's shape and where it came from, never its values. */
export type SlowDatabaseOperation = {
  model: string | null
  operation: string
  durationMs: number
  route: string | null
  method: string | null
}

const logSlowOperationToConsole = (entry: SlowDatabaseOperation): void => {
  console.warn(`[db.slow-query] ${JSON.stringify(entry)}`)
}

/**
 * The observer the API and the worker hand to `getPrismaClient`. It adds each
 * operation to the current request's `db` total and logs any operation at or
 * over `slowQueryMs` (0 turns the log off). The log carries the model,
 * operation, duration and route pattern only: Prisma's arguments hold user
 * data, so they are never read.
 */
export const createDatabaseOperationObserver = (input: {
  slowQueryMs: number
  log?: (entry: SlowDatabaseOperation) => void
}): ((operation: DatabaseOperation) => void) => {
  const log = input.log ?? logSlowOperationToConsole
  return ({ model, operation, durationMs }) => {
    const timing = timingStore.getStore()
    if (timing) {
      add(timing.db, durationMs)
      const key = `${model ?? 'raw'}.${operation}`
      const total = timing.dbOperations.get(key) ?? { count: 0, durationMs: 0 }
      add(total, durationMs)
      timing.dbOperations.set(key, total)
    }
    if (input.slowQueryMs > 0 && durationMs >= input.slowQueryMs) {
      log({
        model: model ?? null,
        operation,
        durationMs: Math.round(durationMs),
        route: timing?.route ?? null,
        method: timing?.method ?? null,
      })
    }
  }
}

/** What a slow request logs: where its time went, by endpoint and operation shape only. */
export type SlowRequest = {
  route: string | null
  method: string
  status: number
  totalMs: number
  admissionMs: number
  uoa: { count: number; ms: number; calls: UoaCallTrace[] }
  db: { count: number; ms: number; top: { op: string; count: number; ms: number }[] }
}

const TOP_DATABASE_OPERATIONS = 8

/**
 * The slow-request entry for one finished request: every UOA call in order
 * (path shape, offset, duration, status, UOA's own spans) and the database
 * operations that took the most time. No URL, argument, body or identifier.
 */
export const describeSlowRequest = (
  timing: RequestTiming, answer: { status: number; totalMs: number },
): SlowRequest => ({
  route: timing.route ?? null,
  method: timing.method,
  status: answer.status,
  totalMs: Math.round(answer.totalMs),
  admissionMs: Math.round(timing.admission.durationMs),
  uoa: { count: timing.uoa.count, ms: Math.round(timing.uoa.durationMs), calls: [...timing.uoaCalls] },
  db: {
    count: timing.db.count,
    ms: Math.round(timing.db.durationMs),
    top: [...timing.dbOperations]
      .map(([op, total]) => ({ op, count: total.count, ms: Math.round(total.durationMs) }))
      .sort((left, right) => right.ms - left.ms || right.count - left.count)
      .slice(0, TOP_DATABASE_OPERATIONS),
  },
})
