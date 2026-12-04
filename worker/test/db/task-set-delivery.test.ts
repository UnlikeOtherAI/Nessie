import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import {
  readTaskSetAttemptAdmission, readTaskSetAttemptOrigin, readTaskSetRunManualDelivery, recordRunAdmission,
} from '@nessie/db'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { controlTaskSetForActor, updateTaskSetForActor, type TaskSetModelDeps } from '@nessie/team-admin'
import { auditTaskSetMutation, recordManualStartDelivery } from '@nessie/team-admin'
import { finalizeTaskSet } from '../../src/task-sets/finalize.js'
import { claimTaskSetItem } from '../../src/task-sets/admission.js'
import { dispatchNextMailboxMessage } from '../../src/control/mailbox.js'
import { seedCompletedTaskSetStart, taskSetFinalizationFixture } from '../../src/task-sets/finalization-fixture.js'
import { seedTaskSetRecoveryFixture } from '../../src/task-sets/recovery-fixture.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'
import { realtime } from './mailbox-serialization-fixture.js'

runDatabaseTest('resuming after a processor change records the new processor and owner proof', async (t) => {
  const f = await taskSetFinalizationFixture(t)
  const host = await f.prisma.localInferenceHost.create({ data: {
    organizationId: f.org.id, custodianUserId: f.user.id, displayLabel: 'Test computer',
    publicKey: 'test-public-key', publicKeyFingerprint: randomUUID(), transport: 'desktop',
  } })
  const binding = await f.prisma.agentLocalInferenceBinding.create({ data: {
    organizationId: f.org.id, agentId: f.receiver.id, hostId: host.id, agentEditRevision: new Date(),
    capabilitySnapshot: { tools: true }, manifestDigest: 'a'.repeat(64), modelName: 'local-model',
    numCtx: 8192, policyVersion: 1, status: 'active',
  } })
  await f.prisma.agent.update({ where: { id: f.receiver.id }, data: { localInferenceBindingId: binding.id } })
  await f.prisma.taskSet.update({ where: { id: f.set.id }, data: { status: 'paused' } })
  const actor = {
    actor: { actorType: 'user' as const, actorId: f.user.id, roles: ['owner'] },
    tenant: f.origin.tenant, actionContext: { requestId: randomUUID() },
  }
  const deps = { prisma: f.prisma, ledgerIdentity: null, modelConfig: {} as TaskSetModelDeps['modelConfig'] }
  const processor = { provider: 'local/ollama', model: binding.modelName, localInferenceBindingId: binding.id }
  await updateTaskSetForActor(deps, actor, f.set.id, { processor })
  await f.prisma.taskSet.update({ where: { id: f.set.id }, data: { processorPin: Prisma.DbNull } })
  const resumed = await controlTaskSetForActor(deps, actor, f.set.id, { action: 'resume' }, randomUUID())
  const saved = await f.prisma.taskSet.findUniqueOrThrow({ where: { id: f.set.id } })
  const receipt = await f.prisma.agentTriggerDelivery.findFirstOrThrow({
    where: { source: 'explicit_human_start', trigger: { agentId: f.receiver.id } },
  })
  assert.equal(resumed.status, 'running')
  assert.deepEqual(saved.processorPin, {
    kind: 'local', bindingId: binding.id, hostId: host.id, revision: binding.revision,
    manifestDigest: binding.manifestDigest, numCtx: binding.numCtx,
  })
  assert.equal(await readTaskSetAttemptAdmission(f.prisma, saved.id), true)
  assert.deepEqual(receipt.payload, {
    kind: 'task_set_resume', subjectId: saved.id, actorId: f.user.id, organizationId: f.org.id,
    teamId: f.origin.tenant.teamId, processor, processorPin: saved.processorPin,
  })
  assert.equal((saved.launchOrigin as { actionContext: { requestId: string } }).actionContext.requestId,
    actor.actionContext.requestId)
  const audit = await f.prisma.auditLog.findFirstOrThrow({ where: { action: 'task_set.resume', resourceId: saved.id } })
  assert.deepEqual(audit.metadata, { triggerDeliveryId: receipt.id, launchRevision: saved.revision })

  const agentActor = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'agent', actorId: f.agent.id },
    tenant: actor.tenant,
    actionContext: { requestId: randomUUID(), agentId: f.agent.id, effectiveUserId: f.user.id },
  })
  const paused = await f.prisma.taskSet.update({ where: { id: saved.id }, data: { status: 'paused' } })
  const parentTrigger = await f.prisma.agentTrigger.create({ data: { agentId: f.agent.id, type: 'interval' } })
  const parentDelivery = await f.prisma.agentTriggerDelivery.create({ data: {
    triggerId: parentTrigger.id, status: 'delivered', source: 'scheduler',
  } })
  const parent = await f.prisma.run.create({ data: {
    agentId: f.agent.id, threadId: f.thread.id, status: 'running',
    triggerId: parentTrigger.id, triggerDeliveryId: parentDelivery.id,
  } })
  const invocation = { runId: parent.id, agentId: f.agent.id, toolCallId: randomUUID() }
  const agentResume = () => controlTaskSetForActor(deps, agentActor, saved.id, { action: 'resume' },
    undefined, invocation)
  await assert.rejects(agentResume(), { code: 'TASK_SET_PARENT_REQUIRED' })
  assert.equal((await f.prisma.taskSet.findUniqueOrThrow({ where: { id: saved.id } })).revision, paused.revision)

  await recordRunAdmission(f.prisma, parent.id, true)
  await agentResume()
  assert.deepEqual(await readTaskSetAttemptOrigin(f.prisma, saved.id), {
    verified: true, parentRunId: parent.id, controllerDeliveryId: null,
  })
  assert.equal(await claimTaskSetItem(f.prisma, saved.id, paused.revision), 'stale')
  const parentAudit = await f.prisma.auditLog.findFirstOrThrow({
    where: { action: 'task_set.resume', resourceId: saved.id, actorType: 'agent' },
  })
  assert.equal(parentAudit.actorId, f.agent.id)
  assert.deepEqual(parentAudit.metadata, {
    parentRunId: parent.id, parentAgentId: f.agent.id, toolCallId: invocation.toolCallId,
    executionAgentId: f.receiver.id, ownerUserId: f.user.id, teamId: f.origin.tenant.teamId,
    processor, processorPin: saved.processorPin, launchRevision: paused.revision + 1,
  })
  await f.prisma.agentTrigger.update({ where: { id: parentTrigger.id }, data: { enabled: false } })
  assert.equal(await readTaskSetAttemptOrigin(f.prisma, saved.id), null)
})

