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

