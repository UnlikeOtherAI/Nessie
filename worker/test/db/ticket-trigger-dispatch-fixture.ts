import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { localFixtureAdmission, prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import type { NormalisedItem } from '@nessie/board-sources'
import {
  AuthorizedActionContextSchema,
  TRIGGER_TICKET_DISPATCH_TOPIC,
  TriggerTicketDispatchJobPayloadSchema,
  type TaskEventOrigin,
} from '@nessie/schemas'
import { captureScheduledLaunchOrigin, createProjectTask, moveProjectTaskToColumn } from '@nessie/team-admin'

import { dispatchTicketEvent } from '../../src/control/ticket-trigger-dispatch.js'
import type { TicketWorkSeam } from '../../src/control/ticket-work-seam.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

export const SESSION: TaskEventOrigin = { kind: 'session' }

export const recordingSeam = () => {
  const calls: Array<{ op: 'start' | 'wake'; input: Record<string, unknown> }> = []
  const seam: TicketWorkSeam = {
    startTicketWork: async (_tx, input) => {
      calls.push({ op: 'start', input: input as unknown as Record<string, unknown> })
      return { outcome: 'started', workId: randomUUID() }
    },
    wakeTicketWork: async (_tx, input) => {
      calls.push({ op: 'wake', input: input as unknown as Record<string, unknown> })
      return { outcome: 'woken', workId: input.workId }
    },
  }
  return { calls, seam }
}

export const seed = async (
  prisma: PrismaClient,
  options: { pickup?: 'backlog+inProgress' | 'inProgress'; includeSourceEvents?: boolean } = {},
) => {
  const suffix = randomUUID()
  const [editor, outsider] = await Promise.all(['editor', 'outsider'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `dispatch-${name}-${suffix}@example.test` } })))
  const organization = await prisma.organization.create({ data: { name: `dispatch-${suffix}` } })
  await prisma.organizationMember.createMany({
    data: [editor!, outsider!].map((user) => ({ organizationId: organization.id, userId: user.id, role: 'member' })),
  })
  const project = await prisma.project.create({ data: { name: `dispatch-${suffix}`, organizationId: organization.id } })
  // Only the editor is a project member: the outsider can reach a ticket
  // assigned to them, but cannot edit the board.
  await prisma.projectMember.create({ data: { projectId: project.id, userId: editor!.id } })
  const team = await prisma.team.create({ data: { name: `dispatch-${suffix}`, projectId: project.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: editor!.id } })
  const board = await prisma.board.create({
    data: { projectId: project.id, organizationId: organization.id, name: 'Engineering', isDefault: true, position: 0 },
  })
  const column = async (name: string, category: 'todo' | 'in_progress' | 'review' | 'done', position: number) =>
    (await prisma.boardColumn.create({
      data: { boardId: board.id, organizationId: organization.id, name, category, position },
    })).id
  const columns = {
    backlog: await column('Backlog', 'todo', 0),
    inProgress: await column('In progress', 'in_progress', 1),
    review: await column('Review', 'review', 2),
    done: await column('Done', 'done', 3),
  }
  const agent = await prisma.agent.create({ data: { name: `cto-${suffix}`, organizationId: organization.id } })
  const channel = await prisma.channel.create({
    data: {
      label: 'engineering',
      slug: `engineering-${suffix}`,
      organization: { connect: { id: organization.id } },
      project: { connect: { id: project.id } },
      team: { connect: { id: team.id } },
    },
  })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'NES-1 Fix login' } })
  const connection = await prisma.boardSourceConnection.create({
    data: {
      organizationId: organization.id,
      ownerUserId: editor!.id,
      provider: 'linear',
      externalAccountId: `acct-${suffix}`,
      externalTenantId: `org-${suffix}`,
    },
  })
  const source = await prisma.boardSource.create({
    data: {
      projectId: project.id,
      organizationId: organization.id,
      connectionId: connection.id,
      provider: 'linear',
      name: 'Linear',
      container: { teamId: 'team-1' },
      containerKey: `team-${suffix}`,
      createdByUserId: editor!.id,
    },
  })
  const pickupColumnIds = options.pickup === 'backlog+inProgress'
    ? [columns.backlog, columns.inProgress]
    : [columns.inProgress]
  const actorContext = await prepareLocalFixtureActor(prisma, AuthorizedActionContextSchema.parse({
    actor: { actorId: editor!.id, actorType: 'user', roles: ['member'] },
    actionContext: { requestId: randomUUID() },
    tenant: { organizationId: organization.id, teamId: team.id },
  }))
  const capture = captureScheduledLaunchOrigin({ actorContext, ledgerSigningConfigured: false })
  if (capture.kind !== 'captured') throw new Error('The dispatch fixture needs its original editor')
  const trigger = await prisma.agentTrigger.create({
    data: {
      agentId: agent.id,
      type: 'ticket_changed',
      targetChannelId: channel.id,
      scopeProjectId: project.id,
      scopeBoardId: board.id,
      config: {
        boardId: board.id,
        pickup: { columnIds: pickupColumnIds },
        follow: { includeSourceEvents: options.includeSourceEvents ?? false },
        authorUserId: editor!.id,
        authorizerOrigin: capture.launchOrigin,
      },
    },
  })
  return {
    organizationId: organization.id,
    projectId: project.id,
    teamId: team.id,
    boardId: board.id,
    editorId: editor!.id,
    outsiderId: outsider!.id,
    agentId: agent.id,
    channelId: channel.id,
    threadId: thread.id,
    sourceId: source.id,
    triggerId: trigger.id,
    columns,
    actorContext,
    cleanup: async () => {
      await prisma.organization.deleteMany({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [editor!.id, outsider!.id] } } })
      // The dispatch jobs this seed's events enqueued, and the runs the real
      // work seam started, carry no key to cascade on.
      await prisma.queueJob.deleteMany({
        where: { topic: TRIGGER_TICKET_DISPATCH_TOPIC, payload: { path: ['organizationId'], equals: organization.id } },
      })
      await prisma.queueJob.deleteMany({
        where: { topic: 'run.execute', payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: organization.id } },
      })
    },
  }
}
type Seed = Awaited<ReturnType<typeof seed>>

