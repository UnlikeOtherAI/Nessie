import { redactRequestLogUrl } from './request-log-url.js'
import type { FastifyInstance } from 'fastify'
import * as Sentry from '@sentry/node'

/** Includes handled failures and unmatched routes that never throw an exception. */
export const registerApiErrorReporting = (app: FastifyInstance): void => {
  app.addHook('onResponse', (request, reply, done) => {
    if (reply.statusCode >= 400) {
      // A handled response is a message, not an exception at this hook's stack frame.
      Sentry.captureEvent({
        message: request.method + ' ' + (request.routeOptions.url ?? 'unmatched route') + ': HTTP ' + reply.statusCode,
        level: reply.statusCode >= 500 ? 'error' : 'warning',
        tags: { 'http.status_code': reply.statusCode },
      })
    }
    done()
  })
  app.addHook('onClose', async () => { await Sentry.flush(2000) })
}

export const createApiLoggerOptions = () => ({
  // Redact query/header credentials (including WebSocket subprotocol bearer
  // tokens and legacy `?token=` upgrades) from access logs.
  redact: {
    paths: ['req.url', 'req.headers.authorization', 'req.headers["sec-websocket-protocol"]',
      'req.body.pin', 'req.body.proof', 'req.body.attempt', 'req.body.code',
      'body.pin', 'body.proof', 'body.attempt', 'body.code'],
    censor: (value: unknown, path: string[] = ['req', 'url']) => path.at(-1) === 'url'
      ? typeof value === 'string' ? redactRequestLogUrl(value) : value
      : '[REDACTED]',
  },
})
