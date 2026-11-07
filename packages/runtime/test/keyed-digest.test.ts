import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import { keyedDigest, keyedDigestMatches } from '../src/keyed-digest.js'

const ring = { activeVersion: '2026-11', keys: { '2026-08': 'older-root', '2026-11': 'current-root' } } as const

test('a keyed digest recognises its value, survives rotation, and is not a plain hash', () => {
  const digest = keyedDigest(ring, 'executor.session-action', 'hunter2')
  assert.match(digest, /^2026-11\.[A-Za-z0-9_-]{43}$/u)
  assert.equal(keyedDigestMatches(ring, 'executor.session-action', 'hunter2', digest), true)
  assert.equal(keyedDigestMatches(ring, 'executor.session-action', 'hunter3', digest), false)
  assert.equal(keyedDigestMatches(ring, 'another.purpose', 'hunter2', digest), false, 'bound to its purpose')
  assert.equal(digest.includes(createHash('sha256').update('hunter2').digest('base64url')), false)
  assert.notEqual(keyedDigest({ ...ring, keys: { ...ring.keys, '2026-11': 'other-root' } },
    'executor.session-action', 'hunter2'), digest, 'bound to the deployment key')
  const older = keyedDigest({ ...ring, activeVersion: '2026-08' }, 'executor.session-action', 'hunter2')
  assert.equal(keyedDigestMatches(ring, 'executor.session-action', 'hunter2', older), true, 'a retained key still matches')
  assert.equal(keyedDigestMatches({ activeVersion: '2026-11', keys: { '2026-11': 'current-root' } },
    'executor.session-action', 'hunter2', older), false, 'a retired key does not')
  for (const malformed of ['', 'nope', `${digest}.extra`, `../x.${digest.split('.')[1]}`]) {
    assert.equal(keyedDigestMatches(ring, 'executor.session-action', 'hunter2', malformed), false)
  }
})
