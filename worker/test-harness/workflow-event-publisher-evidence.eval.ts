import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { openTriggerEvidenceArchive } from './trigger-evidence-archive.js'

test('open events retain the original workflow publisher and recheck its current role', async t => {
  const { sourceRevision, databaseUrl, save } = openTriggerEvidenceArchive(t)
  process.env.NESSIE_DB_URL = databaseUrl
  const { TriggerEventDispatchJobPayloadSchema } = await import('@nessie/schemas')
  const { createWorkflowTrigger } = await import('@nessie/team-admin')
  const { triggerResourceApi } = await import('../../api/test/fixtures/trigger-resource-api.js')
  const { setupTriggerResources } = await import('../test/db/trigger-resource-fixture.js')
  const { failFirstDispatchTransaction } = await import('../test/db/trigger-dispatch-failure.js')
  const { dispatchEventTriggers } = await import('../src/control/trigger-events.js')
  const { retryFailedTriggerDeliveries } = await import('../src/control/trigger-delivery-retry.js')
  const { reattemptTriggerDelivery } = await import('../src/control/trigger-retry-dispatch.js')
  const s = await setupTriggerResources(t)
  const { organizationId, teamId, channelId, projectId, userId } = s.scope
  const api = await triggerResourceApi(t, s.scope, s.authorId)
  assert.notEqual(s.authorId, userId)
  const membership = { organizationId_userId: { organizationId, userId: s.authorId } }
  const setRole = (role: 'admin' | 'member') =>
    s.prisma.organizationMember.update({ where: membership, data: { role } })
  const template = await s.prisma.workflowTemplate.create({ data: {
    organizationId, graphJson: { steps: [] }, name: 'Synthetic publisher test',
    createdByActorType: 'user', createdByActorId: userId,
  } })
  const installation = await s.prisma.workflowInstallation.create({ data: {
    organizationId, teamId, channelId, projectId, status: 'active',
    workflowTemplateId: template.id, workflowTemplateVersion: 1, concurrency: { limit: 10 },
    createdByActorType: 'user', createdByActorId: userId,
  } })
  const eventType = 'fixture.workflow.' + randomUUID()
  const trigger = await createWorkflowTrigger(s.prisma, installation.id, {
    type: 'event', config: { events: [eventType] },
  }, { actorContext: s.owner, authorUserId: userId })
  assert.ok(trigger)
  const { launchRevision } = await s.prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })
  const planned = (state: 'allow' | 'deny') => ({
    state, publisher: s.authorId, executor: installation.id, target: installation.id,
    occurrence: randomUUID(), attempts: { api: randomUUID(), worker: randomUUID() },
    grantRevision: state === 'allow' ? 'publisher-admin' : 'publisher-member',
    expectedNewWorkflowRuns: state === 'allow' ? 1 : 0,
  })
  const direct = [planned('allow'), planned('deny')]
  const retry = [planned('allow'), planned('deny')]
  const partial = 'HTTP publishes a fact. Worker authorizes that publisher separately before creating a workflow run.'
  const plan = save('plan.json', {
    sourceRevision, organizationId, teamId, triggerId: trigger.id, launchRevision, eventType,
    rows: [
      { key: { entry: '07.02', transport: 'http-open-event-queue', principalMode: 'local-org-admin-publisher',
        operation: 'recheck-publisher-at-delivery-without-substituting-configured-executor',
        stage: 'admission', audience: 'workflow-installation' }, arms: direct, partial },
      { key: { entry: '07.02', transport: 'failed-delivery-retry', principalMode: 'local-org-admin-publisher',
        operation: 'recover-original-publisher-after-queue-retention',
        stage: 'resume', audience: 'workflow-installation' }, arms: retry, partial },
    ],
  })
  type Arm = ReturnType<typeof planned>
  const whereFor = (arm: Arm) => ({ triggerId_dedupeKey: {
    triggerId: trigger.id, dedupeKey: `event:${trigger.id}:${arm.occurrence}`,
  } })
  const publish = async (arm: Arm, id: string) => {
    await setRole('admin')
    const idempotencyKey = `trigger-event:${organizationId}:${arm.occurrence}`
    s.ingressKeys.push(idempotencyKey)
    const response = await api.postEvent(eventType, arm.occurrence)
    assert.equal(response.statusCode, 202, response.body)
    assert.equal(response.headers['x-fixture-actor-id'], s.authorId)
    assert.equal(response.headers['x-fixture-team-id'], teamId)
    const requestId = response.headers['x-fixture-request-id']
    assert.equal(typeof requestId, 'string')
    const job = await s.prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey } })
    const payload = TriggerEventDispatchJobPayloadSchema.parse(job.payload)
    assert.equal(payload.actorContext.actor.actorId, s.authorId)
    const publisher = { userId: s.authorId, organizationId, teamId, requestId, queueJobId: job.id }
    save(id + '-api.json', { plan, attempt: arm.attempts.api, status: response.statusCode, publisher, body: response.body })
    return { publisher, job, payload }
  }
  const inspect = (arm: Arm) => s.prisma.agentTriggerDelivery.findUnique({
    where: whereFor(arm), include: { workflowRuns: true },
  })
  const workflowCount = () => s.prisma.workflowRun.count({ where: { installationId: installation.id } })
  for (const arm of direct) {
    const id = 'delivery-' + arm.state
    const ingress = await publish(arm, id)
    const before = await workflowCount()
    if (arm.state === 'deny') {
      await setRole('member')
      const deniedKey = randomUUID()
      const denied = await api.postEvent(eventType, deniedKey)
      assert.equal(denied.statusCode, 403, denied.body)
      assert.equal(denied.headers['x-fixture-actor-id'], s.authorId)
      const newJobs = await s.prisma.queueJob.count({ where: {
        idempotencyKey: `trigger-event:${organizationId}:${deniedKey}`,
      } })
      assert.equal(newJobs, 0)
      save(id + '-api-after-withdrawal.json', { plan, attempt: arm.attempts.api, status: denied.statusCode,
        headers: denied.headers, newJobs })
    }
    const current = await s.prisma.organizationMember.findUniqueOrThrow({ where: membership })
    await dispatchEventTriggers(s.prisma, ingress.payload, {}, s.admission, ingress.job.id)
    const delivery = await inspect(arm)
    const added = await workflowCount() - before
    save(id + '-worker.json', { plan, attempt: arm.attempts.worker, currentRole: current.role, delivery, added })
    assert.equal(added, arm.expectedNewWorkflowRuns)
    if (arm.state === 'allow') {
      assert.deepEqual(delivery?.eventPublisher, ingress.publisher)
      assert.equal(delivery?.workflowRuns[0]?.startedByActorId, installation.id)
      assert.equal(delivery?.workflowRuns[0]?.startedByActorType, 'service')
    } else {
      assert.equal(delivery, null)
    }
  }
  for (const arm of retry) {
    const id = 'retained-retry-' + arm.state
    const ingress = await publish(arm, id)
    await assert.rejects(dispatchEventTriggers(
      failFirstDispatchTransaction(s.prisma), ingress.payload, {}, s.admission, ingress.job.id,
    ), /transient dispatch failure/)
    const failed = await inspect(arm)
    assert.equal(failed?.status, 'failed')
    assert.ok(failed.nextRetryAt)
    assert.deepEqual(failed.eventPublisher, ingress.publisher)
    await s.prisma.queueJob.delete({ where: { id: ingress.job.id } })
    if (arm.state === 'deny') await setRole('member')
    const current = await s.prisma.organizationMember.findUniqueOrThrow({ where: membership })
    const before = await workflowCount()
    await s.prisma.agentTriggerDelivery.update({ where: { id: failed.id }, data: { nextRetryAt: new Date(0) } })
    await retryFailedTriggerDeliveries(s.prisma, (prisma, input) => reattemptTriggerDelivery(prisma, input, s.admission))
    const delivery = await inspect(arm)
    const added = await workflowCount() - before
    save(id + '-worker.json', { plan, attempt: arm.attempts.worker, currentRole: current.role,
      failed, delivery, added, originalQueueRetained: false })
    assert.equal(added, arm.expectedNewWorkflowRuns)
    assert.equal(delivery?.id, failed.id)
    assert.deepEqual(delivery.eventPublisher, ingress.publisher)
    assert.equal(delivery.nextRetryAt, null)
    if (arm.state === 'allow') {
      assert.equal(delivery.status, 'delivered')
      assert.equal(delivery.workflowRuns[0]?.startedByActorId, installation.id)
    } else {
      assert.equal(delivery.status, 'skipped')
      assert.equal(delivery.errorMessage, 'event_publisher_no_longer_authorized')
    }
  }
})
