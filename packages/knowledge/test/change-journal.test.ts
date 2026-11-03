import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { PrismaClient } from '@prisma/client'
import { JournalRowSchema } from '@nessie/schemas'

import {
  knowledgeChangeToJournalRow,
  parseKnowledgeChangeNotification,
  pruneKnowledgeChangesInTransaction,
  readKnowledgeChangeCursors,
  readKnowledgeChangeFloor,
  readKnowledgeChanges,
  recordKnowledgeChange,
  type KnowledgeChangeRecord,
} from '../src/change-journal.js'
import { archivePageInTransaction, KnowledgeArchiveSubtreeChangedError } from '../src/native-page-archive.js'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import { removePageShare, setPageShareAccess, upsertPageShare } from '../src/page-shares.js'
import { ensureProjectDocumentsSpace } from '../src/provisioning.js'
import { collectTransferSubtree, loadTransferSpaceScope } from '../src/transfer/collect.js'
import { planTransferCopy, rollbackTransferCopy } from '../src/transfer/copy.js'
import { applyTransferMove } from '../src/transfer/move.js'
import { KnowledgePageRevisionConflictError } from '../src/types.js'

/**
 * The Documents change journal (docs/standards/folder-sync.md → "The change
 * journal"): every canonical writer journals exactly one row inside its own
 * transaction, a rolled-back write journals nothing, per-space `seq` order is
 * commit order, archives and restores are one operation each, and pruning
 * moves the floor that expires old cursors. Postgres-backed; each test seeds
 * its own organisation and reads only its rows.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (t: TestContext, label: string) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const emails = [`kb-journal-${label}-${suffix}@test.local`, `kb-journal-${label}-guest-${suffix}@test.local`]
  let organizationId: string | null = null
  t.after(async () => {
    if (organizationId) {
      await prisma.knowledgeChangeJournal.deleteMany({ where: { organizationId } })
      await prisma.organization.deleteMany({ where: { id: organizationId } })
    }
    await prisma.user.deleteMany({ where: { email: { in: emails } } })
    await prisma.$disconnect()
  })
  const organization = await prisma.organization.create({ data: { name: `kb-journal-${label}-${suffix}` } })
  organizationId = organization.id
  const [user, guest] = await Promise.all(emails.map((email) => prisma.user.create({
    data: { displayName: 'Journal writer', email },
  })))
  await prisma.organizationMember.createMany({ data: [user!, guest!].map((member) => ({
    organizationId: organization.id, userId: member.id,
  })) })
  const project = await prisma.project.create({
    data: { name: `kb-journal-${label}-project-${suffix}`, organizationId: organization.id },
  })
  const makeSpace = (name: string) => prisma.knowledgeSpace.create({ data: {
    createdBy: user!.id, name: `${name}-${suffix}`, organizationId: organization.id,
    projectId: project.id, visibility: 'project',
  } })
  const space = await makeSpace('kb-journal-space')
  const target = await makeSpace('kb-journal-target')
  const provider = createNativeKnowledgeProvider(prisma)
  const scope = {
    authorId: user!.id, authorType: 'user' as const, createdBy: user!.id,
    organizationId: organization.id, projectId: project.id, spaceId: space.id,
  }
  const rows = (where: { spaceId?: string } = {}) => prisma.knowledgeChangeJournal.findMany({
    where: { organizationId: organization.id, ...where }, orderBy: { seq: 'asc' },
  }) as Promise<KnowledgeChangeRecord[]>
  /** Run one write and return the rows it journalled. */
  const journalled = async (run: () => Promise<unknown>): Promise<KnowledgeChangeRecord[]> => {
    const before = (await rows()).at(-1)?.seq ?? 0n
    await run()
    return (await rows()).filter((row) => row.seq > before)
  }
  /** Run one write and return the single row it must have journalled. */
  const one = async (run: () => Promise<unknown>, kind: string, label: string) => {
    const written = await journalled(run)
    assert.equal(written.length, 1, `${label} journals exactly one row`)
    assert.equal(written[0]!.kind, kind, `${label} journals ${kind}`)
    // Every row is a valid wire row once the actor is withheld.
    JournalRowSchema.parse(knowledgeChangeToJournalRow(written[0]!))
    return written[0]!
  }
  const attachment = (filename: string) => prisma.attachment.create({ data: {
    organizationId: organization.id, uploaderId: user!.id, kind: 'file', mime: 'application/pdf',
    filename, sizeBytes: 12n, storageKey: `test/${randomUUID()}`,
  } })
  return {
    prisma, organization, user: user!, guest: guest!, project, space, target, provider, scope,
    rows, journalled, one, attachment,
  }
}

