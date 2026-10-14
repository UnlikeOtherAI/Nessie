import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('native creation waits for inherited source policy before claiming a shared attachment', async (t) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `native-create-order-${randomUUID()}` } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  })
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
  assert.equal(await prisma.knowledgePageVersion.count({ where: { attachmentId: attachment.id } }), 3)
})
