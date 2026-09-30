import assert from 'node:assert/strict'
import test from 'node:test'

import { handleAttentionDispatch } from '../src/control/attention-dispatch.js'

test('attention without an original worker claim refuses before any content read', async () => {
  let reads = 0
  const prisma = { userAlert: { findFirst: async () => { reads += 1; throw new Error('No content read is allowed.') } } }
  const summary = await handleAttentionDispatch({ prisma: prisma as never,
    encryptionKeyRing: { activeVersion: 'test', keys: { test: 'fixture-not-a-provider-key' } },
  }, { alertId: '00000000-0000-4000-8000-000000000006' })
  assert.deepEqual(summary, { failed: 0, pruned: 0, sent: 0 })
  assert.equal(reads, 0)
})
