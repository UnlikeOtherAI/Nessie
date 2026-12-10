import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createWorkflowTrigger } from '@nessie/team-admin'
import { AuthorizedActionContextSchema, TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { PrismaClient } from '@prisma/client'
import { triggerResourceApi } from '../../../api/test/fixtures/trigger-resource-api.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { planProducerCase } from '../../test-harness/producer-observation.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { dispatchNextMailboxMessage } from '../../src/control/mailbox.js'
import { executeWorkflowRun } from '../../src/control/workflows.js'
import { realtime } from './mailbox-serialization-fixture.js'
import { seedWorkflowInstallation, workflowLocalActor } from './workflow-local-fixture.js'

test('the open-event workflow retains its publisher and holds service mail without a child execution grant', {
  skip: !process.env.DATABASE_URL,
}, async t => {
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
  await prisma.workflowInstallation.update({ where: { id: installationId }, data: { pinnedGraphJson: { steps: [{
    id: 'work', type: 'agent', input: { agentId: agent.id, channelId, threadId: thread.id, body: 'Review assigned work.' },
  }] } } })
  const eventType = 'fixture.' + randomUUID()
  const rule = await createWorkflowTrigger(prisma, installationId, { type: 'event', config: { events: [eventType] } },
    { actorContext: workflowLocalActor(seed), authorUserId: seed.userId })
  assert.ok(rule)
  const api = await triggerResourceApi(t, seed, publisher.id, { role: 'owner' })
  const observe = planProducerCase(['07.02', 'worker', 'workflow-controller',
    'inspect-event-workflow-agent-step-mailbox', 'admission', 'step-agent'], {
    actor: publisher.id, agent: agent.id, team: teamId, resource: installationId, fixtureRevision: rule.id,
  }, { allow: 'publisher may publish in the team', deny: 'publisher lost the admin role before mailbox dispatch',
    partial: 'The admitted installation may queue the step. Its service has no child execution grant.' })
  const admission = localFixtureAdmission(prisma)
  const key = randomUUID()
  const response = await api.postEvent(eventType, key)
  assert.equal(response.statusCode, 202, response.body)
  const idempotencyKey = 'trigger-event:' + organizationId + ':' + key
  const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey } })
  observe('allow', 'api', { status: response.statusCode, requestId: response.headers['x-fixture-request-id'] },
    { queueJobId: job.id, publisher: publisher.id })
  await dispatchEventTriggers(prisma, TriggerEventDispatchJobPayloadSchema.parse(job.payload), {}, admission, job.id)
  const delivery = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: rule.id } })
  const workflow = await prisma.workflowRun.findFirstOrThrow({ where: { triggerDeliveryId: delivery.id } })
  const controller = AuthorizedActionContextSchema.parse(workflow.admissionActorContext)
  assert.equal(controller.actor.actorType, 'service')
  assert.equal(controller.actor.actorId, installationId)
  await executeWorkflowRun({ prisma, workflowRunId: workflow.id, actorContext: controller,
    ledgerIdentity: null, humanAuthorityAdmission: admission })
  const mail = await prisma.agentMailboxMessage.findFirstOrThrow({ where: { workflowRunId: workflow.id } })
  assert.deepEqual(delivery.eventPublisher, { userId: publisher.id, organizationId, teamId,
    queueJobId: job.id, requestId: response.headers['x-fixture-request-id'] })
  assert.deepEqual([mail.actorType, mail.actorId, mail.toAgentId], ['service', installationId, agent.id])
  assert.equal(mail.uoaIdentity, null)
  assert.ok(mail.workflowStepRunId)
  const readStep = () => prisma.workflowStepRun.findUniqueOrThrow({ where: { id: mail.workflowStepRunId! },
    select: { id: true, status: true, agentRunId: true } })
  assert.equal((await readStep()).status, 'running')
  observe('allow', 'agent', { controller: controller.actor, configurator: seed.userId, publisher: publisher.id },
    { deliveryId: delivery.id, workflowRunId: workflow.id, mailboxId: mail.id, step: await readStep() })

  const membership = { organizationId_userId: { organizationId, userId: publisher.id } }
  await prisma.organizationMember.update({ where: membership, data: { role: 'member' } })
  const denied = await api.postEvent(eventType, randomUUID())
  assert.equal(denied.statusCode, 403, denied.body)
  assert.equal(denied.headers['x-fixture-actor-id'], publisher.id)
  observe('deny', 'api', { status: denied.statusCode, requestId: denied.headers['x-fixture-request-id'] },
    { body: denied.json() })

  assert.ok(await dispatchNextMailboxMessage(prisma, realtime, admission, mail.id))
  const held = await prisma.agentMailboxMessage.findUniqueOrThrow({ where: { id: mail.id },
    select: { id: true, status: true, deliveredAt: true, attempts: true } })
  assert.equal(held.status, 'queued')
  assert.equal(held.deliveredAt, null)
  assert.equal(held.attempts, 0)
  const step = await readStep()
  assert.equal(step.agentRunId, null)
  assert.equal(await prisma.run.count({ where: { threadId: thread.id, agentId: agent.id } }), 0)
  observe('deny', 'agent', { mailboxActor: mail.actorId, actorType: mail.actorType, publisher: publisher.id },
    { held, step })
})
