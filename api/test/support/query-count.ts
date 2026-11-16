import { createRequestTiming, runWithRequestTiming } from '@nessie/runtime'

/**
 * Count one awaited domain operation with the production request instrumentation.
 * Use getPrismaClient({ onOperation: createDatabaseOperationObserver({ slowQueryMs: 0 }) })
 * (see @nessie/db's client options) and the normal safeFetch UOA transport.
 * This counts Prisma operations, including raw calls, not SQL statements within an operation.
 * Background work and concurrent scopes do not contribute. Await all work before returning.
 * For app.inject(), use requestQueryCount(response.headers['server-timing']) instead:
 * Fastify creates its own scope, including admission. Missing instrumentation fails closed.
 */
export const countRequestQueries = async <T>(operation: () => Promise<T>, uoaOrigin: string | null = null) => {
  const timing = createRequestTiming({ method: 'GET', route: 'test', uoaOrigin })
  const result = await runWithRequestTiming(timing, operation)
  return { result, queries: timing.db.count, uoaCalls: timing.uoa.count }
}

export const requestQueryCount = (header: string | string[] | undefined) => {
  const value = Array.isArray(header) ? header.join(',') : header ?? ''
  const count = (span: string, unit: string): number => {
    const match = new RegExp(`(?:^|,\\s*)${span};[^,]*desc="(\\d+) ${unit}"`).exec(value)
    if (!match) throw new Error(`Missing ${span} count in Server-Timing: ${value}`)
    return Number(match[1])
  }
  return { queries: count('db', 'quer(?:y|ies)'), uoaCalls: count('uoa', 'calls?') }
}

type QueryClient = {
  $on(event: 'query', listener: (event: { query: string }) => void): void
  $queryRawUnsafe(query: string): Promise<unknown>
}

/**
 * Actual SQL statements, including transaction boundaries and relation queries.
 * Create ONCE per dedicated Prisma client configured with log: [{ emit: 'event', level: 'query' }].
 * Never share that client with a worker or unrelated requests: query events have no async request scope.
 * Measurements serialize; a marker before/after each operation drains delayed query events.
 * Marker statements are excluded. The client remains the caller's responsibility to disconnect.
 * Usage: const count = createPrismaQueryCounter(prisma); const { queries, uoaCalls } = await count(() => read()).
 * For app.inject(), read UOA calls from its Server-Timing header: Fastify owns a separate timing scope.
 */
export const createPrismaQueryCounter = (prisma: QueryClient) => {
  const markerPrefix = '/* nessie-query-budget-drain:'
  let marker: string | undefined
  let sequence = 0
  let statements: number | null = null
  let drained: (() => void) | undefined
  let queue = Promise.resolve()
  prisma.$on('query', (event) => {
    if (event.query.includes(markerPrefix)) {
      if (marker && event.query.includes(marker)) drained?.()
    }
    else if (statements !== null) statements += 1
  })
  const drain = async () => {
    marker = `${markerPrefix}${++sequence} */`
    let timer: ReturnType<typeof setTimeout> | undefined
    const observed = new Promise<void>((resolve, reject) => {
      drained = resolve
      timer = setTimeout(() => reject(new Error('Prisma query events missing: enable event query logging')), 10_000)
    })
    try { await Promise.all([prisma.$queryRawUnsafe(`SELECT 1 ${marker}`), observed]) } finally {
      clearTimeout(timer)
      drained = undefined
      marker = undefined
    }
  }
  return <T>(operation: () => Promise<T>, uoaOrigin: string | null = null) => {
    const measured = queue.then(async () => {
      await drain()
      statements = 0
      try {
        const result = await countRequestQueries(operation, uoaOrigin)
        await drain()
        return { ...result, queries: statements }
      } finally { statements = null }
    })
    queue = measured.then(() => undefined, () => undefined)
    return measured
  }
}

