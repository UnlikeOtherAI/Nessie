import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { TICKET_WORK_PURPOSE } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { PEER_PROJECT_TOOL_IDS } from '../../src/run/execute/run-tool-admission.js'
import { TICKET_WORK_PROJECT_TOOL_IDS } from '../../src/run/execute/ticket-work-setup.js'
import { runTicketActivityTool } from '../../src/run/pa-tools/ticket-activity.js'
import { dispatchTicketTool } from '../../src/run/ticket-tool-dispatch.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runDatabaseTest } from './support.js'
import { newTask as newTicketWorkTask, seedTicketWork, SESSION, type TicketWorkSeed } from './ticket-work-fixture.js'

/**
 * `ticket_activity` for an agent (docs/standards/history-reads.md): the same
 * page the browser's Activity tab reads, with the run's consumed-source sink
 * fed for what it returns. The sink is what stops an agent reading a project's
 * history in one room and repeating it in another, so every case here is also
 * about what was stamped and what was not.
 */
type Room = { id: string; projectId: string; teamId: string }

/** The Personal Assistant on its owner's live turn, with `room`'s team selected. */
const assistant = (prisma: PrismaClient, s: TicketWorkSeed, userId: string, room: Room) => {
  const consumedSources = createConsumedSourceSink()
  const context = {
    actorContext: {
      actor: { actorId: userId, actorType: 'user', roles: ['member'] },
      actionContext: { requestId: randomUUID(), teamId: room.teamId },
      tenant: { organizationId: s.organizationId, teamId: room.teamId },
    },
    agentId: s.agentId,
    agentKind: 'personal_assistant',
    channel: { ...room, organizationId: s.organizationId, owningTeamId: room.teamId },
    consumedSources,
    ledgerIdentity: null,
    personDisplays: createLivePersonDisplayResolver(),
    prisma,
    realtimeTransport: { publishWs: async () => undefined },
    run: { id: randomUUID(), interactive: true, messageId: randomUUID(), threadId: randomUUID() },
    toolCallId: randomUUID(),
  } as unknown as BuiltinToolRuntimeContext
  return { context, stamps: () => consumedSources.list().map((scope) => `${scope.scopeType}:${scope.scopeId}`).sort() }
}

/** A stored change at a fixed time, so order is decided by the fixture and not by the clock. */
const change = (prisma: PrismaClient, s: TicketWorkSeed, taskId: string, eventType: string, minute: number,
  payload: Record<string, unknown> = {}) => prisma.taskEvent.create({ data: { taskId, eventType,
    payload: { by: s.editorId, origin: SESSION, ...payload }, createdAt: new Date(Date.UTC(2026, 11, 1, 9, minute)) },
  select: { id: true } })

/** Another project with one column and one ticket; the given people are its members. */
const sideProject = async (prisma: PrismaClient, s: TicketWorkSeed, name: string, members: string[]) => {
  const project = await prisma.project.create({ data: { name, organizationId: s.organizationId, teamId: s.teamId } })
  const board = await prisma.board.create({ data: { projectId: project.id, organizationId: s.organizationId,
    name, isDefault: true, position: 0 } })
  const column = await prisma.boardColumn.create({ data: { boardId: board.id, organizationId: s.organizationId,
    name: `${name} column`, category: 'todo', position: 0 } })
  if (members.length) {
    await prisma.projectMember.createMany({ data: members.map((userId) => ({ projectId: project.id, userId })) })
  }
  const ticket = await prisma.task.create({ data: { organizationId: s.organizationId, projectId: project.id, title: `${name} ticket` } })
  return { projectId: project.id, columnId: column.id, ticketId: ticket.id }
}

/** A ticket whose creation is the oldest change, as the fixed times of the changes below assume. */
const newTask = async (...args: Parameters<typeof newTicketWorkTask>) => {
  const task = await newTicketWorkTask(...args)
  await args[0].taskEvent.updateMany({ where: { taskId: task.id, eventType: 'created' },
    data: { createdAt: new Date(Date.UTC(2026, 11, 1, 8)) } })
  return task
}

const NOT_FOUND = /Ticket not found\. Resolve it with ticket_list first\./

