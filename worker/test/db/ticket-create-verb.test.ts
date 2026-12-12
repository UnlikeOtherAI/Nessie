import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { seedBoardTaskTypes } from '@nessie/team-admin'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { runTicketCreateTool } from '../../src/run/pa-tools/tickets.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

// `ticket_create` against the one input schema of creating a ticket
// (packages/schemas/src/task-create.ts), which `POST /api/v1/tasks` and
// `nessie_task_create` parse too. The handler used to spell its own arguments,
// so a story's points, the route's name for an epic and a sprint were dropped
// without a word and a cleared due date was stored as 1970. Each now reaches
// the ticket, an invalid one is refused, and the caller and their project are
// settled before the board is read (TK-V5).
// docs/plans/2026-12-09-nessie-ontology/step5-verb-ticket-create.md

const idOf = (output: string): string => {
  const id = /ticketId=([0-9a-f-]{36})/.exec(output)?.[1]
  assert.ok(id, output)
  return id
}

/** The real client, recording every model method a call reaches. */
const recording = (prisma: PrismaClient): { prisma: PrismaClient; touched: string[] } => {
  const touched: string[] = []
  const recorded = new Proxy(prisma, {
    get: (target, model) => {
      if (typeof model !== 'string' || model.startsWith('$') || model.startsWith('_')) return Reflect.get(target, model)
      return new Proxy(Reflect.get(target, model) as object, {
        get: (delegate, method) => {
          const value = Reflect.get(delegate, method)
          if (typeof method !== 'string' || typeof value !== 'function') return value
          return (...args: unknown[]) => {
            touched.push(`${model}.${method}`)
            return (value as (...inner: unknown[]) => unknown).apply(delegate, args)
          }
        },
      })
    },
  }) as PrismaClient
  return { prisma: recorded, touched }
}
/** Reads of the ticket's board, labels, type, epic, sprint or row: the target a refused call must never reach. */
const TARGET_READS = /^(board|boardColumn|taskLabel|taskLabelLink|taskType|iteration|task)\./

type Seed = {
  agentId: string
  assignableAgentId: string
  boardId: string
  channelId: string
  epicType: string
  featureType: string
  iterationId: string
  labelId: string
  organizationId: string
  otherOrganizationId: string
  otherProjectId: string
  projectId: string
  requesterId: string
  secondMemberId: string
  outsiderId: string
  teamId: string
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const [organizationId, projectId, teamId, agentId, assignableAgentId, channelId, requesterId, secondMemberId,
    outsiderId,
    otherOrganizationId, otherProjectId] = Array.from({ length: 11 }, () => randomUUID())
  await prisma.organization.createMany({ data: [{ id: organizationId, name: 'Ticket create verb' },
    { id: otherOrganizationId, name: 'Another organisation' }] })
  await prisma.user.createMany({ data: [requesterId, secondMemberId, outsiderId].map((id) => ({
    id, displayName: id === requesterId ? 'Requester' : id === secondMemberId ? 'Second' : 'Outsider', email: `${id}@test.local` })) })
  await prisma.organizationMember.createMany({ data: [requesterId, secondMemberId, outsiderId].map((userId) => ({
    organizationId, role: 'member', userId })) })
  await prisma.project.createMany({ data: [{ id: projectId, name: 'Board project', organizationId },
    { id: otherProjectId, name: 'Other project', organizationId: otherOrganizationId }] })
  await prisma.projectMember.createMany({
    data: [requesterId, secondMemberId].map((userId) => ({ projectId, userId })) })
  // The team the project is in, which the run's person has selected.
  await prisma.team.create({ data: { id: teamId, name: 'Ticket create team', projectId } })
  await prisma.project.update({ where: { id: projectId }, data: { teamId } })
  await prisma.teamMember.createMany({ data: [requesterId, secondMemberId].map((userId) => ({ teamId, userId, role: 'member' })) })
  await prisma.agent.createMany({ data: [
    { id: agentId, name: 'CTO', organizationId },
    { id: assignableAgentId, name: 'Builder', organizationId, teamId, ownerUserId: requesterId }] })
  await prisma.channel.create({ data: { id: channelId, label: 'project room', slug: `room-${randomUUID()}`,
    organization: { connect: { id: organizationId } }, project: { connect: { id: projectId } },
    team: { connect: { id: teamId } } } })
  await prisma.agentBinding.create({ data: { agentId, channelId } })
  const board = await prisma.board.create({
    data: { projectId, organizationId, name: 'Board', isDefault: true, position: 0 } })
  await prisma.$transaction(async (tx) => { await seedBoardTaskTypes(tx, board) })
  const types = await prisma.taskType.findMany({ where: { boardId: board.id } })
  const iteration = await prisma.iteration.create({ data: { projectId, organizationId, name: 'Sprint 1', position: 0 } })
  const label = await prisma.taskLabel.create({
    data: { boardId: board.id, projectId, organizationId, name: 'bug', normalizedName: 'bug', color: '#112233' } })
  return {
    agentId, assignableAgentId, boardId: board.id, channelId,
    epicType: types.find((type) => type.systemNameKey === 'epic')!.id,
    featureType: types.find((type) => type.systemNameKey === 'feature')!.id,
    iterationId: iteration.id, labelId: label.id, organizationId, otherOrganizationId, otherProjectId, projectId,
    requesterId,
    secondMemberId, outsiderId, teamId,
  }
}

