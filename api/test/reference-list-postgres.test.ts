import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { registerReferenceListRoutes } from '../src/routes/reference-list.js'
import type { RouteDeps } from '../src/routes/types.js'
import { seedKnowledgeCreation } from './support/knowledge-creation-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the list and detail endpoints apply current document and message access on every read', async t => {
  const { prisma, org, project, team, actor, app, create, provider, space, markSuccessful } = await seedKnowledgeCreation(t)
  let reader = actor
  await prisma.teamMember.create({ data: { teamId: team.id, userId: actor.actor.actorId } })
  await prisma.policyRule.create({ data: { organizationId: org.id, scope: 'organization', scopeId: org.id,
    resourceType: 'knowledge_page', action: 'read', effect: 'allow', createdBy: actor.actor.actorId,
    bindings: { create: { actorType: 'role', actorId: '*' } } } })
  registerReferenceListRoutes(app, { prisma, knowledgeProvider: provider, requireActorContext: () => reader,
    requireUserActor: () => true } as unknown as RouteDeps)
  const add = async (title: string) => {
    const response = await create(randomUUID(), { title, body: '<p>Readable contents</p>' })
    assert.equal(response.statusCode, 201, response.body)
    return response.json().data.id as string
  }
  const page = await add('Shared document')
  const hidden = await add('Withdrawn document')
  const personal = await prisma.knowledgeSpace.create({ data: { name: 'Private', createdBy: actor.actor.actorId,
    organizationId: org.id, projectId: project.id, teamId: team.id, visibility: 'private' } })
  await prisma.knowledgePage.update({ where: { id: hidden }, data: { spaceId: personal.id } })
  const channel = await prisma.channel.create({ data: {
    label: 'Research', slug: 'research-' + randomUUID(), organizationId: org.id, teamId: team.id, projectId: project.id,
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { name: 'Researcher', organizationId: org.id,
    projectId: project.id, teamId: team.id, role: 'assistant' } })
  const message = await prisma.message.create({ data: { role: 'assistant', threadId: thread.id, agentId: agent.id,
    content: 'Document search results', metadata: { referenceList: { schemaVersion: 1, kind: 'documents' } },
    referenceList: { create: { sources: { kind: 'documents', publishedOnly: false, pageIds: [hidden, page, page] } } },
  } })
  const get = (query = '') => app.inject({ method: 'GET', url: `/api/v1/messaging/messages/${message.id}/reference-list${query}` })
  const before = await get()
  assert.equal(before.statusCode, 200, before.body)
  const shared = { id: page, title: 'Shared document', spaceId: space.id }
  assert.deepEqual(before.json().data, [{ id: hidden, title: 'Withdrawn document', spaceId: personal.id }, shared])
  const colleague = await prisma.user.create({ data: { displayName: 'Reader', email: `${randomUUID()}@test.local` } })
  try {
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: colleague.id, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: colleague.id } })
    reader = { ...actor, actor: { actorType: 'user', actorId: colleague.id, roles: ['member'] },
      actionContext: { requestId: randomUUID() } }
    assert.deepEqual((await get()).json().data, [shared])
    assert.equal((await get(`?item=${hidden}`)).statusCode, 404)
  } finally {
    reader = actor
    await prisma.user.delete({ where: { id: colleague.id } })
  }
  await prisma.knowledgePage.update({ where: { id: hidden }, data: { deletedAt: new Date() } })
  const visible = await get()
  assert.deepEqual(visible.json().data, [shared])
  assert.equal(visible.headers['cache-control'], 'private, no-store')
  assert.equal((await get(`?item=${page}`)).json().data.text, 'Readable contents')
  assert.equal((await get(`?item=${hidden}`)).statusCode, 404)
  assert.equal((await get(`?item=${randomUUID()}`)).statusCode, 404)
  actor.tenant.teamId = randomUUID()
  assert.equal((await get()).statusCode, 404)
  markSuccessful()
})
