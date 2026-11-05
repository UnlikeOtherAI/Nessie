import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createNativeKnowledgeProvider, type SpaceViewer } from '@nessie/knowledge'
import {
  addTaskDocumentLink, boardDocumentViewer, listTaskDocumentLinks, removeTaskDocumentLink,
  TaskDocumentLinkError, type TaskDocumentLinkContext,
} from '@nessie/team-admin'
import { buildTransferApp, contextFor, seedTransferWorld, teardownTransferWorld, transferAs } from './knowledge-transfers-support.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

test('the board viewer carries no creator, personal, admin or other-project privileges', () => {
  const viewer: SpaceViewer = { baseEntitled: true, bypass: true, organizationRole: 'owner',
    userId: 'person', projectIds: new Set(['project', 'private-project']), visibleAgentIds: new Set(['agent']),
    team: { teamId: 'team', projectIds: new Set(['project', 'private-project']), agentIds: new Set(['agent']) },
    uoaMembershipVerified: true }
  const board = boardDocumentViewer(viewer, ['project'])
  assert.equal(board.bypass, false)
  assert.equal(board.userId, null)
  assert.equal(board.organizationRole, null)
  assert.deepEqual([...board.projectIds], ['project'])
  assert.deepEqual([...board.visibleAgentIds], [])
})

const setup = async () => {
  const seed = await seedTransferWorld()
  const provider = createNativeKnowledgeProvider(seed.prisma)
  const task = await seed.prisma.task.create({ data: {
    organizationId: seed.organizationId, projectId: seed.projectId, title: 'Launch',
  } })
  const viewer: SpaceViewer = { baseEntitled: true, bypass: false, organizationRole: 'owner',
    userId: seed.ownerId, projectIds: new Set([seed.projectId, seed.otherProjectId]),
    team: { teamId: seed.teamId, projectIds: new Set([seed.projectId, seed.otherProjectId]), agentIds: new Set() },
    uoaMembershipVerified: false, visibleAgentIds: new Set(),
    disclosureViewer: { kind: 'user', userId: seed.ownerId, scopes: [
      { scopeType: 'organization', scopeId: seed.organizationId },
      { scopeType: 'project', scopeId: seed.projectId }, { scopeType: 'project', scopeId: seed.otherProjectId },
      { scopeType: 'user', scopeId: seed.ownerId }, { scopeType: 'channel', scopeId: seed.channelId },
    ] } }
  const context: TaskDocumentLinkContext = { prisma: seed.prisma, provider, viewer,
    actor: { organizationId: seed.organizationId, userId: seed.ownerId, teamId: seed.teamId,
      isOrganizationAdmin: true }, actorContext: contextFor(seed, seed.ownerId, 'owner') }
  const page = (spaceId: string, title: string, kind: 'document' | 'folder' = 'document', parentPageId?: string) =>
    provider.createPage({ organizationId: seed.organizationId, spaceId, title, kind, parentPageId,
      body: kind === 'folder' ? null : '<p>Original contents</p>',
      authorId: seed.ownerId, authorType: 'user', createdBy: seed.ownerId })
  return { seed, context, task, page }
}

dbTest('one live document can link to multiple tickets, rename in place, and unlink without deleting it', async () => {
  const { seed, context, task, page } = await setup()
  try {
    const document = await page(seed.orgSpaceId, 'Handbook')
    const otherTask = await seed.prisma.task.create({ data: {
      organizationId: seed.organizationId, projectId: seed.projectId, title: 'Second ticket',
    } })
    assert.deepEqual(await addTaskDocumentLink(context, task.id, document.id), { status: 'linked' })
    await addTaskDocumentLink(context, task.id, document.id)
    await addTaskDocumentLink(context, otherTask.id, document.id)
    assert.equal(await seed.prisma.taskDocumentLink.count({ where: { pageId: document.id } }), 2)
    await context.provider.updatePage(document.id, { organizationId: seed.organizationId,
      title: 'Updated handbook', authorId: seed.ownerId, authorType: 'user' })
    assert.equal((await listTaskDocumentLinks(context, task.id))[0]?.page?.title, 'Updated handbook')
    await removeTaskDocumentLink(context, task.id, document.id)
    assert.deepEqual(await listTaskDocumentLinks(context, task.id), [])
    assert.ok(await context.provider.getPage(seed.organizationId, document.id))
    assert.equal((await listTaskDocumentLinks(context, otherTask.id)).length, 1)
  } finally { await teardownTransferWorld(seed) }
})

