import { redactRequestLogUrl } from './request-log-url.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import * as Sentry from '@sentry/node'

/** Both whole HTTP failures and composite members use the same reporting path. */
export const reportApiResponseFailure = (request: FastifyRequest, status: number,
  route = request.routeOptions.url ?? 'unmatched route',
): void => {
  Sentry.captureEvent({
    message: request.method + ' ' + route + ': HTTP ' + status,
    level: status >= 500 ? 'error' : 'warning',
    tags: { 'http.status_code': status },
    extra: { requestId: request.id },
  })
}

/** Includes handled failures and unmatched routes that never throw an exception. */
export const registerApiErrorReporting = (app: FastifyInstance): void => {
  app.addHook('onResponse', (request, reply, done) => {
    if (reply.statusCode >= 400) {
      // A handled response is a message, not an exception at this hook's stack frame.
      reportApiResponseFailure(request, reply.statusCode)
    }
    done()
  })
  app.addHook('onClose', async () => { await Sentry.flush(2000) })
}

export const createApiLoggerOptions = () => ({
  // Redact the `token` query param (used by the WebSocket upgrade path
  // because the browser WS API cannot set headers) from access logs.
  redact: {
    paths: ['req.url'],
    censor: (value: unknown) =>
      typeof value === 'string'
        ? redactRequestLogUrl(value)
        : value,
  },
})
