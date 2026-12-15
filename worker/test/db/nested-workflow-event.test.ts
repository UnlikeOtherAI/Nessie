import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { createWorkflowTrigger } from '@nessie/team-admin'
import { AuthorizedActionContextSchema, TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { PrismaClient } from '@prisma/client'
import { triggerResourceApi } from '../../../api/test/fixtures/trigger-resource-api.js'
import { registerWorkflowRunRoutes } from '../../../api/src/routes/workflows/runs.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { planProducerCase } from '../../test-harness/producer-observation.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { buildMailboxActorContext } from '../../src/control/mailbox-actor-context.js'
import { dispatchNextMailboxMessage, reclaimExpiredMailboxMessages } from '../../src/control/mailbox.js'
import { reapStuckWorkflowSteps } from '../../src/control/workflow-step-reaper.js'
import { executeWorkflowRun } from '../../src/control/workflows.js'
import { createWorkerHumanAuthority, HumanAuthorityDeferredError } from '../../src/run/human-authority.js'
import { realtime } from './mailbox-serialization-fixture.js'
import { seedWorkflowInstallation, workflowLocalActor } from './workflow-local-fixture.js'

const checkEventWorkflow = async (t: TestContext, withdrawPublisher: boolean) => {
  const prisma = new PrismaClient()
  const seed = await seedWorkflowInstallation(prisma)
  const publisher = await prisma.user.create({ data: { displayName: 'Synthetic event publisher' } })
  t.after(async () => {
    await prisma.queueJob.deleteMany({ where: { payload: { path: ['actorContext', 'tenant', 'organizationId'],
      equals: seed.organizationId } } })
    await prisma.organization.delete({ where: { id: seed.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [publisher.id, seed.userId] } } })
    await prisma.$disconnect()
  })
  const { organizationId, teamId, projectId, channelId, installationId } = seed
  await prisma.organizationMember.create({ data: { organizationId, userId: publisher.id, role: 'admin' } })
  await prisma.teamMember.create({ data: { teamId, userId: publisher.id } })
  await prisma.projectMember.create({ data: { projectId, userId: publisher.id, role: 'member' } })
  const thread = await prisma.thread.create({ data: { channelId } })
  const agent = await prisma.agent.create({ data: { name: 'Step agent', organizationId, teamId, projectId,
    bindings: { create: { channelId } } } })
  const noop = { type: 'transform', input: { expression: 'marker', source: { marker: 'local fixture' } } }
  await prisma.workflowInstallation.update({ where: { id: installationId }, data: { pinnedGraphJson: { steps: [
    { id: 'before', ...noop },
    { id: 'work', type: 'agent', input: { agentId: agent.id, channelId, threadId: thread.id, body: 'Return OK.' } },
    { id: 'after', ...noop },
  ] } } })
  const eventType = 'fixture.' + randomUUID()
  const rule = await createWorkflowTrigger(prisma, installationId, { type: 'event', config: { events: [eventType] } },
    { actorContext: workflowLocalActor(seed), authorUserId: seed.userId })
  assert.ok(rule)
  const api = await triggerResourceApi(t, seed, publisher.id, { role: 'owner', register: registerWorkflowRunRoutes })
  const observe = withdrawPublisher ? planProducerCase(['07.02', 'worker', 'workflow-controller',
    'inspect-event-workflow-agent-step-mailbox', 'admission', 'step-agent'], {
    actor: publisher.id, agent: agent.id, team: teamId, resource: installationId, fixtureRevision: rule.id,
  }, { allow: 'publisher may publish in the team', deny: 'publisher lost the admin role before mailbox dispatch',
    partial: 'The admitted installation may queue the step. Its service has no child execution grant.' }) : null
  const admission = localFixtureAdmission(prisma)
  const key = randomUUID()
  const response = await api.postEvent(eventType, key)
  assert.equal(response.statusCode, 202, response.body)
  const requestId = response.headers['x-fixture-request-id']
  assert.equal(typeof requestId, 'string')
  const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'trigger.event.dispatch',
    payload: { path: ['actorContext', 'actionContext', 'requestId'], equals: String(requestId) },
  } })
  observe?.('allow', 'api', { status: response.statusCode, requestId: response.headers['x-fixture-request-id'] },
    { queueJobId: job.id, publisher: publisher.id })
  await dispatchEventTriggers(prisma, TriggerEventDispatchJobPayloadSchema.parse(job.payload), {}, admission, job.id)
  const delivery = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: rule.id } })
  const workflow = await prisma.workflowRun.findFirstOrThrow({ where: { triggerDeliveryId: delivery.id } })
  const controller = AuthorizedActionContextSchema.parse(workflow.admissionActorContext)
  assert.equal(controller.actor.actorType, 'service')
  assert.equal(controller.actor.actorId, installationId)
  const { config } = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: rule.id }, select: { config: true } })
  assert.deepEqual(config, { events: [eventType], authorUserId: seed.userId })
  assert.equal(controller.actionContext.effectiveUserId, undefined)
  assert.equal(controller.actionContext.authorizerOrigin, undefined)
  await executeWorkflowRun({ prisma, workflowRunId: workflow.id, actorContext: controller,
    ledgerIdentity: null, humanAuthorityAdmission: admission })
  const mail = await prisma.agentMailboxMessage.findFirstOrThrow({ where: { workflowRunId: workflow.id } })
  assert.deepEqual(delivery.eventPublisher, { userId: publisher.id, organizationId, teamId,
    queueJobId: job.id, requestId, callerKey: key })
  assert.deepEqual([mail.actorType, mail.actorId, mail.toAgentId], ['service', installationId, agent.id])
  assert.equal(mail.uoaIdentity, null)
  assert.ok(mail.workflowStepRunId)
  const readStep = () => prisma.workflowStepRun.findUniqueOrThrow({ where: { id: mail.workflowStepRunId! },
    select: { id: true, status: true, agentRunId: true } })
  assert.equal((await readStep()).status, 'running')
  observe?.('allow', 'agent', { controller: controller.actor, configurator: seed.userId, publisher: publisher.id },
    { deliveryId: delivery.id, workflowRunId: workflow.id, mailboxId: mail.id, step: await readStep() })

  const membership = { organizationId_userId: { organizationId, userId: publisher.id } }
  if (withdrawPublisher) {
    await prisma.organizationMember.update({ where: membership, data: { role: 'member' } })
    const denied = await api.postEvent(eventType, randomUUID())
    assert.equal(denied.statusCode, 403, denied.body)
    assert.equal(denied.headers['x-fixture-actor-id'], publisher.id)
    observe?.('deny', 'api', { status: denied.statusCode, requestId: denied.headers['x-fixture-request-id'] },
      { body: denied.json() })
  }

  const publisherRole = (await prisma.organizationMember.findUniqueOrThrow({ where: membership })).role
  assert.equal(publisherRole, withdrawPublisher ? 'member' : 'admin')
  assert.equal((await prisma.workflowInstallation.findUniqueOrThrow({ where: { id: installationId } })).status, 'active')
  const stepActor = buildMailboxActorContext({
    actorId: installationId, actorType: 'service', channelId, organizationId, projectId,
    targetAgentId: agent.id, teamId, threadId: thread.id, uoaIdentity: mail.uoaIdentity,
  })
  await assert.rejects(
    createWorkerHumanAuthority({ prisma, humanAuthorityAdmission: admission }, stepActor),
    (error: unknown) => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'denied',
  )
  assert.ok(await dispatchNextMailboxMessage(prisma, realtime, admission, mail.id))
  assert.equal(await dispatchNextMailboxMessage(prisma, realtime, admission, mail.id), false)
  await reclaimExpiredMailboxMessages(prisma)
  await reapStuckWorkflowSteps(prisma)
  assert.equal(await dispatchNextMailboxMessage(prisma, realtime, admission, mail.id), false)
  const settled = await prisma.agentMailboxMessage.findUniqueOrThrow({ where: { id: mail.id },
    select: { id: true, status: true, deliveredAt: true, attempts: true, claimedAt: true, visibleAt: true } })
  assert.equal(settled.status, 'dead_letter')
  assert.equal(settled.deliveredAt, null)
  assert.equal(settled.attempts, 1)
  assert.equal(settled.claimedAt, null)
  const step = await readStep()
  assert.equal(step.status, 'failed')
  const detail = await api.observeSignedResource('GET', '/api/v1/workflows/workflow-runs/' + workflow.id)
  assert.equal(detail.status, 200, detail.body)
  const { run, steps } = JSON.parse(detail.body).data
  assert.equal(run.status, 'failed')
  assert.deepEqual(steps.map((s: { status: string }) => s.status), ['completed', 'failed', 'skipped'])
  assert.equal(steps[0].output.result, 'local fixture')
  assert.match(steps[1].errorMessage, /person must start the workflow/)
  assert.equal(steps[1].errorMessage, run.summary)
  assert.equal(await prisma.queueJob.count({ where: {
    idempotencyKey: { endsWith: `workflow-run-event:${workflow.id}:failed` },
  } }), 1)
  assert.equal(step.agentRunId, null)
  assert.equal(await prisma.run.count({ where: { threadId: thread.id, agentId: agent.id } }), 0)
  const admissions = await prisma.independentRunAdmissionReceipt.count({
    where: { OR: [
      { triggerDeliveryIds: { has: delivery.id } },
      { nestedLineage: { path: ['rootDeliveryId'], equals: delivery.id } },
    ] },
  })
  assert.equal(admissions, 0)
  t.diagnostic(JSON.stringify({ publisherRole, deliveryId: delivery.id, workflowRunId: workflow.id,
    mailboxId: mail.id, stepId: step.id, authority: 'denied', admissions, childRuns: 0,
    mailboxClaim: settled.status, runStatus: run.status, detailStatus: detail.status }))
  observe?.('deny', 'agent', { mailboxActor: mail.actorId, actorType: mail.actorType, publisher: publisher.id },
    { settled, step })
}

test('open-event workflow reports an unsupported agent step while its publisher remains authorized', {
  skip: !process.env.DATABASE_URL,
}, t => checkEventWorkflow(t, false))

test('publisher withdrawal also leaves open-event workflow service mail without a child run', {
  skip: !process.env.DATABASE_URL,
}, t => checkEventWorkflow(t, true))
