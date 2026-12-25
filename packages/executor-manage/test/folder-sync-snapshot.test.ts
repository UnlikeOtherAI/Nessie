import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'

import { KNOWLEDGE_CHANGE_CHANNEL } from '@nessie/knowledge'
import { createPgListener } from '@nessie/runtime'
import { FolderSyncChangesResponseSchema, FolderSyncSnapshotResponseSchema } from '@nessie/schemas'
import { linkedWireframe } from '../../knowledge/test/linked-wireframe-fixture.mjs'

import { pullFolderSyncChanges } from '../src/folder-sync-changes.js'
import { FolderSyncError } from '../src/folder-sync-errors.js'
import { snapshotFolderSync } from '../src/folder-sync-snapshot.js'
import { dbTest, goLive, seedSyncWorld, syncPrisma, type SyncWorld } from './folder-sync-fixture.js'

/**
 * What the mirror holds (docs/standards/folder-sync.md → "What is mirrored",
 * "The change journal"): every space the owner can read inside the computer's
 * team, sensitive and restricted included, without agent homes, never another
 * team's; cursors read before the listing; changes
 * with the current truth of every page they name; and the long-poll.
 */

const snapshot = (prisma: Parameters<typeof snapshotFolderSync>[0], world: SyncWorld, cursor: string | null = null) =>
  snapshotFolderSync(prisma, world.deps, world.signed('snapshot', { cursor }) as never)
    .then((answer) => FolderSyncSnapshotResponseSchema.parse(answer))

const changes = (
  prisma: Parameters<typeof pullFolderSyncChanges>[0], world: SyncWorld, cursors: Record<string, string>,
  wait = false, deps: Parameters<typeof pullFolderSyncChanges>[1] = world.deps,
) => pullFolderSyncChanges(prisma, deps, world.signed('changes', { cursors, wait }) as never)
  .then((answer) => FolderSyncChangesResponseSchema.parse(answer))

