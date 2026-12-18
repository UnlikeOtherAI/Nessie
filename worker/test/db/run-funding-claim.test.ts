import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { claimRunExecution } from '@nessie/db'
import { runDatabaseTest } from './support.js'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { persistRunSubscriptionBinding, RunFundingChanged } from '../../src/run/execute/subscription-binding.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-funding-claim-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-funding-claim-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('a stale claim cannot overwrite an existing subscription pin or take its executor token', async t => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma, pool } = pipeline
  const scope = await seedScope(prisma, 'funding-claim')
  const { runId } = await seedRun(prisma, scope, 'Check the invoice.')
  t.after(async () => {
    try { await cleanupScope(prisma, pool, scope, [runId]) } finally { await pipeline.stop() }
  })
  const subscription = await prisma.modelSubscription.create({ data: {
    organizationId: scope.organizationId, userId: scope.userId,
    provider: 'kimi', providerAccountId: randomUUID(), credentialEpoch: 7,
  } })
  const pin = {
    fundingPin: { version: randomUUID(), model: 'original', agentId: scope.agentId, privateUserId: null,
      provider: 'kimi' },
    ownerAuthority: async () => ({ status: 'denied' as const }), subscriptionId: subscription.id,
    providerKey: 'kimi', ownerUserId: scope.userId, epoch: 7,
  }
  const where = { id: runId }
  await persistRunSubscriptionBinding(prisma, { runId, binding: pin })
  await persistRunSubscriptionBinding(prisma, { runId, binding: { ...pin, contextWindowTokens: 1_048_576 } })
  await persistRunSubscriptionBinding(prisma, { runId, binding: { ...pin, contextWindowTokens: 262_144 } })
  await assert.rejects(persistRunSubscriptionBinding(prisma, {
    runId, binding: { ...pin, contextWindowTokens: 1_048_576 },
  }), RunFundingChanged)
  for (const status of ['pending', 'running'] as const) {
    const executorToken = status === 'pending' ? null : randomUUID()
    await prisma.run.update({ where, data: { status, executorToken, executorHeartbeatAt: new Date(0) } })
    await assert.rejects(prisma.$transaction(async tx => {
      assert.ok((await claimRunExecution(tx, runId, randomUUID())).claimed)
      await persistRunSubscriptionBinding(tx, { runId, binding: { ...pin, epoch: 8, contextWindowTokens: 262_144 } })
    }), RunFundingChanged)
    const run = await prisma.run.findUniqueOrThrow({ where })
    assert.equal(run.executorToken, executorToken)
    assert.equal(run.modelSubscriptionEpoch, 7)
    assert.equal(run.status, status)
  }
})
