import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { assertRunAdmission } from '@nessie/db'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import type { AuthorizedActionContext, RunExecuteJobPayload, WsScope } from '@nessie/schemas'
import Fastify, { type FastifyInstance } from 'fastify'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerAgentCardRoutes } from '../src/routes/agent-cards.js'
import { registerRunRoutes } from '../src/routes/runs.js'
import { registerCreateThreadMessageRoute } from '../src/routes/thread-message-create.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * A run parked on a `wait: true` card, against real rows, as the worker
 * leaves it (`suspendRunForCard`): the run `waiting_input` with its
 * checkpoint, the card holding `waitRunId` and the context to resume it with,
 * the agent waiting. The room is a one-on-one DM unless a test asks for
 * another person or agent in it. Shared by the typed-reply and expiry suites.
 */

export const recordParkedChatAdmission = async (
  prisma: PrismaClient,
  run: { id: string; agentId: string; threadId: string },
  channelId: string,
  messageId: string,
  actorContext: AuthorizedActionContext,
  retainedExecution?: RunExecuteJobPayload,
): Promise<void> => {
  await prisma.$transaction(async tx => {
    const payload = { runId: run.id, agentId: run.agentId, threadId: run.threadId, messageId, actorContext }
    const ingress = await tx.queueJob.create({ data: {
      topic: 'orchestrate.decide', status: 'done', idempotencyKey: 'orchestrate:' + messageId,
      payload: { actorContext, channelId, messageId, threadId: run.threadId, channelAgents: [{ id: run.agentId }] },
    } })
    await assertRunAdmission(tx, payload)
    const execution = await tx.queueJob.create({ data: {
      topic: 'run.execute', status: 'done', idempotencyKey: 'run:' + run.id, payload: retainedExecution ?? payload,
    } })
    // Model queue retention after the real chat turn parked on its card.
    await tx.queueJob.delete({ where: { id: ingress.id } })
    if (!retainedExecution) await tx.queueJob.delete({ where: { id: execution.id } })
  })
}

export const CHOICE_SPEC = {
  schemaVersion: 1,
  title: 'Business expenses',
  blocks: [{
    type: 'choice',
    key: 'expenses',
    label: 'Which are business expenses?',
    mode: 'multiple',
    options: [
      { value: 'drill', label: 'Makita drill — £189.00' },
      { value: 'hose', label: 'Garden hose — £24.99' },
      { value: 'ink', label: 'Printer ink — £41.50' },
    ],
  }],
  actions: [{ key: 'send', label: 'Send', style: 'primary', submits: true }],
}

export const SECRET_SPEC = {
  schemaVersion: 1,
  title: 'Xero client secret',
  blocks: [{
    type: 'secret',
    key: 'client_secret',
    label: 'Client secret',
    destination: { kind: 'vault_secret', name: 'XERO_CLIENT_SECRET', scopeType: 'personal' },
  }],
  actions: [{ key: 'save', label: 'Save', style: 'primary', submits: true }],
}

export type WaitingCardSeed = Awaited<ReturnType<typeof seedWaitingCard>>

export type Published = { data: Record<string, unknown>; event: string; scopes: WsScope[] }

/** A pool wide enough for a barrier: a lock holder, two racing answers and their reads. */
export const prismaForRaces = (): PrismaClient => {
  const url = new URL(process.env.DATABASE_URL ?? '')
  url.searchParams.set('connection_limit', '8')
  return new PrismaClient({ datasourceUrl: url.toString() })
}

