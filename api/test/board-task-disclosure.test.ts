import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, type SpaceViewer } from '@nessie/knowledge'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { readDocumentLinkedTicketRows, type PersonTaskActor } from '@nessie/team-admin'
import Fastify from 'fastify'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { personRelatedSeeds, documentTicketsReader } from '../src/services/entity-related-readers.js'
import { taskReadableBy, taskViewerOf } from '../src/services/tasks.js'
import { registerTaskRoutes } from '../src/routes/tasks.js'
import { boardTools } from '../src/mcp/tools/boards.js'
import { taskSearchTools } from '../src/mcp/tools/task-search.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { registerBoardRoutes } from '../src/routes/boards.js'
import type { RouteDeps } from '../src/routes/types.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

// A task an agent run wrote retains that run's prompt in its title and purpose,
// so its reader must satisfy the run's disclosure basis — which the single-task
// read and the task list already enforce. The board task list and the MCP board
// read returned `listBoardTasks` verbatim, so the same private ticket that 404s
// on its own page was listed on the board. The MCP's ticket list is now
// `nessie_task_search` (`nessie_board_get` lists none), held to the same rule.

type Seed = {
  boardId: string
  organizationId: string
  ownerId: string
  projectId: string
  teamId: string
  userIds: string[]
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const short = suffix.slice(0, 8)
  const [owner, author] = await Promise.all([
    prisma.user.create({ data: { displayName: 'Owner', email: `board-owner-${suffix}@example.test` } }),
    prisma.user.create({ data: { displayName: 'Author', email: `board-author-${suffix}@example.test` } }),
  ])
  const organization = await prisma.organization.create({ data: { name: `board-disclosure-${suffix}` } })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: organization.id, role: 'owner', userId: owner.id },
      { organizationId: organization.id, role: 'member', userId: author.id },
    ],
  })
  const project = await prisma.project.create({
    data: { name: `board-project-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({ data: { name: `board-team-${suffix}`, projectId: project.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: owner.id } })
  const base = { organizationId: organization.id, projectId: project.id, teamId: team.id, type: 'standard' as const }
  const publicChannel = await prisma.channel.create({
    data: { ...base, label: `work-${short}`, slug: `work-${short}`, visibility: 'public' },
  })
  const privateChannel = await prisma.channel.create({
    data: { ...base, label: `deal-${short}`, slug: `deal-${short}`, visibility: 'private' },
  })
  await prisma.channelMember.create({ data: { channelId: privateChannel.id, userId: author.id } })
  const thread = await prisma.thread.create({ data: { channelId: publicChannel.id } })
  const agent = await prisma.agent.create({
    data: { name: `board-agent-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id },
  })
  const [privateRun, publicRun] = await Promise.all([
    prisma.run.create({ data: { agentId: agent.id, status: 'completed', threadId: thread.id } }),
    prisma.run.create({ data: { agentId: agent.id, status: 'completed', threadId: thread.id } }),
  ])
  // The private run read the private channel; its outputs inherit that basis.
  await prisma.runBasisScope.create({
    data: { organizationId: organization.id, runId: privateRun.id, scopeId: privateChannel.id, scopeType: 'channel' },
  })
  const board = await prisma.board.create({
    data: {
      isDefault: true,
      name: 'Board',
      organizationId: organization.id,
      position: 0,
      projectId: project.id,
    },
  })
  await prisma.task.createMany({
    data: [
      {
        agentId: agent.id,
        organizationId: organization.id,
        projectId: project.id,
        purpose: 'PRIVATE-BOARD-CANARY',
        runId: privateRun.id,
        status: 'inbox',
        title: 'Private board ticket',
      },
      {
        agentId: agent.id,
        organizationId: organization.id,
        projectId: project.id,
        purpose: 'Public detail',
        runId: publicRun.id,
        status: 'inbox',
        title: 'Public board ticket',
      },
      {
        createdByUserId: owner.id,
        organizationId: organization.id,
        projectId: project.id,
        status: 'inbox',
        title: 'Human board ticket',
      },
    ],
  })
  return {
    boardId: board.id,
    organizationId: organization.id,
    ownerId: owner.id,
    projectId: project.id,
    teamId: team.id,
    userIds: [owner.id, author.id],
  }
}

