import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { AuthorizedActionContextSchema, TRIGGER_TICKET_DISPATCH_TOPIC, type TaskTicketWorkRecord } from '@nessie/schemas'
import { moveProjectTaskToColumn } from '@nessie/team-admin'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { registerTaskRoutes } from '../src/routes/tasks.js'
import { registerTicketWorkRoutes } from '../src/routes/ticket-work.js'
import type { RouteDeps } from '../src/routes/types.js'
import { getTask } from '../src/services/tasks.js'
import { createCanonicalUoaAuthorityFixture } from './fixtures/canonical-uoa-authority.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

async function boundBoard(t: TestContext, otherExternalTeamId?: string) {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const externalOrgId = randomUUID()
  const externalTeamId = randomUUID()
  const userId = randomUUID()
  const app = Fastify()
  let authority: Awaited<ReturnType<typeof createCanonicalUoaAuthorityFixture>> | undefined
  t.after(async () => {
    await app.close()
    await authority?.close()
    await prisma.queueJob.deleteMany({ where: {
      topic: TRIGGER_TICKET_DISPATCH_TOPIC, payload: { path: ['organizationId'], equals: organizationId },
    } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  })

  await prisma.organization.create({ data: { id: organizationId, externalOrgId, name: null } })
  await prisma.user.create({ data: { id: userId, uoaSub: `uoa-${userId}`, email: null, displayName: null } })
  const project = await prisma.project.create({ data: { organizationId, name: 'Engineering project' } })
  const projectId = project.id
  const team = await prisma.team.create({ data: { projectId, externalOrgId, externalTeamId, name: null } })
  const teamId = team.id
  await prisma.project.update({ where: { id: projectId }, data: { teamId } })
  await prisma.projectMember.create({ data: { projectId, userId } })
  const teams = [{ externalTeamId, name: 'Engineering' },
    ...(otherExternalTeamId ? [{ externalTeamId: otherExternalTeamId, name: 'Support' }] : [])]
  authority = await createCanonicalUoaAuthorityFixture(prisma, {
    externalOrgId, teams,
  }, [{ id: userId, name: 'Board editor', role: 'member' }])
  const { personDisplays, humanAuthority } = authority
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorId: userId, actorType: 'user', roles: ['member'] }, tenant: { organizationId, teamId, projectId },
    actionContext: { requestId: randomUUID(), uoaIdentity: authority.identityFor(userId, externalTeamId) },
  })
  const prepared = await authority.prepare(actor)
  assert.ok(prepared.actorContext)
  const board = await prisma.board.create({ data: { organizationId, projectId, isDefault: true, name: 'Board', position: 0 } })
  const doing = await prisma.boardColumn.create({ data: { organizationId, boardId: board.id,
    category: 'in_progress', name: 'In progress', position: 0 } })
  const agent = await prisma.agent.create({ data: { organizationId, teamId, name: 'CTO', visibility: 'team' } })
  const room = await prisma.channel.create({ data: { organizationId, teamId, projectId, slug: randomUUID(),
    label: 'Engineering', visibility: 'public' } })
  const trigger = await prisma.agentTrigger.create({ data: { type: 'ticket_changed', name: 'Board pickup',
    agentId: agent.id, targetChannelId: room.id, scopeProjectId: projectId, scopeBoardId: board.id,
    config: { boardId: board.id, onAssignment: true, instructions: { general: 'Pick up the ticket.' } } } })
  const helpers = createRequestHelpers(prisma, humanAuthority)
  let viewer = prepared.actorContext
  app.addHook('preHandler', async request => { request.authenticatedWith = 'session' })
  const deps = { ...helpers, humanAuthority, personDisplays, prisma, realtimeHub: { publishWs: async () => {} },
    requireActorContext: () => viewer, requireUserActor: () => true } as unknown as RouteDeps
  registerTicketWorkRoutes(app, deps)
  registerTaskRoutes(app, deps, authority.deps)
  return { prisma, app, authority, organizationId, externalOrgId, teamId, projectId, userId, actor,
    setViewer: (value: typeof viewer) => { viewer = value }, agent, trigger, board, doing, helpers }
}

