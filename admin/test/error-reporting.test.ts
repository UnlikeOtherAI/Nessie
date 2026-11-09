import assert from 'node:assert/strict'
import test from 'node:test'
import * as Sentry from '@sentry/browser'
import { browserErrorOptions, reportError, reportPageNotFound } from '../src/lib/error-reporting'

test('reports original errors and navigation context through the standard Sentry transport', async () => {
  const events: Sentry.Event[] = []
  const client = Sentry.init({
    ...browserErrorOptions('https://public@example.com/1', 'nessie@test'),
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
  assert.ok(client)
  try {
    Sentry.addBreadcrumb({ category: 'navigation', data: { from: '/channels', to: '/missing' } })
    const error = new TypeError('A failed operation with useful diagnostic context')
    reportError(error, 'query')
    reportPageNotFound()
    assert.equal(await Sentry.flush(2000), true)
    assert.equal(events.length, 2)
    const exception = events[0].exception?.values?.[0]
    assert.equal(exception?.value, error.message)
    assert.equal(exception?.type, 'TypeError')
    assert.ok(exception?.stacktrace?.frames?.length)
    assert.equal(events[0].tags?.['error.kind'], 'query')
    assert.equal(events[0].release, 'nessie@test')
    assert.equal(events[0].breadcrumbs?.at(-1)?.data?.from, '/channels')
    assert.equal(events[1].message, 'Page not found')
    assert.equal(events[1].tags?.['http.status_code'], 404)
  } finally {
    await client.close()
  }
})
