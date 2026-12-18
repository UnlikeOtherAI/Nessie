import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { createNativeKnowledgeProvider, type SpaceViewer } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { PrismaClient } from '@prisma/client'

import { nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { readDocumentTickets } from '../src/mcp/tools/document-tickets.js'
import { createKnowledgeAccess } from '../src/routes/knowledge-base-access.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const makeActor = (actorType: 'user' | 'agent' = 'user'): AuthorizedActionContext => ({
  actor: {
    actorId: randomUUID(),
    actorType,
    roles: ['member'],
  },
  tenant: {
    organizationId: randomUUID(),
    teamId: randomUUID(),
  },
  actionContext: {
    agentCredentialId: randomUUID(),
  },
} as unknown as AuthorizedActionContext)

const makeViewer = (organizationId: string, teamId: string): SpaceViewer => ({
  organizationId,
  baseEntitled: true,
  isOrganizationAdmin: false,
  userId: randomUUID(),
  team: { teamId, projectIds: new Set([randomUUID()]), isTeamAdmin: false },
  projectIds: new Set(),
  agentIds: new Set(),
} as unknown as SpaceViewer)

test('P8a: nessie_doc_get declares documents_read and advertises linked tickets', () => {
  const tool = nessieMcpTools().find((entry) => entry.name === 'nessie_doc_get')
  assert.ok(tool)
  assert.equal(tool.requiredScope, 'documents_read')
  assert.match(tool.description, /linked tickets/i)
})

test('P8a: readDocumentTickets reports missing boards_read without pretending the document has none', async () => {
  const actor = makeActor('user')
  const viewer = makeViewer(actor.tenant.organizationId, actor.tenant.teamId!)
  const result = await readDocumentTickets(
    { scopes: ['documents_read'], knowledge: {} } as unknown as McpToolContext,
    { actor, viewer },
    randomUUID(),
  )
  assert.deepEqual(result, { ticketsNotRead: 'Linked tickets need the boards_read scope.' })
})

test('P8a: readDocumentTickets reports unavailable knowledge base cleanly', async () => {
  const actor = makeActor('user')
  const viewer = makeViewer(actor.tenant.organizationId, actor.tenant.teamId!)
  const result = await readDocumentTickets(
    { scopes: ['documents_read', 'boards_read'], knowledge: null } as unknown as McpToolContext,
    { actor, viewer },
    randomUUID(),
  )
  assert.deepEqual(result, { ticketsNotRead: 'The knowledge base is not available on this deployment.' })
})

test('P8a: readDocumentTickets refuses when Projects section is disabled for the team', async () => {
  const actor = makeActor('user')
  const viewer = makeViewer(actor.tenant.organizationId, actor.tenant.teamId!)
  const prisma = {
    guestSetup: { count: async () => 0 },
    teamSectionRule: {
      findMany: async () => [{ section: 'projects', subject: '', allowed: false }],
    },
  }
  const result = await readDocumentTickets(
    { prisma, scopes: ['documents_read', 'boards_read'], knowledge: {} } as unknown as McpToolContext,
    { actor, viewer },
    randomUUID(),
  )
  assert.deepEqual(result, { ticketsNotRead: 'Linked tickets need the Projects section.' })
})

runDatabaseTest('P8a DB: nessie_doc_get returns readable linked tickets and omits hidden-project ones', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID().slice(0, 8)
  const org = await prisma.organization.create({ data: { name: `p8a-org-${suffix}` } })
  const [ada, pia] = await Promise.all(['ada', 'pia'].map((name) => prisma.user.create({
    data: { displayName: name, email: `${name}-${suffix}@p8a.test` },
  })))
  await prisma.organizationMember.createMany({
    data: [ada, pia].map((user) => ({ organizationId: org.id, userId: user.id, role: 'member' })),
  })
  const openProject = await prisma.project.create({
    data: { name: `Open-${suffix}`, organizationId: org.id, visibility: 'public' },
  })
  const team = await prisma.team.create({ data: { name: `Team-${suffix}`, projectId: openProject.id } })
  await prisma.project.update({ where: { id: openProject.id }, data: { teamId: team.id } })
  await prisma.teamMember.createMany({ data: [ada, pia].map((user) => ({ teamId: team.id, userId: user.id })) })
  const secretProject = await prisma.project.create({
    data: { name: `Secret-${suffix}`, organizationId: org.id, teamId: team.id, visibility: 'protected' },
  })
  await prisma.projectMember.createMany({
    data: [
      { projectId: openProject.id, userId: ada.id },
      { projectId: openProject.id, userId: pia.id },
      { projectId: secretProject.id, userId: pia.id },
    ],
  })
  const space = await prisma.knowledgeSpace.create({
    data: {
      organizationId: org.id, projectId: openProject.id, teamId: team.id,
      name: 'Team Docs', visibility: 'organization', createdBy: ada.id,
    },
  })
  const provider = createNativeKnowledgeProvider(prisma)
  const page = await provider.createPage({
    organizationId: org.id, spaceId: space.id, title: 'Shared spec', kind: 'document',
    body: '<p>Spec body</p>', authorId: ada.id, authorType: 'user', createdBy: ada.id,
  })
  const openTicket = await prisma.task.create({
    data: { organizationId: org.id, projectId: openProject.id, title: 'Visible ticket', status: 'inbox' },
  })
  const secretTicket = await prisma.task.create({
    data: { organizationId: org.id, projectId: secretProject.id, title: 'Hidden vault ticket', status: 'inbox' },
  })
  await prisma.taskDocumentLink.createMany({
    data: [
      { taskId: openTicket.id, pageId: page.id, createdBy: ada.id },
      { taskId: secretTicket.id, pageId: page.id, createdBy: pia.id },
    ],
  })
  t.after(async () => {
    await prisma.taskDocumentLink.deleteMany({ where: { pageId: page.id } })
    await prisma.knowledgeChangeJournal.deleteMany({ where: { organizationId: org.id } })
    await prisma.task.deleteMany({ where: { organizationId: org.id } })
    await prisma.knowledgeSpace.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [ada.id, pia.id] } } })
    await prisma.$disconnect()
  })

  const knowledge = createKnowledgeAccess({ prisma, knowledgeProvider: provider } as never)
  const docGet = nessieMcpTools().find((entry) => entry.name === 'nessie_doc_get')!
  const context = {
    prisma,
    scopes: ['documents_read', 'boards_read'],
    knowledge,
    checkPolicy: async () => ({ allowed: true }),
    actorContext: {
      actor: { actorId: ada.id, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: org.id, teamId: team.id },
      actionContext: { agentCredentialId: randomUUID() },
    },
  } as unknown as McpToolContext

  const res = await docGet.run(context, { pageId: page.id }) as {
    page: { id: string }
    tickets: { id: string; title: string }[]
  }
  assert.equal(res.page.id, page.id)
  assert.deepEqual(res.tickets.map((ticket) => ticket.id), [openTicket.id])
  assert.ok(!JSON.stringify(res).includes(secretTicket.id), 'hidden ticket id never leaks')
  assert.ok(!JSON.stringify(res).includes('Hidden vault ticket'), 'hidden ticket title never leaks')
})
