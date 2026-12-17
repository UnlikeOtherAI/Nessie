import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { assertRunAdmission } from '@nessie/db'
import { seedAdmittedChat } from '../../packages/db/test/chat-launch-fixture.js'
import {
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  parseUserId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { resolveApprovalRequest } from '../src/services/approvals.js'
import { deliverApprovalEffect, sweepApprovalEffects } from '../src/services/approval-effect-delivery.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Seed = {
  agentId: string
  channelId: string
  organizationId: string
  projectId: string
  teamId: string
  threadId: string
  userId: string
}

const actorFor = (seed: Seed): AuthorizedActionContext => ({
  actor: { actorId: seed.userId, actorType: 'user', roles: ['owner'] },
  actionContext: { requestId: `approval-resume-${randomUUID()}` },
  tenant: {
    organizationId: parseOrganizationId(seed.organizationId),
    projectId: parseProjectId(seed.projectId),
    teamId: parseTeamId(seed.teamId),
  },
})

const seedTeam = async (prisma: PrismaClient): Promise<Seed> => {
  const organization = await prisma.organization.create({ data: { name: `approval-${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'project', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'team', projectId: project.id } })
  const channel = await prisma.channel.create({
    data: {
      label: 'approvals',
      organizationId: organization.id,
      projectId: project.id,
      slug: `approvals-${randomUUID()}`,
      teamId: team.id,
      visibility: 'public',
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { name: 'Approvals agent', organizationId: organization.id } })
  const user = await prisma.user.create({
    data: { displayName: 'Approver', email: `approver-${randomUUID()}@example.com` },
  })
  await prisma.organizationMember.create({ data: {
    organizationId: organization.id, userId: user.id, role: 'owner',
  } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'owner' } })
  return {
    agentId: agent.id,
    channelId: channel.id,
    organizationId: organization.id,
    projectId: project.id,
    teamId: team.id,
    threadId: thread.id,
    userId: user.id,
  }
}

const cleanup = async (prisma: PrismaClient, seed: Seed): Promise<void> => {
  await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'threadId' = ${seed.threadId}`
  await prisma.approvalRequest.deleteMany({ where: { organizationId: seed.organizationId } })
  await prisma.taskEvent.deleteMany({ where: { task: { organizationId: seed.organizationId } } })
  await prisma.task.deleteMany({ where: { organizationId: seed.organizationId } })
  await prisma.message.deleteMany({ where: { threadId: seed.threadId } })
  await prisma.run.deleteMany({ where: { threadId: seed.threadId } })
  await prisma.thread.deleteMany({ where: { id: seed.threadId } })
  await prisma.channel.deleteMany({ where: { id: seed.channelId } })
  await prisma.agent.deleteMany({ where: { id: seed.agentId } })
  await prisma.team.deleteMany({ where: { id: seed.teamId } })
  await prisma.project.deleteMany({ where: { id: seed.projectId } })
  await prisma.user.deleteMany({ where: { id: seed.userId } })
  await prisma.organization.deleteMany({ where: { id: seed.organizationId } })
}

const seedSuspendedApproval = async (prisma: PrismaClient, seed: Seed) => {
  const message = await prisma.message.create({
    data: { content: 'Send the Czech update', role: 'user', threadId: seed.threadId, userId: seed.userId },
  })
  const run = await prisma.run.create({
    data: {
      agentId: seed.agentId,
      status: 'waiting_approval',
      threadId: seed.threadId,
      triggerMessageId: message.id,
    },
  })
  // The real run has already been admitted before it parks on a checkpoint.
  // Use the normal chat ingress proof, then simulate queue retention.
  const ingress = await prisma.$transaction(tx => seedAdmittedChat(tx, {
    actorContext: actorFor(seed), messageId: message.id, threadId: seed.threadId,
    channelId: seed.channelId, agentId: seed.agentId, runId: run.id,
  }))
  await assertRunAdmission(prisma, {
    runId: run.id, agentId: seed.agentId, threadId: seed.threadId, actorContext: actorFor(seed),
  })
  await prisma.queueJob.delete({ where: { id: ingress.id } })
  const task = await prisma.task.create({
    data: {
      agentId: seed.agentId,
      organizationId: seed.organizationId,
      purpose: message.content,
      runId: run.id,
      status: 'awaiting_approval',
    },
  })
  const checkpoint = await prisma.runCheckpoint.create({
    data: {
      agentId: seed.agentId,
      generation: 1,
      note: 'Untrusted working notes.',
      sources: { version: 1, links: [], investigationReceipts: [] },
      organizationId: seed.organizationId,
      reason: 'approval_required',
      runId: run.id,
      threadId: seed.threadId,
    },
  })
  const continuationToken = randomUUID()
  const approval = await prisma.approvalRequest.create({
    data: {
      action: 'tool.invoke',
      agentId: seed.agentId,
      argsHash: 'expected-args-hash',
      channelId: seed.channelId,
      context: { inputSummary: '{"message":"Ahoj"}', toolName: 'message_send' },
      continuationToken,
      expiresAt: new Date(Date.now() + 60_000),
      organizationId: seed.organizationId,
      projectId: seed.projectId,
      reason: 'Tool message_send requires approval before it can run.',
      requesterId: seed.agentId,
      resumeState: {
        actorContext: actorFor(seed),
        args: { message: 'Ahoj', target: 'team' },
        interactive: true,
        messageId: message.id,
      },
      runId: run.id,
      taskId: task.id,
      teamId: seed.teamId,
      toolCallId: 'tool-call-1',
      toolName: 'message_send',
    },
  })
  return { approval, checkpoint, run, task }
}

runDatabaseTest('approving a tool gate claims its checkpoint and queues one approval continuation', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(async () => {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  })
  const suspended = await seedSuspendedApproval(prisma, seed)

  const result = await resolveApprovalRequest(
    prisma,
    suspended.approval.id,
    actorFor(seed),
    'approved',
  )
  assert.ok(result && !('error' in result))
  if (!result || 'error' in result) return
  assert.equal('resumeState' in result.approval, false)
  assert.equal('continuationToken' in result.approval, false)
  assert.equal('effectActorContext' in result.approval, false)

  const continuation = await prisma.run.findFirst({
    where: { continuationOfRunId: suspended.run.id },
  })
  assert.ok(continuation)
  const [proof] = await prisma.$queryRaw<Array<{ original: string; occurrence: string; subject: string }>>`
    SELECT parent.trigger_delivery_id::text AS original, receipt.nested_lineage->>'deliveryId' AS occurrence,
      receipt.nested_lineage->>'responsibleSubject' AS subject FROM independent_run_admission_receipts receipt
    JOIN runs parent ON parent.id = ${suspended.run.id}::uuid WHERE receipt.run_id = ${continuation.id}::uuid`
  assert.ok(proof?.original)
  assert.equal(proof.occurrence, proof.original)
  assert.equal(proof.subject, seed.userId)
  assert.equal((await prisma.run.findUnique({ where: { id: suspended.run.id } }))?.status, 'completed')
  assert.equal((await prisma.runCheckpoint.findUnique({ where: { id: suspended.checkpoint.id } }))?.consumedByRunId,
    continuation?.id)
  const job = await prisma.$queryRaw<{
    payload: { actorContext: { approval: { approvalId: string; approvalProof: string } } }
  }[]>`
    SELECT payload FROM queue_jobs WHERE idempotency_key = ${`run:approval:${continuation?.id}`}
  `
  assert.equal(job.length, 1)
  assert.equal(job[0]?.payload.actorContext.approval.approvalId, suspended.approval.id)
  assert.equal(job[0]?.payload.actorContext.approval.approvalProof, suspended.approval.continuationToken)
  const resolved = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: suspended.approval.id } })
  assert.ok(resolved.effectCompletedAt)
  assert.equal((resolved.effectActorContext as AuthorizedActionContext).actor.actorId, seed.userId)
})