dbTest('the snapshot is the owner\'s Documents in the computer\'s team, and nothing else', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const folder = await world.page(world.spaces.project.id, { kind: 'folder', title: 'Specs' })
    const doc = await world.page(world.spaces.project.id, {
      title: 'Login', body: '<h1>Login</h1><p>Use <strong>SSO</strong>.</p>', parentPageId: folder.id,
    })
    const handbook = await world.page(world.spaces.organization.id, { title: 'Holidays', body: '<p>25 days</p>' })
    const mine = await world.page(world.spaces.personal.id, { title: 'Notes', body: '<p>Mine</p>' })
    const payroll = await world.page(world.spaces.sensitive.id, { title: 'Salaries', body: '<p>Numbers</p>' })
    const minutes = await world.page(world.spaces.restricted.id, { title: 'Board minutes', body: '<p>x</p>' })
    const hidden = [
      await world.page(world.spaces.project.id, { kind: 'package', title: 'Wireframe',
        body: JSON.stringify(linkedWireframe({ title: 'Website', home: 'Home', about: 'About', footer: 'Footer' })) }),
      await world.page(world.spaces.otherTeam.id, { title: 'Other team plan', body: '<p>x</p>' }),
      await world.page(world.spaces.agentHome.id, { title: 'Agent notes', body: '<p>x</p>' }),
      await world.page(world.spaces.project.id, { title: 'Agent private', body: '<p>x</p>', privateToAgentId: world.agent.id }),
    ]
    const archived = await world.page(world.spaces.project.id, { title: 'Gone', body: '<p>x</p>' })
    await world.provider.archivePage(world.organizationId, archived.id)
    const empty = await prisma.knowledgePage.create({ data: {
      organizationId: world.organizationId, projectId: world.project.id, spaceId: world.spaces.project.id,
      title: 'Draft with nothing', createdBy: world.ownerId, kind: 'document',
    } })

    const answer = await snapshot(prisma, world)
    const spaceIds = answer.spaces.map((space) => space.id).sort()
    assert.deepEqual(spaceIds, [
      world.spaces.project.id, world.spaces.organization.id, world.spaces.personal.id, world.spaces.sensitive.id,
      world.spaces.restricted.id,
    ].sort())
    assert.equal(answer.spaces.find((space) => space.id === world.spaces.restricted.id)?.sensitivity, 'sensitive')
    assert.equal(answer.spaces.find((space) => space.id === world.spaces.personal.id)?.personal, true)
    assert.deepEqual(answer.excludedSpaces, [{ spaceId: world.spaces.agentHome.id, reason: 'agent_private_space' }])
    const named = JSON.stringify(answer)
    assert.ok(!named.includes(world.spaces.otherTeam.id), 'another team\'s space is never named')
    assert.ok(!named.includes('Other team'), 'nor its pages')
    const pageIds = answer.pages.map((page) => page.id).sort()
    assert.deepEqual(pageIds, [folder.id, doc.id, handbook.id, mine.id, payroll.id, minutes.id, empty.id].sort())
    for (const page of hidden) assert.ok(!pageIds.includes(page.id))

    const login = answer.pages.find((page) => page.id === doc.id)!
    assert.equal(login.parentPageId, folder.id)
    assert.equal(login.fidelity, 'exact')
    assert.equal(login.readOnly, false)
    assert.match(login.head!.contentHash, /^sha256:[0-9a-f]{64}$/)
    assert.equal(login.head!.extension, 'md')
    assert.equal(answer.pages.find((page) => page.id === empty.id)?.notSyncedReason, 'no_content_yet')
    assert.equal(answer.pages.find((page) => page.id === folder.id)?.head, null)
    // The organisation space was written by somebody else, but anyone in the
    // organisation may write it, as in the Finder.
    assert.equal(answer.spaces.find((space) => space.id === world.spaces.organization.id)?.writable, true)
    assert.equal(answer.nextCursor, null)
    for (const id of spaceIds) assert.ok(answer.cursors[id] !== undefined)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a stored file is hashed once, kept on its attachment, and never read again to describe it', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const bytes = Buffer.from(`report ${randomUUID()}`)
    const { attachment } = await world.fileService.store({
      attribution: { organizationId: world.organizationId, actorId: world.ownerId, userId: world.ownerId },
      organizationId: world.organizationId, uploaderId: world.ownerId, filename: 'report.pdf',
      mime: 'application/pdf', body: Readable.from([bytes]),
    })
    assert.equal(attachment.storedSha256, null, 'a file stored outside sync has no digest yet')
    const file = await world.page(world.spaces.project.id, { kind: 'file', title: 'report.pdf', attachmentId: attachment.id })
    const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`

    const first = await snapshot(prisma, world)
    assert.equal(first.pages.find((page) => page.id === file.id)?.head?.contentHash, digest)
    const kept = await prisma.attachment.findUniqueOrThrow({ where: { id: attachment.id } })
    assert.equal(kept.storedSha256, digest, 'the first snapshot keeps the digest of the stored bytes')

    // A restarted replica has no memory of it: the bytes are not read again.
    let reads = 0
    const deps = { ...world.deps, fileService: { openStream: async () => { reads += 1; return null } } }
    const again = await snapshotFolderSync(prisma, deps, world.signed('snapshot', { cursor: null }) as never)
      .then((answer) => FolderSyncSnapshotResponseSchema.parse(answer))
    assert.equal(again.pages.find((page) => page.id === file.id)?.head?.contentHash, digest)
    assert.equal(reads, 0)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('the retired sensitive choice and its lock keep nothing off the disk', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    // An older daemon still asks to leave sensitive documents out, and an
    // organisation still holds the lock that used to enforce it.
    const handshake = await goLive(prisma, world, false)
    assert.equal(handshake.response.includeSensitive, true)
    await prisma.scopedSetting.create({ data: {
      organizationId: world.organizationId, scope: 'organization', key: 'folderSync.includeSensitive',
      value: false, locked: true, updatedByUserId: world.colleagueId,
    } })
    const answer = await snapshot(prisma, world)
    for (const space of [world.spaces.sensitive, world.spaces.restricted]) {
      assert.ok(answer.spaces.some((entry) => entry.id === space.id))
    }
    assert.ok(!answer.excludedSpaces.some((space) => space.reason !== 'agent_private_space'))
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a paged snapshot answers the cursors read before its first page on every page', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    await world.page(world.spaces.project.id, { title: 'Before', body: '<p>x</p>' })
    await prisma.knowledgePage.createMany({ data: Array.from({ length: 520 }, (_, index) => ({
      organizationId: world.organizationId, projectId: world.project.id, spaceId: world.spaces.project.id,
      title: `Folder ${index}`, createdBy: world.ownerId, kind: 'folder' as const, status: 'published' as const,
    })) })
    const first = await snapshot(prisma, world)
    assert.equal(first.pages.length, 500)
    assert.ok(first.nextCursor)
    // A change between pages: the second page still answers the first page's
    // cursors, so pulling from them replays it.
    const during = await world.page(world.spaces.project.id, { title: 'During', body: '<p>y</p>' })
    const second = await snapshot(prisma, world, first.nextCursor)
    assert.deepEqual(second.cursors, first.cursors)
    const all = new Set([...first.pages, ...second.pages].map((page) => page.id))
    assert.equal(all.size, first.pages.length + second.pages.length, 'no page twice')
    const replay = await changes(prisma, world, first.cursors)
    assert.ok(replay.changes.some((row) => row.pageId === during.id && row.kind === 'page_created'))
    assert.ok(replay.pages.some((page) => page.id === during.id))

    // A space added between pages expires the paging cursor.
    await prisma.knowledgeSpace.create({ data: {
      organizationId: world.organizationId, projectId: world.project.id, name: 'New', createdBy: world.ownerId,
    } })
    await assert.rejects(snapshot(prisma, world, first.nextCursor), (error: unknown) =>
      error instanceof FolderSyncError && error.code === 'EXECUTOR_FOLDER_SYNC_CURSOR_EXPIRED')
    await assert.rejects(snapshot(prisma, world, 'not-a-cursor'), (error: unknown) =>
      error instanceof FolderSyncError && error.code === 'EXECUTOR_FOLDER_SYNC_CURSOR_EXPIRED')
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('changes describe every page they name, report archives and lost access as gone', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const doc = await world.page(world.spaces.project.id, { title: 'Plan', body: '<p>One</p>' })
    const start = (await snapshot(prisma, world)).cursors
    await world.provider.updatePage(doc.id, {
      organizationId: world.organizationId, body: '<p>Two</p>', authorType: 'user', authorId: world.colleagueId,
    })
    const edited = await changes(prisma, world, start)
    assert.deepEqual(edited.changes.map((row) => row.kind), ['version_created'])
    assert.equal(edited.pages[0]?.id, doc.id)
    assert.equal(edited.spacesChanged, false)
    assert.equal(edited.hasMore, false)
    const quiet = await changes(prisma, world, edited.cursors)
    assert.equal(quiet.changes.length, 0)

    await world.provider.archivePage(world.organizationId, doc.id)
    const archived = await changes(prisma, world, edited.cursors)
    assert.deepEqual(archived.gonePageIds, [doc.id])
    assert.equal(archived.pages.length, 0)

    // The space becomes an agent's own: it leaves the mirror.
    await prisma.knowledgeSpace.update({
      where: { id: world.spaces.project.id }, data: { privateToAgentId: world.agent.id },
    })
    const lost = await changes(prisma, world, archived.cursors)
    assert.equal(lost.spacesChanged, true)
    assert.equal(lost.cursors[world.spaces.project.id], undefined)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a change row about a page the owner cannot read names it by id only', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world, false)
    const folder = await world.page(world.spaces.project.id, { kind: 'folder', title: 'Board' })
    const start = (await snapshot(prisma, world)).cursors
    const hidden = [
      await world.page(world.spaces.project.id, {
        title: 'Agent scratch', body: '<p>x</p>', parentPageId: folder.id, privateToAgentId: world.agent.id,
      }),
    ]
    // The owner's own sensitive and restricted documents are theirs, and mirrored.
    const shown = [
      await world.page(world.spaces.project.id, {
        title: 'Layoff list', body: '<p>x</p>', parentPageId: folder.id, sensitivityTier: 'restricted',
      }),
      await world.page(world.spaces.project.id, {
        title: 'Bonus pool', body: '<p>x</p>', parentPageId: folder.id, sensitivityTier: 'sensitive',
      }),
    ]
    const answer = await changes(prisma, world, start)
    for (const page of shown) assert.ok(answer.pages.some((entry) => entry.id === page.id), page.title)
    for (const page of hidden) {
      assert.ok(answer.gonePageIds.includes(page.id))
      const rows = answer.changes.filter((row) => row.pageId === page.id)
      assert.ok(rows.length > 0)
      for (const row of rows) {
        assert.equal(row.title, null)
        assert.equal(row.parentPageId, null)
      }
    }
    const wire = JSON.stringify(answer)
    assert.ok(!wire.includes('Agent scratch'))
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a waiting pull wakes on the journal notification, not on its fallback poll', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  const listener = createPgListener(process.env.DATABASE_URL as string)
  try {
    await goLive(prisma, world)
    const start = (await snapshot(prisma, world)).cursors
    // Connect the LISTEN first, so the wake below is the notification's and
    // not the first connection's re-read.
    await new Promise<void>((resolve) => {
      listener.subscribe(KNOWLEDGE_CHANGE_CHANNEL, () => undefined, { onReconnect: resolve })
    })
    const began = Date.now()
    const waiting = changes(prisma, world, start, true, { ...world.deps, listener, fallbackPollMs: 60_000 })
    setTimeout(() => {
      void world.page(world.spaces.project.id, { title: `Woken ${randomUUID()}`, body: '<p>x</p>' })
    }, 800)
    const woken = await waiting
    assert.ok(Date.now() - began < 15_000, 'woken well inside the 25 s long-poll')
    assert.ok(woken.changes.some((row) => row.kind === 'page_created'))
  } finally {
    await listener.close()
    await world.teardown()
    await prisma.$disconnect()
  }
})
