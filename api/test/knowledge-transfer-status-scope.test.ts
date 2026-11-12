import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { enqueueQueueJob } from '@nessie/db'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { buildTransferApp, contextFor, seedTransferWorld, teardownTransferWorld } from './knowledge-transfers-support.js'
import { transferJobIdempotencyKey } from '../src/routes/knowledge-transfer-run.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('transfer polling requires its original requester, selected team and current source entitlement', async () => {
  const seed = await seedTransferWorld()
  const app = buildTransferApp(seed)
  try {
    const provider = createNativeKnowledgeProvider(seed.prisma)
    const page = await provider.createPage({ organizationId: seed.organizationId, spaceId: seed.personalSpaceId,
      title: 'Private transfer', body: 'Source', authorId: seed.ownerId, authorType: 'user', createdBy: seed.ownerId,
      basisScopes: [{ scopeType: 'channel', scopeId: seed.channelId }] })
    const transferId = randomUUID()
    await enqueueQueueJob(seed.prisma, { topic: 'knowledge.transfer', idempotencyKey: transferJobIdempotencyKey(transferId),
      payload: { organizationId: seed.organizationId, teamId: seed.teamId, sourceSpaceId: seed.personalSpaceId,
        transferId, operation: 'copy', pageIds: [page.id], actor: contextFor(seed, seed.ownerId, 'owner').actor,
        target: { spaceId: seed.projectSpaceId }, progress: { pages: 0, total: 1 } } })
    const url = `/api/knowledge-base/transfers/${transferId}`
    assert.equal((await app.inject({ url, headers: { 'x-transfer-actor': 'owner' } })).statusCode, 200)
    assert.equal((await app.inject({ url, headers: { 'x-transfer-actor': 'outsider' } })).statusCode, 404)
    assert.equal((await app.inject({ url, headers: {
      'x-transfer-actor': 'owner', 'x-test-team': randomUUID(),
    } })).statusCode, 404)
    await seed.prisma.channelMember.deleteMany({ where: { channelId: seed.channelId, userId: seed.ownerId } })
    assert.equal((await app.inject({ url, headers: { 'x-transfer-actor': 'owner' } })).statusCode, 404)
  } finally { await app.close(); await teardownTransferWorld(seed) }
})
