import { randomUUID } from 'node:crypto'
import { localFixtureAdmission, prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'

import { Prisma, type PrismaClient } from '@prisma/client'
import {
  OrganizationIdSchema,
  TeamIdSchema,
  TICKET_WORK_NEWS_TOPIC,
  TICKET_WORK_PURPOSE,
  TICKET_WORK_STARTED_ACK_TOPIC,
  TICKET_WORK_THREAD_MESSAGE_TOPIC,
  TicketWorkNewsJobPayloadSchema,
  TicketWorkStartedAckJobPayloadSchema,
  TicketWorkThreadMessageJobPayloadSchema,
  TRIGGER_TICKET_DISPATCH_TOPIC,
  TriggerTicketDispatchJobPayloadSchema,
  type AuthorizedActionContext,
  type StandingPolicyHostProfile,
  type TaskEventOrigin,
} from '@nessie/schemas'
import { captureScheduledLaunchOrigin, createProjectTask, moveProjectTaskToColumn } from '@nessie/team-admin'
import { postTicketWorkNews } from '@nessie/team-admin/ticket-work-conversation'

import { dispatchTicketThreadMessage } from '../../src/control/ticket-thread-message-dispatch.js'
import { acknowledgeTicketWorkStarted } from '../../src/control/ticket-work-started-ack.js'
import { dispatchTicketEvent } from '../../src/control/ticket-trigger-dispatch.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

// One project with a board, a public channel the agent is bound to, and a
// `ticket_changed` trigger that picks up from In progress — the shape every
// ticket-work suite in this directory starts from. Not a test file itself:
// `test:db` globs `*.test.ts`.

export const SESSION: TaskEventOrigin = { kind: 'session' }

export type TicketWorkSeedOptions = {
  /** Use the selected team's actual authority adapter for a shared CLI ticket. */
  teamAuthority?: boolean
  wakesPerTicket?: number
  startsPerDay?: number
  includeSourceEvents?: boolean
  followKinds?: string[]
  assignOnPickup?: boolean
  instructions?: Record<string, string> | null
  /**
   * A live standing policy for the trigger with one private, online machine
   * paired by the editor, written as a confirmation leaves it — so a pickup
   * is `active` on that machine. Without it, work waits for machine access
   * (`machine_access_not_set_up`). The policy's own rules are the
   * standing-policy suites'; this only gives the other suites active work.
   */
  machineAccess?: boolean
}

export const seedTicketWork = async (prisma: PrismaClient, options: TicketWorkSeedOptions = {}) => {
  const suffix = randomUUID()
  const [editor, outsider] = await Promise.all(['Ondrej', 'Visitor'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `ticket-work-${name}-${suffix}@example.test` } })))
  const organization = await prisma.organization.create({ data: { name: `ticket-work-${suffix}` } })
  await prisma.organizationMember.createMany({
    data: [editor!, outsider!].map((user) => ({ organizationId: organization.id, userId: user.id, role: 'member' })),
  })
  const project = await prisma.project.create({ data: { name: `Nessie ${suffix}`, organizationId: organization.id } })
  // Only the editor is in the project, so only the editor can edit its board.
  await prisma.projectMember.create({ data: { projectId: project.id, userId: editor!.id } })
  const team = await prisma.team.create({ data: { name: `Engineering ${suffix}`, projectId: project.id } })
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
  const agent = await prisma.agent.create({
    data: {
      name: `CTO ${suffix.slice(0, 6)}`,
      organizationId: organization.id,
      teamId: team.id,
      toolPolicy:
 { ticket_read: true, ticket_comment_add: true, ticket_move: true, ticket_create: true },
    },
  })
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
  const instructions = options.instructions === null
    ? undefined
    : options.instructions ?? {
        general: 'Read the ticket, then comment what you will do. Say hello on pickup. Answer changes on the ticket.',
      }
  const editorContext: AuthorizedActionContext = {
    actor: { actorId: editor!.id, actorType: 'user', roles: ['member'] },
    actionContext: { requestId: randomUUID(), teamId: team.id },
    tenant: { organizationId: organization.id, teamId: team.id },
  }
  const authority = options.teamAuthority
    ? await bindTicketTeam(prisma, organization.id, team.id, editor!.id) : undefined
  const actorContext = authority ? await authority.prepare({ ...editorContext,
    actionContext: { ...editorContext.actionContext, uoaIdentity: authority.identity(editor!.id) },
  }) : await prepareLocalFixtureActor(prisma, editorContext)
  const capture = captureScheduledLaunchOrigin({ actorContext, ledgerSigningConfigured: Boolean(authority) })
  if (capture.kind !== 'captured') throw new Error('The fixture needs its actual selected-team editor')
  const trigger = await prisma.agentTrigger.create({
    data: {
      agentId: agent.id,
      type: 'ticket_changed',
      targetChannelId: channel.id,
      scopeProjectId: project.id,
      scopeBoardId: board.id,
      config: {
        boardId: board.id,
        pickup: { columnIds: [columns.inProgress], assignOnPickup: options.assignOnPickup ?? true },
        endOn: [{ category: 'todo' }, { category: 'done' }],
        follow: {
          ...(options.followKinds ? { kinds: options.followKinds } : {}),
          includeSourceEvents: options.includeSourceEvents ?? false,
        },
        limits: { wakesPerTicket: options.wakesPerTicket ?? 30, startsPerDay: options.startsPerDay ?? 20 },
        ...(instructions ? { instructions } : {}),
        authorUserId: editor!.id,
        authorizerOrigin: capture.launchOrigin,
      },
    },
  })
  const executorId = options.machineAccess
    ? await grantMachineAccess(prisma, {
        agentId: agent.id, authorUserId: editor!.id, organizationId: organization.id, projectId: project.id,
        teamId: team.id, triggerId: trigger.id,
      })
    : null
  return {
    organizationId: organization.id,
    projectId: project.id,
    teamId: team.id,
    boardId: board.id,
    editorId: editor!.id,
    outsiderId: outsider!.id,
    agentId: agent.id,
    agentName: agent.name,
    channelId: channel.id,
    triggerId: trigger.id,
    executorId,
    columns,
    actorContext,
    ...(authority && { authority }),
    cleanup: async () => {
      await authority?.cleanup()
      await prisma.$executeRaw(Prisma.sql`
        DELETE FROM queue_jobs
        WHERE payload->>'organizationId' = ${organization.id}
           OR payload->'actorContext'->'tenant'->>'organizationId' = ${organization.id}
           OR payload->>'messageId' IN (
             SELECT m.id::text FROM messages m
             JOIN threads t ON t.id = m.thread_id
             JOIN channels c ON c.id = t.channel_id
             WHERE c.organization_id = ${organization.id}::uuid)`)
      await prisma.organization.deleteMany({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [editor!.id, outsider!.id] } } })
    },
  }
}
async function bindTicketTeam(prisma: PrismaClient, organizationId: string, teamId: string, userId: string) {
  const { createUoaWorkerAuthorityFixture } = await import('./uoa-worker-authority-fixture.js')
  const externalOrgId = randomUUID()
  const externalTeamId = randomUUID()
  await prisma.organization.update({ where: { id: organizationId }, data: { externalOrgId } })
  await prisma.team.update({ where: { id: teamId }, data: { externalOrgId, externalTeamId } })
  const user = await prisma.user.update({ where: { id: userId }, data: { uoaSub: randomUUID() },
    select: { id: true, uoaSub: true } })
  const authority = await createUoaWorkerAuthorityFixture(prisma, { organizationId, teamId,
    externalOrganizationId: externalOrgId, externalTeamId, users: [user] })
  await authority.openSignIn(userId)
  return authority
}