databaseTest('bound board pickup recovery uses the editor’s selected-team authority in REST and MCP', async t => {
  const { prisma, app, authority: { personDisplays, humanAuthority }, organizationId, teamId, projectId, userId,
    actor, setViewer, agent, trigger, board, helpers } = await boundBoard(t)
  const task = await prisma.task.create({ data: { organizationId, teamId, projectId, boardId: board.id,
    title: 'Spreadsheet rows', status: 'in_progress' } })
  await prisma.agentTriggerDelivery.create({ data: { triggerId: trigger.id, dedupeKey: randomUUID(),
    status: 'skipped', source: 'pickup', payload: { taskId: task.id, taskEventId: randomUUID(),
      eventType: 'column_entered', originKind: 'token', outcome: 'skipped', skipReason: 'token_origin' } } })

  const read = async () => {
    const response = await app.inject({ method: 'GET', url: `/api/v1/tasks/${task.id}/work` })
    assert.equal(response.statusCode, 200, response.body)
    return response.json<{ data: TaskTicketWorkRecord }>().data
  }
  const work = await read()
  assert.equal(work.viewerCanEditBoard, true)
  assert.equal(work.lastSkip?.assignmentAgentId, agent.id)

  // The team MCP endpoint rebuilds the user context. Only its admission can prepare a new receipt.
  const tool = nessieMcpTools().find(item => item.name === 'nessie_task_get')
  assert.ok(tool)
  const visibility = await helpers.taskVisibilityFor(actor)
  const context = { actorContext: actor, prisma, scopes: ['boards_read'], personDisplays, humanAuthority,
    getTask: (id: string) => getTask(prisma, id, organizationId, visibility, userId,
      actor.actionContext.uoaIdentity, personDisplays) } as unknown as McpToolContext
  const pairedRead = async (input: McpToolContext) =>
    await tool.run(input, { taskId: task.id, includeWork: true }) as { work: Pick<TaskTicketWorkRecord, 'lastSkip'> }
  assert.equal((await pairedRead(context)).work.lastSkip?.assignmentAgentId, agent.id)

  setViewer(actor)
  const withoutReceipt = await read()
  assert.equal(withoutReceipt.lastSkip?.reason, 'token_origin')
  assert.equal(withoutReceipt.viewerCanEditBoard, false)
  assert.equal(withoutReceipt.lastSkip?.assignmentAgentId, undefined)
  const withoutAdmission = await pairedRead({ ...context, humanAuthority: undefined })
  assert.equal(withoutAdmission.work.lastSkip?.reason, 'token_origin')
  assert.equal(withoutAdmission.work.lastSkip?.assignmentAgentId, undefined)
  assert.equal(await prisma.agentTicketWork.count({ where: { taskId: task.id } }), 0)
})

