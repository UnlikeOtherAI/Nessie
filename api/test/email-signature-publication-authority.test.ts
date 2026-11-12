import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import Fastify from 'fastify'
import { canAccessAttachment } from '@nessie/dashboard'
import { createFileService, getStorage } from '@nessie/runtime'
import { registerEmailSignatureRoutes } from '../src/routes/email-signature.js'
import type { RouteDeps } from '../src/routes/types.js'
import { actor, commsRouteDeps, withFixture } from './comms-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a readable Clients image cannot be published through the company signature', async () => {
  await withFixture(async fixture => {
    const { prisma, organizationId, memberId, teamId } = fixture
    const directory = await mkdtemp(join(tmpdir(), 'nessie-signature-admission-'))
    const app = Fastify()
    const files = createFileService({ prisma, maxUploadBytes: 1024,
      storage: getStorage({ provider: 'filesystem', localPath: directory }) })
    let publicWrites = 0
    const fileService = { ...files, publishPublicObject: (...args: Parameters<typeof files.publishPublicObject>) => {
      publicWrites += 1
      return files.publishPublicObject(...args)
    } }
    registerEmailSignatureRoutes(app, { ...commsRouteDeps(fixture, memberId), fileService,
      config: { storage: { publicAssetUrl: 'https://assets.example.test' } } as RouteDeps['config'] },
    async () => ({ status: 200, contentType: 'image/gif', bytes: 14 }))
    try {
      const message = await prisma.commsMessage.create({ data: { conversationId: fixture.conversationId,
        streamId: fixture.streamId, kind: 'inbound', occurredAt: new Date(), providerMessageId: randomUUID(), body: '' } })
      const makeImage = async () => (await files.store({ organizationId, uploaderId: memberId,
        filename: 'picture.gif', mime: 'image/gif', body: Readable.from(Buffer.from('GIF89a-fixture')),
        attribution: { organizationId, actorType: 'service', actorId: 'fixture', systemComponent: 'test' } })).attachment
      const upload = await makeImage()
      const customer = await prisma.attachment.update({ where: { id: upload.id }, data: { commsMessageId: message.id } })
      assert.equal(await canAccessAttachment(prisma, customer, { organizationId, teamId, userId: memberId,
        sourceActor: actor(organizationId, memberId, teamId) }), true, 'the saving admin can read this customer image')
      const save = (id: string) => app.inject({ method: 'PUT', url: '/api/email-signature/template',
        payload: { bodyMarkdown: `![Picture](/api/attachments/${id})` } })
      const refusal = await save(customer.id)
      assert.equal(refusal.statusCode, 400, refusal.body)
      assert.equal(refusal.json().error.code, 'SIGNATURE_IMAGE_UNAVAILABLE')
      assert.equal(publicWrites, 0, 'authorization runs before any anonymous object write')
      assert.equal(await prisma.emailSignatureImage.count({ where: { organizationId } }), 0)
      assert.equal(await prisma.emailSignatureTemplate.count({ where: { organizationId } }), 0)
      const normal = await makeImage()
      const accepted = await save(normal.id)
      assert.equal(accepted.statusCode, 200, accepted.body)
      assert.equal(publicWrites, 1)
      const publication = await prisma.emailSignatureImage.findFirstOrThrow({ where: { organizationId } })
      assert.equal(publication.attachmentId, normal.id)
      assert.equal((await app.inject({ url: `/api/email-signature/images/${publication.id}` })).statusCode, 200)
    } finally {
      await prisma.publicObjectPublication.deleteMany({ where: { organizationId } })
      await app.close()
      await rm(directory, { recursive: true, force: true })
    }
  })
})