export type TicketWorkSeed = Awaited<ReturnType<typeof seedTicketWork>>

const grantMachineAccess = async (
  prisma: PrismaClient,
  input: { agentId: string; authorUserId: string; organizationId: string; projectId: string;
    teamId: string; triggerId: string },
): Promise<string> => {
  const executor = await prisma.executor.create({
    data: {
      label: 'Studio', lastSeenAt: new Date(), organizationId: input.organizationId,
      pairingOwnerUserId: input.authorUserId, scopeKind: 'private', status: 'online',
    },
  })
  const hostProfile: StandingPolicyHostProfile = {
    allowAnyCommand: false,
    allowedRootNames: ['nessie'],
    codingAgents: ['claude'],
    machines: [{
      executorId: executor.id, label: 'Studio', maxBudgetUsd: 5, maxLiveSessionsPerOwner: 3,
      mergeCommands: [], permissionMode: 'acceptEdits',
    }],
  }
  await prisma.executorStandingPolicy.create({
    data: {
      agentId: input.agentId,
      authorOrigin: { organizationId: input.organizationId, teamId: input.teamId, userId: input.authorUserId },
      authorUserId: input.authorUserId,
      confirmedAt: new Date(),
      executors: {
        create: [{ descriptorConfigDigest: 'sha256:test', executorId: executor.id, localPolicyDigest: 'sha256:test', position: 0 }],
      },
      hostProfile: hostProfile as unknown as Prisma.InputJsonValue,
      organizationId: input.organizationId,
      status: 'live',
      triggerDigest: 'sha256:test',
      triggerId: input.triggerId,
    },
  })
  return executor.id
}

