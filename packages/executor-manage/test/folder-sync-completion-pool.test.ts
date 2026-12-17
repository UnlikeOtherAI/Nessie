import assert from 'node:assert/strict'
import { Readable } from 'node:stream'

import { getStorage } from '@nessie/runtime'

import { dbTest, goLive, seedSyncWorld, syncPrisma } from './folder-sync-fixture.js'
import { begin, complete, digestOf, newPage, part, refused, sendAll } from './folder-sync-upload-fixture.js'

dbTest('a single database connection can complete a Markdown file upload', { timeout: 5000 }, async () => {
  const prisma = syncPrisma(1)
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const bytes = Buffer.from('# One connection')
    const session = await begin(
      prisma, world, newPage(world, 'notes.md'), bytes, undefined, 'notes.md', 'text/markdown',
    )
    await sendAll(prisma, world, session.uploadId, bytes)
    const result = await complete(prisma, world, session.uploadId)
    const version = await prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: result.page.head!.versionId } })
    assert.equal(result.outcome, 'created')
    assert.equal(result.page.head?.contentHash, digestOf(bytes))
    assert.match(version.body ?? '', /One connection/)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('more completions than pool connections can store concurrently', { timeout: 5000 }, async t => {
  const prisma = syncPrisma(2)
  const world = await seedSyncWorld(prisma)
  const allSnapshots = Promise.withResolvers<void>()
  t.signal.addEventListener('abort', () => allSnapshots.resolve(), { once: true })
  try {
    await goLive(prisma, world)
    const sessions = []
    for (const text of ['first', 'second', 'third']) {
      const bytes = Buffer.from(text)
      const session = await begin(prisma, world, newPage(world, text), bytes)
      await sendAll(prisma, world, session.uploadId, bytes)
      sessions.push(session)
    }
    let readers = 0
    const raced = { ...world, deps: { ...world.deps, fileService: {
      ...world.fileService,
      completeMultipartStore: async (input: Parameters<typeof world.fileService.completeMultipartStore>[0]) => {
        if (++readers === sessions.length) allSnapshots.resolve()
        await allSnapshots.promise
        return world.fileService.completeMultipartStore(input)
      },
    } } }
    const results = await Promise.allSettled(sessions.map(session => complete(prisma, raced, session.uploadId)))
    for (const result of results) {
      assert.equal(result.status, 'fulfilled', result.status === 'rejected' ? String(result.reason) : undefined)
      assert.equal(result.value.outcome, 'created')
    }
    assert.equal(readers, sessions.length)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a changed part selection releases the staged attachment and quota charge', { timeout: 5000 }, async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const bytes = Buffer.from('staged file')
    const session = await begin(prisma, world, newPage(world), bytes)
    await sendAll(prisma, world, session.uploadId, bytes)
    let storageKey = ''
    const raced = { ...world, deps: { ...world.deps, fileService: {
      ...world.fileService,
      completeMultipartStore: async (input: Parameters<typeof world.fileService.completeMultipartStore>[0]) => {
        const staged = await world.fileService.completeMultipartStore(input)
        storageKey = staged.attachment.storageKey
        await part(prisma, world, session.uploadId, 1, Buffer.alloc(bytes.length, 42))
        return staged
      },
    } } }
    await assert.rejects(complete(prisma, raced, session.uploadId), refused('EXECUTOR_FOLDER_SYNC_UPLOAD_INVALID'))
    assert.ok(storageKey)
    const storage = getStorage({ provider: 'filesystem', localPath: world.storageDir })
    assert.equal(await storage.get(storageKey), null)
    assert.equal(await prisma.attachment.count({ where: { organizationId: world.organizationId } }), 0)
    const receipts = await prisma.knowledgePageCreationReceipt.count({
      where: { organizationId: world.organizationId },
    })
    assert.equal(receipts, 0)
    const usage = await prisma.storageUsageEvent.aggregate({
      where: { organizationId: world.organizationId }, _sum: { deltaBytes: true },
    })
    assert.equal(usage._sum.deltaBytes, 0n)
    await sendAll(prisma, world, session.uploadId, bytes)
    const answer = await complete(prisma, world, session.uploadId)
    const version = await prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: answer.page.head!.versionId } })
    const opened = await world.fileService.openStream(version.attachmentId!, world.organizationId)
    assert.ok(opened?.stream instanceof Readable)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})
