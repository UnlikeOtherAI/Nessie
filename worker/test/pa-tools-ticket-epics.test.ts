import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { taskHierarchyRefusalSentence } from '@nessie/schemas'
import { seedBoardTaskTypes } from '@nessie/team-admin'

import { createConsumedSourceSink } from '../src/run/execute/disclosure-basis.js'
import { runTicketSearchTool } from '../src/run/pa-tools/ticket-search.js'
import {
  runTicketCreateTool,
  runTicketIterationSetTool,
  runTicketMoveTool,
  runTicketReadTool,
  runTicketUpdateTool,
} from '../src/run/pa-tools/tickets.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

// Epics through the Personal Assistant's and a peer agent's ticket tools
// (docs/standards/ticket-types-and-epics.md): `parentTicketId` on create and
// update calls the same writer the routes and the MCP tools call, a read says
// where a ticket sits in the tree, the search lists an epic's tickets, and a
// refusal comes back as the sentence every door uses.

const definition = (id: string) => {
  const found = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === id)
  assert.ok(found, `${id} is defined`)
  return found as { description: string; parameters: { properties: Record<string, { description?: string }> } }
}

test('ticket_create, ticket_update and ticket_search say where an epic comes from', () => {
  for (const id of ['ticket_create', 'ticket_update']) {
    assert.match(definition(id).parameters.properties.parentTicketId?.description ?? '', /ticket_board_read marks epic/)
  }
  const search = definition('ticket_search').parameters.properties
  assert.ok(search.typeId && search.isEpic && search.parentTicketId, 'the search narrows by type and epic')
  assert.match(definition('ticket_update').description, /null takes it out/)
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('an agent fills an epic, reads the tree back, searches it and moves a ticket out of it', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const requesterId = randomUUID()
  const projectId = randomUUID()
  const agentId = randomUUID()
  const channelId = randomUUID()
  const teamId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Ticket epics org' } })
    await prisma.user.create({ data: { id: requesterId, displayName: 'Requester', email: `${requesterId}@test.local` } })
    await prisma.organizationMember.create({ data: { organizationId, role: 'member', userId: requesterId } })
    await prisma.project.create({ data: { id: projectId, name: 'Ticket epics project', organizationId } })
    await prisma.projectMember.create({ data: { projectId, userId: requesterId } })
    await prisma.team.create({ data: { id: teamId, name: 'Ticket epics team', projectId } })
    await prisma.agent.create({ data: { id: agentId, name: 'Builder', organizationId } })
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
    await prisma.agentBinding.create({ data: { agentId, channelId } })
    const board = await prisma.board.create({
      data: { projectId, organizationId, name: 'Board', isDefault: true, position: 0 },
      select: { id: true, projectId: true, organizationId: true },
    })
    const dev = await prisma.board.create({
      data: { projectId, organizationId, name: 'Dev', position: 1 },
      select: { id: true, projectId: true, organizationId: true },
    })
    await prisma.boardColumn.create({ data: { boardId: board.id, organizationId, name: 'To do', category: 'todo', position: 0 } })
    const devColumn = await prisma.boardColumn.create({
      data: { boardId: dev.id, organizationId, name: 'To do', category: 'todo', position: 0 },
    })
    await prisma.$transaction(async (tx) => {
      await seedBoardTaskTypes(tx, board)
      await seedBoardTaskTypes(tx, dev)
    })
    const types = Object.fromEntries(
      (await prisma.taskType.findMany({ where: { boardId: board.id }, select: { id: true, name: true } }))
        .map((type) => [type.name, type.id]),
    ) as Record<'Bug' | 'Feature' | 'Epic', string>

    const context = {
      actorContext: {
        actionContext: { requestId: randomUUID() },
        actor: { actorId: requesterId, actorType: 'user', roles: ['member'] },
        tenant: { organizationId, teamId },
      },
      agentId,
      agentKind: 'shared',
      channel: { id: channelId, organizationId, projectId },
      consumedSources: createConsumedSourceSink(),
      ledgerIdentity: null,
      prisma,
      realtimeTransport: { publishWs: async () => undefined },
      run: { id: randomUUID(), interactive: true, messageId: randomUUID(), threadId: randomUUID() },
      toolCallId: randomUUID(),
    } as unknown as BuiltinToolRuntimeContext
    const idOf = (output: string) => {
      const id = /ticketId=([0-9a-f-]{36})/.exec(output)?.[1]
      assert.ok(id, output)
      return id
    }

    const epic = idOf((await runTicketCreateTool(context, { title: 'Payments revamp', typeId: types.Epic })).outputPreview)
    const child = idOf((await runTicketCreateTool(context, {
      title: 'Card form', typeId: types.Feature, parentTicketId: epic,
    })).outputPreview)
    const loose = idOf((await runTicketCreateTool(context, { title: 'Crash on pay', typeId: types.Bug })).outputPreview)
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: child } })).parentTaskId, epic)

    // Where each sits in the tree.
    assert.match((await runTicketReadTool(context, { ticketId: child })).outputPreview,
      new RegExp(`Epic: Payments revamp \\(ticketId=${epic}\\)`))
    const epicRead = (await runTicketReadTool(context, { ticketId: epic })).outputPreview
    assert.match(epicRead, /Tickets in this epic: 0 of 1 done/)
    assert.match(epicRead, new RegExp(`Card form \\| ticketId=${child}`))
    assert.match((await runTicketReadTool(context, { ticketId: loose })).outputPreview, /Epic: none/)

    // Refusals are the sentences every door uses, and change nothing.
    await assert.rejects(
      () => runTicketUpdateTool(context, { ticketId: loose, parentTicketId: child }),
      { message: taskHierarchyRefusalSentence({ error: 'PARENT_NOT_EPIC' }) },
    )
    await assert.rejects(
      () => runTicketUpdateTool(context, { ticketId: epic, typeId: types.Bug }),
      { message: 'This epic holds 1 ticket, so it must keep an epic type. Take its tickets out of it first.' },
    )
    const sprint = await prisma.iteration.create({ data: { projectId, organizationId, name: 'Sprint 1', position: 0 } })
    await assert.rejects(
      () => runTicketIterationSetTool(context, { ticketId: epic, iterationId: sprint.id }),
      { message: taskHierarchyRefusalSentence({ error: 'EPIC_NOT_IN_ITERATION' }) },
    )
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: loose } })).parentTaskId, null)

    // The search: an epic's tickets, epics, and tickets in no epic.
    const search = async (input: Record<string, unknown>) =>
      [...(await runTicketSearchTool(context, input)).outputPreview.matchAll(/ticketId=([0-9a-f-]{36})/g)]
        .map((match) => match[1]).sort()
    assert.deepEqual(await search({ parentTicketId: epic }), [child])
    assert.deepEqual(await search({ isEpic: true }), [epic])
    assert.deepEqual(await search({ parentTicketId: 'none', isEpic: false }), [loose])

    // Joined by update, then out by a move to another board.
    await runTicketUpdateTool(context, { ticketId: loose, parentTicketId: epic })
    assert.deepEqual(await search({ parentTicketId: epic }), [child, loose].sort())
    await assert.rejects(
      () => runTicketMoveTool(context, { ticketId: epic, columnId: devColumn.id }),
      { message: 'This epic holds 2 tickets, so it cannot move to another board. Move its tickets or take them out of it first.' },
    )
    const moved = await runTicketMoveTool(context, { ticketId: loose, columnId: devColumn.id })
    assert.match(moved.outputPreview, new RegExp(`It left its epic \\(ticketId=${epic}\\), which stays on its own board\\.`))
    const out = await runTicketUpdateTool(context, { ticketId: child, parentTicketId: null })
    assert.doesNotMatch(out.outputPreview, /Epic:/)
    assert.deepEqual(await search({ parentTicketId: epic }), [])
  } finally {
    await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: requesterId } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
