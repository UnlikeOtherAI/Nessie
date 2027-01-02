import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { assertRunAdmission, captureRunAuthorityOrigin } from '@nessie/db'
import { AuthorizedActionContextSchema, MAILBOX_DELIVERY_PURPOSE,
  RunAutoContinuationJobPayloadSchema } from '@nessie/schemas'
import { seedAdmittedChat } from '../../packages/db/test/chat-launch-fixture.js'
import { createUoaWorkerAuthorityFixture } from './db/uoa-worker-authority-fixture.js'

export const createContinuationSourceFixture = async (t: TestContext, options: {
  mode?: 'human' | 'configured' | 'machine'; legacy?: boolean; busy?: boolean; omitAdmission?: boolean;
} = {}) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID(), teamId = randomUUID()
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const org = await prisma.organization.create({ data: {
    id: organizationId, externalOrgId: organizationId, name: null } })
  const queuedWhere = { OR: [
    { payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: organizationId } },
    { payload: { path: ['source', 'actorContext', 'tenant', 'organizationId'], equals: organizationId } },
  ] }
  let cleanupAuthority: (() => Promise<void>) | undefined
  t.after(async () => {
    try {
      await prisma.queueJob.deleteMany({ where: queuedWhere })
      await cleanupAuthority?.()
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.user.delete({ where: { id: user.id } })
    } finally { await prisma.$disconnect() }
  })
  const project = await prisma.project.create({ data: { organizationId, name: 'Continuation source fixture' } })
  const team = await prisma.team.create({ data: { id: teamId, projectId: project.id,
    externalOrgId: organizationId, externalTeamId: teamId, name: null } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'owner' } })
  const agent = await prisma.agent.create({ data: { organizationId, teamId, ownerUserId: user.id,
    name: 'Continuation source agent', visibility: 'team' } })
  const channel = await prisma.channel.create({ data: { organizationId, teamId, projectId: project.id,
    slug: randomUUID(), label: 'Original work', visibility: 'private' } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: user.id } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const mode = options.mode ?? 'human'
  const message = await prisma.message.create({ data: { threadId: thread.id,
    ...(mode === 'human' ? { role: 'user' as const, userId: user.id } : { role: 'system' as const }),
    content: 'Continue the original authorized work' } })
  const auth = await createUoaWorkerAuthorityFixture(prisma, { organizationId, teamId, users: [user] })
  cleanupAuthority = auth.cleanup
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorType: mode === 'human' ? 'user' : 'agent', actorId: mode === 'human' ? user.id : agent.id },
    tenant: { organizationId, teamId }, actionContext: { requestId: randomUUID(),
      ...(mode === 'human' ? { uoaIdentity: auth.identity(user.id) } : mode === 'configured'
        ? { purpose: 'agent.scheduled', authorizerOrigin: { organizationId, teamId, userId: user.id,
          uoaIdentity: auth.identity(user.id) } }
        : { purpose: MAILBOX_DELIVERY_PURPOSE, machinePurpose: 'agent.mailbox_delivery' }) },
  })
  const principalUserId = mode === 'human' ? user.id : null
  let delivery: { triggerId: string; triggerDeliveryId: string } | undefined
  if (!options.legacy && !options.omitAdmission) {
    if (mode === 'human') {
      const ingress = await prisma.$transaction(tx => seedAdmittedChat(tx, {
        actorContext: actor, agentId: agent.id, principalUserId: user.id,
        messageId: message.id, threadId: thread.id, channelId: channel.id,
      }))
      delivery = ingress.delivery
    } else {
      const trigger = await prisma.agentTrigger.create({ data: {
        agentId: agent.id, type: mode === 'configured' ? 'scheduled' : 'event',
        enabled: true, status: 'active', targetChannelId: channel.id, targetThreadId: thread.id,
      } })
      const receipt = await prisma.agentTriggerDelivery.create({ data: {
        triggerId: trigger.id, status: 'delivered', source: mode === 'configured' ? 'scheduler' : 'mailbox.events',
      }, select: { id: true } })
      delivery = { triggerId: trigger.id, triggerDeliveryId: receipt.id }
    }
  }
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id,
    principalUserId, replyPlacement: 'channel', triggerMessageId: message.id, status: 'completed',
    ...delivery,
    authorityCapturePending: !options.legacy } })
  if (!options.legacy) await captureRunAuthorityOrigin(prisma, run.id, actor)
  // The stopped parent has already passed admission, independently of its captured actor.
  if (!options.legacy && !options.omitAdmission) {
    await assertRunAdmission(prisma, { runId: run.id, agentId: agent.id, threadId: thread.id, actorContext: actor })
  }
  const task = await prisma.task.create({ data: { organizationId, agentId: agent.id, runId: run.id,
    status: 'inbox', purpose: 'Original continuation fixture' } })
  const checkpoint = await prisma.runCheckpoint.create({ data: {
    sources: { version: 1, links: [], investigationReceipts: [] },
    organizationId, runId: run.id,
    agentId: agent.id, threadId: thread.id, reason: 'token_limit', note: 'Continue exact original source' } })
  if (options.busy) await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id,
    principalUserId, status: 'running', authorityCapturePending: false } })
  const continuation = RunAutoContinuationJobPayloadSchema.parse({ attempt: 1, checkpointId: checkpoint.id,
    source: { actorContext: actor, agentId: agent.id, messageId: message.id, runId: run.id,
      taskId: task.id, threadId: thread.id, interactive: false },
    stoppedRun: { agentId: agent.id, channelId: channel.id, id: run.id, organizationId,
      principalUserId, replyPlacement: 'channel', threadId: thread.id } })
  const baselineRuns = await prisma.run.count({ where: { agentId: agent.id } })
  const wrap = (beforeTransaction?: () => Promise<void>) => new Proxy(prisma, {
    get(target, key, receiver) {
      if (key === '$transaction') return async (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        await beforeTransaction?.()
        const requests = auth.requestCount()
        return target.$transaction(async tx => {
          try { return await work(tx) }
          finally { assert.equal(auth.requestCount(), requests, 'effect transaction performs no UOA HTTP') }
        })
      }
      const value = Reflect.get(target, key, receiver) as unknown
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  const unchanged = async (extraRuns = 0, deferredJobs = 0) => {
    assert.equal(await prisma.run.count({ where: { agentId: agent.id } }), baselineRuns + extraRuns)
    assert.equal(await prisma.task.count({ where: { organizationId } }), 1)
    const jobs = await prisma.queueJob.count({ where: { ...queuedWhere, topic: { not: 'orchestrate.decide' } } })
    assert.equal(jobs, deferredJobs)
    assert.equal((await prisma.runCheckpoint.findUniqueOrThrow({ where: { id: checkpoint.id } })).consumedByRunId, null)
  }
  assert.equal(await prisma.organizationMember.count({ where: { organizationId } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { teamId } }), 0)
  return { prisma, auth, actor, user, org, team, agent, thread, run, checkpoint, continuation, wrap, unchanged }
}
