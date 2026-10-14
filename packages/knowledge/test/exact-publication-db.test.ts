import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('an approved version cannot publish an intervening draft; same-version replay emits once', async (t) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `exact-publish-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { displayName: 'Writer', email: `${randomUUID()}@test.local` } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Project' } })
  const space = await prisma.knowledgeSpace.create({ data: {
    name: 'Docs', createdBy: user.id, organizationId: org.id, projectId: project.id, visibility: 'project',
  } })
  let publishedEvents = 0
  const provider = createNativeKnowledgeProvider(prisma, {
    onPagePublished: async () => { publishedEvents += 1 },
  })
  const scope = { organizationId: org.id, projectId: project.id, spaceId: space.id, createdBy: user.id,
    authorId: user.id, authorType: 'user' as const }
  const page = await provider.createPage({ ...scope, title: 'Approved draft', body: '<p>Approved</p>' })
  const approvedId = page.latestVersion!.id
  const changed = await provider.updatePage(page.id, { ...scope, body: '<p>Unapproved</p>' })
  await assert.rejects(provider.publishPage({ organizationId: org.id, pageId: page.id,
    expectedVersionId: approvedId }), /superseded/)
  assert.equal((await provider.getPage(org.id, page.id))!.publishedVersionId, null)
  assert.equal(publishedEvents, 0)
  const input = { organizationId: org.id, pageId: page.id, expectedVersionId: changed!.latestVersion!.id }
  await provider.publishPage(input)
  await provider.publishPage(input)
  assert.equal((await provider.getPage(org.id, page.id))!.publishedVersionId, input.expectedVersionId)
  assert.equal(publishedEvents, 1)

  // Hold a real writer after it created the newer version but before commit.
  // The publisher reaches its row-lock query while that writer still owns it.
  let written!: () => void
  let release!: () => void
  let attempted!: () => void
  const versionWritten = new Promise<void>((resolve) => { written = resolve })
  const writerBarrier = new Promise<void>((resolve) => { release = resolve })
  const publishAttempted = new Promise<void>((resolve) => { attempted = resolve })
  const writer = createNativeKnowledgeProvider(prisma, {
    onVersionCreated: async () => { written(); await writerBarrier },
  })
  const observing = new Proxy(prisma, { get(target, key) {
    if (key !== '$transaction') return Reflect.get(target, key)
    return (body: (tx: Prisma.TransactionClient) => Promise<unknown>) => target.$transaction((tx) =>
      body(new Proxy(tx, { get(transaction, operation) {
        if (operation !== '$queryRaw') return Reflect.get(transaction, operation)
        return (...args: unknown[]) => {
          attempted()
          return Reflect.apply(transaction.$queryRaw, transaction, args)
        }
      } })))
  } })
  const changing = writer.updatePage(page.id, { ...scope, body: '<p>Racing draft</p>' })
  await versionWritten
  const racingPublish = createNativeKnowledgeProvider(observing).publishPage(input)
  // Attach the rejection assertion before releasing the writer so the raced
  // conflict cannot surface as an unhandled rejection.
  const refused = assert.rejects(racingPublish, /superseded/)
  await publishAttempted
  release()
  const racingVersion = await changing
  await refused
  const final = (await provider.getPage(org.id, page.id))!
  assert.equal(final.publishedVersionId, input.expectedVersionId)
  assert.equal(final.latestVersion!.id, racingVersion!.latestVersion!.id)
})