export const newTask = async (
  prisma: PrismaClient,
  s: TicketWorkSeed,
  input: { title?: string; detail?: string; origin?: TaskEventOrigin; assigneeAgentId?: string } = {},
) => {
  const created = await createProjectTask(prisma, {
    actorContext: s.actorContext,
    organizationId: s.organizationId,
    createdByUserId: s.editorId,
    projectId: s.projectId,
    title: input.title ?? 'Fix login redirect',
    ...(input.assigneeAgentId ? { assigneeAgentId: input.assigneeAgentId } : {}),
    ...(input.detail ? { detail: input.detail } : {}),
    origin: input.origin ?? SESSION,
  })
  if ('error' in created) throw new Error(`newTask: ${created.error}`)
  return created
}

export const move = (
  prisma: PrismaClient,
  s: TicketWorkSeed,
  taskId: string,
  columnId: string,
  origin: TaskEventOrigin = SESSION,
) => moveProjectTaskToColumn(prisma, {
  taskId, organizationId: s.organizationId, columnId, actorId: s.editorId, origin,
})

/**
 * Run every dispatch job this seed's writers put on the queue and this suite
 * has not run yet, oldest first — the ticket events' and the work threads'
 * messages' alike — with the worker's own seam.
 */
export const dispatchQueuedTicketEvents = async (prisma: PrismaClient, s: TicketWorkSeed, seen: Set<string>) => {
  const jobs = await prisma.queueJob.findMany({
    where: {
      topic: { in: [TRIGGER_TICKET_DISPATCH_TOPIC, TICKET_WORK_THREAD_MESSAGE_TOPIC] },
      payload: { path: ['organizationId'], equals: s.organizationId },
    },
    orderBy: { enqueuedAt: 'asc' },
  })
  for (const job of jobs) {
    if (seen.has(job.id)) continue
    seen.add(job.id)
    if (job.topic === TRIGGER_TICKET_DISPATCH_TOPIC) {
      await dispatchTicketEvent(prisma, TriggerTicketDispatchJobPayloadSchema.parse(job.payload),
        { humanAuthorityAdmission: s.authority?.admission ?? localFixtureAdmission(prisma) })
    } else {
      await dispatchTicketThreadMessage(prisma, TicketWorkThreadMessageJobPayloadSchema.parse(job.payload),
        { humanAuthorityAdmission: s.authority?.admission ?? localFixtureAdmission(prisma) })
    }
  }
}

