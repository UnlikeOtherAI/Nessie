import assert from 'node:assert/strict'
import test from 'node:test'
import {
  redactSentryEvent, safeAsset, safeBrowserError, safeSentryEvent,
} from '../src/lib/error-reporting'

const ORIGIN = 'https://app.nessie.works'

test('only same-origin JavaScript assets are included', () => {
  assert.equal(safeAsset(`${ORIGIN}/admin-assets/index-aB9_2.js?token=private`, ORIGIN),
    '/admin-assets/index-aB9_2.js')
  assert.equal(safeAsset(`${ORIGIN}/projects/private.js`, ORIGIN), undefined)
  assert.equal(safeAsset('https://other.example/admin-assets/index-a.js', ORIGIN), undefined)
  assert.equal(safeAsset('javascript:alert(1)', ORIGIN), undefined)
})

test('exception reports exclude message, stack, route and arbitrary error names', () => {
  const error = Object.assign(new Error('private conversation and token'), {
    name: 'private tenant',
    stack: 'private user and message',
  })
  const safe = safeBrowserError('javascript', error, ORIGIN,
    `${ORIGIN}/admin-assets/main-abc123.js?secret=private`, 17, 22)
  const event = safeSentryEvent(safe)
  const serialized = JSON.stringify(event)

  assert.equal(safe.name, 'Error')
  assert.equal(safe.asset, '/admin-assets/main-abc123.js')
  assert.equal(safe.line, 17)
  assert.equal(safe.column, 22)
  assert.equal(event.exception?.values?.[0]?.stacktrace?.frames?.[0]?.filename,
    '/admin-assets/main-abc123.js')
  assert.doesNotMatch(serialized, /private|secret|token|conversation|tenant/)
})

test('promise reports retain a safe class without inspecting the rejected value', () => {
  const error = new TypeError('person@example.com')
  const event = safeSentryEvent(safeBrowserError('promise', error, ORIGIN))
  assert.match(event.message ?? '', /promise TypeError/)
  assert.doesNotMatch(JSON.stringify(event), /person@example.com/)
})

test('transport allowlist rejects arbitrary events and strips added context', () => {
  const safe = safeSentryEvent(safeBrowserError('react', new Error('private'), ORIGIN))
  const withContext = {
    ...safe,
    type: undefined,
    request: { url: `${ORIGIN}/private/thread?token=secret` },
    user: { email: 'person@example.com' },
  }
  const redacted = redactSentryEvent(withContext)
  assert.ok(redacted)
  assert.doesNotMatch(JSON.stringify(redacted), /private|secret|person@example.com/)
  assert.equal(redactSentryEvent({ ...withContext, fingerprint: ['unsafe'] }), null)
})
