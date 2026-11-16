import type { FastifyInstance } from 'fastify'
import {
  createRequestTiming,
  recordAdmission,
  runWithRequestTiming,
  type RequestTiming,
} from '@nessie/runtime'

import { isOriginAllowed } from './server-origin-policy.js'
import type { AppConfig } from './server-context.js'

const counted = (count: number, one: string, other: string): string => `${count} ${count === 1 ? one : other}`

/**
 * `Server-Timing` on every API response: where the request's time went.
 *
 *   admission;dur=412.3, uoa;dur=388.1;desc="3 calls", db;dur=21.7;desc="9 queries", total;dur=455.0
 *
 * `uoa` and `db` are sums, so concurrent calls can add up to more than
 * `total`. How to read it, and what each span includes:
 * docs/deployment/request-timing.md.
 */
export const formatServerTiming = (timing: RequestTiming, totalMs: number): string => [
  `admission;dur=${timing.admission.durationMs.toFixed(1)}`,
  `uoa;dur=${timing.uoa.durationMs.toFixed(1)};desc="${counted(timing.uoa.count, 'call', 'calls')}"`,
  `uoa_wait;dur=${timing.uoaWait.durationMs.toFixed(1)};desc="${counted(timing.uoaWait.count, 'wait', 'waits')}"`,
  `db;dur=${timing.db.durationMs.toFixed(1)};desc="${counted(timing.db.count, 'query', 'queries')}"`,
  `total;dur=${totalMs.toFixed(1)}`,
].join(', ')

/** Time the auth gate: everything the `preHandler` admission does, UOA and database included. */
export const timeAdmission = async <T>(admit: () => Promise<T>): Promise<T> => {
  const startedAt = performance.now()
  try {
    return await admit()
  } finally {
    recordAdmission(performance.now() - startedAt)
  }
}

const uoaOriginOf = (baseUrl: string): string | null =>
  URL.canParse(baseUrl) ? new URL(baseUrl).origin : null

/**
 * Root every request in its own timing store and report it on the way out.
 *
 * Register it before the rate limiter, so that hook's database time counts. The
 * context set at `onRequest` carries through body parsing to admission and
 * the handler (pinned by api/test/request-timing.test.ts).
 *
 * `Timing-Allow-Origin` lets a browser on a trusted admin origin read the
 * spans through the Resource Timing API. It follows the CORS decision
 * (`isOriginAllowed`) exactly, so there is one allow-list, not two.
 */
export const registerRequestTiming = (
  app: FastifyInstance,
  { uoaBaseUrl, ...origins }: {
    allowedOrigins: Set<string>
    mode: AppConfig['mode']
    teamHostBaseDomain: string | undefined
    /** `resolveUoaBaseUrl()`; calls to its origin are the `uoa` span. */
    uoaBaseUrl: string
  },
): void => {
  const uoaOrigin = uoaOriginOf(uoaBaseUrl)
  app.decorateRequest('timing', null)
  app.addHook('onRequest', (request, _reply, done) => {
    const timing = createRequestTiming({ uoaOrigin, route: request.routeOptions.url, method: request.method })
    request.timing = timing
    runWithRequestTiming(timing, done)
  })
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.timing) reply.header('Server-Timing', formatServerTiming(request.timing, reply.elapsedTime))
    const origin = request.headers.origin
    if (origin && isOriginAllowed({ origin, ...origins })) reply.header('Timing-Allow-Origin', origin)
    return payload
  })
}
