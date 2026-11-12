import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { listActiveRuns, listRestartableRuns } from '../src/services/runs.js'

test('member run summaries never project the private allowance diagnostic column', async () => {
  const now = new Date()
  const row = { id: 'run', agentId: 'agent', status: 'failed', startedAt: now, finishedAt: now,
    createdAt: now, cancelRequestedAt: null, threadId: 'thread', thread: { channelId: 'channel' },
    agent: { name: 'Agent' }, _count: { toolCalls: 31 }, triggerMessage: { metadata: null },
    checkpoint: null, inferenceAllowanceDenial: { tokenLimit: 500000, tokensUsed: 361895,
      invocationId: 'private-invocation', inputTokensReserved: 138105 },
  }
  // Include the private column despite select to verify the explicit DTO projection too.
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    channel: { findMany: async () => [] },
    run: { findMany: async () => [row] },
  } as unknown as PrismaClient
  const active = await listActiveRuns(prisma, 'organization', 'user', 'team')
  const restartable = await listRestartableRuns(prisma, 'organization', 'user', 'team')
  for (const result of [active, restartable]) {
    assert.equal(result.length, 1)
    assert.doesNotMatch(JSON.stringify(result),
      /inferenceAllowanceDenial|tokenLimit|tokensUsed|private-invocation|138105/)
  }
})
