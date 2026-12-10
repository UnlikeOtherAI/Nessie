import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import type { PgRealtimeTransport } from '@nessie/runtime'
import { assertRunAdmission } from '@nessie/db'

import { dispatchNextMailboxMessage } from '../../src/control/mailbox.js'
import { deleteThreadQueueJobs } from './support.js'
import { createUoaWorkerAuthorityFixture } from './uoa-worker-authority-fixture.js'

export type Seed = {
  organizationId: string
  externalOrganizationId: string
  externalTeamId: string
  projectId: string
  requesterId: string
  secondRequesterId: string
  teamId: string
  channelId: string
  threadId: string
  fromAgentId: string
  toAgentId: string
  authority: Awaited<ReturnType<typeof createUoaWorkerAuthorityFixture>>
}

export const peerIdentity = (seed: Seed, subject: 'requester-one' | 'requester-two') =>
  seed.authority.identity(subject === 'requester-one' ? seed.requesterId : seed.secondRequesterId)

export const seedTeam = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const externalOrganizationId = `uoa-mbx-org-${suffix}`
  const externalTeamId = `uoa-mbx-team-${suffix}`
  const org = await prisma.organization.create({ data: { name: null, externalOrgId: externalOrganizationId } })
  const requester = await prisma.user.create({ data: { uoaSub: `requester-one-${suffix}` } })
  const secondRequester = await prisma.user.create({ data: { uoaSub: `requester-two-${suffix}` } })
  const project = await prisma.project.create({
    data: { name: 'p', organizationId: org.id },
  })
  const team = await prisma.team.create({ data: { name: null, projectId: project.id,
    externalOrgId: externalOrganizationId, externalTeamId } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const authority = await createUoaWorkerAuthorityFixture(prisma, { organizationId: org.id,
    teamId: team.id, externalOrganizationId, externalTeamId,
    users: [{ id: requester.id, uoaSub: requester.uoaSub },
      { id: secondRequester.id, uoaSub: secondRequester.uoaSub }] })
  const channel = await prisma.channel.create({
    data: {
      label: 'c',
      slug: `c-${randomUUID()}`,
      organizationId: org.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const fromAgent = await prisma.agent.create({
    data: { name: 'From', organizationId: org.id, projectId: project.id, teamId: team.id },
  })
  const toAgent = await prisma.agent.create({ data: { name: 'To', organizationId: org.id,
    projectId: project.id, teamId: team.id } })
  await prisma.agentBinding.create({
    data: { agentId: toAgent.id, channelId: channel.id },
  })
  return {
    organizationId: org.id,
    externalOrganizationId,
    externalTeamId,
    projectId: project.id,
    requesterId: requester.id,
    secondRequesterId: secondRequester.id,
    teamId: team.id,
    channelId: channel.id,
    threadId: thread.id,
    fromAgentId: fromAgent.id,
    toAgentId: toAgent.id,
    authority,
  }
}

export const cleanup = async (prisma: PrismaClient, seed: Seed) => {
  await seed.authority.cleanup()
  await deleteThreadQueueJobs(prisma, seed.threadId)
  await prisma.runThreadPendingMessage.deleteMany({ where: { threadId: seed.threadId } })
  await prisma.agentMailboxMessage.deleteMany({ where: { organizationId: seed.organizationId } })
  await prisma.taskEvent.deleteMany({ where: { task: { organizationId: seed.organizationId } } })
  await prisma.task.deleteMany({ where: { organizationId: seed.organizationId } })
  await prisma.message.deleteMany({ where: { threadId: seed.threadId } })
  await prisma.run.deleteMany({ where: { threadId: seed.threadId } })
  await prisma.agentBinding.deleteMany({ where: { channelId: seed.channelId } })
  await prisma.thread.deleteMany({ where: { channelId: seed.channelId } })
  await prisma.channel.deleteMany({ where: { id: seed.channelId } })
  // A dispatched agent may provision its Documents home; its owner FK does
  // not cascade when the agent is deleted.
  await prisma.knowledgeSpace.deleteMany({
    where: { ownerAgentId: { in: [seed.fromAgentId, seed.toAgentId] } },
  })
  await prisma.agent.deleteMany({ where: { id: { in: [seed.fromAgentId, seed.toAgentId] } } })
  await prisma.project.update({ where: { id: seed.projectId }, data: { teamId: null } })
  await prisma.team.deleteMany({ where: { id: seed.teamId } })
  await prisma.project.deleteMany({ where: { id: seed.projectId } })
  await prisma.organization.deleteMany({ where: { id: seed.organizationId } })
  await prisma.user.deleteMany({ where: { id: { in: [seed.requesterId, seed.secondRequesterId] } } })
}

export const realtime = {
  publishSse: async () => undefined,
  publishWs: async () => undefined,
} as unknown as PgRealtimeTransport

/** A completed sender run with the same consumed chat ingress as a real peer producer. */
export const seedMailboxParent = (prisma: PrismaClient, seed: Seed, userId = seed.requesterId) => prisma.$transaction(async tx => {
  const message = await tx.message.create({ data: {
    threadId: seed.threadId, role: 'user', userId, content: 'Send the peer briefing.',
  } })
  const identity = seed.authority.identity(userId)
  const trigger = await tx.agentTrigger.create({ data: { agentId: seed.fromAgentId, type: 'event' } })
  const delivery = await tx.agentTriggerDelivery.create({ data: { triggerId: trigger.id, source: 'event', status: 'delivered' } })
  const run = await tx.run.create({ data: { triggerId: trigger.id, triggerDeliveryId: delivery.id,
    authorityCapturePending: false, authorizationOrigin: { actor: { actorType: 'user', actorId: userId },
      tenant: { organizationId: seed.organizationId, teamId: seed.teamId },
      actionContext: { requestId: 'peer-source', uoaIdentity: identity } },
    agentId: seed.fromAgentId, threadId: seed.threadId,
    triggerMessageId: message.id, status: 'completed' } })
  const actor = { actorType: 'user' as const, actorId: userId }
  await tx.queueJob.create({ data: { topic: 'orchestrate.decide', idempotencyKey: `orchestrate:${message.id}`,
    status: 'done', completedAt: new Date(), payload: { messageId: message.id, channelId: seed.channelId,
      threadId: seed.threadId, actorContext: { actor }, channelAgents: [{ id: seed.fromAgentId }] } } })
  await assertRunAdmission(tx, {
    runId: run.id, agentId: seed.fromAgentId, threadId: seed.threadId, actorContext: { actor },
  })
  return run
})

// `visibleAt` is set explicitly in the past instead of defaulting to
// `CURRENT_TIMESTAMP`. The column is `timestamp(3)`, and Postgres ROUNDS to
// that precision on storage while the poller's `visible_at <= now()` predicate
// compares against full-microsecond `now()` — so a row written at x.9995ms is
// stored as (x+1).000ms and is briefly due in the future. The real poller loops
// and picks it up microseconds later; a test that dispatches exactly once would
// just be flaky (~1 in 10). What these tests are about is the (agent, thread)
// claim, not visibility timing, so the seeded mail is unambiguously due.
export const queueMail = async (
  prisma: PrismaClient,
  seed: Seed,
  body: string,
  peerDelegationDepth?: number,
  basis: { scopeId: string; scopeType: string }[] = [],
  disclosureSources: { sourceAuthorUserId: string | null; sourceChannelId: string }[] = [],
  actorId?: string,
  uoaIdentity?: unknown,
): Promise<{ id: string }> => {
  return prisma.agentMailboxMessage.create({
    data: {
      organizationId: seed.organizationId,
      fromAgentId: seed.fromAgentId,
      toAgentId: seed.toAgentId,
      channelId: seed.channelId,
      threadId: seed.threadId,
      actorId: peerDelegationDepth === undefined ? seed.fromAgentId : (actorId ?? seed.requesterId),
      actorType: peerDelegationDepth === undefined ? 'agent' : 'user',
      basis,
      disclosureSources,
      body,
      correlationId: randomUUID(),
      peerDelegationDepth,
      ...(uoaIdentity ? { uoaIdentity } : {}),
      visibleAt: new Date(Date.now() - 60_000),
    },
    select: { id: true },
  })
}

// Claim the seeded row exactly. Several messages in this fixture may share a
// millisecond-level visibleAt; their random IDs do not express arrival order.
export const dispatchSeededMail = async (
  prisma: PrismaClient,
  mail: { id: string },
  seed?: Seed,
): Promise<void> => {
  assert.equal(await dispatchNextMailboxMessage(prisma, realtime, seed?.authority.admission, mail.id), true)
  const dispatched = await prisma.agentMailboxMessage.findUnique({
    where: { id: mail.id },
    select: { status: true },
  })
  assert.equal(
    dispatched?.status,
    'delivered',
    'the named mailbox row must be delivered',
  )
}
