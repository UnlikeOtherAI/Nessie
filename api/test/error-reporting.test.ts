import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import * as Sentry from '@sentry/node'
import { registerApiErrorReporting } from '../src/lib/error-reporting.js'

test('reports handled failures and unknown routes without reporting successful requests', async () => {
  const events: Sentry.Event[] = []
  const client = Sentry.init({
    dsn: 'https://public@example.com/1',
    attachStacktrace: true,
    transport: () => ({
      send: async (envelope) => {
        for (const [header, payload] of envelope[1]) {
          if (header.type === 'event') events.push(payload as Sentry.Event)
        }
        return { statusCode: 200 }
      },
      flush: async () => true,
    }),
  })
  const app = Fastify()
  registerApiErrorReporting(app)
  app.get('/ok', async () => ({ ok: true }))
  app.get('/handled', async (_request, reply) => reply.code(503).send({ unavailable: true }))
  try {
    assert.equal((await app.inject('/ok')).statusCode, 200)
    assert.equal((await app.inject('/missing')).statusCode, 404)
    assert.equal((await app.inject('/handled')).statusCode, 503)
    await app.close()
    assert.equal(events.length, 2)
    assert.ok(events.some(event => event.tags?.['http.status_code'] === 404 && event.level === 'warning'))
    assert.ok(events.some(event => event.tags?.['http.status_code'] === 503 && event.level === 'error'))
    assert.ok(events.some(event => event.message === 'GET /handled: HTTP 503'))
    assert.ok(events.every(event => event.exception === undefined), 'handled HTTP messages retain message-based grouping')
  } finally {
    await app.close()
    await client?.close()
  }
})
