import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { handleExecutorSessionAlertPush } from '../src/control/executor-session-alert-push.js'

test('session push job cannot substitute another resource or reason behind an alert event key', async () => {
  const payload = { organizationId: randomUUID(), userId: randomUUID(), executorId: randomUUID(),
    sessionId: randomUUID(), reason: 'turn_finished' as const, eventKey: 'candidate-alert' }
  const row = { organizationId: payload.organizationId, kind: 'executor_session', executorId: payload.executorId,
    executorSessionId: payload.sessionId, readAt: null, executorHostSession: null,
    metadata: { reason: payload.reason, pendingKind: null, teamId: randomUUID() } }
  for (const mutation of [{ executorId: randomUUID() }, { executorSessionId: randomUUID() },
    { metadata: { ...row.metadata, reason: 'failed' } }]) {
    const prisma = { userAlert: { findUnique: async () => ({ ...row, ...mutation }) },
      pushCredential: { findMany: async () => { throw new Error('must refuse before preparing a provider') } },
    } as unknown as PrismaClient
    assert.deepEqual(await handleExecutorSessionAlertPush({ prisma, encryptionKeyRing: 'fixture' }, payload),
      { sent: 0, failed: 0, pruned: 0 })
  }
})
