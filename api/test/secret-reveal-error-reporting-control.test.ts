import assert from 'node:assert/strict'
import test from 'node:test'

import * as Sentry from '@sentry/node'

import { captureSentryEnvelopes } from './support/sentry-capture.js'
import { exerciseRevealOverHttp } from './support/secret-reveal-http.js'

/**
 * The control for `secret-reveal-error-reporting.test.ts`: the same requests
 * with the SDK's default request-body capture. The wrong password then reaches
 * an error report — which is what `maxRequestBodySize: 'none'` in
 * `api/src/lib/sentry-options.ts` stops. If this ever stops seeing it, the
 * other test is no longer proving anything and both need a look.
 */
test('with request bodies attached, a wrong password would reach an error report', {
  skip: !process.env.DATABASE_URL,
}, async () => {
  const envelopes = captureSentryEnvelopes('medium')
  const { wrong } = await exerciseRevealOverHttp(envelopes)
  assert.equal(envelopes.some((envelope) => envelope.includes(wrong)), true,
    'the default SDK attaches the body of the refused request')
  await Sentry.close(2_000)
})