for (const name of ['adgoes_campaign_update', 'dev_thread_provision']) runDatabaseTest(
  'only the original person can queue the exact ' + name + ' call from a specialist assignment', async t => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(async () => { await cleanup(prisma, seed); await prisma.$disconnect() })
  const parked = await seedSuspendedApproval(prisma, seed)
  const original = actorFor(seed)
  original.actionContext.purpose = 'agent.specialist_delegation'
  original.actionContext.effectiveUserId = parseUserId(seed.userId)
  const args = name === 'dev_thread_provision'
    ? { operation: 'install_sdk', environmentId: randomUUID(), taskId: randomUUID(),
      component: 'SDK', version: '1.1', machineId: randomUUID() }
    : { projectId: randomUUID(), campaignId: randomUUID(), name: 'Spring' }
  await prisma.approvalRequest.update({ where: { id: parked.approval.id }, data: {
    toolName: name, requiredApproverUserId: seed.userId, resumeState: {
      actorContext: original, args, messageId: parked.run.triggerMessageId!, interactive: false,
    },
  } })
  const paired = { ...original, actionContext: { ...original.actionContext, agentCredentialId: randomUUID() } }
  const refused = await resolveApprovalRequest(prisma, parked.approval.id, paired, 'approved')
  assert.ok(refused && 'error' in refused && refused.error === 'APPROVER_REQUIRED')
  const approved = await resolveApprovalRequest(prisma, parked.approval.id, actorFor(seed), 'approved')
  assert.ok(approved && !('error' in approved))
  const child = await prisma.run.findFirstOrThrow({ where: { continuationOfRunId: parked.run.id } })
  const rows = await prisma.$queryRaw<Array<{ payload: { preparedToolCalls: unknown; interactive: boolean } }>>`
    SELECT payload FROM queue_jobs WHERE idempotency_key = ${'run:approval:' + child.id}`
  assert.equal(rows[0]?.payload.interactive, false)
  assert.deepEqual(rows[0]?.payload.preparedToolCalls, [{
    arguments: args, toolName: name, toolCallId: 'approval:' + parked.approval.id,
  }])
})

