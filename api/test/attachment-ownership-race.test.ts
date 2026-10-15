import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { linkMessageAttachments } from '../src/services/message-attachment-link.js'
import { cleanupWaitingCard, prismaForRaces, seedWaitingCard,
  type WaitingCardSeed } from './agent-card-waiting-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const barrier = () => {
  let release!: () => void
  return { promise: new Promise<void>((resolve) => { release = resolve }), release: () => release() }
}
const observedAttachmentLock = (prisma: PrismaClient, entered: () => void, hold?: Promise<void>): PrismaClient =>
  new Proxy(prisma, { get(target, key) {
    if (key !== '$transaction') return Reflect.get(target, key)
    return (action: (tx: unknown) => Promise<unknown>) => target.$transaction(async (tx) => action(new Proxy(tx, {
      get(client, property) {
        if (property !== '$queryRaw') return Reflect.get(client, property)
        return async (query: { sql?: string }, ...values: unknown[]) => {
          if (!query.sql?.includes('FROM attachments')) return client.$queryRaw(query as never, ...values)
          if (!hold) entered()
          const rows = await client.$queryRaw(query as never, ...values)
          if (hold) { entered(); await hold }
          return rows
        }
      },
    })), { timeout: 30_000 })
  } })

dbTest('both race orderings give chat or a document exclusive ownership, and historical restores remain usable', async (t) => {
  const prisma = prismaForRaces(), second = prismaForRaces()
  let seeded: WaitingCardSeed | undefined, organizationId: string | undefined, successful = false
  t.after(async () => {
    try {
      if (successful && seeded) await cleanupWaitingCard(prisma, seeded)
      else t.diagnostic(`Retained attachment race fixture: ${JSON.stringify({ organizationId })}`)
    } finally { await Promise.all([prisma.$disconnect(), second.$disconnect()]) }
  })
  const recording = new Proxy(prisma, { get(target, key) {
    if (key !== 'organization') return Reflect.get(target, key)
    return new Proxy(target.organization, { get(delegate, operation) {
      if (operation !== 'create') return Reflect.get(delegate, operation)
      return async (args: Parameters<typeof delegate.create>[0]) => {
        const organization = await delegate.create(args)
        organizationId = organization.id
        return organization
      }
    } })
  } })
  const seed = await seedWaitingCard(recording)
  seeded = seed
  const space = await prisma.knowledgeSpace.create({ data: { createdBy: seed.user.id, name: 'Race documents',
    organizationId: seed.organization.id, projectId: seed.team.projectId, teamId: seed.team.id, visibility: 'project' } })
  for (const winner of ['knowledge', 'chat'] as const) {
    const attachment = await prisma.attachment.create({ data: { organizationId: seed.organization.id,
      uploaderId: seed.user.id, filename: 'fixture.txt', kind: 'file', mime: 'text/plain', sizeBytes: 1n,
      storageKey: `audit-race/${randomUUID()}` } })
    const locked = barrier(), release = barrier(), competing = barrier()
    const holding = observedAttachmentLock(prisma, locked.release, release.promise)
    const racing = observedAttachmentLock(second, competing.release)
    const create = (client: PrismaClient) => createNativeKnowledgeProvider(client).createPage({
      organizationId: seed.organization.id, projectId: seed.team.projectId, spaceId: space.id,
      kind: 'file', title: 'Fixture', attachmentId: attachment.id, authorId: seed.user.id,
      authorType: 'user', createdBy: seed.user.id,
    })
    const link = (client: PrismaClient) => client.$transaction((tx) => linkMessageAttachments(tx, {
      organizationId: seed.organization.id, uploaderId: seed.user.id,
      messageId: randomUUID(), attachmentIds: [attachment.id],
    }))
    const first = winner === 'knowledge' ? create(holding) : link(holding)
    await locked.promise
    const other = winner === 'knowledge' ? link(racing) : create(racing)
    const observedOther = other.then((value) => ({ value, error: null }), (error: unknown) => ({ value: null, error }))
    await competing.promise
    release.release()
    const firstResult = await first
    const outcome = await observedOther
    if (winner === 'knowledge') {
      assert.equal(outcome.value, 0)
      const page = firstResult as Awaited<ReturnType<typeof create>>
      assert.ok(page?.latestVersion)
      const restored = await createNativeKnowledgeProvider(prisma).restoreVersion({
        organizationId: seed.organization.id, pageId: page.id, versionId: page.latestVersion.id,
        authorType: 'user', authorId: seed.user.id,
      })
      assert.ok(restored)
      assert.equal((await prisma.attachment.findUniqueOrThrow({ where: { id: attachment.id } })).messageId, null)
    } else {
      assert.equal(firstResult, 1)
      assert.match(String(outcome.error), /unavailable for this document version/)
      assert.equal(await prisma.knowledgePageVersion.count({ where: { attachmentId: attachment.id } }), 0)
    }
  }
  successful = true
})
