import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { AuthorizedActionContextSchema, type TaskTicketWorkRecord } from '@nessie/schemas'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { registerTicketWorkRoutes } from '../src/routes/ticket-work.js'
import type { RouteDeps } from '../src/routes/types.js'
import { getTask } from '../src/services/tasks.js'
import { createCanonicalUoaAuthorityFixture } from './fixtures/canonical-uoa-authority.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('bound board pickup recovery uses the editor’s selected-team authority in REST and MCP', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const externalOrgId = randomUUID()
  const externalTeamId = randomUUID()
  const userId = randomUUID()
  const app = Fastify()
  let authority: Awaited<ReturnType<typeof createCanonicalUoaAuthorityFixture>> | undefined
  try {
    await prisma.organization.create({ data: { id: organizationId, externalOrgId, name: null } })
    await prisma.user.create({ data: { id: userId, uoaSub: `uoa-${userId}`, email: null, displayName: null } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Engineering project' } })
    const projectId = project.id
    const team = await prisma.team.create({ data: { projectId, externalOrgId, externalTeamId, name: null } })
    const teamId = team.id
    await prisma.project.update({ where: { id: projectId }, data: { teamId } })
    await prisma.projectMember.create({ data: { projectId, userId } })
    authority = await createCanonicalUoaAuthorityFixture(prisma, {
      externalOrgId, teams: [{ externalTeamId, name: 'Engineering' }],
    }, [{ id: userId, name: 'Board editor', role: 'member' }])
    const { personDisplays, humanAuthority } = authority
    const actor = AuthorizedActionContextSchema.parse({
      actor: { actorId: userId, actorType: 'user', roles: ['member'] }, tenant: { organizationId, teamId, projectId },
      actionContext: { requestId: randomUUID(), uoaIdentity: authority.identityFor(userId, externalTeamId) },
    })
    const prepared = await authority.prepare(actor)
    assert.ok(prepared.actorContext)
    let viewer = prepared.actorContext
    const board = await prisma.board.create({ data: { organizationId, projectId, isDefault: true, name: 'Board', position: 0 } })
    await prisma.boardColumn.create({ data: { organizationId, boardId: board.id,
      category: 'in_progress', name: 'In progress', position: 0 } })
    const agent = await prisma.agent.create({ data: { organizationId, teamId, name: 'CTO', visibility: 'team' } })
    const room = await prisma.channel.create({ data: { organizationId, teamId, projectId, slug: randomUUID(),
      label: 'Engineering', visibility: 'public' } })
    const trigger = await prisma.agentTrigger.create({ data: { type: 'ticket_changed', name: 'Board pickup',
      agentId: agent.id, targetChannelId: room.id, scopeProjectId: projectId, scopeBoardId: board.id,
      config: { boardId: board.id, onAssignment: true, instructions: { general: 'Pick up the ticket.' } } } })
    const task = await prisma.task.create({ data: { organizationId, teamId, projectId, boardId: board.id,
      title: 'Spreadsheet rows', status: 'in_progress' } })
    await prisma.agentTriggerDelivery.create({ data: { triggerId: trigger.id, dedupeKey: randomUUID(),
      status: 'skipped', source: 'pickup', payload: { taskId: task.id, taskEventId: randomUUID(),
        eventType: 'column_entered', originKind: 'token', outcome: 'skipped', skipReason: 'token_origin' } } })

    const helpers = createRequestHelpers(prisma)
    registerTicketWorkRoutes(app, { ...helpers, humanAuthority, personDisplays, prisma,
      requireActorContext: () => viewer, requireUserActor: () => true } as unknown as RouteDeps)
    const read = async () => {
      const response = await app.inject({ method: 'GET', url: `/api/tasks/${task.id}/work` })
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

    viewer = actor
    const withoutReceipt = await read()
    assert.equal(withoutReceipt.lastSkip?.reason, 'token_origin')
    assert.equal(withoutReceipt.viewerCanEditBoard, false)
    assert.equal(withoutReceipt.lastSkip?.assignmentAgentId, undefined)
    const withoutAdmission = await pairedRead({ ...context, humanAuthority: undefined })
    assert.equal(withoutAdmission.work.lastSkip?.reason, 'token_origin')
    assert.equal(withoutAdmission.work.lastSkip?.assignmentAgentId, undefined)
    assert.equal(await prisma.agentTicketWork.count({ where: { taskId: task.id } }), 0)
  } finally {
    await app.close()
    await authority?.close()
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})
