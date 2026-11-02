import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { admitKnowledgeEmbeddingSourceInTransaction } from '@nessie/db'
import { holdTransaction, waitUntilBlockedBy } from '../../packages/db/test/run-liveness-fixture.js'
import { personalAdmissionFixture } from './fixtures/personal-inference-admission.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

for (const first of ['source', 'save'] as const) dbTest(`knowledge admission and model Save serialize: ${first} first`,
  { timeout: 20_000 }, async t => {
  const f = await personalAdmissionFixture(t)
  const scope = { organizationId: f.seed.organizationId, projectId: f.thread.channel.projectId,
    teamId: f.teamId, privateToAgentId: f.seed.agentId, createdBy: f.owner.id, visibility: 'private' as const }
  const space = await f.prisma.knowledgeSpace.create({ data: { ...scope, name: 'Source contention fixture' } })
  const page = await f.prisma.knowledgePage.create({ data: { ...scope, spaceId: space.id, title: 'Private core' } })
  const version = await f.prisma.knowledgePageVersion.create({ data: { pageId: page.id, versionNumber: 1,
    body: 'Private source fixture', authorType: 'user', authorId: f.owner.id } })
  const input = { versionId: version.id, organizationId: f.seed.organizationId }
  const save = async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${f.seed.agentId}:tool_policy`}, 0))`
    await tx.agent.update({ where: { id: f.seed.agentId }, data: { provider: 'openai', model: 'paid',
      localInferenceBindingId: null } })
  }
  let original: boolean | undefined
  const held = await holdTransaction(f.prisma, first === 'save' ? save : async tx => {
    original = await admitKnowledgeEmbeddingSourceInTransaction(tx, input)
  })
  t.after(() => held.release())
  const pending = first === 'source' ? f.prisma.$transaction(save)
    : f.prisma.$transaction(tx => admitKnowledgeEmbeddingSourceInTransaction(tx, input))
  await waitUntilBlockedBy(f.prisma, held.pid)
  await held.release()
  const admitted = await pending
  assert.equal(first === 'source' ? original : admitted, first === 'save')
  const record = await f.prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: version.id } })
  assert.equal(record.embeddingSource, first === 'source' ? 'omitted_private_source' : 'deployment')
  if (first === 'source') {
    assert.equal(await f.prisma.$transaction(tx => admitKnowledgeEmbeddingSourceInTransaction(tx, input)), false)
    await assert.rejects(f.prisma.knowledgePageVersion.update({ where: { id: version.id },
      data: { embeddingSource: 'deployment' } }))
  }
})