runDatabaseTest('each task-set item retains its own manual controller receipt after resume', async (t) => {
  const { prisma, create, actor, team, user, organization, project, channel } = await seedTaskSetRecoveryFixture(t)
  const hidden = await prisma.team.create({ data: { projectId: project.id, name: 'System home', systemManaged: true } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id, channelRoot: true } })
  await prisma.channel.update({ where: { id: channel.id }, data: {
    teamId: hidden.id, systemChannelType: 'system_agent', type: 'dm', visibility: 'private',
  } })
  const set = await create()
  const authorize = (action: 'start' | 'resume') => prisma.$transaction(async (tx) => {
    const current = await tx.taskSet.findUniqueOrThrow({ where: { id: set.id } })
    const receipt = await recordManualStartDelivery(tx, actor, { agentId: current.executionAgentId }, {
      kind: `task_set_${action}`, subjectId: current.id, actionKey: randomUUID(),
      binding: { processor: current.processor, processorPin: current.processorPin },
    })
    await auditTaskSetMutation(tx, actor, set.id, action, receipt.triggerDeliveryId,
      { launchRevision: current.revision })
    return receipt.triggerDeliveryId
  })
  const lookup = (runId: string, userId = user.id, teamId = team.id) =>
    readTaskSetRunManualDelivery(prisma, { runId, userId, teamId, organizationId: organization.id })
  const firstReceipt = await authorize('start')
  const first = await claimTaskSetItem(prisma, set.id)
  assert.ok(first && !('blocked' in first))
  assert.equal(await lookup(first.attempt.runId), firstReceipt)
  assert.equal(await lookup(first.attempt.runId, randomUUID()), null)
  assert.equal(await lookup(first.attempt.runId, user.id, randomUUID()), null)

  // Simulate a completed first item and a different processor selected before resuming.
  await prisma.$transaction([
    prisma.run.update({ where: { id: first.attempt.runId }, data: { status: 'completed' } }),
    prisma.taskSetAttempt.update({ where: { id: first.attempt.id }, data: { status: 'completed' } }),
    prisma.taskSetItem.update({ where: { id: first.item.id }, data: { status: 'completed', result: 'Done' } }),
    prisma.taskSet.update({ where: { id: set.id }, data: {
      currentItemId: null, nextSequence: 2, nextAttemptAt: new Date(0), revision: { increment: 1 },
      processor: { provider: 'openai', model: 'replacement' }, processorPin: { model: 'replacement' },
    } }),
  ])
  const secondReceipt = await authorize('resume')
  const second = await claimTaskSetItem(prisma, set.id)
  assert.ok(second && !('blocked' in second))
  assert.notEqual(firstReceipt, secondReceipt)
  assert.equal(await lookup(second.attempt.runId), secondReceipt)
  assert.equal(await lookup(first.attempt.runId), firstReceipt)
  await assert.rejects(prisma.run.update({ where: { id: first.attempt.runId },
    data: { taskSetControllerDeliveryId: secondReceipt } }), /task-set controller delivery is immutable/)
})

