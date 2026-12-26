import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { seedBoardTaskTypes, type ProjectTaskRecord } from '@nessie/team-admin'

import { createConsumedSourceSink } from '../src/run/execute/disclosure-basis.js'
import { ticketLine } from '../src/run/pa-tools/ticket-context.js'
import { formatBoardTypeLines, ticketTypeLine } from '../src/run/pa-tools/ticket-hierarchy-lines.js'
import {
  runTicketBoardReadTool,
  runTicketCreateTool,
  runTicketReadTool,
  runTicketUpdateTool,
} from '../src/run/pa-tools/tickets.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

// A ticket's type through the Personal Assistant's and a peer agent's ticket
// tools (docs/standards/ticket-types-and-epics.md): `typeId` on create and
// update calls the same functions the task routes call, a board read names
// the board's types with their ids, every list line leads with the type, and
// a refusal comes back as a sentence that names what to read instead.

test('ticket_create and ticket_update take a typeId; the board read is where it comes from', () => {
  for (const id of ['ticket_create', 'ticket_update']) {
    const definition = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === id)
    const properties = (definition?.parameters as { properties: Record<string, { description?: string }> }).properties
    assert.match(properties.typeId?.description ?? '', /ticket_board_read/, `${id} names where a typeId comes from`)
  }
  const board = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === 'ticket_board_read')
  assert.match(board?.description ?? '', /ticket types/)
})

test('a ticket line leads with its type, and a board names its types with their ids', () => {
  const ticket = {
    id: 'ticket-1', title: 'Login fails', status: 'inbox', priority: 'high', assigneeName: null, dueDate: null,
    type: { id: 'type-1', name: 'Bug', systemNameKey: 'bug', role: 'standard', color: '#ef4444', icon: 'bug' },
  } as unknown as ProjectTaskRecord
  assert.match(ticketLine(ticket), /^- \[Bug\] Login fails \| ticketId=ticket-1/)
  assert.match(ticketLine({ ...ticket, type: null }), /^- Login fails \| ticketId=ticket-1/)
  assert.equal(ticketTypeLine(ticket), 'Type: Bug (typeId=type-1)')
  assert.equal(ticketTypeLine({ type: null }), 'Type: none')
  assert.deepEqual(
    formatBoardTypeLines([
      { id: 'b', name: 'Bug', role: 'standard' },
      { id: 'e', name: 'Epic', role: 'epic' },
    ]),
    ['  Types: Bug (typeId=b), Epic (typeId=e, epic)'],
  )
  assert.deepEqual(formatBoardTypeLines([]), ['  Types: none'])
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('an agent reads a board\'s types, sets one on a ticket, and is told when it is another board\'s', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const requesterId = randomUUID()
  const projectId = randomUUID()
  const agentId = randomUUID()
  const channelId = randomUUID()
  const teamId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Ticket types org' } })
    await prisma.user.create({ data: { id: requesterId, displayName: 'Requester', email: `${requesterId}@test.local` } })
    await prisma.organizationMember.create({ data: { organizationId, role: 'member', userId: requesterId } })
    await prisma.project.create({ data: { id: projectId, name: 'Ticket types project', organizationId } })
    await prisma.projectMember.create({ data: { projectId, userId: requesterId } })
    await prisma.team.create({ data: { id: teamId, name: 'Ticket types team', projectId } })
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
    await prisma.$transaction(async (tx) => {
      await seedBoardTaskTypes(tx, board)
      await seedBoardTaskTypes(tx, dev)
    })
    const typeIds = async (boardId: string) => Object.fromEntries(
      (await prisma.taskType.findMany({ where: { boardId }, select: { id: true, name: true } }))
        .map((type) => [type.name, type.id]),
    ) as Record<'Bug' | 'Feature' | 'Epic', string>
    const types = await typeIds(board.id)
    const devTypes = await typeIds(dev.id)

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

    const read = await runTicketBoardReadTool(context, {})
    assert.match(
      read.outputPreview,
      new RegExp(`Types: Bug \\(typeId=${types.Bug}\\), Feature \\(typeId=${types.Feature}\\), Epic \\(typeId=${types.Epic}, epic\\)`),
    )
    assert.match(read.outputPreview, new RegExp(`Bug \\(typeId=${devTypes.Bug}\\)`), 'each board names its own')

    const created = await runTicketCreateTool(context, { title: 'Crash on save', typeId: types.Bug })
    assert.match(created.outputPreview, /- \[Bug\] Crash on save \| ticketId=/)
    const ticketId = /ticketId=([0-9a-f-]{36})/.exec(created.outputPreview)?.[1]
    assert.ok(ticketId)
    await assert.rejects(
      () => runTicketCreateTool(context, { title: 'Wrong board', typeId: devTypes.Bug }),
      /not one of the types of this ticket's board\. Read the board's types with ticket_board_read/,
    )

    const updated = await runTicketUpdateTool(context, { ticketId, typeId: types.Feature })
    assert.match(updated.outputPreview, /- \[Feature\] Crash on save/)
    assert.match((await runTicketReadTool(context, { ticketId })).outputPreview, new RegExp(`Type: Feature \\(typeId=${types.Feature}\\)`))
    await assert.rejects(
      () => runTicketUpdateTool(context, { ticketId, typeId: devTypes.Feature }),
      /not one of the types of this ticket's board/,
    )
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: ticketId } })).typeId, types.Feature, 'a refusal changes nothing')

    const cleared = await runTicketUpdateTool(context, { ticketId, typeId: null })
    assert.match(cleared.outputPreview, /- Crash on save \| ticketId=/)
    const readBack = (await runTicketReadTool(context, { ticketId })).outputPreview
    assert.match(readBack, /Type: none/)
    assert.match(readBack, /Pull requests: none linked/)
    // Work on the ticket opened a pull request that has merged since.
    const thread = await prisma.thread.create({ data: { channelId, agentId, startedByUserId: requesterId } })
    await prisma.agentTicketWork.create({ data: {
      organizationId, agentId, taskId: ticketId, projectId, threadId: thread.id, status: 'active',
      pullRequestUrl: 'https://example.test/pull/7', lastPrState: 'MERGED', prSeenAt: new Date('2026-12-26T03:19:01Z'),
    } })
    assert.match((await runTicketReadTool(context, { ticketId })).outputPreview,
      /Pull requests:\n- https:\/\/example\.test\/pull\/7 \| merged, seen 2026-12-26T03:19Z/)
    // The history says the agent made the change, for the person who asked.
    const history = await prisma.taskEvent.findMany({
      where: { taskId: ticketId, eventType: 'type_changed' }, orderBy: { createdAt: 'asc' },
    })
    assert.deepEqual(history.map((event) => {
      const payload = event.payload as { by?: string; from: string | null; to: string | null; origin: { kind: string } }
      return [payload.by, payload.origin.kind, payload.from, payload.to]
    }), [
      [requesterId, 'agent', types.Bug, types.Feature],
      [requesterId, 'agent', types.Feature, null],
    ])
  } finally {
    await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: requesterId } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
