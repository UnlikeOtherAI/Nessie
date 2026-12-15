import assert from 'node:assert/strict'
import test from 'node:test'

import { sweepExpiredLocalInferenceTransport } from '../src/services/local-inference-transport-sweep.js'

test('transport maintenance expires a disconnected host attempt without requiring retained frames', async () => {
  let expiryWhere: unknown
  // Frames are relayed, never stored, so the sweep has no frame table to touch.
  const prisma = {
    $queryRaw: async () => [],
    localInferenceAttempt: {
      updateMany: async ({ where }: { where: unknown }) => { expiryWhere = where },
    },
  }
  await sweepExpiredLocalInferenceTransport(prisma as never, new Date('2026-09-20T12:00:00.000Z'))
  assert.deepEqual(expiryWhere, {
    deadlineAt: { lte: new Date('2026-09-20T12:00:00.000Z') },
    state: { in: ['queued', 'leased', 'accepted'] },
  })
})