databaseTest('bound board entry assigns the pickup agent only for an admitted human session', async t => {
  const otherExternalTeamId = randomUUID()
  const { prisma, app, organizationId, externalOrgId, teamId, projectId, board, doing, agent, trigger, actor,
    userId, authority, setViewer } = await boundBoard(t, otherExternalTeamId)
  const otherProject = await prisma.project.create({ data: { organizationId, name: 'Support project' } })
  const otherTeam = await prisma.team.create({ data: { projectId: otherProject.id, externalOrgId,
    externalTeamId: otherExternalTeamId, name: null } })
  await prisma.project.update({ where: { id: otherProject.id }, data: { teamId: otherTeam.id } })

  const todo = await prisma.boardColumn.create({ data: { organizationId, boardId: board.id,
    category: 'todo', name: 'Intake', position: 1 } })
  await prisma.boardColumn.create({ data: { organizationId, boardId: board.id,
    category: 'review', name: 'Review', position: 2 } })
  await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { config: {
    boardId: board.id, pickup: { assignOnPickup: true, columnIds: [todo.id, doing.id] },
    instructions: { general: 'Pick up the ticket.' },
  } } })

  const reviewTicket = (title: string, assigneeAgentId?: string) => prisma.task.create({ data: {
    organizationId, teamId, projectId, boardId: board.id, status: 'review', title, assigneeAgentId,
  } })
  const post = async (url: string, payload: Record<string, string>, expectedStatus = 200) => {
    const prepared = await authority.prepare(actor)
    assert.ok(prepared.actorContext)
    setViewer(prepared.actorContext)
    const response = await app.inject({ method: 'POST', url, payload })
    assert.equal(response.statusCode, expectedStatus, response.body)
    return response.json<{ data: { id: string } }>().data.id
  }
  const assertAssignment = async (taskId: string, status: 'assigned' | 'in_progress',
    assignee: { assigneeUserId: string } | { assigneeAgentId: string }) => {
    const assigneeUserId = 'assigneeUserId' in assignee ? assignee.assigneeUserId : null
    const assigneeAgentId = 'assigneeAgentId' in assignee ? assignee.assigneeAgentId : null
    assert.deepEqual(await prisma.task.findUniqueOrThrow({ where: { id: taskId },
      select: { status: true, assigneeUserId: true, assigneeAgentId: true } }),
        { status, assigneeUserId, assigneeAgentId })
    const assignments = await prisma.taskEvent.findMany({ where: { taskId, eventType: 'assigned',
      payload: { path: ['reason'], equals: 'assign_on_pickup' } }, select: { payload: true } })
    assert.deepEqual(assignments, assigneeAgentId === agent.id ? [{ payload: { origin: { kind: 'system' }, assigneeUserId: null,
      assigneeAgentId: agent.id, reason: 'assign_on_pickup', triggerId: trigger.id,
      assignmentRevision: 1, assignmentTriggerIds: [] } }] : [])
  }

  await t.test('dragging from Review to In progress', async () => {
    const ticket = await reviewTicket('Move this ticket')
    await post(`/api/v1/tasks/${ticket.id}/move`, { columnId: doing.id })
    await assertAssignment(ticket.id, 'in_progress', { assigneeAgentId: agent.id })
  })
  await t.test('changing status to In progress', async () => {
    const ticket = await reviewTicket('Change this status')
    await post(`/api/v1/tasks/${ticket.id}/transition`, { status: 'in_progress' })
    await assertAssignment(ticket.id, 'in_progress', { assigneeAgentId: agent.id })
  })
  await t.test('creating a ticket directly in Intake', async () => {
    const id = await post('/api/v1/tasks', { title: 'New intake ticket', boardId: board.id, projectId }, 201)
    await assertAssignment(id, 'assigned', { assigneeAgentId: agent.id })
  })
  await t.test('moving an assigned ticket keeps its assignee', async () => {
    const reviewer = await prisma.agent.create({ data: { organizationId, teamId, name: 'Reviewer', visibility: 'team' } })
    const ticket = await reviewTicket('Assigned to reviewer', reviewer.id)
    await post(`/api/v1/tasks/${ticket.id}/move`, { columnId: doing.id })
    await assertAssignment(ticket.id, 'in_progress', { assigneeAgentId: reviewer.id })
  })

  // Exercise the shared move directly so project visibility at the REST boundary
  // cannot mask an authority or origin check missing from the pickup itself.
  const otherActor = AuthorizedActionContextSchema.parse({
    actor: actor.actor, tenant: { organizationId, teamId: otherTeam.id, projectId: otherProject.id },
    actionContext: { requestId: randomUUID(), uoaIdentity: authority.identityFor(userId, otherExternalTeamId) },
  })
  const prepared = await authority.prepare(actor)
  const otherPrepared = await authority.prepare(otherActor)
  assert.ok(prepared.actorContext)
  assert.ok(otherPrepared.actorContext)
  for (const [reason, actorContext, origin] of [
    ['token', prepared.actorContext, { kind: 'token', keyId: randomUUID() }],
    ['agent', prepared.actorContext, { kind: 'agent', agentId: agent.id, runId: randomUUID() }],
    ['missing receipt', actor, { kind: 'session' }],
    ['receipt for another selected team', otherPrepared.actorContext, { kind: 'session' }],
  ] as const) {
    await t.test(`a move with ${reason} keeps the mover assignment`, async () => {
      const ticket = await reviewTicket(reason)
      const result = await moveProjectTaskToColumn(prisma, { taskId: ticket.id, columnId: doing.id, organizationId,
        actorId: userId, actorContext, origin, ...(origin.kind === 'agent' ? { agentId: origin.agentId } : {}) })
      assert.ok(!('error' in result), JSON.stringify(result))
      await assertAssignment(ticket.id, 'in_progress', { assigneeUserId: userId })
    })
  }
})