export const newTask = async (prisma: PrismaClient, s: Seed, origin: TaskEventOrigin = SESSION) => {
  const created = await createProjectTask(prisma, {
    actorContext: s.actorContext,
    organizationId: s.organizationId,
    createdByUserId: s.editorId,
    projectId: s.projectId,
    title: 'Fix login redirect',
    origin,
  })
  assert.ok(!('error' in created))
  return created
}

export const move = (prisma: PrismaClient, s: Seed, taskId: string, columnId: string, origin: TaskEventOrigin) =>
  moveProjectTaskToColumn(prisma, {
    taskId, organizationId: s.organizationId, columnId, actorId: s.editorId, origin,
  })

/**
 * Dispatch every job the task's events enqueued that this suite has not run
 * yet, oldest first — exactly the jobs the writers put on the queue, so a
 * writer that forgot to enqueue fails here.
 */
export const drain = async (prisma: PrismaClient, taskId: string, seam: TicketWorkSeam, seen: Set<string>) => {
  const events = await prisma.taskEvent.findMany({ where: { taskId }, orderBy: { createdAt: 'asc' } })
  const jobs = await prisma.queueJob.findMany({
    where: {
      topic: TRIGGER_TICKET_DISPATCH_TOPIC,
      idempotencyKey: { in: events.map((event) => `${TRIGGER_TICKET_DISPATCH_TOPIC}:${event.id}`) },
    },
    orderBy: { enqueuedAt: 'asc' },
  })
  for (const job of jobs) {
    if (seen.has(job.id)) continue
    seen.add(job.id)
    await dispatchTicketEvent(prisma, TriggerTicketDispatchJobPayloadSchema.parse(job.payload), {
      seam, humanAuthorityAdmission: localFixtureAdmission(prisma),
    })
  }
}

export const latestEvent = (prisma: PrismaClient, taskId: string, eventType: string) =>
  prisma.taskEvent.findFirstOrThrow({ where: { taskId, eventType }, orderBy: { createdAt: 'desc' } })

export const deliveryFor = (prisma: PrismaClient, triggerId: string, taskEventId: string) =>
  prisma.agentTriggerDelivery.findUnique({
    where: { triggerId_dedupeKey: { triggerId, dedupeKey: `ticket:${triggerId}:${taskEventId}` } },
  })

/** The worker's ticket tools, run for the editor by the seed's shared agent. */
export const agentContext = (prisma: PrismaClient, s: Seed): BuiltinToolRuntimeContext => ({
  actorContext: {
    actionContext: { requestId: randomUUID() },
    actor: { actorId: s.editorId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: s.organizationId, teamId: s.teamId },
  },
  agentId: s.agentId,
  agentKind: 'shared',
  channel: { id: s.channelId, organizationId: s.organizationId, projectId: s.projectId },
  consumedSources: createConsumedSourceSink(),
  ledgerIdentity: null,
  prisma,
  realtimeTransport: { publishWs: async () => undefined },
  run: { id: randomUUID(), interactive: true, messageId: randomUUID(), threadId: s.threadId },
  toolCallId: randomUUID(),
} as unknown as BuiltinToolRuntimeContext)

export const liveWork = (prisma: PrismaClient, s: Seed, taskId: string, status: 'active' | 'parked') =>
  prisma.agentTicketWork.create({
    data: {
      organizationId: s.organizationId,
      triggerId: s.triggerId,
      agentId: s.agentId,
      taskId,
      projectId: s.projectId,
      threadId: s.threadId,
      status,
      startedByUserId: s.editorId,
    },
  })

export const sourceContext = (s: Seed) => ({
  id: s.sourceId,
  organizationId: s.organizationId,
  projectId: s.projectId,
  provider: 'linear',
  stateMapping: [
    { externalStateId: 'todo', externalStateName: 'Todo', category: 'todo' as const, isDefaultForCategory: true },
    { externalStateId: 'doing', externalStateName: 'Doing', category: 'in_progress' as const, isDefaultForCategory: true },
    { externalStateId: 'review', externalStateName: 'Review', category: 'review' as const, isDefaultForCategory: true },
  ],
  fieldMappings: [],
  identityByExternalUserId: new Map(),
})

export const sourceItem = (over: Partial<NormalisedItem> = {}): NormalisedItem => ({
  externalId: 'issue-1', externalKey: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1',
  title: 'Mirrored', description: 'From upstream', stateId: 'todo', stateName: 'Todo',
  assignee: null, priority: 'high', dueDate: null, labels: [], fields: {},
  createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-02T00:00:00.000Z', archived: false,
  ...over,
})
