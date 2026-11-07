import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, type SpaceViewer } from '@nessie/knowledge'
import {
  addTaskDocumentLink, boardDocumentViewer, listTaskDocumentLinks, removeTaskDocumentLink,
  TaskDocumentLinkError, type TaskDocumentLinkContext,
} from '@nessie/team-admin'
import { buildTransferApp, contextFor, seedTransferWorld, teardownTransferWorld, transferAs } from './knowledge-transfers-support.js'
import { createRouteHarness } from './task-activity-route-harness.js'
import { registerTaskDocumentLinkRoutes } from '../src/routes/task-document-links.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the ticket route gates reads and writes and refreshes other viewers after linking and unlinking', async () => {
  const prisma = new PrismaClient()
  const provider = createNativeKnowledgeProvider(prisma)
  const h = await createRouteHarness(prisma, [(app, deps) =>
    registerTaskDocumentLinkRoutes(app, { ...deps, knowledgeProvider: provider })])
  try {
    await seedDefaultPolicies(prisma, h.ids.organizationId, h.ids.memberId)
    // Linking changes the ticket, so read-only Knowledge access is sufficient.
    await prisma.policyRule.create({ data: { organizationId: h.ids.organizationId,
      scope: 'organization', scopeId: h.ids.organizationId, resourceType: 'knowledge_page',
      action: 'edit', effect: 'deny', priority: 100, createdBy: h.ids.memberId,
      bindings: { create: { actorType: 'user', actorId: h.ids.memberId } } } })
    const space = await prisma.knowledgeSpace.create({ data: { organizationId: h.ids.organizationId,
      projectId: h.ids.projectId, visibility: 'organization', name: 'Handbook', createdBy: h.ids.memberId } })
    const page = await provider.createPage({ organizationId: h.ids.organizationId, spaceId: space.id,
      title: 'Release guide', authorId: h.ids.memberId, authorType: 'user', createdBy: h.ids.memberId })
    const url = `/api/knowledge-base/tasks/${h.ids.taskId}/links`
    const added = await h.app.inject({ method: 'POST', url, payload: { pageId: page.id } })
    assert.equal(added.statusCode, 200, added.body)
    assert.equal(added.json().data.status, 'linked')
    h.as(h.ids.secondMemberId)
    const listed = await h.app.inject({ method: 'GET', url })
    assert.equal(listed.statusCode, 200, listed.body)
    assert.equal(listed.json().data[0].page.title, page.title)
    h.as(h.ids.outsiderId)
    assert.equal((await h.app.inject({ method: 'GET', url })).statusCode, 404)
    assert.equal((await h.app.inject({ method: 'DELETE', url: `${url}/${page.id}` })).statusCode, 404)
    h.as(h.ids.memberId)
    const removed = await h.app.inject({ method: 'DELETE', url: `${url}/${page.id}` })
    assert.equal(removed.statusCode, 200, removed.body)
    assert.equal(h.published.filter((entry) => entry.event === 'task.activity').length, 2)
    assert.ok(await provider.getPage(h.ids.organizationId, page.id))
  } finally { await h.close(); await prisma.$disconnect() }
})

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
    const foldersBefore = await seed.prisma.knowledgePage.count({ where: {
      organizationId: seed.organizationId, kind: 'folder',
    } })
    const result = await addTaskDocumentLink(context, task.id, folder.id)
    assert.equal(result.status, 'copy_required')
    assert.equal(await seed.prisma.taskDocumentLink.count({ where: { taskId: task.id } }), 0)
    if (result.status !== 'copy_required') throw new Error('Expected copy choice')
    assert.equal(result.destination.parentPageId, null)
    assert.equal(result.destination.taskId, task.id)
    assert.equal(await seed.prisma.knowledgePage.count({ where: {
      organizationId: seed.organizationId, kind: 'folder',
    } }), foldersBefore, 'preparing or cancelling a copy leaves no empty folder')
    const foreignTask = await seed.prisma.task.create({ data: {
      organizationId: seed.organizationId, projectId: seed.otherProjectId, title: 'Other project ticket',
    } })
    const refused = await transferAs(app, 'owner', { operation: 'copy', pageIds: [folder.id],
      target: { ...result.destination, taskId: foreignTask.id }, acknowledged: true })
    assert.equal(refused.statusCode, 404, 'a copy cannot associate with a ticket in another project')
    const copied = await transferAs(app, 'owner', { operation: 'copy', pageIds: [folder.id],
      target: result.destination, acknowledged: true })
    assert.equal(copied.statusCode, 200, copied.body)
    const copyId = copied.json().data.pages[0].pageId as string
    assert.equal(await seed.prisma.knowledgePage.count({ where: {
      organizationId: seed.organizationId, kind: 'folder',
    } }), foldersBefore + 1, 'only the explicitly copied folder exists, with no ticket wrapper')
    assert.notEqual(copyId, folder.id)
    assert.equal((await seed.prisma.knowledgePage.findUniqueOrThrow({ where: { id: copyId } })).taskId, task.id)
    const children = await seed.prisma.knowledgePage.findMany({ where: { parentPageId: copyId } })
    assert.equal(children.length, 1)
    assert.notEqual(children[0]!.id, original.id)
    assert.equal(children[0]!.spaceId, result.destination.spaceId)
    assert.equal(children[0]!.taskId, null)
    assert.equal((await context.provider.getPage(seed.organizationId, copyId))?.parentPageId,
      result.destination.parentPageId)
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

