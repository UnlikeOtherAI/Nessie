import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CARRIED_AUTHORITY_CONFIG_KEY, carriedAuthorityDigest, carriedAuthorityHolds, stampCarriedAuthority,
} from '../src/trigger-carried-authority.js'

/*
 * The readers release (`NESSIE_CLIENTS_WRITERS` unset, docs/deployment/configuration.md):
 * the previous build's API does not own `carriedAuthority`, so nothing stores
 * the digest and nothing trusts one, and a carried read asks for Reauthorize.
 */

const HOME = { targetChannelId: 'room-1', targetThreadId: 'thread-1' }
const CONFIG = { prompt: 'Review Alice’s pipeline', cron: '0 9 * * 1' }

test('with the writers held back, a schedule stores no carried approval', () => {
  const saved = stampCarriedAuthority({ ...CONFIG,
    [CARRIED_AUTHORITY_CONFIG_KEY]: { userId: 'alice', digest: '0'.repeat(64) } }, 'alice', HOME)
  assert.deepEqual(saved, CONFIG, 'nor keeps one it was handed')
})

test('with the writers held back, even a digest that matches is not trusted', () => {
  const matching = { ...CONFIG,
    [CARRIED_AUTHORITY_CONFIG_KEY]: { userId: 'alice', digest: carriedAuthorityDigest('alice', CONFIG, HOME) } }
  assert.equal(carriedAuthorityHolds(matching, 'alice', HOME), false)
})