runDatabaseTest('ticket_activity reads what the person may read and stamps the project before anything reaches the model', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const ticketId = (await newTask(prisma, s, { title: 'Fix login redirect' })).id
  await prisma.taskEvent.create({ data: { taskId: ticketId, eventType: 'run.timing', payload: { stage: 'think' } } })
  const run = assistant(prisma, s, s.editorId, { id: s.channelId, projectId: s.projectId, teamId: s.teamId })

  const result = await dispatchTicketTool('ticket_activity', { ticketId }, run.context, `ticketId=${ticketId}`)
  assert.equal(result.success, true, result.output)
  assert.match(result.output, /Activity on ticket Fix login redirect/)
  assert.match(result.output, /created the ticket/)
  assert.match(
    result.output,
    /End of history: nothing older is on record\. Changes are kept for as long as the ticket exists\./,
  )
  assert.doesNotMatch(result.output, /run\.timing/, "a run's own row is not ticket activity")
  assert.deepEqual(run.stamps(), [`project:${s.projectId}`])
})

runDatabaseTest('a hidden change ends the answer with the line the model must not drop, and its project is never stamped', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const ticketId = (await newTask(prisma, s)).id
  const vault = await sideProject(prisma, s, 'Vault', [])
  await change(prisma, s, ticketId, 'column_entered', 1, { fromColumnId: vault.columnId, toColumnId: s.columns.inProgress })
  await change(prisma, s, ticketId, 'priority_changed', 2, { from: 'low', to: 'high' })
  const run = assistant(prisma, s, s.editorId, { id: s.channelId, projectId: s.projectId, teamId: s.teamId })

  const result = await runTicketActivityTool(run.context, { ticketId })
  assert.match(result.outputPreview, /1\. .*priority from low to high/)
  assert.match(result.outputPreview,
    /History stops here: an older change names something you can no longer read or that no longer exists\. /)
  assert.match(result.outputPreview, /Do not report that nothing happened before this point\./)
  assert.doesNotMatch(result.outputPreview, /End of history/)
  assert.ok(!result.outputPreview.includes('Vault'), 'the withheld change is not in the answer')
  assert.deepEqual(run.stamps(), [`project:${s.projectId}`])
})

runDatabaseTest('only the projects of returned changes are stamped, and a page names the other project a change came from', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const ticketId = (await newTask(prisma, s)).id
  // A project the editor also reads: its column may be named to the run, and then must be stamped.
  const ops = await sideProject(prisma, s, 'Ops', [s.editorId])
  await change(prisma, s, ticketId, 'column_entered', 1, { fromColumnId: ops.columnId, toColumnId: s.columns.inProgress })
  await change(prisma, s, ticketId, 'detail_edited', 2, { detailSha256: 'a', previousDetailSha256: 'b' })
  const room = { id: s.channelId, projectId: s.projectId, teamId: s.teamId }

  const first = assistant(prisma, s, s.editorId, room)
  const page = await runTicketActivityTool(first.context, { ticketId, limit: 1 })
  assert.match(page.outputPreview, /edited the description/)
  assert.ok(!page.outputPreview.includes('Ops column'), 'the move is on the next page')
  assert.deepEqual(first.stamps(), [`project:${s.projectId}`], 'a project is stamped only once a returned change names it')
  const next = page.outputPreview.match(/More: pass before=(\S+) for older changes\./)?.[1]
  assert.ok(next)

  const older = assistant(prisma, s, s.editorId, room)
  const rest = await runTicketActivityTool(older.context, { ticketId, limit: 1, before: next })
  assert.match(rest.outputPreview, /moved the ticket from "Ops column" to "In progress"/)
  assert.deepEqual(older.stamps(), [`project:${ops.projectId}`, `project:${s.projectId}`].sort())
  assert.deepEqual(first.stamps(), [`project:${s.projectId}`], 'one run’s sink is never another’s')
})

runDatabaseTest('a missing, hidden and foreign ticket are one answer with nothing stamped; a cursor is refused; a run with nobody behind it is refused', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const ticketId = (await newTask(prisma, s)).id
  const vault = await sideProject(prisma, s, 'Vault', [])
  const run = assistant(prisma, s, s.editorId, { id: s.channelId, projectId: s.projectId, teamId: s.teamId })

  for (const id of [vault.ticketId, randomUUID(), '00000000-0000-4000-8000-000000000000']) {
    await assert.rejects(runTicketActivityTool(run.context, { ticketId: id }), NOT_FOUND, id)
  }
  assert.deepEqual(run.stamps(), [], 'a refused read stamps nothing')
  await assert.rejects(runTicketActivityTool(run.context, { ticketId: vault.ticketId, before: 'garbage' }), NOT_FOUND,
    'the ticket is admitted before its cursor is read')
  await assert.rejects(runTicketActivityTool(run.context, { ticketId, before: 'garbage' }),
    /That before cursor is not one ticket_activity returned\./)
  await assert.rejects(runTicketActivityTool(run.context, { ticketId, limit: 0 }), /limit/)

  // `ticket.work` acts as the agent with no person to resolve the journal's names under.
  const unattended = {
    ...run.context,
    actorContext: {
      ...run.context.actorContext,
      actor: { actorId: s.agentId, actorType: 'agent', roles: ['system'] },
      actionContext: { purpose: TICKET_WORK_PURPOSE, requestId: randomUUID() },
    },
    agentKind: 'shared',
    consumedSources: createConsumedSourceSink(),
  } as unknown as BuiltinToolRuntimeContext
  await assert.rejects(runTicketActivityTool(unattended, { ticketId }),
    /ticket_activity needs a person behind the run, and this run has none\./)
})