runDatabaseTest('a committed approval decision recovers its effect after a lost delivery lease', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(async () => { await cleanup(prisma, seed); await prisma.$disconnect() })
  const suspended = await seedSuspendedApproval(prisma, seed)
  // State left by a resolver process dying after its durable decision/claim.
  await prisma.approvalRequest.update({ where: { id: suspended.approval.id }, data: {
    status: 'approved', resolution: 'approved', resolverId: seed.userId, resolvedAt: new Date(),
    effectActorContext: actorFor(seed), effectClaimedAt: new Date(Date.now() - 6 * 60_000),
  } })
  await sweepApprovalEffects(prisma)
  await deliverApprovalEffect(prisma, suspended.approval.id)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: suspended.run.id } }), 1)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: { startsWith: 'run:approval:' },
    payload: { path: ['threadId'], equals: seed.threadId } } }), 1)
  const recovered = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: suspended.approval.id } })
  assert.ok(recovered.effectCompletedAt)
})

runDatabaseTest('an effect claim failure does not prevent another approval intent from completing', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  const other = await seedTeam(prisma)
  t.after(async () => { await cleanup(prisma, seed); await cleanup(prisma, other); await prisma.$disconnect() })
  const failed = await seedSuspendedApproval(prisma, seed)
  await prisma.approvalRequest.update({ where: { id: failed.approval.id }, data: {
    status: 'approved', resolverId: seed.userId, effectActorContext: actorFor(seed),
    resolvedAt: new Date(Date.now() - 1000),
  } })
  const second = await seedSuspendedApproval(prisma, other)
  await prisma.approvalRequest.update({ where: { id: second.approval.id }, data: {
    status: 'approved', resolverId: other.userId, effectActorContext: actorFor(other), resolvedAt: new Date(),
  } })
  const failingClaim = new Proxy(prisma, { get(target, key) {
    if (key !== 'approvalRequest') return Reflect.get(target, key)
    return new Proxy(target.approvalRequest, { get(delegate, operation) {
      if (operation !== 'updateMany') return Reflect.get(delegate, operation)
      return (...args: Parameters<typeof delegate.updateMany>) => {
        if (args[0]?.where?.id === failed.approval.id) throw new Error('Controlled claim failure')
        return delegate.updateMany(...args)
      }
    } })
  } })
  await sweepApprovalEffects(failingClaim)
  const untouched = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: failed.approval.id } })
  assert.equal(untouched.effectCompletedAt, null)
  const completed = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: second.approval.id } })
  assert.ok(completed.effectCompletedAt)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: second.run.id } }), 1)
})

runDatabaseTest('an approval backlog reaches untried work at actual sixty-second recovery ticks', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(async () => { await cleanup(prisma, seed); await prisma.$disconnect() })
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  const malformedIds = Array.from({ length: 50 }, () => randomUUID())
  await prisma.approvalRequest.createMany({ data: malformedIds.map((id, index) => ({
    id, organizationId: seed.organizationId, action: 'tool.invoke', requesterId: seed.agentId,
    agentId: seed.agentId, continuationToken: randomUUID(), expiresAt: new Date(now + 3_600_000),
    reason: 'Historical execution proof is malformed', status: 'approved', resolverId: seed.userId,
    effectActorContext: {}, resolvedAt: new Date(now - 100_000 + index),
  })) })
  const ready = await seedSuspendedApproval(prisma, seed)
  await prisma.approvalRequest.update({ where: { id: ready.approval.id }, data: {
    status: 'approved', resolverId: seed.userId, effectActorContext: actorFor(seed), resolvedAt: new Date(now),
  } })
  await sweepApprovalEffects(prisma)
  const before = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: ready.approval.id } })
  assert.equal(before.effectCompletedAt, null)
  t.mock.timers.tick(60_000)
  await sweepApprovalEffects(prisma)
  t.mock.timers.tick(60_000)
  await sweepApprovalEffects(prisma)
  assert.ok((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: ready.approval.id } })).effectCompletedAt)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: ready.run.id } }), 1)
  assert.equal(await prisma.approvalRequest.count({ where: { id: { in: malformedIds }, effectCompletedAt: null } }), 50)
})

