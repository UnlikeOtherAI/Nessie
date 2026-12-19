import assert from 'node:assert/strict'

import { dbTest, goLive, seedSyncWorld, syncPrisma } from './folder-sync-fixture.js'
import { begin, complete, digestOf, newPage, sendAll, withinUploadDeadline } from './folder-sync-upload-fixture.js'

dbTest('a single database connection can complete a Markdown file upload', { timeout: 30_000 }, async () => {
  const prisma = syncPrisma(1)
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const bytes = Buffer.from('# One connection')
    const session = await begin(
      prisma, world, newPage(world, 'notes.md'), bytes, undefined, 'notes.md', 'text/markdown',
    )
    await sendAll(prisma, world, session.uploadId, bytes)
    const result = await withinUploadDeadline(complete(prisma, world, session.uploadId))
    const version = await prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: result.page.head!.versionId } })
    assert.equal(result.outcome, 'created')
    assert.equal(result.page.head?.contentHash, digestOf(bytes))
    assert.match(version.body ?? '', /One connection/)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('more completions than pool connections can store concurrently', { timeout: 30_000 }, async t => {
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
    const completions = sessions.map(session => complete(prisma, raced, session.uploadId))
    const results = await withinUploadDeadline(Promise.allSettled(completions))
    for (const result of results) {
      assert.equal(result.status, 'fulfilled', result.status === 'rejected' ? String(result.reason) : undefined)
      assert.equal(result.value.outcome, 'created')
    }
    assert.equal(readers, sessions.length)
  } finally {
    allSnapshots.resolve()
    await world.teardown()
    await prisma.$disconnect()
  }
})
