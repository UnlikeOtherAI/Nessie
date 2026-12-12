import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { readTaskListPresentation } from '@nessie/schemas'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runTicketListTool } from '../../src/run/pa-tools/tickets.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

// `present: true` posts the tickets a read found as a ticket list card: one
// assistant message whose metadata holds their ids, in the read's order, and
// whose text is the same list in words (docs/standards/agent-cards.md → "A
// ticket list is the fourth presentational pointer").
dbTest('ticket_list present posts the tickets it read as a ticket list, and only when asked', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const requesterId = randomUUID()
  const projectId = randomUUID()
  const teamId = randomUUID()
  const channelId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Ticket list org' } })
    await prisma.user.create({ data: { id: requesterId, displayName: 'Requester', email: `${requesterId}@test.local` } })
    await prisma.organizationMember.create({ data: { organizationId, role: 'member', userId: requesterId } })
    await prisma.project.create({ data: { id: projectId, name: 'Nessie', organizationId } })
    await prisma.projectMember.create({ data: { projectId, userId: requesterId } })
    await prisma.team.create({ data: { id: teamId, name: 'Ticket list team', projectId } })
    await prisma.channel.create({
      data: {
        id: channelId,
        label: 'project room',
        slug: `room-${randomUUID()}`,
        organization: { connect: { id: organizationId } },
        project: { connect: { id: projectId } },
        team: { connect: { id: teamId } },
      },
    })
    const agent = await prisma.agent.create({ data: { name: 'CTO', organizationId } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId } })
    const thread = await prisma.thread.create({ data: { channelId, title: 'board question' } })
    const run = await prisma.run.create({ data: { agentId: agent.id, status: 'running', threadId: thread.id } })
    const inbox = await prisma.task.create({
      data: { organizationId, projectId, title: 'Add case-level grouping', status: 'inbox', priority: 'high' },
    })
    await prisma.task.create({ data: { organizationId, projectId, title: 'Shipped already', status: 'done' } })

    const consumedSources = createConsumedSourceSink()
    const runContext = {
      agent: {
        agentKind: 'shared',
        effort: 'medium',
        executionMode: 'inference',
        id: agent.id,
        model: null,
        name: 'CTO',
        parentAgentId: null,
        provider: null,
        systemPrompt: null,
      },
      boundAgentIds: [agent.id],
      channel: { id: channelId, organizationId, projectId, systemChannelType: null, teamId },
      consumedSources,
      run: { createdAt: new Date(), id: run.id, replyPlacement: null, threadId: thread.id },
      task: { id: randomUUID() },
    } as RunContext
    const published: unknown[] = []
    const context = {
      actorContext: {
        actionContext: { requestId: randomUUID() },
        actor: { actorId: requesterId, actorType: 'user', roles: ['member'] },
        tenant: { organizationId, teamId },
      },
      agentId: agent.id,
      agentKind: 'shared',
      channel: { id: channelId, organizationId, projectId },
      consumedSources,
      ledgerIdentity: null,
      prisma,
      realtimeTransport: { publishWs: async (_scopes: unknown, input: unknown) => { published.push(input) } },
      run: { id: run.id, interactive: true, messageId: randomUUID(), threadId: thread.id },
      runContext,
      toolCallId: randomUUID(),
    } as unknown as BuiltinToolRuntimeContext

    // Without `present` the model reads the list and nothing is posted.
    const quiet = await runTicketListTool(context, { status: 'inbox' })
    assert.match(quiet.outputPreview, new RegExp(`ticketId=${inbox.id}`))
    assert.equal(await prisma.message.count({ where: { threadId: thread.id } }), 0)

    const presented = await runTicketListTool(context, { status: 'inbox', present: true })
    assert.equal(presented.inputSummary, `projectId=${projectId} (presented)`)
    assert.match(presented.outputPreview, /Posted this ticket .* Do not repeat the list/)

    const message = await prisma.message.findFirstOrThrow({ where: { threadId: thread.id } })
    assert.equal(message.role, 'assistant')
    assert.deepEqual(readTaskListPresentation(message.metadata)?.taskIds, [inbox.id])
    assert.equal(message.content, 'Tickets (1)\n- Add case-level grouping (high)')
    assert.equal(published.length, 1)

    // Nothing found is nothing posted.
    await runTicketListTool(context, { status: 'review', present: true })
    assert.equal(await prisma.message.count({ where: { threadId: thread.id } }), 1)
  } finally {
    await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
    await prisma.user.deleteMany({ where: { id: requesterId } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