const actorContextFor = (s: Seed) => ({
  actionContext: { requestId: randomUUID(), uoaIdentity: undefined },
  actor: { actorId: s.ownerId, actorType: 'user', roles: ['owner'] },
  tenant: { organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId },
})

runDatabaseTest('the board task list withholds a run-derived task the viewer may not read', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const app = Fastify()
  t.after(async () => {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: s.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: s.userIds } } })
    await prisma.$disconnect()
  })

  registerBoardRoutes(app, {
    isProjectAccessibleToActor: async () => true,
    prisma,
    requireActorContext: () => actorContextFor(s),
    requireProjectAdmin: async () => true,
  } as unknown as RouteDeps)
  await app.ready()

  const response = await app.inject({
    method: 'GET',
    url: `/api/v1/tasks/projects/${s.projectId}/boards/${s.boardId}/tasks`,
  })
  assert.equal(response.statusCode, 200, response.body)
  const titles = (JSON.parse(response.body).data.tasks as { title: string }[])
    .map((task) => task.title)
    .sort()
  assert.ok(!response.body.includes('PRIVATE-BOARD-CANARY'), 'the private run prompt reached the board')
  assert.deepEqual(titles, ['Human board ticket', 'Public board ticket'])
})

runDatabaseTest('a team member opens public board tickets without joining the project', async t => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const app = Fastify()
  t.after(async () => {
    await app.close()
    await prisma.organization.delete({ where: { id: s.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: s.userIds } } })
    await prisma.$disconnect()
  })
  const actor = actorContextFor(s)
  actor.actor.roles = ['member']
  await prisma.organizationMember.updateMany({
    where: { organizationId: s.organizationId, userId: s.ownerId }, data: { role: 'member' },
  })
  const deps = { prisma, ...createRequestHelpers(prisma), requireActorContext: () => actor,
    requireUserActor: () => true } as unknown as RouteDeps
  registerBoardRoutes(app, deps)
  registerTaskRoutes(app, deps)
  const boardUrl = `/api/v1/tasks/projects/${s.projectId}/boards/${s.boardId}/tasks`
  const response = await app.inject({ url: boardUrl })
  assert.equal(response.statusCode, 200, response.body)
  const cards = response.json().data.tasks as { id: string; title: string; viewerCanEdit: boolean }[]
  assert.deepEqual(cards.map(card => card.title).sort(), ['Human board ticket', 'Public board ticket'])
  assert(cards.every(card => !card.viewerCanEdit))
  const url = `/api/v1/tasks/${cards.find(card => card.title === 'Human board ticket')!.id}`
  const detail = await app.inject({ url })
  assert.equal(detail.statusCode, 200, detail.body)
  assert.equal(detail.json().data.viewerCanEdit, false)
  const write = await app.inject({ method: 'PATCH', url, payload: { title: 'Changed' } })
  assert.equal(write.statusCode, 404, write.body)
  actor.tenant.teamId = randomUUID()
  assert.equal((await app.inject({ url: boardUrl })).statusCode, 404)
  assert.equal((await app.inject({ url })).statusCode, 404)
  actor.tenant.teamId = s.teamId
  await prisma.project.update({ where: { id: s.projectId }, data: { visibility: 'protected' } })
  assert.equal((await app.inject({ url: boardUrl })).statusCode, 404)
  assert.equal((await app.inject({ url })).statusCode, 404)
})

runDatabaseTest('the MCP ticket search withholds the same run-derived task', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: s.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: s.userIds } } })
    await prisma.$disconnect()
  })

  const context = {
    actorContext: actorContextFor(s),
    isProjectAccessibleToActor: async () => true,
    prisma,
    scopes: ['boards_read'],
  } as unknown as McpToolContext
  // The board read lists no tickets any more.
  const boardRead = await boardTools().find((candidate) => candidate.name === 'nessie_board_get')!
    .run(context, { boardId: s.boardId, projectId: s.projectId }) as Record<string, unknown>
  assert.equal('tasks' in boardRead, false)

  // The search reaches the selected team's projects only, so the board's project is the team's.
  await prisma.project.update({ where: { id: s.projectId }, data: { teamId: s.teamId } })
  const search = taskSearchTools()[0]
  const actorContext = AuthorizedActionContextSchema.parse({
    ...context.actorContext,
    actionContext: { requestId: randomUUID(), agentCredentialId: randomUUID() },
  })
  const result = await search.run({ ...context, actorContext, cursorSecret: 'board-disclosure-cursor-secret',
    searchableProjectIds: createRequestHelpers(prisma).searchableProjectIds },
    { boardId: s.boardId }) as { tasks: { title: string }[] }

  assert.ok(!JSON.stringify(result).includes('PRIVATE-BOARD-CANARY'), 'the private run prompt reached the MCP search')
  assert.deepEqual(result.tasks.map((task) => task.title).sort(), ['Human board ticket', 'Public board ticket'])
})