dbTest('a direct page share admits a copy without granting the board access to the private source', async () => {
  const { seed, context, task, page } = await setup()
  const app = buildTransferApp(seed)
  try {
    await seed.prisma.projectMember.create({ data: { projectId: seed.projectId, userId: seed.outsiderId } })
    const source = await page(seed.personalSpaceId, 'Shared findings')
    await seed.prisma.knowledgePageShare.create({ data: { organizationId: seed.organizationId,
      spaceId: seed.personalSpaceId, pageId: source.id, granteeUserId: seed.outsiderId,
      grantedByUserId: seed.ownerId, access: 'view' } })
    const reader: TaskDocumentLinkContext = { ...context,
      actor: { ...context.actor, userId: seed.outsiderId, isOrganizationAdmin: false },
      actorContext: contextFor(seed, seed.outsiderId, 'member'),
      viewer: { ...context.viewer, userId: seed.outsiderId, organizationRole: 'member',
        projectIds: new Set([seed.projectId]) } }
    const result = await addTaskDocumentLink(reader, task.id, source.id)
    assert.equal(result.status, 'copy_required')
    if (result.status !== 'copy_required') throw new Error('Expected copy choice')
    const response = await transferAs(app, 'outsider', { operation: 'copy', pageIds: [source.id],
      target: result.destination, acknowledged: true })
    assert.equal(response.statusCode, 200, response.body)
    await seed.prisma.knowledgePageShare.deleteMany({ where: { pageId: source.id } })
    const revoked = await transferAs(app, 'outsider', { operation: 'copy', pageIds: [source.id],
      target: result.destination, acknowledged: true })
    assert.equal(revoked.statusCode, 403, revoked.body)
  } finally { await app.close(); await teardownTransferWorld(seed) }
})

dbTest('a known original author does not release private-room material to the board', async () => {
  const { seed, context, task, page } = await setup()
  const app = buildTransferApp(seed)
  try {
    const source = await page(seed.orgSpaceId, 'Derived analysis')
    await seed.prisma.knowledgePageVersionDisclosureSource.create({ data: {
      organizationId: seed.organizationId, versionId: source.latestVersion!.id,
      sourceChannelId: seed.channelId, sourceAuthorUserId: seed.ownerId,
    } })
    const result = await addTaskDocumentLink(context, task.id, source.id)
    assert.equal(result.status, 'copy_required')
    if (result.status !== 'copy_required') throw new Error('Expected copy choice')
    const response = await transferAs(app, 'owner', { operation: 'copy', pageIds: [source.id],
      target: result.destination, acknowledged: true })
    assert.equal(response.statusCode, 403, response.body)
    assert.equal(response.json().error.code, 'TRANSFER_WIDENS_BASIS')
    assert.equal(await seed.prisma.taskDocumentLink.count({ where: { taskId: task.id } }), 0)
  } finally { await app.close(); await teardownTransferWorld(seed) }
})
