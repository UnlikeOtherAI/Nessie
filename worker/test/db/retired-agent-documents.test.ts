import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { PrismaClient } from '@prisma/client'
import { collectStream, createFileService, getStorage, ReferencedAttachmentError } from '@nessie/runtime'
import { sweepRetiredAgentDocuments } from '../../src/control/retired-agent-documents.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('retired document cleanup releases real bytes, resumes failure and preserves live homes', async t => {
  const prisma = new PrismaClient()
  const directory = await mkdtemp(join(tmpdir(), 'nessie-retired-docs-'))
  const organization = await prisma.organization.create({ data: { name: `retired-docs-${randomUUID()}` } })
  t.after(async () => {
    await prisma.attachmentDeletionReceipt.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
    await rm(directory, { force: true, recursive: true })
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Research' } })
  const retired = await prisma.agent.create({ data: {
    organizationId: organization.id, name: 'Retired Agent', deletedAt: new Date(),
  } })
  const live = await prisma.agent.create({ data: { organizationId: organization.id, name: 'Keep me' } })
  const storage = getStorage({ provider: 'filesystem', localPath: directory })
  const files = createFileService({ prisma, storage, maxUploadBytes: 1024 })
  const read = async (key: string) => {
    const stream = await storage.getStream(key)
    return stream ? collectStream(stream) : null
  }
  const stored = []
  for (const agent of [retired, live]) {
    const space = await prisma.knowledgeSpace.create({ data: {
      organizationId: organization.id, projectId: project.id, ownerAgentId: agent.id, visibility: 'private',
      name: 'Documents', createdBy: agent.id, deletedAt: agent.deletedAt,
    } })
    const page = await prisma.knowledgePage.create({ data: {
      organizationId: organization.id, projectId: project.id, spaceId: space.id,
      title: 'Leads.txt', kind: 'file', createdBy: agent.id,
    } })
    const { attachment } = await files.store({
      organizationId: organization.id, uploaderId: null, filename: 'Leads.txt', mime: 'text/plain',
      body: Readable.from('retained bytes'), scope: { projectId: project.id, spaceId: space.id },
      attribution: { organizationId: organization.id, actorType: 'service', actorId: agent.id, systemComponent: 'test' },
    })
    await prisma.knowledgePageVersion.create({ data: {
      pageId: page.id, versionNumber: 1, authorId: agent.id, authorType: 'agent', attachmentId: attachment.id,
    } })
    stored.push({ page, attachment })
  }
  const scope = { organizationId: organization.id, agentId: retired.id }
  const target = stored[0]!
  const survivor = stored[1]!
  await prisma.attachment.update({ where: { id: target.attachment.id }, data: { knowledgePageId: target.page.id } })
  await files.setThumbnail({
    attachmentId: target.attachment.id, organizationId: organization.id,
    attribution: { organizationId: organization.id, actorType: 'service', actorId: retired.id, systemComponent: 'test' },
    thumbnail: { data: Buffer.from('thumbnail'), mime: 'image/webp', width: 1, height: 1 },
  })
  const withPreview = await prisma.attachment.findUniqueOrThrow({ where: { id: target.attachment.id } })
  assert.ok(withPreview.thumbnailKey)
  const thumbnailKey = withPreview.thumbnailKey
  await assert.rejects(files.delete(survivor.attachment.id, organization.id, {
    organizationId: organization.id, actorType: 'service', actorId: live.id, systemComponent: 'test',
  }, undefined, { onlyUnreferenced: true }), ReferencedAttachmentError)
  const removeBytes = storage.delete.bind(storage)
  let refusedKey = target.attachment.storageKey
  storage.delete = async key => {
    if (key === refusedKey) throw new Error('temporary storage interruption')
    await removeBytes(key)
  }
  const retained = async () => {
    assert.ok((await prisma.knowledgePage.findUniqueOrThrow({ where: { id: target.page.id } })).deletedAt)
    assert.equal(await prisma.attachment.findUnique({ where: { id: target.attachment.id } }), null)
    const receipt = await prisma.attachmentDeletionReceipt.findUniqueOrThrow({
      where: { attachmentId: target.attachment.id },
    })
    assert.equal(receipt.completedAt, null)
    assert.equal(receipt.storageKey, target.attachment.storageKey, 'the receipt owns retry keys after retirement')
    assert.equal(await prisma.storageUsageEvent.count({ where: {
      organizationId: organization.id, attachmentId: target.attachment.id, operation: { startsWith: 'delete' },
    } }), 0, 'failed cleanup does not release accounting')
  }
  const retryDue = () => prisma.attachmentDeletionReceipt.updateMany({ where: { organizationId: organization.id,
    completedAt: null }, data: { nextAttemptAt: new Date(0) } })
  assert.ok(await read(target.attachment.storageKey))
  assert.equal(await sweepRetiredAgentDocuments({ prisma, files }, 50, scope), 1)
  await retained()
  assert.ok(await read(target.attachment.storageKey))
  refusedKey = thumbnailKey
  await retryDue()
  assert.equal(await sweepRetiredAgentDocuments({ prisma, files }, 50, scope), 0)
  await retained()
  assert.equal(await read(target.attachment.storageKey), null, 'main bytes can finish before thumbnail failure')
  assert.ok(await read(thumbnailKey))
  storage.delete = removeBytes
  const accountingFailure = prisma.$extends({ query: { storageUsageEvent: {
    create: async ({ args, query }) => {
      const event = await query(args)
      if (args.data.operation === 'delete') throw new Error('interrupted before accounting commit')
      return event
    },
  } } })
  const interrupted = createFileService({ prisma: accountingFailure as unknown as PrismaClient, storage, maxUploadBytes: 1024 })
  await retryDue()
  assert.equal(await sweepRetiredAgentDocuments({ prisma, files: interrupted }, 50, scope), 0)
  await retained()
  assert.equal(await read(thumbnailKey), null, 'accounting can fail after both objects are gone')
  await retryDue()
  assert.equal(await sweepRetiredAgentDocuments({ prisma, files }, 50, scope), 0)
  assert.equal(await read(target.attachment.storageKey), null)
  assert.equal(await prisma.attachment.count({ where: { id: target.attachment.id } }), 0)
  assert.ok((await prisma.knowledgePage.findUniqueOrThrow({ where: { id: target.page.id } })).deletedAt)
  const usage = await prisma.storageUsageEvent.aggregate({
    where: { organizationId: organization.id, attachmentId: target.attachment.id }, _sum: { deltaBytes: true },
  })
  assert.equal(usage._sum.deltaBytes, 0n, 'stored bytes are released from accounting')
  assert.equal(await prisma.storageUsageEvent.count({ where: {
    organizationId: organization.id, attachmentId: target.attachment.id, operation: 'delete',
  } }), 1)
  assert.equal(await prisma.storageUsageEvent.count({ where: {
    organizationId: organization.id, attachmentId: target.attachment.id, operation: 'delete.thumbnail',
  } }), 1)
  assert.ok(await read(survivor.attachment.storageKey))
  assert.equal(await sweepRetiredAgentDocuments({ prisma, files }, 50, scope), 0, 'replay does not repeat accounting')
  assert.equal(await prisma.storageUsageEvent.count({ where: {
    organizationId: organization.id, attachmentId: target.attachment.id, operation: 'delete',
  } }), 1)
})