runDatabaseTest('document linked tickets and Related seeds withhold the same run-derived task', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: s.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: s.userIds } } })
    await prisma.$disconnect()
  })

  await prisma.project.update({ where: { id: s.projectId }, data: { teamId: s.teamId } })
  const tasks = await prisma.task.findMany({
    where: { organizationId: s.organizationId },
    select: { id: true, title: true },
  })
  const privateTask = tasks.find((task) => task.title === 'Private board ticket')!
  const publicTask = tasks.find((task) => task.title === 'Public board ticket')!
  const space = await prisma.knowledgeSpace.create({
    data: {
      organizationId: s.organizationId,
      projectId: s.projectId,
      name: 'Board Docs',
      visibility: 'project',
      createdBy: s.ownerId,
    },
  })
  const page = await prisma.knowledgePage.create({
    data: {
      spaceId: space.id,
      organizationId: s.organizationId,
      projectId: s.projectId,
      title: 'Shared spec',
      status: 'published',
      createdBy: s.ownerId,
    },
  })
  await prisma.taskDocumentLink.createMany({
    data: [
      { taskId: privateTask.id, pageId: page.id, createdBy: s.ownerId },
      { taskId: publicTask.id, pageId: page.id, createdBy: s.ownerId },
    ],
  })

  const actorContext = actorContextFor(s)
  const viewer: SpaceViewer = {
    team: { id: s.teamId, projectIds: new Set([s.projectId]) },
    baseEntitled: true,
    bypass: false,
    organizationRole: 'owner',
    uoaMembershipVerified: true,
    userId: s.ownerId,
    projectIds: new Set([s.projectId]),
    visibleAgentIds: new Set(),
  }
  const actor: PersonTaskActor = {
    organizationId: s.organizationId,
    teamId: s.teamId,
    userId: s.ownerId,
    isOrganizationAdmin: true,
  }
  const provider = createNativeKnowledgeProvider(prisma)
  const docContext = {
    prisma,
    provider,
    viewer,
    actor,
    actorContext,
    isTicketReadable: taskReadableBy(prisma, taskViewerOf(actorContext)),
  }

  // Requesting take=2 with 1 private + 1 public linked ticket returns only the 1 public ticket.
  const rows = await readDocumentLinkedTicketRows(docContext, page.id, { take: 2, after: null })
  assert.deepEqual(rows.map((row) => row.taskId), [publicTask.id])

  // Related documentTicketsReader also withholds the private run-derived ticket.
  const relatedDocTickets = await documentTicketsReader(prisma, async () => ({
    prisma, provider, viewer, actor, actorContext,
  })).read({
    viewer: { organizationId: s.organizationId, teamId: s.teamId, userId: s.ownerId },
    seed: { kind: 'document', id: page.id },
    take: 2,
    after: null,
  })
  assert.deepEqual(relatedDocTickets.map((entry) => entry.card.ref.id), [publicTask.id])

  // Related ticket seed denies the private run-derived ticket while admitting the public one.
  const ticketSeed = personRelatedSeeds({
    prisma,
    actor: actorContext,
    personDisplays: { resolve: async () => [] } as never,
    mayReadDocuments: async () => true,
    documentContext: async () => docContext,
  }).find((entry) => entry.kind === 'ticket')!
  const relViewer = { organizationId: s.organizationId, teamId: s.teamId, userId: s.ownerId }
  assert.equal(await ticketSeed.admits(relViewer, { kind: 'ticket', id: privateTask.id }), false)
  assert.equal(await ticketSeed.admits(relViewer, { kind: 'ticket', id: publicTask.id }), true)
})