dbTest('every canonical writer journals exactly one row, inside its own write', async (t) => {
  const s = await seed(t, 'writers')
  const { provider, scope, one, journalled } = s
  const executorId = randomUUID()

  const created = await one(() => provider.createSpace({
    createdBy: s.user.id, name: 'Created space', organizationId: s.organization.id, projectId: s.project.id,
  }), 'space_updated', 'createSpace')
  assert.equal(created.pageId, null)

  let folderId = ''
  const folderRow = await one(async () => {
    folderId = (await provider.createPage({ ...scope, kind: 'folder', title: 'Specs' })).id
  }, 'page_created', 'createPage (folder)')
  assert.deepEqual([folderRow.pageId, folderRow.versionId, folderRow.spaceId], [folderId, null, s.space.id])

  let pageId = ''
  const pageRow = await one(async () => {
    pageId = (await provider.createPage({
      ...scope, body: '<p>One</p>', title: 'Login spec', actorExecutorId: executorId,
    })).id
  }, 'page_created', 'createPage (document)')
  assert.ok(pageRow.versionId, 'a created document names its first version')
  assert.equal(pageRow.actorExecutorId, executorId, 'a sync write carries its echo key')
  assert.deepEqual([pageRow.actorType, pageRow.actorId], ['user', s.user.id])

  const revisionOf = async (id: string) =>
    (await s.prisma.knowledgePage.findUniqueOrThrow({ where: { id }, select: { revision: true } })).revision

  const edit = await one(() => provider.updatePage(pageId, { ...scope, body: '<p>Two</p>' }),
    'version_created', 'updatePage (body)')
  assert.equal(edit.revision, await revisionOf(pageId), 'the row carries the revision the save made')
  await one(() => provider.updatePage(pageId, { ...scope, metadata: { pinned: true } }),
    'page_renamed', 'updatePage (row fields only)')
  const renamed = await one(() => provider.updatePage(folderId, { ...scope, title: 'Specifications' }),
    'page_renamed', 'updatePage (folder title)')
  assert.equal(renamed.title, 'Specifications')

  let revision = await revisionOf(pageId)
  const published = await one(() => provider.publishPage({ organizationId: s.organization.id, pageId }),
    'page_published', 'publishPage')
  assert.equal(published.revision, revision + 1, 'a publication moves the revision')
  assert.equal(await revisionOf(pageId), revision + 1)
  assert.equal((await journalled(() => provider.publishPage({ organizationId: s.organization.id, pageId }))).length,
    0, 're-publishing the published version changes nothing and journals nothing')

  const first = await s.prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId, versionNumber: 1 } })
  revision = await revisionOf(pageId)
  const restored = await one(() => provider.restoreVersion({ ...scope, pageId, versionId: first.id }),
    'version_created', 'restoreVersion')
  assert.equal(restored.revision, revision + 1, 'restoring a version moves the revision')

  const pdf = await s.attachment('contract.pdf')
  let fileId = ''
  await one(async () => {
    fileId = (await provider.createPage({ ...scope, attachmentId: pdf.id, kind: 'file', title: 'contract.pdf' })).id
  }, 'page_created', 'createPage (file)')
  revision = await revisionOf(fileId)
  const fileVersion = await one(async () => {
    await provider.addFileVersion({ ...scope, attachmentId: (await s.attachment('contract.pdf')).id, pageId: fileId })
  }, 'version_created', 'addFileVersion')
  assert.equal(fileVersion.revision, revision + 1, 'a file version moves the revision')

  const moved = await one(
    () => provider.movePage({ organizationId: s.organization.id, pageId, parentPageId: folderId }),
    'page_moved', 'movePage',
  )
  assert.equal(moved.parentPageId, folderId)

  await one(() => provider.updateSpace(s.organization.id, s.space.id, { name: 'Renamed space' }),
    'space_updated', 'updateSpace (name)')
  await one(() => provider.updateSpace(s.organization.id, s.space.id, { memberUserIds: [s.guest.id] }),
    'access_changed', 'updateSpace (members)')

  const share = { organizationId: s.organization.id, pageId, spaceId: s.space.id, granteeUserId: s.guest.id }
  await one(() => upsertPageShare(s.prisma, { ...share, grantedByUserId: s.user.id, access: 'view' }),
    'access_changed', 'upsertPageShare (new)')
  assert.equal((await journalled(() => upsertPageShare(s.prisma, {
    ...share, grantedByUserId: s.user.id, access: 'view',
  }))).length, 0, 'a re-share at the same level changes nothing')
  await one(() => setPageShareAccess(s.prisma, { ...share, access: 'edit' }), 'access_changed', 'setPageShareAccess')
  await one(() => removePageShare(s.prisma, share), 'access_changed', 'removePageShare')

  await one(() => ensureProjectDocumentsSpace(s.prisma, {
    organizationId: s.organization.id, projectId: s.project.id, actorId: s.user.id,
  }), 'space_updated', 'ensureProjectDocumentsSpace')

  const archived = await one(() => provider.archivePage(s.organization.id, folderId), 'page_archived', 'archivePage')
  assert.equal(archived.pageId, folderId, 'an archive names only the subtree root')
  await one(() => provider.archiveSpace(s.organization.id, s.target.id), 'space_archived', 'archiveSpace')
})