dbTest('a folder link checks new descendants and withholds metadata after a scope change', async () => {
  const { seed, context, task, page } = await setup()
  try {
    const folder = await page(seed.orgSpaceId, 'Policies', 'folder')
    await addTaskDocumentLink(context, task.id, folder.id)
    const child = await page(seed.orgSpaceId, 'New policy', 'document', folder.id)
    assert.equal((await listTaskDocumentLinks(context, task.id))[0]?.page?.kind, 'folder')
    await seed.prisma.knowledgePageVersionBasisScope.create({ data: {
      versionId: child.latestVersion!.id, organizationId: seed.organizationId,
      scopeType: 'project', scopeId: seed.otherProjectId,
    } })
    assert.deepEqual(await listTaskDocumentLinks(context, task.id), [{ pageId: folder.id, page: null }])
    await seed.prisma.knowledgePageVersionBasisScope.deleteMany({ where: { versionId: child.latestVersion!.id } })
    await seed.prisma.knowledgeSpace.update({ where: { id: seed.orgSpaceId }, data: { visibility: 'private' } })
    assert.deepEqual(await listTaskDocumentLinks(context, task.id), [{ pageId: folder.id, page: null }])
  } finally { await teardownTransferWorld(seed) }
})

dbTest('personal access asks for a copy; confirming copies the entire folder into the ticket home', async () => {
  const { seed, context, task, page } = await setup()
  const app = buildTransferApp(seed)
  try {
    const folder = await page(seed.personalSpaceId, 'Research', 'folder')
    const original = await page(seed.personalSpaceId, 'Findings', 'document', folder.id)
    const result = await addTaskDocumentLink(context, task.id, folder.id)
    assert.equal(result.status, 'copy_required')
    assert.equal(await seed.prisma.taskDocumentLink.count({ where: { taskId: task.id } }), 0)
    if (result.status !== 'copy_required') throw new Error('Expected copy choice')
    const copied = await transferAs(app, 'owner', { operation: 'copy', pageIds: [folder.id],
      target: result.destination, acknowledged: true })
    assert.equal(copied.statusCode, 200, copied.body)
    const copyId = copied.json().data.pages[0].pageId as string
    assert.notEqual(copyId, folder.id)
    const children = await seed.prisma.knowledgePage.findMany({ where: { parentPageId: copyId } })
    assert.equal(children.length, 1)
    assert.notEqual(children[0]!.id, original.id)
    assert.equal(children[0]!.spaceId, result.destination.spaceId)
    assert.equal((await context.provider.getPage(seed.organizationId, copyId))?.parentPageId, result.destination.parentPageId)
    await context.provider.updatePage(original.id, { organizationId: seed.organizationId,
      body: '<p>Later change</p>', authorId: seed.ownerId, authorType: 'user' })
    assert.equal((await context.provider.getPage(seed.organizationId, children[0]!.id))?.latestVersion?.body,
      '<p>Original contents</p>')
  } finally { await app.close(); await teardownTransferWorld(seed) }
})

dbTest('documents from another project need board access even when the owner can read both projects', async () => {
  const { seed, context, task, page } = await setup()
  try {
    const other = await seed.prisma.knowledgeSpace.create({ data: {
      organizationId: seed.organizationId, projectId: seed.otherProjectId,
      name: 'Other project', visibility: 'project', createdBy: seed.ownerId,
    } })
    const document = await page(other.id, 'Private project plan')
    assert.equal((await addTaskDocumentLink(context, task.id, document.id)).status, 'copy_required')
    const same = await page(seed.projectSpaceId, 'Local plan')
    assert.equal((await addTaskDocumentLink(context, task.id, same.id)).status, 'linked')
    const restricted = { ...context, viewer: { ...context.viewer,
      team: { ...context.viewer.team!, projectIds: new Set([seed.projectId]) } } }
    await assert.rejects(addTaskDocumentLink(restricted, task.id, document.id),
      (error: unknown) => error instanceof TaskDocumentLinkError && error.code === 'DOCUMENT_NOT_FOUND')
    await assert.rejects(addTaskDocumentLink(context, task.id, randomUUID()),
      (error: unknown) => error instanceof TaskDocumentLinkError && error.code === 'DOCUMENT_NOT_FOUND')
  } finally { await teardownTransferWorld(seed) }
})
