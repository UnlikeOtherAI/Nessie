import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { TICKET_WORK_PURPOSE } from '@nessie/schemas'
import { runDatabaseTest } from './support.js'
import { runTicketEvalsReadTool, runTicketEvalsUpdateTool } from '../../src/run/pa-tools/ticket-evals.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

runDatabaseTest('ticket.work evals write as the agent, read back with links, and keep the requester boundary', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Agent evals' } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Agent project' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Agent team' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    const agent = await prisma.agent.create({ data: { organizationId, name: 'Ticket agent', agentKind: 'shared' } })
    const channel = await prisma.channel.create({ data: { organizationId, projectId: project.id,
      slug: 'eval-work', label: 'Work', teamId: team.id,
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
    assert.match((await runTicketEvalsReadTool(context, { ticketId: task.id })).outputPreview, /no evals/)
    await runTicketEvalsUpdateTool(context, { ticketId: task.id, change: { action: 'add', title: 'Smoke test passes',
      description: 'Run the smoke suite.', links: [{ label: 'Runbook', url: '/knowledge-base/spaces/s?pageId=p' }] } })
    const row = await prisma.taskEval.findFirstOrThrow({ where: { taskId: task.id } })
    await runTicketEvalsUpdateTool(context, { ticketId: task.id, change: { action: 'update', evalId: row.id, checked: true } })
    const read = (await runTicketEvalsReadTool(context, { ticketId: task.id })).outputPreview
    assert.match(read, /1 of 1 ticked \(100%\)/)
    assert.match(read, /\[x\] Smoke test passes/)
    assert.match(read, /Link: Runbook — \/knowledge-base\/spaces\/s\?pageId=p/)
    const events = await prisma.taskEvent.findMany({ where: { taskId: task.id, eventType: 'evals_updated' } })
    assert.equal(events.length, 2)
    assert.ok(events.every((event) => (event.payload as { by: string }).by === `agent:${agent.id}`))
    assert.ok(consumed.some((scope) => scope.scopeType === 'project' && scope.scopeId === project.id))
    // What only one person may read never lands on a ticket the whole project reads.
    consumed.push({ scopeType: 'user', scopeId: randomUUID() })
    await assert.rejects(() => runTicketEvalsUpdateTool(context, { ticketId: task.id,
      change: { action: 'update', evalId: row.id, title: 'Private leak' } }), /only one person may read/)
    assert.equal((await prisma.taskEval.findUniqueOrThrow({ where: { id: row.id } })).title, 'Smoke test passes')
    await prisma.agentBinding.deleteMany({ where: { agentId: agent.id, channelId: channel.id } })
    await assert.rejects(() => runTicketEvalsReadTool(context, { ticketId: task.id }), /no longer in a channel/)
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.$disconnect()
  }
})