dbTest('a rolled-back write journals nothing', async (t) => {
  const s = await seed(t, 'rollback')
  const rolledBack = new Error('roll back')
  await assert.rejects(s.prisma.$transaction(async (tx) => {
    await s.provider.createPageInTransaction(tx, { ...s.scope, body: '<p>Gone</p>', title: 'Never committed' })
    assert.equal(await tx.knowledgeChangeJournal.count({ where: { organizationId: s.organization.id } }), 1,
      'the row is written inside the transaction')
    throw rolledBack
  }), (error) => error === rolledBack)
  assert.deepEqual(await s.rows(), [])
  assert.equal(await s.prisma.knowledgePage.count({ where: { spaceId: s.space.id } }), 0)
})

dbTest('within a space, seq order is commit order under two concurrent writers', async (t) => {
  const s = await seed(t, 'order')
  const change = (title: string) => ({
    organizationId: s.organization.id, spaceId: s.space.id, kind: 'space_updated' as const,
    title, actor: { type: 'system' as const, id: 'test' },
  })
  // Barrier: A has its row (and so its seq) and holds its transaction open
  // until B has committed or 1.5 s pass. Without the journal lock B commits
  // first with the larger seq, and a reader then sees B's row but not A's: a
  // cursor taken there skips A forever. With the lock B waits for A.
  let aInserted!: () => void
  const aHasRow = new Promise<void>((resolve) => { aInserted = resolve })
  let bCommitted!: () => void
  const bDone = new Promise<void>((resolve) => { bCommitted = resolve })
  let aSeq = 0n
  const a = s.prisma.$transaction(async (tx) => {
    aSeq = await recordKnowledgeChange(tx, change('A'))
    aInserted()
    await Promise.race([bDone, new Promise((resolve) => setTimeout(resolve, 1_500))])
  }, { timeout: 10_000 })
  await aHasRow
  let visibleWhenBCommitted: bigint[] = []
  const b = s.prisma.$transaction(async (tx) => recordKnowledgeChange(tx, change('B')), { timeout: 10_000 })
    .then(async (bSeq) => {
      visibleWhenBCommitted = (await s.rows({ spaceId: s.space.id })).map((row) => row.seq)
      bCommitted()
      return bSeq
    })
  const [, bSeq] = await Promise.all([a, b])
  assert.ok(aSeq < bSeq, 'A took its seq first')
  assert.ok(visibleWhenBCommitted.includes(aSeq),
    'when B is visible, every lower seq in the space is visible too')
  const page = await readKnowledgeChanges(s.prisma, {
    organizationId: s.organization.id, spaceId: s.space.id, afterSeq: 0n,
  })
  assert.deepEqual(page.rows.map((row) => row.title), ['A', 'B'])
})