export const seedWaitingCard = async (
  prisma: PrismaClient,
  options: {
    expiresAt?: Date
    otherAgent?: boolean
    otherPerson?: boolean
    restrictedCard?: boolean
    spec?: object
    underReply?: boolean
  } = {},
) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `waiting-card-${suffix}` } })
  const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
  const person = async (label: string) => {
    const user = await prisma.user.create({ data: { displayName: label, email: `${label}-${suffix}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'member', userId: user.id } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    return user
  }
  const user = await person('asker')
  const other = options.otherPerson ? await person('colleague') : null
  const agentFor = (name: string) => prisma.agent.create({
    data: { name: `${name}-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id },
  })
  const agent = await agentFor('clerk')
  const secondAgent = options.otherAgent ? await agentFor('auditor') : null
  const channel = await prisma.channel.create({
    data: {
      label: `dm-${suffix}`,
      members: { create: [{ userId: user.id }, ...(other ? [{ userId: other.id }] : [])] },
      organizationId: organization.id,
      projectId: project.id,
      slug: `dm-${suffix.slice(0, 8)}`,
      teamId: team.id,
      type: 'dm',
      visibility: 'private',
    },
  })
  await prisma.agentBinding.createMany({
    data: [agent, ...(secondAgent ? [secondAgent] : [])].map((bound) => ({ agentId: bound.id, channelId: channel.id })),
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'Receipts' } })
  const root = options.underReply
    ? await prisma.message.create({
      data: { content: 'Here are last month’s receipts.', role: 'user', threadId: thread.id, userId: user.id },
    })
    : null
  const trigger = await prisma.message.create({
    data: {
      content: 'Sort these into business and personal, please.',
      role: 'user',
      threadId: thread.id,
      userId: user.id,
      ...(root ? { rootMessageId: root.id } : {}),
    },
  })
  const run = await prisma.run.create({
    data: {
      agentId: agent.id,
      replyRootMessageId: root?.id ?? null,
      status: 'waiting_input',
      threadId: thread.id,
      triggerMessageId: trigger.id,
    },
  })
  await prisma.runCheckpoint.create({
    data: {
      agentId: agent.id,
      note: 'Asked which receipts are business expenses; waiting for the answer.',
      sources: { version: 1, links: [], investigationReceipts: [] },
      organizationId: organization.id,
      reason: 'card_response',
      rootMessageId: root?.id ?? null,
      runId: run.id,
      threadId: thread.id,
    },
  })
  const cardMessage = await prisma.message.create({
    data: {
      agentId: agent.id,
      content: 'Business expenses',
      role: 'assistant',
      threadId: thread.id,
      ...(root ? { rootMessageId: root.id } : {}),
      ...(options.restrictedCard
        ? { basisScopes: { create: { organizationId: organization.id, scopeId: project.id, scopeType: 'project' } } }
        : {}),
    },
  })
  const actorContext = {
    actionContext: { requestId: `waiting-card-${suffix}` },
    actor: { actorId: user.id, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: organization.id, projectId: project.id, teamId: team.id },
  } as unknown as AuthorizedActionContext
  await recordParkedChatAdmission(prisma, run, channel.id, trigger.id, actorContext)
  const card = await prisma.agentCard.create({
    data: {
      agentId: agent.id,
      channelId: channel.id,
      ...(options.expiresAt ? { expiresAt: options.expiresAt } : {}),
      messageId: cardMessage.id,
      organizationId: organization.id,
      respondentUserIds: [user.id],
      resumeState: { actorContext, interactive: true, messageId: trigger.id } as never,
      runId: run.id,
      spec: (options.spec ?? CHOICE_SPEC) as never,
      status: 'open',
      threadId: thread.id,
      waitRunId: run.id,
    },
  })
  await prisma.agent.update({ where: { id: agent.id }, data: { status: 'waiting_input' } })
  return {
    actorContext,
    agent,
    card,
    cardMessage,
    channel,
    organization,
    other,
    root,
    run,
    team,
    thread,
    trigger,
    user,
  }
}

export const cleanupWaitingCard = async (prisma: PrismaClient, seed: WaitingCardSeed): Promise<void> => {
  await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'threadId' = ${seed.thread.id}`.catch(() => undefined)
  await prisma.organization.deleteMany({ where: { id: seed.organization.id } })
  await prisma.user.deleteMany({ where: { id: { in: [seed.user.id, ...(seed.other ? [seed.other.id] : [])] } } })
}

/** The real send and press routes on real deps; only the realtime hub records rather than publishes. */
export const appFor = (prisma: PrismaClient, seed: Pick<WaitingCardSeed, 'actorContext'>, published: Published[]): FastifyInstance => {
  const app = Fastify({ logger: false })
  const deps = {
    ...createRequestHelpers(prisma),
    dashboardCredentials: {},
    mcpSecretStore: {},
    messageMemoryCaptureConfig: null,
    prisma,
    personDisplays: createLivePersonDisplayResolver(),
    realtimeHub: {
      publishWs: async (scopes: WsScope[], input: { data: unknown; event: string }) => {
        published.push({ data: input.data as Record<string, unknown>, event: input.event, scopes })
      },
    },
    requireActorContext: () => seed.actorContext,
    requireUserActor: (actor: AuthorizedActionContext) => actor.actor.actorType === 'user',
    sharedModelClient: null,
  } as unknown as RouteDeps & { dashboardCredentials: never }
  registerCreateThreadMessageRoute(app, deps)
  registerAgentCardRoutes(app, deps)
  registerRunRoutes(app, deps)
  return app
}

export const sendMessage = (app: FastifyInstance, seed: WaitingCardSeed, content: string, rootMessageId?: string) =>
  app.inject({
    method: 'POST',
    payload: { content, ...(rootMessageId ? { rootMessageId } : {}) },
    url: `/api/threads/${seed.thread.id}/messages`,
  })

export const press = (app: FastifyInstance, seed: WaitingCardSeed, body: Record<string, unknown>) =>
  app.inject({ method: 'POST', payload: body, url: `/api/agent-cards/${seed.card.id}/respond` })

/** The idempotency keys of this conversation's queued jobs, by what they start. */
export const queuedKeys = async (prisma: PrismaClient, seed: WaitingCardSeed): Promise<string[]> =>
  (await prisma.$queryRaw<{ idempotency_key: string }[]>`
    SELECT idempotency_key FROM queue_jobs WHERE payload->>'threadId' = ${seed.thread.id}
  `).map((row) => row.idempotency_key).filter((key) => !key.startsWith('push:')).sort()