export const drainTicketJobs = async (prisma: PrismaClient, s: TicketWorkSeed, seen: Set<string>) => {
  await dispatchQueuedTicketEvents(prisma, s, seen)
  // A start those dispatches made queued the agent's acknowledgement to its
  // starter: posted now, as the worker would right after the pickup commits.
  const acks = await prisma.queueJob.findMany({
    where: { topic: TICKET_WORK_STARTED_ACK_TOPIC, payload: { path: ['organizationId'], equals: s.organizationId } },
    orderBy: { enqueuedAt: 'asc' },
  })
  for (const job of acks) {
    if (seen.has(job.id)) continue
    seen.add(job.id)
    await acknowledgeTicketWorkStarted(prisma, TicketWorkStartedAckJobPayloadSchema.parse(job.payload))
  }
  await drainTicketWorkNews(prisma, s, seen)
}

/** Post the news (a question, an end) queued so far, as the worker's `ticket-work.news` subscriber does. */
export const drainTicketWorkNews = async (prisma: PrismaClient, s: Pick<TicketWorkSeed, 'organizationId'>,
  seen: Set<string>) => {
  const news = await prisma.queueJob.findMany({
    where: { topic: TICKET_WORK_NEWS_TOPIC, payload: { path: ['organizationId'], equals: s.organizationId } },
    orderBy: { enqueuedAt: 'asc' },
  })
  for (const job of news) {
    if (seen.has(job.id)) continue
    seen.add(job.id)
    const payload = TicketWorkNewsJobPayloadSchema.parse(job.payload)
    await prisma.$transaction((tx) => postTicketWorkNews(tx, { ...payload, push: 'normal' }))
  }
}

/** Finish every in-flight run in the thread, the way a run's terminal path does before it drains. */
export const finishRuns = (prisma: PrismaClient, threadId: string) =>
  prisma.run.updateMany({
    where: { threadId, status: { in: ['pending', 'running'] } },
    data: { status: 'completed' },
  })

/** A ticket tool's context on the work record's own `ticket.work` run. */
export const ticketWorkToolContext = (
  prisma: PrismaClient,
  s: TicketWorkSeed,
  work: { id: string; threadId: string },
): BuiltinToolRuntimeContext => ({
  actorContext: {
    actor: { actorId: s.agentId, actorType: 'agent', roles: ['system'] },
    actionContext: { purpose: TICKET_WORK_PURPOSE, requestId: randomUUID(), ticketWorkId: work.id },
    tenant: { organizationId: s.organizationId, teamId: s.teamId },
  },
  agentId: s.agentId,
  agentKind: 'shared',
  channel: { id: s.channelId, organizationId: s.organizationId, projectId: s.projectId },
  consumedSources: createConsumedSourceSink(),
  ledgerIdentity: null,
  prisma,
  realtimeTransport: { publishWs: async () => undefined },
  run: { id: randomUUID(), interactive: false, messageId: randomUUID(), threadId: work.threadId },
  toolCallId: randomUUID(),
} as unknown as BuiltinToolRuntimeContext)

export async function ticketWorkInteractiveTurn(prisma: PrismaClient, seed: TicketWorkSeed,
  ctx: BuiltinToolRuntimeContext, userId = seed.editorId, channelId = seed.channelId) {
  const { agentId } = seed
  const organizationId = OrganizationIdSchema.parse(seed.organizationId)
  const teamId = TeamIdSchema.parse(seed.teamId)
  const { id: threadId } = await prisma.thread.create({ data: { channelId, agentId } })
  const { id: messageId } = await prisma.message.create({ data: { threadId, userId, role: 'user',
    content: 'Which models can we plan for?', metadata: { authorship: 'person' } } })
  const { id } = await prisma.run.create({ data: { agentId, threadId, status: 'running',
    triggerMessageId: messageId, principalUserId: userId } })
  const consumedSources = createConsumedSourceSink()
  consumedSources.openRequestedReads({ userId, messageId, scopeKeys: new Set() })
  const actorContext = await prepareLocalFixtureActor(prisma, {
    actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId, teamId }, actionContext: { requestId: randomUUID(), teamId },
  })
  return { ...ctx, actorContext, channel: { ...ctx.channel, id: channelId }, consumedSources,
    run: { id, threadId, messageId, interactive: true } }
}
