import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { DocumentActivityPageSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'

import { registerKnowledgeBaseRoutes } from '../src/routes/knowledge-base.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'

/**
 * `GET /api/knowledge-base/pages/:pageId/activity` over HTTP
 * (docs/standards/history-reads.md): the document's Activity group reads the
 * page the shared function builds, through the version list's own gate. The
 * team boundary is asked in both directions — for the organisation owner with
 * either team selected too — and a page of another team, a page that does not
 * exist and a page that has been deleted all answer alike.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const randomSuffix = () => randomUUID().slice(0, 8)

runDatabaseTest('a document’s history route keeps the team boundary in both directions and answers a missing, foreign and deleted page alike', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomSuffix()
  const organization = await prisma.organization.create({ data: { name: `document-activity-${suffix}` } })
  const organizationId = organization.id
  const users: Record<'ada' | 'dev' | 'owen', string> = {} as never
  for (const name of ['ada', 'dev', 'owen'] as const) {
    users[name] = (await prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@document-activity.test` } })).id
    await prisma.organizationMember.create({ data: { organizationId, userId: users[name], role: name === 'owen' ? 'owner' : 'member' } })
  }
  const project = async (name: string) => (await prisma.project.create({ data: { name: `${name}-${suffix}`, organizationId } })).id
  const [launch, bravo] = await Promise.all([project('Launch'), project('Bravo')])
  const teamA = await prisma.team.create({ data: { projectId: launch, name: `A-${suffix}` } })
  const teamB = await prisma.team.create({ data: { projectId: bravo, name: `B-${suffix}` } })
  await prisma.project.update({ where: { id: launch }, data: { teamId: teamA.id } })
  await prisma.project.update({ where: { id: bravo }, data: { teamId: teamB.id } })
  await prisma.projectMember.createMany({ data: [
    { projectId: launch, userId: users.ada }, { projectId: bravo, userId: users.dev },
  ] })
  await seedDefaultPolicies(prisma, organizationId, users.owen)
  const provider = createNativeKnowledgeProvider(prisma)
  const documents = async (projectId: string, teamId: string) => (await prisma.knowledgeSpace.create({ data: {
    organizationId, projectId, teamId, name: 'Documents', visibility: 'project', createdBy: users.ada,
  } })).id
  const [launchDocs, bravoDocs] = await Promise.all([documents(launch, teamA.id), documents(bravo, teamB.id)])
  const page = async (spaceId: string, title: string, authorId: string) => (await provider.createPage({
    organizationId, spaceId, title, kind: 'document', body: `<p>${title}</p>`,
    authorId, authorType: 'user', createdBy: authorId,
  })).id
  const inLaunch = await page(launchDocs, 'Pricing', users.ada)
  const inBravo = await page(bravoDocs, 'Sibling', users.dev)

  t.after(async () => {
    await prisma.knowledgeChangeJournal.deleteMany({ where: { organizationId } })
    await prisma.organization.delete({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: Object.values(users) } } })
    await prisma.$disconnect()
  })

  const contextFor = (userId: string, role: 'member' | 'owner', teamId: string): AuthorizedActionContext => ({
    actionContext: { requestId: `document-activity-${userId}-${teamId}` },
    actor: { actorId: userId, actorType: 'user', roles: [role] },
    tenant: { organizationId, projectId: launch, teamId },
  }) as AuthorizedActionContext
  const actors = new Map<string, AuthorizedActionContext>([
    ['ada', contextFor(users.ada, 'member', teamA.id)],
    ['dev', contextFor(users.dev, 'member', teamB.id)],
    ['owen-in-a', contextFor(users.owen, 'owner', teamA.id)],
    ['owen-in-b', contextFor(users.owen, 'owner', teamB.id)],
  ])
  const app = Fastify({ logger: false })
  registerKnowledgeBaseRoutes(app, {
    prisma,
    knowledgeProvider: provider,
    personDisplays: createLivePersonDisplayResolver(),
    requireActorContext: (request) => {
      const actor = request.headers['x-document-activity-actor']
      return typeof actor === 'string' ? actors.get(actor) : undefined
    },
  } as unknown as Parameters<typeof registerKnowledgeBaseRoutes>[1])
  t.after(() => app.close())
  const get = (actor: string, pageId: string, suffix = '') => app.inject({
    method: 'GET', url: `/api/knowledge-base/pages/${pageId}/activity${suffix}`,
    headers: { 'x-document-activity-actor': actor },
  })

  const own = await get('ada', inLaunch)
  assert.equal(own.statusCode, 200, own.body)
  const history = DocumentActivityPageSchema.parse(own.json().data)
  assert.deepEqual([history.end, history.entries.at(-1)!.kind, history.retention.kind], ['history', 'created', 'with_thing'])
  assert.deepEqual(history.entries.at(-1)!.actor, { kind: 'user', userId: users.ada })

  // Nothing from team B in team A's answer, and the reverse; for Owen with either team selected.
  const foreign: Array<[string, string]> = [['ada', inBravo], ['dev', inLaunch], ['owen-in-a', inBravo], ['owen-in-b', inLaunch]]
  for (const [actor, pageId] of foreign) {
    const response = await get(actor, pageId)
    assert.equal(response.statusCode, 404, `${actor} reading another team's page`)
    assert.equal(response.json().error.code, 'KNOWLEDGE_PAGE_NOT_FOUND')
  }
  assert.equal((await get('owen-in-a', inLaunch)).statusCode, 200)
  assert.equal((await get('owen-in-b', inBravo)).statusCode, 200)

  // A page that does not exist, an id that is not one, and a page deleted since: the same answer as a foreign page.
  const missing = await get('ada', '00000000-0000-4000-8000-000000000001')
  const malformed = await get('ada', 'not-a-page')
  await prisma.knowledgePage.update({ where: { id: inLaunch }, data: { deletedAt: new Date() } })
  const deleted = await get('ada', inLaunch)
  assert.ok((await prisma.knowledgeChangeJournal.count({ where: { pageId: inLaunch } }) > 0), 'the journal outlives the page')
  for (const response of [missing, malformed, deleted]) {
    assert.equal(response.statusCode, 404, response.body)
    assert.equal(response.json().error.message, 'Page not found')
  }

  assert.equal((await get('ada', inBravo, '?before=2026-12-01T09:00:00.000Z_j1')).statusCode, 404, 'the page is admitted before its cursor is read')
})

runDatabaseTest('a document’s history route pages on its own cursor and refuses one it did not return', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomSuffix()
  const organization = await prisma.organization.create({ data: { name: `document-activity-${suffix}` } })
  const organizationId = organization.id
  const [ada, pia] = await Promise.all(['ada', 'pia'].map((name) => prisma.user.create({
    data: { displayName: name, email: `${name}-${suffix}@document-activity.test` },
  })))
  await prisma.organizationMember.createMany({
    data: [ada, pia].map((member) => ({ organizationId, userId: member.id })),
  })
  const launch = await prisma.project.create({ data: { name: `Launch-${suffix}`, organizationId } })
  const team = await prisma.team.create({ data: { projectId: launch.id, name: `A-${suffix}` } })
  await prisma.project.update({ where: { id: launch.id }, data: { teamId: team.id } })
  await prisma.projectMember.createMany({
    data: [ada, pia].map((member) => ({ projectId: launch.id, userId: member.id })),
  })
  await seedDefaultPolicies(prisma, organizationId, ada.id)
  const provider = createNativeKnowledgeProvider(prisma)
  const spaceId = (await prisma.knowledgeSpace.create({ data: { organizationId, projectId: launch.id, teamId: team.id,
    name: 'Documents', visibility: 'project', createdBy: ada.id } })).id
  const pageId = (await provider.createPage({ organizationId, spaceId, title: 'Guide', kind: 'document',
    body: '<p>one</p>', authorId: ada.id, authorType: 'user', createdBy: ada.id })).id
  t.after(async () => {
    await prisma.knowledgeChangeJournal.deleteMany({ where: { organizationId } })
    await prisma.organization.delete({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [ada.id, pia.id] } } })
    await prisma.$disconnect()
  })
  const contextFor = (userId: string): AuthorizedActionContext => ({
    actionContext: { requestId: `document-activity-${userId}` },
    actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId, projectId: launch.id, teamId: team.id },
  }) as AuthorizedActionContext
  const app = Fastify({ logger: false })
  let current = contextFor(ada.id)
  registerKnowledgeBaseRoutes(app, {
    prisma, knowledgeProvider: provider, personDisplays: createLivePersonDisplayResolver(),
    requireActorContext: () => current,
  } as unknown as Parameters<typeof registerKnowledgeBaseRoutes>[1])
  t.after(() => app.close())
  const url = `/api/knowledge-base/pages/${pageId}/activity`

  // Not the shape of a cursor: the contract refuses it. The shape of one that names no moment: the read does.
  const bad = await app.inject({ method: 'GET', url: `${url}?before=garbage` })
  assert.equal(bad.statusCode, 400)
  assert.equal(bad.json().error.code, 'VALIDATION_ERROR')
  const impossible = await app.inject({ method: 'GET', url: `${url}?before=2026-13-45T25:61:61.000Z_j1` })
  assert.equal(impossible.statusCode, 400)
  assert.equal(impossible.json().error.code, 'CURSOR_INVALID')
  assert.equal((await app.inject({ method: 'GET', url: `${url}?limit=0` })).statusCode, 400)

  const first = DocumentActivityPageSchema.parse((await app.inject({ method: 'GET', url: `${url}?limit=1` })).json().data)
  assert.deepEqual([first.end, first.more], ['page', true])
  const second = DocumentActivityPageSchema.parse((await app.inject({
    method: 'GET', url: `${url}?limit=1&before=${encodeURIComponent(first.next!)}` })).json().data)
  assert.deepEqual([second.end, second.entries.map((entry) => entry.kind)], ['history', ['created']])
  assert.notDeepEqual(first.entries.map((entry) => entry.id), second.entries.map((entry) => entry.id))

  // A cursor is bound to nothing but its shape: another reader continuing it sees only their own page's lines.
  current = contextFor(pia.id)
  const theirs = await app.inject({ method: 'GET', url: `${url}?limit=1&before=${encodeURIComponent(first.next!)}` })
  assert.equal(theirs.statusCode, 200)
  assert.deepEqual(DocumentActivityPageSchema.parse(theirs.json().data).entries.map((entry) => entry.kind), ['created'])
})