runDatabaseTest('concurrent approvers can create only one continuation', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(async () => {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  })
  const suspended = await seedSuspendedApproval(prisma, seed)
  const [first, second] = await Promise.all([
    resolveApprovalRequest(prisma, suspended.approval.id, actorFor(seed), 'approved'),
    resolveApprovalRequest(prisma, suspended.approval.id, actorFor(seed), 'approved'),
  ])
  assert.equal([first, second].filter((result) => result && !('error' in result)).length, 1)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: suspended.run.id } }), 1)
})

for (const [toolName, provider, quiet] of [
  ['email_send', null, true], ['gmail_draft_send', null, true], ['mailbox_send', null, true],
  ['clients_reply', 'email', true], ['clients_reply', 'facebook', false], ['clients_reply', 'sms', false],
  ['message_send', null, false],
] as const) {
  runDatabaseTest(`Cancel ${toolName}${provider ? ` (${provider})` : ''} closes its gate without fresh inference`,
    async (t) => {
      const prisma = new PrismaClient()
      const seed = await seedTeam(prisma)
      t.after(async () => { await cleanup(prisma, seed); await prisma.$disconnect() })
      const suspended = await seedSuspendedApproval(prisma, seed)
      const endpoint = provider ? await prisma.commsEndpoint.create({ data: {
        organizationId: seed.organizationId, teamId: seed.teamId, provider,
        externalAccountId: randomUUID(), address: 'controlled@example.test', label: 'Controlled provider',
      } }) : null
      await prisma.approvalRequest.update({ where: { id: suspended.approval.id }, data: {
        toolName, requiredApproverUserId: seed.userId,
        ...(endpoint ? { context: { commsEndpointId: endpoint.id } } : {}),
      } })
      await prisma.agent.update({ where: { id: seed.agentId }, data: { status: 'waiting_approval' } })
      const card = await prisma.message.create({ data: { threadId: seed.threadId, agentId: seed.agentId,
        role: 'assistant', content: 'Frozen proposed action', metadata: { approvalGate: {
          action: 'tool.invoke', approvalId: suspended.approval.id, runId: suspended.run.id,
          checkpointId: suspended.checkpoint.id, status: 'pending', toolName,
        } } } })
      const result = await resolveApprovalRequest(prisma, suspended.approval.id, actorFor(seed), 'rejected')
      assert.ok(result && !('error' in result))
      assert.equal((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: suspended.approval.id } })).status,
        'rejected')
      assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: suspended.run.id } })).status, 'completed')
      assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: suspended.task.id } })).status, 'done')
      assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: seed.agentId } })).status, 'idle')
      assert.equal(await prisma.run.count({ where: { continuationOfRunId: suspended.run.id } }), 0)
      assert.equal(await prisma.queueJob.count({ where: { payload: {
        path: ['threadId'], equals: seed.threadId } } }), 0)
      const checkpoint = await prisma.runCheckpoint.findUniqueOrThrow({ where: { id: suspended.checkpoint.id } })
      assert.equal(checkpoint.consumedAt, null)
      assert.deepEqual((await prisma.message.findUniqueOrThrow({ where: { id: card.id } })).metadata,
        { approvalGate: { action: 'tool.invoke', approvalId: suspended.approval.id, runId: suspended.run.id,
          checkpointId: suspended.checkpoint.id, status: 'rejected', toolName } })
      assert.equal(await prisma.message.count({ where: { threadId: seed.threadId, role: 'assistant' } }), quiet ? 1 : 2,
        quiet ? 'Email Cancel only updates its original card' : 'Other actions retain their terminal notice')
    })
}

