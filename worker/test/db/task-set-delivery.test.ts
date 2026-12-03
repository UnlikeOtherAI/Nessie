import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readTaskSetAttemptAdmission } from '@nessie/db'
import { controlTaskSetForActor, updateTaskSetForActor, type TaskSetModelDeps } from '@nessie/team-admin'
import { finalizeTaskSet } from '../../src/task-sets/finalize.js'
import { dispatchNextMailboxMessage } from '../../src/control/mailbox.js'
import { seedCompletedTaskSetStart, taskSetFinalizationFixture } from '../../src/task-sets/finalization-fixture.js'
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
  const resumed = await controlTaskSetForActor(deps, actor, f.set.id, { action: 'resume' }, randomUUID())
  const saved = await f.prisma.taskSet.findUniqueOrThrow({ where: { id: f.set.id } })
  const receipt = await f.prisma.agentTriggerDelivery.findFirstOrThrow({
    where: { source: 'explicit_human_start', trigger: { agentId: f.receiver.id } },
  })
  assert.equal(resumed.status, 'running')
  assert.equal(await readTaskSetAttemptAdmission(f.prisma, saved.id), true)
  assert.deepEqual(receipt.payload, {
    kind: 'task_set_resume', subjectId: saved.id, actorId: f.user.id, organizationId: f.org.id,
    teamId: f.origin.tenant.teamId, processor, processorPin: saved.processorPin,
  })
  assert.equal((saved.launchOrigin as { actionContext: { requestId: string } }).actionContext.requestId,
    actor.actionContext.requestId)
  const audit = await f.prisma.auditLog.findFirstOrThrow({ where: { action: 'task_set.resume', resourceId: saved.id } })
  assert.deepEqual(audit.metadata, { triggerDeliveryId: receipt.id })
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
