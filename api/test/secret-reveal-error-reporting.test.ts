import assert from 'node:assert/strict'
import test from 'node:test'

import * as Sentry from '@sentry/node'

import { captureSentryEnvelopes } from './support/sentry-capture.js'
import { exerciseRevealOverHttp } from './support/secret-reveal-http.js'
import { PASSWORD } from './support/secret-reveal-world.js'

/**
 * Error reporting, as the API configures it, over a real HTTP server: a wrong
 * password, a refused reveal and a shown value each make what the server
 * reports, and no envelope holds the value or a password. The control file
 * beside this one (`…-control.test.ts`) turns request bodies back on and sees
 * the password arrive, so this test cannot pass merely because nothing was
 * reported.
 */
const DATABASE = process.env.DATABASE_URL

test('no error report carries a revealed value or a password', { skip: !DATABASE }, async () => {
  const envelopes = captureSentryEnvelopes()
  const { value, wrong } = await exerciseRevealOverHttp(envelopes)
  for (const secret of [value, wrong, PASSWORD, `rotate-${value}`, `create-${value}`]) {
    assert.equal(envelopes.some((envelope) => envelope.includes(secret)), false, 'no envelope holds it')
  }
  await Sentry.close(2_000)
})
