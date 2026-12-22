import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { TICKET_WORK_PURPOSE } from '@nessie/schemas'
import { runDatabaseTest } from './support.js'
import { runTicketDependenciesUpdateTool } from '../../src/run/pa-tools/ticket-dependencies.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

runDatabaseTest('a shared agent adds and removes dependencies in its project, and is told why one is refused', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Agent dependencies' } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Agent project', abbreviation: 'SHIP' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Agent team' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    const other = await prisma.project.create({ data: { organizationId, teamId: team.id, name: 'Other project' } })
    const agent = await prisma.agent.create({ data: { organizationId, name: 'Ticket agent', agentKind: 'shared' } })
    const channel = await prisma.channel.create({ data: { organizationId, projectId: project.id,
      slug: 'dependency-work', label: 'Work', teamId: team.id } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
    const make = (projectId: string, title: string) =>
      prisma.task.create({ data: { organizationId, projectId, title } })
    const release = await make(project.id, 'Release')
    const design = await make(project.id, 'Design')
    const review = await make(project.id, 'Review')
    const elsewhere = await make(other.id, 'Elsewhere')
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
    const update = async (ticketId: string, change: Record<string, unknown>) =>
      (await runTicketDependenciesUpdateTool(context, { ticketId, ...change })).outputPreview

    const both = await update(release.id, { addTicketIds: [design.id, review.id] })
    assert.match(both, new RegExp(`SHIP-${design.number} Design \\| ticketId=${design.id} status=`))
    assert.match(both, new RegExp(`SHIP-${review.number} Review`))

    // Design already is what Release waits for: the circle is named, and nothing is stored.
    await assert.rejects(() => update(design.id, { addTicketIds: [release.id] }), /circle/)
    await assert.rejects(() => update(release.id, { addTicketIds: [release.id] }), /cannot depend on itself/)
    // A shared agent stays in its channel's project, and one bad ticket refuses the whole call.
    await assert.rejects(() => update(design.id, { addTicketIds: [review.id, elsewhere.id] }), /that you can read/)
    await assert.rejects(() => update(design.id, {}), /at least one ticket/)
    assert.equal(await prisma.taskDependency.count({ where: { taskId: design.id } }), 0)

    const one = await update(release.id, { removeTicketIds: [review.id] })
    assert.match(one, /Design/)
    assert.doesNotMatch(one, /Review/)
    assert.match(await update(release.id, { removeTicketIds: [design.id] }), /Depends on: nothing/)

    const events = await prisma.taskEvent.findMany({ where: { taskId: release.id, eventType: 'dependencies_changed' } })
    assert.equal(events.length, 3)
    assert.ok(events.every((event) => (event.payload as { by: string }).by === `agent:${agent.id}`))
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.$disconnect()
  }
})
