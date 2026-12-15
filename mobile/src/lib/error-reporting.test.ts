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

  const hint = { attachments: [{ filename: raw, data: raw }] }
  const sanitized = createMobileBeforeSend(build)(event, hint)
  assert.ok(sanitized)
  assert.deepEqual(hint, {})
  for (const secret of [...secrets, 'oauth-secret', 'gemini-secret', 'person-secret.ts', '/private/']) {
    assert.ok(!JSON.stringify(sanitized).includes(secret), secret)
  }
  assert.deepEqual(sanitized.tags, {
    fault_code: 'render_crash', component: 'shell', phase: 'render', platform: 'ios', build: '42',
  })
  assert.deepEqual(sanitized.exception?.values?.[0]?.stacktrace?.frames, [
    { filename: 'app:///main.jsbundle', lineno: 23, colno: undefined },
    { filename: '<unknown>', lineno: 8, colno: undefined },
  ])
  assert.equal(sanitized.exception?.values?.[0]?.value, 'render_crash')
  assert.equal(sanitized.exception?.values?.[0]?.type, 'TypeError')
})

test('keeps the Hermes bundle image and distribution without copying extra metadata', () => {
  const codeFile = 'app:///main.jsbundle'
  const debugId = 'fd68414f-b753-4078-a8f2-5d44c914d5b0'
  const imageWithExtraField = { type: 'sourcemap' as const, code_file: codeFile, debug_id: debugId,
    debug_file: '/private/bundle' }
  const event: ErrorEvent = {
    type: undefined,
    dist: '42.1',
    exception: { values: [{ stacktrace: { frames: [{ filename: codeFile, lineno: 1, colno: 154 }] } }] },
    debug_meta: {
      images: [
        { type: 'sourcemap', code_file: codeFile, debug_id: 'private-test-value' },
        { type: 'sourcemap', code_file: `${codeFile}?token=private-test-value`, debug_id: debugId },
        { type: 'sourcemap', code_file: 'app:///index.android.bundle', debug_id: debugId },
        imageWithExtraField,
      ],
    },
  }
  const result = createMobileBeforeSend(build)(event)
  assert.equal(result?.dist, '42.1')
  assert.equal(result?.exception?.values?.[0].stacktrace?.frames?.[0].filename, codeFile)
  assert.deepEqual(result?.debug_meta, {
    images: [{ type: 'sourcemap', code_file: codeFile, debug_id: debugId }],
  })
  const rejected = createMobileBeforeSend(build)({
    ...event,
    dist: 'private-test-value',
    debug_meta: { images: event.debug_meta?.images?.slice(0, 3) },
  })
  assert.equal(rejected?.dist, undefined)
  assert.equal(rejected?.debug_meta, undefined)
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
  const key = '0123456789abcdef0123456789abcdef'
  for (const dsn of [
    undefined, '', 'https://example.test/1', 'https://key@example.test/1', `https://${key}@example.test/project`,
    `https://${key}:password@example.test/1`, `https://${key}@example.test/1?extra=value`,
  ]) {
    assert.equal(mobileSentryDsn(dsn), undefined)
  }
  const dsn = `https://${key}@example.test/42`
  assert.equal(mobileSentryDsn(` ${dsn} `), dsn)
})
