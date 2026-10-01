import { after, before } from 'node:test'

import { createOriginalContentSessionFixture } from './original-session-content-fixture.js'

/** One configured issuer/relay per test process, with explicit original sessions for every operation. */
export const originalContentSuiteFixture = () => {
  let original: Awaited<ReturnType<typeof createOriginalContentSessionFixture>> | undefined
  before(async () => {
    if (process.env.DATABASE_URL) original = await createOriginalContentSessionFixture()
  })
  after(async () => { await original?.close() })
  return () => {
    if (!original) throw new Error('The protected original content suite has not started.')
    return original
  }
}