runDatabaseTest('task-set mailbox delivery stamps full basis, private authors and original actor without peer depth', async (t) => {
  const f = await taskSetFinalizationFixture(t)
  await assertGlobalQueuesQuiet(f.prisma)
  await seedCompletedTaskSetStart(f.prisma, f.set, f.origin.tenant.teamId)
  const disclosure = { ...f.disclosure,
    disclosureSources: [{ sourceChannelId: f.channel.id, sourceAuthorUserId: f.user.id }] }
  await f.prisma.taskSetItem.update({ where: { taskSetId_sequence: { taskSetId: f.set.id, sequence: 1 } }, data: {
    resultDisclosure: disclosure,
  } })
  await f.prisma.taskSet.update({ where: { id: f.set.id }, data: {
    receiver: { agentId: f.receiver.id, channelId: f.channel.id, instructions: 'Write documentation.' },
    deliveryStatus: 'pending',
  } })
  await finalizeTaskSet(f.deps, f.set.id)
  const mail = await f.prisma.agentMailboxMessage.findFirstOrThrow({ where: { taskSetId: f.set.id } })
  await f.prisma.agentMailboxMessage.update({ where: { id: mail.id }, data: { visibleAt: new Date(0) } })
  assert.equal(await dispatchNextMailboxMessage(f.prisma, realtime), true)
  assert.equal((await f.prisma.agentMailboxMessage.findUniqueOrThrow({ where: { id: mail.id } })).status, 'delivered')
  const prompt = await f.prisma.message.findFirstOrThrow({ where: { threadId: f.thread.id, role: 'system' },
    include: { basisScopes: true, disclosureSources: true } })
  const receipt = await f.prisma.run.findFirstOrThrow({
    where: { triggerMessageId: prompt.id }, select: { id: true, taskSetControllerDeliveryId: true },
  })
  assert.ok(mail.taskSetControllerDeliveryId)
  assert.equal(receipt.taskSetControllerDeliveryId, mail.taskSetControllerDeliveryId)
  assert.equal(await readTaskSetRunManualDelivery(f.prisma, {
    runId: receipt.id, organizationId: f.org.id, teamId: f.origin.tenant.teamId, userId: f.user.id,
  }), mail.taskSetControllerDeliveryId)
  assert.deepEqual(prompt.disclosureSources.map(({ sourceChannelId, sourceAuthorUserId }) =>
    ({ sourceChannelId, sourceAuthorUserId })), disclosure.disclosureSources)
  assert.ok(prompt.basisScopes.some((scope) => scope.scopeType === 'user' && scope.scopeId === f.user.id))
  assert.ok(prompt.basisScopes.some((scope) => scope.scopeType === 'channel' && scope.scopeId === f.channel.id))
  const queued = await f.prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `mailbox:${mail.id}` } })
  const payload = queued.payload as { actorContext: { actor: { actorId: string; actorType: string };
    actionContext: { effectiveUserId: string; purpose: string; correlationId: string } } }
  assert.deepEqual(payload.actorContext.actor, { actorId: f.user.id, actorType: 'user' })
  assert.equal(payload.actorContext.actionContext.effectiveUserId, f.user.id)
  assert.equal(payload.actorContext.actionContext.purpose, 'task_set.delivery')
  assert.equal(payload.actorContext.actionContext.correlationId, `task-set:${f.set.id}`)
  assert.equal(mail.peerDelegationDepth, null)
  await finalizeTaskSet(f.deps, f.set.id)
  assert.equal((await f.prisma.taskSet.findUniqueOrThrow({ where: { id: f.set.id } })).status, 'completed')
  assert.equal(await f.prisma.taskSetAttempt.count({ where: { item: { taskSetId: f.set.id } } }), 0)
})