dbTest('an archive is one operation, and a restore brings back only that operation', async (t) => {
  const s = await seed(t, 'archive')
  const { provider, scope, prisma } = s
  const folder = await provider.createPage({ ...scope, kind: 'folder', title: 'Contracts' })
  const kept = await provider.createPage({ ...scope, body: '<p>Lease</p>', parentPageId: folder.id, title: 'Lease' })
  const earlier = await provider.createPage({ ...scope, body: '<p>Old</p>', parentPageId: folder.id, title: 'Old' })
  await provider.publishPage({ organizationId: s.organization.id, pageId: kept.id })
  // A child archived on its own, before the folder.
  await provider.archivePage(s.organization.id, earlier.id)
  const pageOf = (id: string) => prisma.knowledgePage.findUniqueOrThrow({ where: { id } })
  const earlierOperation = (await pageOf(earlier.id)).archiveOperationId
  const before = { folder: await pageOf(folder.id), kept: await pageOf(kept.id) }

  const operationId = randomUUID()
  const archived = await s.one(() => provider.archivePage(s.organization.id, folder.id, {
    operationId, purgeFiles: false,
  }), 'page_archived', 'archivePage')
  assert.equal(archived.pageId, folder.id)
  for (const [id, prior] of [[folder.id, before.folder], [kept.id, before.kept]] as const) {
    const page = await pageOf(id)
    assert.equal(page.status, 'archived')
    assert.equal(page.archiveOperationId, operationId, 'every page of the subtree carries the operation')
    assert.ok(page.archivedAt)
    assert.equal(page.revision, prior.revision + 1, 'every archived page moves its revision')
  }
  assert.equal((await pageOf(earlier.id)).archiveOperationId, earlierOperation,
    'a page already archived keeps the operation that archived it')

  await assert.rejects(provider.archivePage(s.organization.id, kept.id, { expectedRevision: 0 }),
    KnowledgePageRevisionConflictError)

  assert.equal((await s.journalled(() => provider.restoreArchivedPage(s.organization.id, folder.id, {
    operationId: randomUUID(),
  }))).length, 0, 'restoring another operation changes nothing')
  assert.equal((await pageOf(folder.id)).status, 'archived')

  const staleRevision = (await pageOf(kept.id)).revision
  const restored = await s.one(() => provider.restoreArchivedPage(s.organization.id, kept.id, { operationId }),
    'page_restored', 'restoreArchivedPage')
  assert.equal(restored.pageId, folder.id, 'a restore names the subtree root')
  const folderAfter = await pageOf(folder.id)
  const keptAfter = await pageOf(kept.id)
  assert.equal(folderAfter.status, 'published', 'a folder comes back published')
  assert.equal(keptAfter.status, 'published', 'a page whose newest version is published comes back published')
  assert.deepEqual([keptAfter.archiveOperationId, keptAfter.archivedAt], [null, null])
  assert.equal(keptAfter.revision, staleRevision + 1, 'a restore moves the revision')
  assert.equal((await pageOf(earlier.id)).status, 'archived', 'the child archived on its own stays archived')

  // An edit planned before the delete cannot land after the restore.
  await assert.rejects(provider.updatePage(kept.id, {
    ...scope, body: '<p>Stale</p>', expectedRevision: before.kept.revision,
  }), KnowledgePageRevisionConflictError)
})

dbTest('an archive\'s planned descendant count is of live pages: a child archived earlier is not one', async (t) => {
  const s = await seed(t, 'archive-count')
  const { provider, scope, prisma } = s
  const folder = await provider.createPage({ ...scope, kind: 'folder', title: 'Specs' })
  await provider.createPage({ ...scope, body: '<p>Live</p>', parentPageId: folder.id, title: 'Live' })
  const earlier = await provider.createPage({ ...scope, body: '<p>Old</p>', parentPageId: folder.id, title: 'Old' })
  await provider.archivePage(s.organization.id, earlier.id)
  const earlierOperation = (await prisma.knowledgePage.findUniqueOrThrow({
    where: { id: earlier.id },
  })).archiveOperationId
  const archive = (expectedDescendantCount: number) => prisma.$transaction((tx) =>
    archivePageInTransaction(tx, s.organization.id, folder.id, { expectedDescendantCount }))
  await assert.rejects(archive(2), KnowledgeArchiveSubtreeChangedError, 'the earlier archive is not counted')
  const archived = await archive(1)
  assert.ok(archived)
  assert.equal((await prisma.knowledgePage.findUniqueOrThrow({ where: { id: folder.id } })).status, 'archived')
  assert.equal((await prisma.knowledgePage.findUniqueOrThrow({ where: { id: earlier.id } })).archiveOperationId,
    earlierOperation, 'the earlier archive keeps its own operation')
})