runDatabaseTest('the team boundary holds in both directions, for the organisation owner with either team selected', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  const people: string[] = []
  const person = async (name: string, role: 'member' | 'owner') => {
    const user = await prisma.user.create({ data: { displayName: name, email: `${name}-${randomUUID()}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId: s.organizationId, userId: user.id, role } })
    people.push(user.id)
    return user.id
  }
  t.after(async () => {
    await s.cleanup()
    await prisma.user.deleteMany({ where: { id: { in: people } } })
    await prisma.$disconnect()
  })
  const [dev, owen] = await Promise.all([person('Dev', 'member'), person('Owen', 'owner')])
  const inA = (await newTask(prisma, s)).id
  const bravo = await sideProject(prisma, s, 'Bravo', [dev])
  const teamB = await prisma.team.create({ data: { name: `Bravo ${randomUUID()}`, projectId: bravo.projectId } })
  await prisma.project.update({ where: { id: bravo.projectId }, data: { teamId: teamB.id } })
  const roomB = await prisma.channel.create({ data: { label: 'bravo', slug: `bravo-${randomUUID()}`,
    organization: { connect: { id: s.organizationId } }, project: { connect: { id: bravo.projectId } },
    team: { connect: { id: teamB.id } } } })
  const a: Room = { id: s.channelId, projectId: s.projectId, teamId: s.teamId }
  const b: Room = { id: roomB.id, projectId: bravo.projectId, teamId: teamB.id }

  // Nothing from team B in team A's answer and the reverse, for Owen with either team selected too.
  const refused: Array<[string, string, Room, string]> = [
    ['the editor, team A', s.editorId, a, bravo.ticketId], ['Dev, team B', dev, b, inA],
    ['Owen, team A selected', owen, a, bravo.ticketId], ['Owen, team B selected', owen, b, inA],
  ]
  for (const [reader, userId, room, ticket] of refused) {
    const run = assistant(prisma, s, userId, room)
    await assert.rejects(runTicketActivityTool(run.context, { ticketId: ticket }), NOT_FOUND, reader)
    assert.deepEqual(run.stamps(), [], reader)
  }
  const allowed: Array<[string, string, Room, string, string[]]> = [
    ['the editor, team A', s.editorId, a, inA, [`project:${s.projectId}`]],
    ['Dev, team B', dev, b, bravo.ticketId, [`project:${bravo.projectId}`]],
    // An owner reaches every project of the selected team by role, so no project basis is applied.
    ['Owen, team A selected', owen, a, inA, []], ['Owen, team B selected', owen, b, bravo.ticketId, []],
  ]
  for (const [reader, userId, room, ticket, stamps] of allowed) {
    const run = assistant(prisma, s, userId, room)
    const res = await runTicketActivityTool(run.context, { ticketId: ticket })
    assert.match(res.outputPreview, /Activity on ticket/, reader)
    assert.deepEqual(run.stamps(), stamps, reader)
  }
  // Losing the project is the next read refusing.
  await prisma.projectMember.deleteMany({ where: { projectId: s.projectId, userId: s.editorId } })
  await assert.rejects(runTicketActivityTool(assistant(prisma, s, s.editorId, a).context, { ticketId: inA }), NOT_FOUND)
})

test('ticket_activity is the Personal Assistant’s own: a safe projects tool no shared agent is lent', () => {
  const definition = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === 'ticket_activity')
  assert.ok(definition)
  assert.equal(definition.category, 'projects')
  assert.equal(definition.safe, true)
  assert.equal(definition.personalAssistantOnly, true)
  assert.notEqual(definition.projectDelegatedOnly, true)
  assert.equal(PEER_PROJECT_TOOL_IDS.has('ticket_activity'), false)
  assert.equal(TICKET_WORK_PROJECT_TOOL_IDS.has('ticket_activity'), false)
})
