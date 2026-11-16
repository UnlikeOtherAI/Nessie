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

export type RequestTiming = {
  /** The UOA origin, e.g. `https://authentication.unlikeotherai.com`; outbound calls to it count as `uoa`. */
  readonly uoaOrigin: string | null
  /** The route pattern, e.g. `/api/channels/:id`, never the concrete URL. */
  readonly route: string | undefined
  readonly method: string
  /** Time spent in the auth gate (`preHandler`), including its own UOA and database work. */
  readonly admission: TimingTotal
  readonly uoaWait: TimingTotal
  readonly uoa: TimingTotal
  readonly db: TimingTotal
}

const timingStore = new AsyncLocalStorage<RequestTiming>()

export const createRequestTiming = (input: {
  uoaOrigin: string | null
  route: string | undefined
  method: string
}): RequestTiming => ({
  ...input,
  admission: { count: 0, durationMs: 0 },
  uoaWait: { count: 0, durationMs: 0 },
  uoa: { count: 0, durationMs: 0 },
  db: { count: 0, durationMs: 0 },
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

/**
 * Record one outbound HTTP call. Called by `safeFetch` for every call it makes;
 * only a call to the request's UOA origin is counted, so the `uoa` span covers
 * every UOA endpoint without each caller timing itself.
 */
export const recordOutboundCall = (url: string | URL, durationMs: number): void => {
  const timing = timingStore.getStore()
  const href = String(url)
  if (!timing?.uoaOrigin || !URL.canParse(href)) return
  if (new URL(href).origin === timing.uoaOrigin) add(timing.uoa, durationMs)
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
    if (timing) add(timing.db, durationMs)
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

/** Attribute waiting to the joining request, without counting a second outbound call. */
export const timeSharedUoaRead = async <T>(read: Promise<T>): Promise<T> => {
  const timing = timingStore.getStore()
  const started = performance.now()
  try { return await read } finally {
    if (timing) add(timing.uoaWait, performance.now() - started)
  }
}
