import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, updatePageInTransaction } from '@nessie/knowledge'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext, WsScope } from '@nessie/schemas'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { documentTools } from '../src/mcp/tools/documents.js'
import { createKnowledgeAccess } from '../src/routes/knowledge-base-access.js'
import { registerKnowledgeDirectoryRoutes } from '../src/routes/knowledge-directory.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { checkPolicy } from '../src/services/policy.js'
import { shouldDeliverWsNotification } from '../src/realtime/notification-delivery.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('knowledge metadata commits notify the owning team, rollback stays quiet, and exact reads retain entitlement', async t => {
  const prisma = new PrismaClient()
  const listener = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await listener.connect()
  await listener.query('LISTEN nessie_realtime')
  const org = await prisma.organization.create({ data: { name: `knowledge-live-${randomUUID()}` } })
  const users = await Promise.all(['owner','viewer'].map(name => prisma.user.create({ data: {
    email: `knowledge-${name}-${randomUUID()}@test.local`, displayName: name,
  } })))
  const app = Fastify({ logger: false })
  t.after(async () => {
    await app.close()
    await listener.end()
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.createMany({ data: users.map(user => ({
    organizationId: org.id, userId: user.id, role: 'member',
  })) })
  const project = await prisma.project.create({ data: { name: 'Delivery', organizationId: org.id, avatarEmoji: '🧠' } })
  const team = await prisma.team.create({ data: { name: 'A', projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const otherProject = await prisma.project.create({ data: { name: 'Other', organizationId: org.id } })
  const otherTeam = await prisma.team.create({ data: { name: 'B', projectId: otherProject.id } })
  await prisma.project.update({ where: { id: otherProject.id }, data: { teamId: otherTeam.id } })
  await prisma.teamMember.createMany({ data: [team,otherTeam].flatMap(current => users.map(user => ({
    teamId: current.id, userId: user.id,
  }))) })
  await prisma.projectMember.createMany({ data: users.map(user => ({ projectId: project.id,
    userId: user.id, role: 'member' })) })
  await seedDefaultPolicies(prisma, org.id, users[0].id)
  const notices: { scopes: WsScope[]; message: { event: string; data: Record<string,string> } }[] = []
  const barrier = async () => {
    const token = randomUUID()
    const arrived = new Promise<void>(resolve => {
      const onNotice = (notice: pg.Notification) => {
        if (notice.payload !== token) return
        listener.off('notification', onNotice)
        resolve()
      }
      listener.on('notification', onNotice)
    })
    await listener.query('SELECT pg_notify($1,$2)', ['nessie_realtime',token])
    await arrived
  }
  listener.on('notification', notice => {
    try {
      const parsed = JSON.parse(notice.payload ?? '')
      if (parsed.message?.event === 'directory.updated' && parsed.scopes?.some(
        (scope: { organizationId?: string }) => scope.organizationId === org.id)) notices.push(parsed)
    } catch { /* Barrier notifications are intentionally plain tokens. */ }
  })
  const provider = createNativeKnowledgeProvider(prisma)
  const space = await provider.createSpace({ organizationId: org.id, projectId: project.id,
    teamId: team.id, name: 'Private folder', visibility: 'private', createdBy: users[0].id })
  const page = await provider.createPage({ organizationId: org.id, projectId: project.id,
    spaceId: space.id, title: 'Private plan', kind: 'folder', createdBy: users[0].id,
    authorId: users[0].id, authorType: 'user' })
  await barrier()
  assert.ok(notices.some(event => event.message.data.kind === 'knowledge-space' && event.message.data.id === space.id))
  const event = notices.find(item => item.message.data.kind === 'knowledge-page' && item.message.data.id === page.id)!
  assert.ok(event)
  assert.deepEqual(event.message.data, { kind: 'knowledge-page', id: page.id, spaceId: space.id })
  assert.deepEqual(event.scopes, [{ kind: 'team', organizationId: org.id, teamId: team.id }])
  const delivery = (teamId: string) => shouldDeliverWsNotification({
    connectionScopes: [{ kind: 'team', organizationId: org.id, teamId } as WsScope],
    notificationScopes: event.scopes,
    canAccessAgent: async () => true, canAccessChannel: async () => true,
    canAccessOrganization: async () => true, canAccessTeam: async () => true,
  })
  assert.equal(await delivery(team.id),true)
  assert.equal(await delivery(randomUUID()),false)
  notices.length = 0
  await assert.rejects(prisma.$transaction(async tx => {
    await tx.knowledgePage.update({ where: { id: page.id }, data: { title: 'Rolled back' } })
    throw new Error('rollback proof')
  }), /rollback proof/)
  await barrier()
  assert.equal(notices.length,0)
  await prisma.knowledgePage.update({ where: { id: page.id }, data: { title: 'Renamed from worker' } })
  await barrier()
  assert.equal(notices.length,1)
  assert.ok(!JSON.stringify(notices).includes('Renamed from worker'))
  const actor = (userId: string, teamId = team.id): AuthorizedActionContext => ({
    actionContext: { requestId: randomUUID(), teamId },
    actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: org.id, projectId: teamId === otherTeam.id ? otherProject.id : project.id, teamId },
  })
  const admission = createUoaHumanAdmission(prisma, { uoaConfigured: false })
  const preparedActors = new Map<string,AuthorizedActionContext>()
  for (const user of users) for (const currentTeam of [team,otherTeam]) {
    const prepared = await prepareActorHumanAuthority(admission, actor(user.id,currentTeam.id))
    assert.equal(prepared.decision.status,'allowed')
    assert.ok(prepared.actorContext)
    preparedActors.set(`${user.id}:${currentTeam.id}`,prepared.actorContext)
  }
  const deps = { prisma, knowledgeProvider: provider,
    requireActorContext: (request: { headers: Record<string,unknown> }) =>
      preparedActors.get(`${request.headers['x-viewer'] === 'owner' ? users[0].id : users[1].id}:${
        request.headers['x-team'] === 'foreign' ? otherTeam.id : team.id}`),
  } as unknown as Parameters<typeof registerKnowledgeDirectoryRoutes>[1]
  const access = createKnowledgeAccess(deps)
  registerKnowledgeDirectoryRoutes(app, deps, access)
  const read = (viewer: string, path = `pages/${page.id}`, foreign = false) => app.inject({
    method: 'GET', url: `/api/v1/knowledge/directory/${path}`,
    headers: { 'x-viewer': viewer, ...(foreign ? { 'x-team': 'foreign' } : {}) },
  })
  const owner = await read('owner')
  assert.equal(owner.statusCode,200,owner.body)
  assert.equal(owner.json().data.page.title,'Renamed from worker')
  assert.equal(owner.json().data.page.latestVersion,null)
  assert.equal((await read('viewer')).statusCode,403)
  assert.equal((await read('owner',`pages/${page.id}`,true)).statusCode,404)
  await prisma.knowledgeSpaceMember.create({ data: { organizationId: org.id, spaceId: space.id, userId: users[1].id } })
  await barrier()
  assert.equal(notices.at(-1)?.message.data.kind,'knowledge-space')
  assert.equal((await read('viewer')).statusCode,200)
  assert.equal((await read('viewer',`spaces/${space.id}`)).statusCode,200)
  const projectSpace = await provider.createSpace({ organizationId: org.id, projectId: project.id,
    teamId: team.id, name: 'Project Documents', visibility: 'project', createdBy: users[0].id,
    metadata: { projectDocuments: true } })
  const projectRoot = (await read('owner', `spaces/${projectSpace.id}`)).json().data.root
  assert.equal(projectRoot.projectAvatarEmoji, '🧠')
  assert.equal(projectRoot.projectAvatarAttachmentId, null)
  await prisma.project.update({ where: { id: project.id }, data: { avatarEmoji: '✈️' } })
  assert.equal((await read('owner', `spaces/${projectSpace.id}`)).json().data.root.projectAvatarEmoji, '✈️')
  const document = await provider.createPage({ organizationId: org.id, projectId: project.id,
    spaceId: space.id, title: 'Versioned document', kind: 'document', body: '<p>Before</p>',
    createdBy: users[0].id, authorId: users[0].id, authorType: 'user' })
  await barrier()
  notices.length = 0
  const changed = await provider.updatePage(document.id, { organizationId: org.id,
    body: '<p>Fresh content from another writer</p>', versionIntent: 'version',
    authorId: users[0].id, authorType: 'user' })
  assert.equal(changed?.latestVersion?.id, document.latestVersion?.id)
  assert.equal(changed?.latestVersion?.draftRevision, (document.latestVersion?.draftRevision ?? 0) + 1)
  await barrier()
  assert.equal(notices.length, 1, 'a committed draft edit announces its exact document')
  assert.deepEqual(notices[0].message.data, { kind: 'knowledge-page', id: document.id, spaceId: space.id })
  assert.deepEqual(notices[0].scopes, [{ kind: 'team', organizationId: org.id, teamId: team.id }])
  assert.ok(!JSON.stringify(notices).includes('Fresh content'))
  const open = await provider.updatePage(document.id, { organizationId: org.id,
    body: '<p>First autosave</p>', versionIntent: 'autosave', authorId: users[0].id, authorType: 'user' })
  await barrier()
  notices.length = 0
  const amended = await provider.updatePage(document.id, { organizationId: org.id,
    body: '<p>First autosave</p>', versionIntent: 'autosave', authorId: users[0].id, authorType: 'user' })
  assert.equal(amended?.latestVersion?.id, open?.latestVersion?.id)
  await barrier()
  assert.equal(notices.length, 0, 'an unchanged autosave does not notify connected tabs')
  const collapsed = await provider.updatePage(document.id, { organizationId: org.id,
    body: '<p>Changed autosave</p>', versionIntent: 'autosave', authorId: users[0].id, authorType: 'user' })
  assert.equal(collapsed?.latestVersion?.id, open?.latestVersion?.id)
  assert.equal(collapsed?.latestVersion?.draftRevision, (open?.latestVersion?.draftRevision ?? 0) + 1)
  assert.equal(collapsed?.latestVersion?.versionNumber, open?.latestVersion?.versionNumber)
  await barrier()
  assert.equal(notices.length, 1, 'the new autosave revision announces its fresh content')
  assert.deepEqual(notices[0].message.data, { kind: 'knowledge-page', id: document.id, spaceId: space.id })
  notices.length = 0
  await assert.rejects(prisma.$transaction(async tx => {
    await updatePageInTransaction(tx, {}, document.id, { organizationId: org.id,
      body: '<p>Rolled-back version</p>', versionIntent: 'version', authorId: users[0].id, authorType: 'user' })
    throw new Error('version rollback proof')
  }), /version rollback proof/)
  await barrier()
  assert.equal(notices.length, 0, 'a rolled-back version announces nothing')
  await prisma.knowledgePageVersionBasisScope.create({ data: {
    organizationId: org.id, versionId: document.latestVersion!.id, scopeType: 'user', scopeId: users[0].id,
  } })
  assert.equal((await read('owner', `pages/${document.id}`)).statusCode, 200)
  assert.equal((await read('viewer', `pages/${document.id}`)).statusCode, 404)
  const listDocuments = documentTools().find(tool => tool.name === 'nessie_doc_list')!
  const list = (userId: string, selectedTeamId = team.id) => listDocuments.run({
    prisma, scopes: ['documents_read'], knowledge: access, cursorSecret: 'knowledge-directory-cursor-secret',
    checkPolicy: (client, actor, resourceType, action) => checkPolicy(client, actor, resourceType, action),
    actorContext: { ...preparedActors.get(`${userId}:${selectedTeamId}`)!,
      actionContext: { agentCredentialId: 'directory-test-credential' } },
  } as McpToolContext, { spaceId: space.id })
  const listedIds = async (userId: string) => {
    const result = await list(userId) as { pages: Array<{ id: string }> }
    return result.pages.map(row => row.id)
  }
  assert.ok((await listedIds(users[0].id)).includes(document.id))
  assert.deepEqual(await listedIds(users[1].id), [page.id], 'MCP withholds the document with private history')
  assert.deepEqual(await list(users[0].id, otherTeam.id), {
    error: 'Space not found, or not one this account can use.',
  })
  await barrier()
  notices.length = 0
  await prisma.knowledgeSpace.update({ where: { id: space.id }, data: { projectId: otherProject.id } })
  await barrier()
  const scopeIds = notices.flatMap(notice => notice.scopes.flatMap(scope => scope.kind === 'team' ? [scope.teamId] : []))
  assert.ok(scopeIds.includes(team.id), 'old team retires its cached space')
  assert.ok(scopeIds.includes(otherTeam.id), 'new owning team receives the space hint')
  assert.equal((await read('owner',`spaces/${space.id}`)).statusCode,404)
})
