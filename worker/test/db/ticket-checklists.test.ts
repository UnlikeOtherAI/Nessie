import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { TICKET_WORK_PURPOSE } from '@nessie/schemas'
import { runDatabaseTest } from './support.js'
import { runTicketChecklistApplyTool, runTicketChecklistReadTool,
  runTicketChecklistStepUpdateTool } from '../../src/run/pa-tools/ticket-checklists.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

runDatabaseTest('ticket.work Checklist writes as its agent, preserves disclosure and loses access with its binding', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Agent checklist' } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Agent project' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Agent team' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    const agent = await prisma.agent.create({ data: { organizationId, name: 'Ticket agent', agentKind: 'shared' } })
    const channel = await prisma.channel.create({ data: { organizationId, projectId: project.id,
      slug: 'checklist-work', label: 'Work', teamId: team.id,
    } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
    const task = await prisma.task.create({ data: { organizationId, projectId: project.id, title: 'Ship' } })
    const consumed: Array<{ scopeId: string; scopeType: string }> = []
    const context = {
      prisma, agentId: agent.id, agentKind: 'shared', run: { id: randomUUID() },
      channel: { ...channel, owningTeamId: team.id },
      actorContext: { actor: { actorType: 'agent', actorId: agent.id, roles: [] },
        tenant: { organizationId, teamId: team.id }, actionContext: { purpose: TICKET_WORK_PURPOSE } },
      consumedSources: { add: (scope: { scopeId: string; scopeType: string }) => consumed.push(scope),
        list: () => consumed, hostOutputScopes: () => [], privateConversationSources: () => [], requester: () => null },
      realtimeTransport: { publishWs: async () => undefined },
    } as unknown as BuiltinToolRuntimeContext
    await runTicketChecklistApplyTool(context, { ticketId: task.id, title: 'Release', steps: [{ title: 'Build' }] })
    const list = await prisma.taskChecklist.findUniqueOrThrow({ where: { taskId: task.id }, include: { steps: true } })
    await runTicketChecklistStepUpdateTool(context, { ticketId: task.id,
      change: { action: 'update', stepKey: list.steps[0]!.key, completed: true, result: 'Agent verified' } })
    assert.match((await runTicketChecklistReadTool(context, { ticketId: task.id })).outputPreview, /Agent verified/)
    const events = await prisma.taskEvent.findMany({ where: { taskId: task.id } })
    assert.ok(events.every((event) => (event.payload as { by: string }).by === `agent:${agent.id}`))
    assert.ok(events.every((event) => (event.payload as { origin: { kind: string } }).origin.kind === 'agent'))
    assert.ok(consumed.some((scope) => scope.scopeType === 'project' && scope.scopeId === project.id))
    consumed.push({ scopeType: 'user', scopeId: randomUUID() })
    await assert.rejects(() => runTicketChecklistStepUpdateTool(context, { ticketId: task.id,
      change: { action: 'rename', title: 'Private leak' } }), /only one person may read/)
    assert.equal((await prisma.taskChecklist.findUniqueOrThrow({ where: { taskId: task.id } })).title, 'Release')
    await prisma.agentBinding.deleteMany({ where: { agentId: agent.id, channelId: channel.id } })
    await assert.rejects(() => runTicketChecklistReadTool(context, { ticketId: task.id }), /no longer in a channel/)
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.$disconnect()
  }
})
