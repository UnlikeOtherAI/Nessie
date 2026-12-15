import assert from 'node:assert/strict'
import test from 'node:test'
import type { ErrorEvent } from '@sentry/react-native'
import { createMobileBeforeSend, isExpectedMobileFault, mobileSentryDsn } from './error-reporting'

const build = {
  build: '42',
  environment: 'production',
  platform: 'ios',
  release: 'nessie-mobile@1.2.3+42',
} as const

test('rebuilds the Sentry event from a strict allowlist', () => {
  const secrets = [
    'nessie://auth/callback?code=oauth-secret',
    'apns-token-abcdefgh',
    'wss://example.test/live?access_token=gemini-secret',
    'person@example.test',
    'My name and transcript',
  ]
  const raw = secrets.join(' ')
  const event: ErrorEvent = {
    type: undefined,
    event_id: 'a'.repeat(32),
    exception: {
      values: [{
        type: 'TypeError',
        value: raw,
        stacktrace: {
          frames: [
            { filename: '/private/main.jsbundle?code=oauth-secret', lineno: 23, function: raw, vars: { raw } },
            { filename: 'file:///mobile/person-secret.ts', lineno: 8, abs_path: secrets[2] },
          ],
        },
      }],
    },
    request: { url: secrets[0], headers: { Authorization: secrets[1] } },
    user: { email: secrets[3], name: secrets[4] },
    message: raw,
    extra: { raw },
    breadcrumbs: [{ message: raw }],
    contexts: { bridge: { raw } },
    tags: { fault_code: 'render_crash', component: raw, phase: raw, build: raw, status_class: '5xx', raw },
    release: raw,
  }

  const sanitized = createMobileBeforeSend(build)(event)
  assert.ok(sanitized)
  for (const secret of [...secrets, 'oauth-secret', 'gemini-secret', 'person-secret.ts', '/private/']) {
    assert.ok(!JSON.stringify(sanitized).includes(secret), secret)
  }
  assert.deepEqual(sanitized.tags, {
    fault_code: 'render_crash', component: 'shell', phase: 'render', platform: 'ios', build: '42',
  })
  assert.deepEqual(sanitized.exception?.values?.[0]?.stacktrace?.frames, [
    { filename: 'main.jsbundle', lineno: 23, colno: undefined },
    { filename: '<unknown>', lineno: 8, colno: undefined },
  ])
  assert.equal(sanitized.exception?.values?.[0]?.value, 'render_crash')
  assert.equal(sanitized.exception?.values?.[0]?.type, 'TypeError')
})

test('suppresses expected cancellations, denials, offline errors and 4xx', () => {
  const beforeSend = createMobileBeforeSend(build)
  for (const error of [
    new TypeError('Network request failed'),
    new Error('User cancelled authentication'),
    new Error('Permission denied'),
    { code: 'ERR_BIOMETRIC_CANCELLED' },
    { name: 'AbortError' },
  ]) {
    const event: ErrorEvent = { type: undefined, exception: { values: [{ type: 'Error' }] } }
    assert.equal(beforeSend(event, { originalException: error }), null)
  }
  assert.equal(isExpectedMobileFault(undefined, 451), true)
  assert.equal(isExpectedMobileFault(undefined, 503), false)
  const http = beforeSend({ type: undefined, tags: { fault_code: 'webview_http_failed', status_class: '5xx' } })
  assert.equal(http?.tags?.status_class, '5xx')
})

test('deduplicates fixed signatures and limits distinct faults per minute', () => {
  let now = 0
  const beforeSend = createMobileBeforeSend(build, () => now)
  const event = (lineno: number): ErrorEvent => ({
    type: undefined,
    exception: {
      values: [{ type: 'Error', stacktrace: { frames: [{ filename: 'main.jsbundle', lineno }] } }],
    },
    tags: { fault_code: 'render_crash' },
  })
  assert.ok(beforeSend(event(1)))
  assert.equal(beforeSend(event(1)), null)
  for (let line = 2; line <= 12; line += 1) assert.ok(beforeSend(event(line)))
  assert.equal(beforeSend(event(13)), null)
  now = 60_001
  assert.ok(beforeSend(event(1)))
  assert.ok(beforeSend(event(13)))
})

test('enables Sentry only with a complete HTTPS DSN', () => {
  for (const dsn of [undefined, '', 'https://example.test/1', 'https://key@example.test/project',
    'https://key:password@example.test/1', 'https://key@example.test/1?extra=value']) {
    assert.equal(mobileSentryDsn(dsn), undefined)
  }
  assert.equal(mobileSentryDsn(' https://key@example.test/42 '), 'https://key@example.test/42')
})
