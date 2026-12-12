import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Prisma, PrismaClient } from '@prisma/client'
import { assertRunAdmission } from '@nessie/db'
import { resolveRunTriggerDelivery, resumeSuspendedRun } from '@nessie/team-admin'
import { captureActorAuthorityReference } from '@nessie/schemas'
import type { RunAutoContinuationJobPayload, RunExecuteJobPayload } from '@nessie/schemas'

import { startAutoContinuation } from '../../src/run/execute/continuation.js'
import { admitLocalActor, runDatabaseTest } from './support.js'

for (const scope of ['private', 'team'] as const) for (const resume of ['approval', 'auto'] as const) {
  runDatabaseTest(`${scope} mail ${resume} continuation retains exact delivery and captured owner/team`, async t => {
    const prisma = new PrismaClient()
    const organization = await prisma.organization.create({ data: { name: `mail-continuation-${randomUUID()}` } })
    const user = await prisma.user.create({ data: { displayName: 'Local fixture', email: `${randomUUID()}@example.test` } })
    const continuedIds: string[] = []
    t.after(async () => {
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: continuedIds.flatMap(id =>
        [`mail-approval:${id}`, `run:continue:${id}`]) } } })
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.delete({ where: { id: user.id } })
      await prisma.$disconnect()
    })
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Mail' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Mail' } })
    await prisma.organizationMember.create({ data: { organizationId: organization.id,
      userId: user.id, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    const agent = await prisma.agent.create({ data: { organizationId: organization.id,
      ...(scope === 'private'
        ? { agentKind: 'personal_assistant', systemManaged: true,
          surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user' }
        : { projectId: project.id, teamId: team.id }),
      name: 'Mail fixture', role: 'assistant' } })
    const channel = await prisma.channel.create({ data: { organizationId: organization.id, projectId: project.id,
      teamId: team.id, label: 'Mail', visibility: scope === 'private' ? 'private' : 'public',
      ...(scope === 'private' ? { type: 'dm', systemChannelType: 'personal_assistant',
        dmKey: `pa:${organization.id}:${user.id}:${team.id}`, members: { create: { userId: user.id } } }
        : { type: 'standard', slug: `mail-${randomUUID()}` }),
    } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const message = await prisma.message.create({ data: { threadId: thread.id, role: 'system', content: 'Native mail receipt' } })
    const trigger = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'event',
      targetChannelId: channel.id, targetThreadId: thread.id } })
    const receipt = await prisma.agentTriggerDelivery.create({ data: { triggerId: trigger.id,
      source: 'comms.sync', payload: { eventType: 'comms.email.received', ownerUserId: user.id,
        ...(scope === 'team' ? { teamId: team.id } : {}) } } })
    const source = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id,
      principalUserId: scope === 'private' ? user.id : null, triggerMessageId: message.id,
      triggerId: trigger.id, triggerDeliveryId: receipt.id, status: resume === 'approval' ? 'waiting_approval' : 'completed' } })
    const checkpoint = await prisma.runCheckpoint.create({ data: {
      sources: { version: 1, links: [], investigationReceipts: [] },
      organizationId: organization.id,
      runId: source.id, agentId: agent.id, threadId: thread.id, reason: 'approval', note: 'Continue exact mail work' } })
    const actorContext = await admitLocalActor(prisma, { actor: { actorId: user.id, actorType: 'user' as const },
      tenant: { organizationId: organization.id, teamId: team.id },
      actionContext: { requestId: randomUUID(), effectiveUserId: user.id, purpose: 'comms.sync' } })
    await prisma.run.update({ where: { id: source.id },
      data: { authorizationOrigin: captureActorAuthorityReference(actorContext) as Prisma.InputJsonValue,
        authorityCapturePending: false } })
    await assertRunAdmission(prisma, { runId: source.id, agentId: agent.id, threadId: thread.id, actorContext })
    let continuedId: string | null
    if (resume === 'approval') {
      const result = await prisma.$transaction(tx => resumeSuspendedRun(tx, {
        runId: source.id, triggerMessageId: message.id, organizationId: organization.id,
        suspendedStatus: 'waiting_approval', resumeActorContext: actorContext as never,
        resumedByUserId: user.id, interactive: true, queueKeyPrefix: 'mail-approval',
      }))
      continuedId = result.runId
    } else {
      continuedId = await startAutoContinuation(prisma, {
        checkpointId: checkpoint.id, attempt: 1,
        source: { actorContext, agentId: agent.id, messageId: message.id, runId: source.id, threadId: thread.id },
        stoppedRun: { id: source.id, agentId: agent.id, channelId: channel.id,
          organizationId: organization.id, threadId: thread.id, principalUserId: source.principalUserId,
          replyPlacement: null },
      } as RunAutoContinuationJobPayload)
    }
    assert(continuedId)
    continuedIds.push(continuedId)
    const continued = await prisma.run.findUniqueOrThrow({ where: { id: continuedId } })
    assert.equal(continued.triggerId, trigger.id)
    assert.equal(continued.triggerDeliveryId, null, 'the unique receipt still belongs to its initial run')
    assert.deepEqual(await resolveRunTriggerDelivery(prisma, {
      runId: continued.id, agentId: agent.id, threadId: thread.id, organizationId: organization.id,
    }), { triggerId: trigger.id, triggerDeliveryId: receipt.id, sourceRunId: source.id })
    for (const denied of [{ agentId: randomUUID() }, { threadId: randomUUID() }, { organizationId: randomUUID() }]) {
      assert.equal(await resolveRunTriggerDelivery(prisma, {
        runId: continued.id, agentId: agent.id, threadId: thread.id, organizationId: organization.id, ...denied,
      }), null, 'a different agent, conversation or tenant cannot inherit the receipt')
    }
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: source.id } })).triggerDeliveryId, receipt.id)
    assert.equal(continued.principalUserId, source.principalUserId)
    assert.equal(continued.threadId, thread.id)
    assert.equal(continued.continuationOfRunId, source.id)
    const queued = await prisma.queueJob.findFirstOrThrow({ where: {
      idempotencyKey: resume === 'approval' ? `mail-approval:${continuedId}` : `run:continue:${continuedId}`,
    } })
    const payload = queued.payload as unknown as RunExecuteJobPayload
    assert.equal(payload.actorContext.actionContext.effectiveUserId, user.id)
    assert.equal(payload.actorContext.tenant.organizationId, organization.id)
    assert.equal(payload.actorContext.tenant.teamId, team.id)
    assert.equal(payload.threadId, thread.id)
  })
}
