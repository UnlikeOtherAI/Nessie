import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'

import { loadConfig } from '@nessie/config'
import { knowledgeEmbeddingJobKey } from '@nessie/knowledge'
import { KnowledgeInferenceOriginSchema } from '@nessie/schemas'
import Fastify from 'fastify'

import { registerRawBodyJsonParser } from '../src/lib/raw-body-json-parser.js'
import { registerExecutorDaemonSyncRoutes } from '../src/routes/executor-daemon-sync-routes.js'
import { runKnowledgeInferenceRequestContext } from '../src/services/knowledge-inference-origin.js'
import { goLive, seedSyncWorld, syncPrisma } from '../../packages/executor-manage/test/folder-sync-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const digest = (bytes: Buffer) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`

dbTest('personal sync writes index as their admitted owner in the selected team', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  const app = Fastify({ logger: false })
  const jobs: string[] = []
  app.addHook('onRequest', (_request, _reply, done) => { runKnowledgeInferenceRequestContext(done) })
  registerRawBodyJsonParser(app)
  registerExecutorDaemonSyncRoutes(app, {
    prisma, config: loadConfig({ argv: [], env: {} }), fileService: world.fileService,
    humanAuthority: world.deps.humanAuthority, sharedModelClient: null,
  } as never)
  await app.ready()
  const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload })
  const assertOrigin = async (page: { id: string; head: { versionId: string } }) => {
    const key = knowledgeEmbeddingJobKey(page.id, page.head.versionId, 'unresolved')
    jobs.push(key)
    const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: key } })
    const origin = KnowledgeInferenceOriginSchema.parse((job.payload as { origin: unknown }).origin)
    assert.equal(origin.actorId, world.ownerId)
    assert.equal(origin.userId, world.ownerId)
    assert.equal(origin.teamId, world.team.id)
    const stored = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: page.id } })
    assert.equal(stored.teamId, null, 'the storage envelope does not supply the selected team')
  }
  const upload = async (text: string, intent: object) => {
    const bytes = Buffer.from(text)
    const begun = await post('/api/executor-daemon/sync/uploads', world.signed('upload_begin', {
      sessionKey: randomUUID(), intent, filename: 'local.md', mime: 'text/markdown',
      byteLength: bytes.length, digest: digest(bytes), partCount: 1,
    }))
    assert.equal(begun.statusCode, 200, begun.body)
    const uploadId = begun.json().data.uploadId
    const envelope = world.envelope('upload_part', { uploadId, partNumber: 1, byteLength: bytes.length,
      digest: digest(bytes) })
    const part = await app.inject({
      method: 'PUT', url: `/api/executor-daemon/sync/uploads/${uploadId}/parts/1`, payload: bytes,
      headers: { 'content-type': 'application/octet-stream', 'x-nessie-executor-sync': envelope.header,
        'x-nessie-executor-signature': envelope.signature },
    })
    assert.equal(part.statusCode, 200, part.body)
    const completed = await post(`/api/executor-daemon/sync/uploads/${uploadId}/complete`,
      world.signed('upload_complete', { uploadId }))
    assert.equal(completed.statusCode, 200, completed.body)
    await assertOrigin(completed.json().data.page)
    return completed.json().data.page
  }
  try {
    await goLive(prisma, world)
    const original = await world.page(world.spaces.personal.id, { title: 'Personal plan', body: '<p>Original</p>' })
    const written = await post(`/api/executor-daemon/sync/pages/${original.id}/document`,
      world.signed('write_document', { operationKey: randomUUID(), pageId: original.id,
        baseRevision: original.revision, baseVersionId: original.latestVersion!.id,
        markdown: 'Saved from the computer\n', changeComment: 'Synced from Ondrej PC' }))
    assert.equal(written.statusCode, 200, written.body)
    await assertOrigin(written.json().data.page)

    const created = await post('/api/executor-daemon/sync/pages', world.signed('create_page', {
      pageKey: randomUUID(), spaceId: world.spaces.personal.id, parentPageId: null,
      kind: 'document', title: 'New personal document', markdown: 'Created from the computer\n',
    }))
    assert.equal(created.statusCode, 200, created.body)
    await assertOrigin(created.json().data.page)

    const uploaded = await upload('First local file version\n', { kind: 'new_page', pageKey: randomUUID(),
      spaceId: world.spaces.personal.id, parentPageId: null, title: 'local.md' })
    await upload('Second local file version\n', { kind: 'new_version', operationKey: randomUUID(),
      pageId: uploaded.id, baseRevision: uploaded.revision, baseVersionId: uploaded.head.versionId,
      changeComment: 'Saved again on the computer' })
  } finally {
    await app.close()
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: jobs } } })
    await world.teardown()
    await prisma.$disconnect()
  }
})