const cleanup = async (prisma: PrismaClient, s: Seed) => {
  await prisma.organization.deleteMany({ where: { id: { in: [s.organizationId, s.otherOrganizationId] } } })
  await prisma.user.deleteMany({ where: { id: { in: [s.requesterId, s.secondMemberId, s.outsiderId] } } })
  await prisma.$disconnect()
}

/** A run's context: the shared agent in its project channel, or the Personal Assistant, as `kind` says. */
const contextFor = (prisma: PrismaClient, s: Seed, kind: 'shared' | 'personal_assistant', userId: string,
  published: { scopes: unknown; event: { event: string; data: unknown } }[] = []) => ({
  actorContext: {
    actionContext: { requestId: randomUUID() },
    actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: s.organizationId, teamId: s.teamId },
  },
  agentId: s.agentId,
  agentKind: kind,
  channel: { id: s.channelId, organizationId: s.organizationId, projectId: kind === 'shared' ? s.projectId : null },
  consumedSources: createConsumedSourceSink(),
  ledgerIdentity: null,
  prisma,
  realtimeTransport: { publishWs: async (scopes: unknown, event: { event: string; data: unknown }) => {
    published.push({ scopes, event }); return {} as never
  } },
  run: { id: randomUUID(), interactive: true, messageId: randomUUID(), threadId: randomUUID() },
  toolCallId: randomUUID(),
}) as unknown as BuiltinToolRuntimeContext

test('every argument of creating a ticket reaches the ticket through ticket_create, which then announces it', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => cleanup(prisma, s))
  const published: { scopes: unknown; event: { event: string; data: unknown } }[] = []
  const context = contextFor(prisma, s, 'shared', s.requesterId, published)
  const epic = idOf((await runTicketCreateTool(context, { title: 'Payments revamp', typeId: s.epicType })).outputPreview)
  const uploads = await Promise.all([0, 1].map(() => prisma.attachment.create({ data: {
    organizationId: s.organizationId, uploaderId: s.requesterId, kind: 'image', mime: 'image/png', filename: 'shot.png',
    sizeBytes: BigInt(10), storageKey: `test/${randomUUID()}`,
  }, select: { id: true } })))

  // No projectId: a shared agent lent the tool works on its channel's project.
  const created = idOf((await runTicketCreateTool(context, {
    title: '  Card form  ', purpose: 'Why', detail: 'How', boardId: s.boardId, parentTicketId: epic, typeId: s.featureType,
    labelIds: [s.labelId], priority: 'high', dueDate: '2026-12-24T10:00:00Z', assigneeUserId: s.secondMemberId,
    assigneeAgentId: s.assignableAgentId, ownerUserId: s.secondMemberId, iterationId: s.iterationId, storyPoints: 3,
    attachmentIds: uploads.map(({ id }) => id),
  })).outputPreview)

  const stored = JSON.parse(JSON.stringify(await prisma.task.findUniqueOrThrow({ where: { id: created } }),
    (_key, value: unknown) => (value instanceof Date ? value.toISOString() : value))) as Record<string, unknown>
  assert.deepEqual(stored, {
    ...stored,
    title: 'Card form', purpose: 'Why', detail: 'How', projectId: s.projectId, boardId: s.boardId, parentTaskId: epic,
    typeId: s.featureType, priority: 'high', dueDate: '2026-12-24T10:00:00.000Z', assigneeUserId: s.secondMemberId,
    assigneeAgentId: s.assignableAgentId, ownerUserId: s.secondMemberId, iterationId: s.iterationId, storyPoints: 3,
    status: 'assigned',
  })
  assert.deepEqual((await prisma.taskLabelLink.findMany({ where: { taskId: created } })).map(({ labelId }) => labelId),
    [s.labelId])
  assert.deepEqual((await prisma.attachment.findMany({ where: { taskId: created } })).map(({ id }) => id).sort(),
    uploads.map(({ id }) => id).sort())
  assert.deepEqual((await prisma.taskEvent.findMany({ where: { taskId: created } }))
    .map(({ eventType }) => eventType).sort(),
    ['attachment_added', 'created', 'labels_changed'])

  // A new ticket reaches every open board of its team, as one made at a screen does.
  assert.deepEqual(published.map(({ event }) => event), [{ event: 'task.updated', data: { taskId: epic, status: 'inbox' } },
    { event: 'task.updated', data: { taskId: created, status: 'assigned' } }])
  for (const { scopes } of published) {
    assert.deepEqual(JSON.parse(JSON.stringify(scopes)), [{ kind: 'team', organizationId: s.organizationId, teamId: s.teamId }])
  }
})

