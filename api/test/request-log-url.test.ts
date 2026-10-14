import assert from 'node:assert/strict'
import test from 'node:test'
import { redactRequestLogUrl } from '../src/lib/request-log-url.js'

test('request diagnostics redact path capabilities and query tokens without changing routes', () => {
  for (const url of [
    '/api/board-sources/webhooks/trello/synthetic-secret?token=second-secret&event=1',
    '/api/newsletter/unsubscribe/synthetic-secret/resubscribe',
    '/api/devices/synthetic-secret',
  ]) {
    const redacted = redactRequestLogUrl(url)
    assert.ok(!redacted.includes('synthetic-secret'))
    assert.ok(!redacted.includes('second-secret'))
    assert.ok(redacted.includes('[REDACTED]'))
  }
  assert.equal(redactRequestLogUrl('/api/board-sources/webhooks/linear'), '/api/board-sources/webhooks/linear')
  assert.equal(redactRequestLogUrl('/api/health'), '/api/health')
})
