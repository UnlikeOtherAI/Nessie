import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { PrismaClient } from '@prisma/client'
import { collectStream, createFileService, getStorage } from '@nessie/runtime'
import { sweepRetiredAgentDocuments } from '../../src/control/retired-agent-documents.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('retired document cleanup releases real bytes, resumes failure and preserves live homes', async t => {
  const prisma = new PrismaClient()
  const directory = await mkdtemp(join(tmpdir(), 'nessie-retired-docs-'))
  const organization = await prisma.organization.create({ data: { name: `retired-docs-${randomUUID()}` } })
  t.after(async () => {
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
  assert.ok(await read(target.attachment.storageKey))
  const failing = { purgeKnowledgePageFiles: async () => { throw new Error('temporary storage interruption') } }
  assert.equal(await sweepRetiredAgentDocuments({ prisma, files: failing }, 50, scope), 0)
  assert.equal((await prisma.knowledgePage.findUniqueOrThrow({ where: { id: target.page.id } })).deletedAt, null)
  assert.ok(await read(target.attachment.storageKey))
  assert.equal(await sweepRetiredAgentDocuments({ prisma, files }, 50, scope), 1)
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
  assert.ok(await read(survivor.attachment.storageKey))
  assert.equal(await sweepRetiredAgentDocuments({ prisma, files }, 50, scope), 0, 'replay does not repeat accounting')
  assert.equal(await prisma.storageUsageEvent.count({ where: {
    organizationId: organization.id, attachmentId: target.attachment.id, operation: 'delete',
  } }), 1)
})
