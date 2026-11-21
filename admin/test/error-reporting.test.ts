import assert from 'node:assert/strict'
import test from 'node:test'
import * as Sentry from '@sentry/browser'
import { browserErrorOptions, reportError, reportPageNotFound } from '../src/lib/error-reporting'

test('redacts shared document links in events and breadcrumbs', async () => {
  const token = 'n'.repeat(43)
  const options = browserErrorOptions('https://public@example.com/1')
  const crumb = options.beforeBreadcrumb?.({ category: 'fetch', data: {
    url: `https://api.example.com/api/shared-documents/${token}/content`,
    to: `/shared/${token}?source=email`,
  } })
  assert.equal(crumb?.data?.url, 'https://api.example.com/api/shared-documents/[redacted]/content')
  assert.equal(crumb?.data?.to, '/shared/[redacted]?source=email')
  const event = await options.beforeSend?.({ request: { url: `https://example.com/shared/${token}` },
    message: `Document /shared/${token}`,
    extra: { paths: [`%2Fshared%2F${token}`, '/channels'] }, breadcrumbs: crumb ? [crumb] : [],
  }, {})
  assert.ok(event)
  assert.doesNotMatch(JSON.stringify(event), new RegExp(token))
  assert.equal(event.extra?.paths && (event.extra.paths as string[])[1], '/channels')
})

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