test('the route\'s name for an epic, a sprint and story points are kept, and a cleared due date is none', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => cleanup(prisma, s))
  const context = contextFor(prisma, s, 'personal_assistant', s.requesterId)
  const epic = idOf((await runTicketCreateTool(context, { projectId: s.projectId, title: 'Epic', typeId: s.epicType })).outputPreview)
  const created = idOf((await runTicketCreateTool(context, {
    projectId: s.projectId, title: 'Child', parentTaskId: epic, iterationId: s.iterationId, storyPoints: 8, dueDate: null,
  })).outputPreview)
  const stored = await prisma.task.findUniqueOrThrow({ where: { id: created } })
  assert.deepEqual([stored.parentTaskId, stored.iterationId, stored.storyPoints, stored.dueDate],
    [epic, s.iterationId, 8, null])
})

test('an argument the builtin used to drop is refused now when it is invalid, and makes no ticket', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => cleanup(prisma, s))
  const context = contextFor(prisma, s, 'personal_assistant', s.requesterId)
  for (const arguments_ of [
    { projectId: s.projectId, title: 'x', storyPoints: -1 },
    { projectId: s.projectId, title: 'x', parentTaskId: 'EPIC-1' },
    { projectId: s.projectId, title: '   ' },
    { projectId: s.projectId, title: 'x', parentTaskId: randomUUID(), parentTicketId: randomUUID() },
  ]) {
    await assert.rejects(() => runTicketCreateTool(context, arguments_), { name: 'ZodError' })
  }
  assert.equal(await prisma.task.count({ where: { organizationId: s.organizationId } }), 0)
})

test('TK-V5: ticket_create settles who is asking and their project before it reads the board', async (t) => {
  const prisma = new PrismaClient()
  const record = recording(prisma)
  const s = await seed(record.prisma)
  t.after(() => cleanup(prisma, s))
  // A board that exists and is hidden: another organisation's.
  const otherBoard = await prisma.board.create({
    data: { projectId: s.otherProjectId, organizationId: s.otherOrganizationId, name: 'Other', isDefault: true, position: 0 } })
  const targets = [
    { projectId: s.projectId, boardId: s.boardId },
    { projectId: s.otherProjectId, boardId: otherBoard.id },
    { projectId: randomUUID(), boardId: randomUUID() },
  ]

  // Someone whose organisation membership is not active: refused before any project is read.
  const former = contextFor(record.prisma, s, 'personal_assistant', randomUUID())
  for (const target of targets) {
    record.touched.length = 0
    await assert.rejects(() => runTicketCreateTool(former, { ...target, title: 'x' }),
      { message: 'Your access to this organisation is not active, so I cannot do this on your behalf.' })
    assert.deepEqual([...new Set(record.touched)].sort(), ['organization.findUnique', 'organizationMember.findUnique'])
  }

  // A person who may not open the project: one refusal for a board that exists,
  // one that is hidden and one that is missing, and the board is never read.
  const outsider = contextFor(record.prisma, s, 'personal_assistant', s.outsiderId)
  for (const target of targets) {
    record.touched.length = 0
    await assert.rejects(() => runTicketCreateTool(outsider, { ...target, title: 'x' }),
      { message: 'Project not found. Resolve it with project_list first.' })
    assert.deepEqual(record.touched.filter((call) => TARGET_READS.test(call)), [])
  }

  // A shared agent may work only on the project that owns its channel: once it
  // is known who is asking, nothing else is read for any other project.
  const shared = contextFor(record.prisma, s, 'shared', s.requesterId)
  for (const target of targets.slice(1)) {
    record.touched.length = 0
    await assert.rejects(() => runTicketCreateTool(shared, { ...target, title: 'x' }),
      { message: 'This agent may work only on the project that owns this channel. Omit projectId to use it.' })
    // Who is asking: the agent, the organisation and the person's membership of it.
    assert.deepEqual([...new Set(record.touched)].sort(), ['agent.findUnique', 'organization.findUnique', 'organizationMember.findUnique'])
  }

  // The allow beside the refusals: the same call by a member of the project makes the ticket.
  const member = contextFor(record.prisma, s, 'personal_assistant', s.requesterId)
  const created = idOf((await runTicketCreateTool(member, { projectId: s.projectId, boardId: s.boardId, title: 'Allowed' })).outputPreview)
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: created } })).boardId, s.boardId)
})
