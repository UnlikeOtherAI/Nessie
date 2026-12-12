import assert from 'node:assert/strict'
import test from 'node:test'
import { redactRequestLogUrl } from '../src/lib/request-log-url.js'
import Fastify from 'fastify'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'

test('request diagnostics redact path capabilities and query tokens without changing routes', () => {
  for (const url of [
    '/api/board-sources/webhooks/trello/synthetic-secret?token=second-secret&event=1',
    '/api/newsletter/unsubscribe/synthetic-secret/resubscribe',
    '/api/shared-documents/synthetic-secret/content',
    '/shared/synthetic-secret',
    '/api/v1/messaging/devices/synthetic-secret',
    '/api/comms/webhooks/meta?hub.mode=subscribe&hub.verify_token=synthetic-secret&hub.challenge=17',
  ]) {
    const redacted = redactRequestLogUrl(url)
    assert.ok(!redacted.includes('synthetic-secret'))
    assert.ok(!redacted.includes('second-secret'))
    assert.ok(redacted.includes('[REDACTED]'))
  }
  assert.equal(redactRequestLogUrl('/api/board-sources/webhooks/linear'), '/api/board-sources/webhooks/linear')
  assert.equal(redactRequestLogUrl('/api/call?%74oken=first&%61ccess_token=second&other=%ZZ'),
    '/api/call?token=[REDACTED]&access_token=[REDACTED]&other=%ZZ')
  assert.equal(redactRequestLogUrl('/api/health'), '/api/health')
  assert.equal(redactRequestLogUrl('/t3/environments/exact/ws?wsTicket=private&dpop=signed&other=1'),
    '/t3/environments/exact/ws?wsTicket=[REDACTED]&dpop=[REDACTED]&other=1')
  assert.equal(redactRequestLogUrl('/api/v1/tasks/board-sources/callback?code=synthetic-code&state=synthetic-state&event=1'),
    '/api/v1/tasks/board-sources/callback?code=[REDACTED]&state=[REDACTED]&event=1')
})

test('not-found diagnostics keep method and route shape while redacting callback capabilities', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  registerApiErrorHandler(app)
  const response = await app.inject({ method: 'GET',
    url: '/api/board-sources/webhooks/linear/synthetic-capability?token=synthetic-token&event=42' })
  assert.equal(response.statusCode, 404)
  assert.equal(response.json().error.message,
    'Route GET:/api/board-sources/webhooks/linear/[REDACTED]?token=[REDACTED]&event=42 not found')
})
