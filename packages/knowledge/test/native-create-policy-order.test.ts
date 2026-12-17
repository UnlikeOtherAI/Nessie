import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { lockKnowledgeSourcePolicyAgentIdsInTransaction } from '@nessie/db'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const retainedFixture = (t: TestContext, count = 1) => {
  const prisma = new PrismaClient(), organizationIds = Array.from({ length: count }, () => randomUUID())
  let successful = false
  t.after(async () => {
    try {
      if (successful) await prisma.organization.deleteMany({ where: { id: { in: organizationIds } } })
      else t.diagnostic(`Retained native creation fixture: ${JSON.stringify({ organizationIds })}`)
    } finally { await prisma.$disconnect() }
  })
  return { prisma, organizationIds, markSuccessful: () => { successful = true } }
}

dbTest('native creation waits for inherited source policy before claiming a shared attachment', async (t) => {
  const { prisma, organizationIds, markSuccessful } = retainedFixture(t)
  const org = await prisma.organization.create({ data: {
    id: organizationIds[0], name: `native-create-order-${randomUUID()}`,
  } })
  const project = await prisma.project.create({ data: { name: 'Project', organizationId: org.id } })
  const agent = await prisma.agent.create({ data: { name: 'Actual private owner', organizationId: org.id,
    projectId: project.id } })
  const space = await prisma.knowledgeSpace.create({ data: { name: 'Private Docs', organizationId: org.id,
    projectId: project.id, privateToAgentId: agent.id, createdBy: agent.id } })
  const attachment = await prisma.attachment.create({ data: { filename: 'shared.bin', mime: 'application/octet-stream',
    kind: 'file', organizationId: org.id, sizeBytes: 1n, storageKey: `native-order/${randomUUID()}` } })
  const input = { organizationId: org.id, projectId: project.id, spaceId: space.id,
    authorId: agent.id, authorType: 'agent' as const, createdBy: agent.id, kind: 'file' as const,
    attachmentId: attachment.id }
  const original = await createNativeKnowledgeProvider(prisma).createPage({ ...input, title: 'Original' })
  let writerEntered!: () => void, releaseWriter!: () => void, creatorEntered!: () => void
  const writerReady = new Promise<void>((resolve) => { writerEntered = resolve })
  const writerHold = new Promise<void>((resolve) => { releaseWriter = resolve })
  const creatorReady = new Promise<void>((resolve) => { creatorEntered = resolve })
  let createdPages = 0
  const observe = (kind: 'writer' | 'creator') => new Proxy(prisma, { get(target, key) {
    if (key !== '$transaction') return Reflect.get(target, key)
    return (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => target.$transaction((tx) =>
      work(new Proxy(tx, { get(client, operation) {
        if (operation === '$queryRaw' && kind === 'writer') {
          return async (...args: Parameters<typeof client.$queryRaw>) => {
            const query = args[0] as TemplateStringsArray | { sql?: string }
            const text = Array.isArray(query) ? query.join('?') : (query as { sql?: string }).sql ?? ''
            const result = await client.$queryRaw(...args)
            if (text.includes('FROM knowledge_pages') && /FOR (?:NO KEY )?UPDATE/.test(text)) {
              writerEntered(); await writerHold
            }
            return result
          }
        }
        if (operation === '$executeRaw' && kind === 'creator') {
          return (...args: Parameters<typeof client.$executeRaw>) => {
            const query = args[0] as { values?: unknown[] }
            if (query.values?.includes(`${agent.id}:tool_policy`)) creatorEntered()
            return client.$executeRaw(...args)
          }
        }
        if (operation === 'knowledgePage' && kind === 'creator') {
          return new Proxy(client.knowledgePage, { get(delegate, method) {
            if (method !== 'create') return Reflect.get(delegate, method)
            return async (...args: Parameters<typeof delegate.create>) => {
              const page = await delegate.create(...args)
              createdPages += 1
              return page
            }
          } })
        }
        return Reflect.get(client, operation)
      } })), { timeout: 15_000 })
  } })
  const updating = createNativeKnowledgeProvider(observe('writer')).updatePage(original.id, {
    organizationId: org.id, authorId: agent.id, authorType: 'user', title: 'Writer renamed', expectedRevision: 0,
  })
  await Promise.race([writerReady, updating.then(() => { throw new Error('Writer missed the lock barrier') })])
  const creating = createNativeKnowledgeProvider(observe('creator')).createPage({ ...input, title: 'New reference' })
  try {
    await Promise.race([creatorReady, creating.then(() => { throw new Error('Creator missed policy barrier') })])
    assert.equal(createdPages, 0, 'creation reaches source policy before writing a page or attachment reference')
  } finally { releaseWriter() }
  const [updated, created] = await Promise.all([updating, creating])
  assert.equal(updated!.revision, 1)
  assert.equal(created.latestVersion!.attachmentId, attachment.id)
  assert.equal(updated!.latestVersion!.id, original.latestVersion!.id)
  assert.equal(updated!.latestVersion!.draftRevision, 1)
  assert.equal(await prisma.knowledgePageVersion.count({ where: { attachmentId: attachment.id } }), 2)
  markSuccessful()
})

dbTest('creation revalidates an owner deleted while its policy lock was held', async (t) => {
  const { prisma, organizationIds, markSuccessful } = retainedFixture(t)
  const org = await prisma.organization.create({ data: {
    id: organizationIds[0], name: `vanished-create-owner-${randomUUID()}`,
  } })
  const project = await prisma.project.create({ data: { name: 'Project', organizationId: org.id } })
  const owner = await prisma.agent.create({ data: { name: 'Vanishing owner', organizationId: org.id } })
  const space = await prisma.knowledgeSpace.create({ data: { name: 'Docs', organizationId: org.id,
    projectId: project.id, privateToAgentId: owner.id, createdBy: 'local-test-writer' } })
  const attachment = await prisma.attachment.create({ data: { filename: 'staged.bin', mime: 'application/octet-stream',
    kind: 'file', organizationId: org.id, sizeBytes: 1n, storageKey: `vanished-owner/${randomUUID()}` } })
  let held!: () => void, attempted!: () => void
  const policyHeld = new Promise<void>((resolve) => { held = resolve })
  const creatorWaiting = new Promise<void>((resolve) => { attempted = resolve })
  const removing = prisma.$transaction(async (tx) => {
    await lockKnowledgeSourcePolicyAgentIdsInTransaction(tx, [owner.id])
    held()
    await creatorWaiting
    await tx.agent.delete({ where: { id: owner.id } })
  }, { timeout: 15_000 })
  let pageWrites = 0
  const observing = new Proxy(prisma, { get(target, key) {
    if (key !== '$transaction') return Reflect.get(target, key)
    return (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => target.$transaction((tx) =>
      work(new Proxy(tx, { get(client, operation) {
        if (operation === '$executeRaw') return (...args: Parameters<typeof client.$executeRaw>) => {
          const query = args[0] as { values?: unknown[] }
          if (query.values?.includes(`${owner.id}:tool_policy`)) attempted()
          return client.$executeRaw(...args)
        }
        if (operation === 'knowledgePage') return new Proxy(client.knowledgePage, { get(delegate, method) {
          if (method !== 'create') return Reflect.get(delegate, method)
          return (...args: Parameters<typeof delegate.create>) => { pageWrites += 1; return delegate.create(...args) }
        } })
        return Reflect.get(client, operation)
      } })), { timeout: 15_000 })
  } })
  await policyHeld
  const creating = createNativeKnowledgeProvider(observing).createPage({ organizationId: org.id,
    projectId: project.id, spaceId: space.id, authorId: 'local-test-writer', authorType: 'user',
    createdBy: 'local-test-writer', kind: 'file', title: 'Refused after wait', attachmentId: attachment.id })
  await Promise.all([removing, assert.rejects(creating, /source owner is unavailable/)])
  assert.equal(pageWrites, 0)
  assert.equal(await prisma.knowledgePageVersion.count({ where: { attachmentId: attachment.id } }), 0)
  assert.equal((await prisma.attachment.findUniqueOrThrow({ where: { id: attachment.id } })).knowledgePageId, null)
  markSuccessful()
})

dbTest('invalid private source owners leave staged attachments and page state untouched', async (t) => {
  const { prisma, organizationIds, markSuccessful } = retainedFixture(t, 2)
  const org = await prisma.organization.create({ data: {
    id: organizationIds[0], name: `invalid-create-owner-${randomUUID()}`,
  } })
  const other = await prisma.organization.create({ data: {
    id: organizationIds[1], name: `foreign-create-owner-${randomUUID()}`,
  } })
  const project = await prisma.project.create({ data: { name: 'Project', organizationId: org.id } })
  const foreign = await prisma.agent.create({ data: { name: 'Foreign private owner', organizationId: other.id } })
  const space = await prisma.knowledgeSpace.create({ data: { name: 'Docs', organizationId: org.id,
    projectId: project.id, createdBy: 'local-test-writer' } })
  const attachment = await prisma.attachment.create({ data: { filename: 'staged.bin', mime: 'application/octet-stream',
    kind: 'file', organizationId: org.id, sizeBytes: 1n, storageKey: `invalid-owner/${randomUUID()}` } })
  let policies = 0, claims = 0
  const observing = new Proxy(prisma, { get(target, key) {
    if (key !== '$transaction') return Reflect.get(target, key)
    return (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => target.$transaction((tx) =>
      work(new Proxy(tx, { get(client, operation) {
        if (operation === '$executeRaw') return (...args: Parameters<typeof client.$executeRaw>) => {
          const query = args[0] as { values?: unknown[] }
          if (query.values?.some((value) => typeof value === 'string' && value.endsWith(':tool_policy'))) policies += 1
          return client.$executeRaw(...args)
        }
        if (operation === '$queryRaw') return (...args: Parameters<typeof client.$queryRaw>) => {
          const query = args[0] as TemplateStringsArray | { sql?: string }
          const text = Array.isArray(query) ? query.join('?') : (query as { sql?: string }).sql ?? ''
          if (text.includes('FROM attachments') && text.includes('FOR UPDATE')) claims += 1
          return client.$queryRaw(...args)
        }
        return Reflect.get(client, operation)
      } })))
  } })
  const provider = createNativeKnowledgeProvider(observing)
  for (const privateToAgentId of [foreign.id, randomUUID()]) {
    await assert.rejects(provider.createPage({ organizationId: org.id, projectId: project.id, spaceId: space.id,
      authorId: 'local-test-writer', authorType: 'user', createdBy: 'local-test-writer', title: 'Refused',
      kind: 'file', attachmentId: attachment.id, privateToAgentId }), /source owner is unavailable/)
  }
  assert.equal(policies, 0)
  assert.equal(claims, 0)
  assert.equal(await prisma.knowledgePage.count({ where: { organizationId: org.id } }), 0)
  assert.equal(await prisma.knowledgePageVersion.count({ where: { attachmentId: attachment.id } }), 0)
  assert.equal((await prisma.attachment.findUniqueOrThrow({ where: { id: attachment.id } })).knowledgePageId, null)
  markSuccessful()
})
