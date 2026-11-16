import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { basename } from 'node:path'
import test from 'node:test'
import { sessionEffectFixture } from './support/executor-session-effect-fixture.js'

if (!process.env.DATABASE_URL) throw new Error('SESSION_EFFECTS_REQUIRE_DEDICATED_DATABASE')

test('failed effect fixture setup restores the environment and releases its database client', async t => {
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, UOA_DOMAIN: process.env.UOA_DOMAIN }
  const failure = new Error('Synthetic effect fixture setup failure')
  const mkdir = fs.mkdir
  t.mock.method(fs, 'mkdir', async (...args: Parameters<typeof fs.mkdir>) => {
    if (basename(String(args[0])) === 'work') throw failure
    return mkdir(...args)
  })
  syncBuiltinESMExports()
  try {
    await assert.rejects(sessionEffectFixture(), error => error === failure)
    assert.deepEqual({ HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE,
      UOA_DOMAIN: process.env.UOA_DOMAIN }, saved)
  } finally {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
})