if (process.env.NESSIE_NESTED_RESOURCE_EVIDENCE) {
  runDatabaseTest('an approved page read still needs current source access on its continuation', async t => {
    const { prepareNestedPages, compareNestedPage } = await import('../../worker/test-harness/nested-resource-comparison.js')
    const { hashJsonValue } = await import('../../worker/src/run/tool-util.js')
    const prisma = new PrismaClient()
    const seed = await seedTeam(prisma)
    t.after(async () => { await prisma.$disconnect() })
    const pages = await prepareNestedPages(t, prisma, seed, true)
    const args = { pageId: pages.restricted.pageId }
    for (const arm of ['allow', 'deny'] as const) {
      const parked = await seedSuspendedApproval(prisma, seed)
      await prisma.approvalRequest.update({ where: { id: parked.approval.id }, data: {
        toolName: 'kb_page_read', argsHash: hashJsonValue(args),
        context: { inputSummary: JSON.stringify(args), toolName: 'kb_page_read' },
        reason: 'Review the assigned page read', requiredApproverUserId: seed.userId,
        resumeState: { actorContext: actorFor(seed), args, messageId: parked.run.triggerMessageId!, interactive: true },
      } })
      const response = await pages.api.approve(parked.approval.id)
      assert.equal(response.status, 200, response.body)
      const child = await prisma.run.findFirstOrThrow({ where: { continuationOfRunId: parked.run.id } })
      await compareNestedPage(prisma, pages, child.id, '16.03', { arm, id: parked.approval.id },
        { requestId: response.requestId, status: response.status, historicalActor: seed.userId })
      await prisma.run.update({ where: { id: child.id }, data: { status: 'completed' } })
    }
    await prisma.organization.delete({ where: { id: seed.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [seed.userId, pages.author] } } })
  })
}


const lostAuthorityCases = ['connection only', 'connection and team membership', 'connection and organisation membership'] as const
for (const ended of lostAuthorityCases) {
  runDatabaseTest('delivery settles a committed paired approval after losing ' + ended, async t => {
    const prisma = new PrismaClient()
    const seed = await seedTeam(prisma)
    const resolver = await prisma.user.create({ data: { email: `resolver-${randomUUID()}@example.test` } })
    t.after(async () => {
      await cleanup(prisma, seed)
      await prisma.user.delete({ where: { id: resolver.id } })
      await prisma.$disconnect()
    })
    await prisma.organizationMember.create({ data: {
      organizationId: seed.organizationId, userId: resolver.id, role: 'owner',
    } })
    await prisma.teamMember.create({ data: { teamId: seed.teamId, userId: resolver.id, role: 'owner' } })
    const { approval, run } = await seedSuspendedApproval(prisma, seed)
    const credential = await prisma.agentAccessCredential.create({ data: {
      organizationId: seed.organizationId, teamId: seed.teamId, projectId: seed.projectId, userId: resolver.id,
      label: 'Revoked approval credential', tokenPrefix: 'nag1_test', tokenHash: randomUUID(),
      scopes: ['approvals_write'], tokenVersion: 0, expiresAt: new Date(Date.now() + 60_000),
    } })
    const actor = actorFor({ ...seed, userId: resolver.id })
    await prisma.approvalRequest.update({ where: { id: approval.id }, data: {
      status: 'approved', resolution: 'approved', resolverId: resolver.id, resolvedAt: new Date(),
      effectActorContext: { ...actor, actionContext: { ...actor.actionContext, agentCredentialId: credential.id } },
    } })
    await prisma.agentAccessCredential.update({ where: { id: credential.id }, data: { revokedAt: new Date() } })
    if (ended === 'connection and team membership') {
      await prisma.teamMember.delete({ where: { teamId_userId: { teamId: seed.teamId, userId: resolver.id } } })
      const member = await prisma.organizationMember.findUniqueOrThrow({
        where: { organizationId_userId: { organizationId: seed.organizationId, userId: resolver.id } },
      })
      assert.equal(member.deactivatedAt, null)
    }
    if (ended === 'connection and organisation membership') await prisma.organizationMember.updateMany({
      where: { organizationId: seed.organizationId, userId: resolver.id }, data: { deactivatedAt: new Date() },
    })
    await sweepApprovalEffects(prisma)
    const settled = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })
    assert.equal(settled.status, 'approved')
    assert.ok(settled.effectCompletedAt, settled.resolutionNote ?? 'effect did not settle')
    assert.equal(settled.effectRetryAt, null)
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).status, 'completed')
    const continuations = await prisma.run.count({ where: { continuationOfRunId: run.id } })
    assert.equal(continuations, ended === 'connection only' ? 1 : 0)
    if (ended !== 'connection only') assert.match(settled.resolutionNote ?? '', /effect refused/)
  })
}