dbTest('transfers: a cross-space move is one row in the destination; a copy journals each page', async (t) => {
  const s = await seed(t, 'transfer')
  const { provider, scope, prisma } = s
  const folder = await provider.createPage({ ...scope, kind: 'folder', title: 'Moving' })
  await provider.createPage({ ...scope, body: '<p>Inside</p>', parentPageId: folder.id, title: 'Inside' })
  const loose = await provider.createPage({ ...scope, body: '<p>Copy me</p>', title: 'Loose' })

  const moved = await s.journalled(() => prisma.$transaction(async (tx) => {
    const nodes = await collectTransferSubtree(tx, { organizationId: s.organization.id, pageIds: [folder.id] })
    const targetSpace = await loadTransferSpaceScope(tx, s.organization.id, s.target.id)
    assert.ok(targetSpace)
    await applyTransferMove(tx, {
      organizationId: s.organization.id, targetSpace, pageIds: nodes.map((node) => node.id),
      rootIds: [folder.id], parentPageId: null, startPosition: 0,
    })
  }))
  assert.deepEqual(moved.map((row) => [row.kind, row.pageId, row.spaceId]), [['page_moved', folder.id, s.target.id]],
    'one row, naming the root, in the destination space')

  let copiedIds: string[] = []
  const copied = await s.journalled(() => prisma.$transaction(async (tx) => {
    const nodes = await collectTransferSubtree(tx, { organizationId: s.organization.id, pageIds: [loose.id] })
    const targetSpace = await loadTransferSpaceScope(tx, s.organization.id, s.target.id)
    assert.ok(targetSpace)
    const plan = await planTransferCopy(tx, {
      organizationId: s.organization.id, targetSpace, nodes, parentPageId: null, startPosition: 1,
      actor: { actorId: s.user.id, actorType: 'user' }, sourceSpaceName: s.space.name,
    })
    copiedIds = plan.idMap.map((entry) => entry.pageId)
  }))
  assert.deepEqual(copied.map((row) => [row.kind, row.pageId, row.spaceId]),
    copiedIds.map((id) => ['page_created', id, s.target.id]))
  assert.ok(copied.every((row) => row.versionId), 'a copied document names its version')

  const rolled = await s.journalled(() => rollbackTransferCopy(prisma, {
    organizationId: s.organization.id, pageIds: copiedIds,
  }))
  assert.deepEqual(rolled.map((row) => [row.kind, row.pageId]), copiedIds.map((id) => ['page_archived', id]),
    'a compensated copy journals each page as gone')
})

dbTest('prune removes a seq prefix, raises the floor and expires the cursors below it', async (t) => {
  const s = await seed(t, 'prune')
  const change = (title: string) => ({
    organizationId: s.organization.id, spaceId: s.space.id, kind: 'space_updated' as const,
    title, actor: { type: 'system' as const, id: 'test' },
  })
  const seqs: bigint[] = []
  for (const title of ['old-1', 'old-2', 'recent']) {
    seqs.push(await s.prisma.$transaction((tx) => recordKnowledgeChange(tx, change(title))))
  }
  const [old1, old2] = seqs as [bigint, bigint, bigint]
  const rollback = new Error('keep the shared journal as it was')
  // Pruning is global, so it runs inside a transaction this test rolls back:
  // no other test's rows or cursors are touched.
  await assert.rejects(s.prisma.$transaction(async (tx) => {
    await tx.knowledgeChangeJournal.updateMany({
      where: { seq: { in: [old1, old2] } }, data: { createdAt: new Date('2000-01-01T00:00:00Z') },
    })
    const pruned = await pruneKnowledgeChangesInTransaction(tx, new Date('2000-06-01T00:00:00Z'))
    assert.ok(pruned.floorSeq >= old2, 'the floor reaches the newest pruned row')
    assert.equal(await readKnowledgeChangeFloor(tx), pruned.floorSeq)
    const remaining = await tx.knowledgeChangeJournal.findMany({
      where: { organizationId: s.organization.id }, orderBy: { seq: 'asc' },
    })
    assert.deepEqual(remaining.map((row) => row.title), ['recent'], 'rows inside the window are kept')
    const expired = await readKnowledgeChanges(tx, {
      organizationId: s.organization.id, spaceId: s.space.id, afterSeq: old1,
    })
    assert.deepEqual([expired.cursorExpired, expired.rows.length], [true, 0], 'a cursor below the floor expires')
    const current = await readKnowledgeChanges(tx, {
      organizationId: s.organization.id, spaceId: s.space.id, afterSeq: pruned.floorSeq,
    })
    assert.equal(current.cursorExpired, false)
    assert.deepEqual(current.rows.map((row) => row.title), ['recent'])
    const cursors = await readKnowledgeChangeCursors(tx, {
      organizationId: s.organization.id, spaceIds: [s.space.id, s.target.id],
    })
    assert.equal(cursors[s.space.id], seqs[2], 'a space with rows starts at its newest')
    assert.equal(cursors[s.target.id], pruned.floorSeq, 'a space without rows starts at the floor, never below')
    throw rollback
  }, { timeout: 20_000 }), (error) => error === rollback)
})

test('a change notification parses strictly', () => {
  const organizationId = randomUUID()
  const spaceId = randomUUID()
  assert.deepEqual(parseKnowledgeChangeNotification(JSON.stringify({ organizationId, spaceId, seq: '42' })),
    { organizationId, spaceId, seq: '42' })
  for (const payload of ['nope', '[]', JSON.stringify({ organizationId, spaceId, seq: 42 }),
    JSON.stringify({ organizationId: 'x', spaceId, seq: '1' })]) {
    assert.equal(parseKnowledgeChangeNotification(payload), null)
  }
})
