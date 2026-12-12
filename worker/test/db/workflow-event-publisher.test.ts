import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { triggerResourceApi } from '../../../api/test/fixtures/trigger-resource-api.js'
import { planProducerCase } from '../../test-harness/producer-observation.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { setupTriggerResources } from './trigger-resource-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('07.02 a channel-scoped workflow keeps its publisher and controller', async t => {
  const f = await setupTriggerResources(t)
  const api = await triggerResourceApi(t, f.scope, f.authorId)
  const { channelId, organizationId, teamId, userId } = f.scope
  const creator = { organizationId, createdByActorId: userId, createdByActorType: 'user' as const }
  const template = await f.prisma.workflowTemplate.create({ data: {
    ...creator, name: 'Review', graphJson: { steps: [] },
  } })
  const installation = await f.prisma.workflowInstallation.create({ data: {
    ...creator, channelId, teamId: null, status: 'active', workflowTemplateId: template.id, workflowTemplateVersion: 1,
  } })
  const eventType = 'fixture.' + randomUUID()
  const trigger = await f.prisma.agentTrigger.create({ data: { type: 'event', workflowInstallationId: installation.id,
    status: 'active', enabled: true, config: { events: [eventType] } } })
  const observe = planProducerCase(['07.02', 'http', 'workflow-controller', 'invoke-entry', 'admission', 'installation'],
    { actor: f.authorId, agent: installation.id, team: teamId, resource: installation.id,
      fixtureRevision: trigger.launchRevision }, { allow: 'live publisher and active installation',
      deny: 'publisher demoted before consumption',
      partial: 'The HTTP caller publishes. The workflow runs as its installation.' })
  const publish = async () => {
    const key = randomUUID()
    const response = await api.postEvent(eventType, key)
    assert.equal(response.headers['x-fixture-actor-id'], f.authorId)
    assert.equal(response.headers['x-fixture-team-id'], teamId)
    const job = await f.prisma.queueJob.findFirst({ where: { topic: 'trigger.event.dispatch',
      payload: { path: ['actorContext', 'actionContext', 'requestId'],
          equals: String(response.headers['x-fixture-request-id']) },
    } })
    return { key, response, job, request: response.headers['x-fixture-request-id'] }
  }
  const setRole = (role: 'admin' | 'member') => f.prisma.organizationMember.update({ where: {
    organizationId_userId: { organizationId, userId: f.authorId },
  }, data: { role } })
  await setRole('admin')
  const first = await publish()
  assert.ok(first.job)
  assert.equal(first.response.statusCode, 202)
  observe('allow', 'api', { status: 202, requestId: first.request }, { queueJobId: first.job.id })
  const dispatch = (job: NonNullable<typeof first.job>) => dispatchEventTriggers(f.prisma,
    TriggerEventDispatchJobPayloadSchema.parse(job.payload), {}, f.admission, job.id)
  await dispatch(first.job)
  const run = await f.prisma.workflowRun.findFirstOrThrow({ where: { installationId: installation.id } })
  const delivery = await f.prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: run.triggerDeliveryId! } })
  assert.equal(run.startedByActorType, 'service')
  assert.equal(run.startedByActorId, installation.id)
  assert.deepEqual(delivery.eventPublisher, { userId: f.authorId, teamId, organizationId,
    queueJobId: first.job.id, requestId: first.request, callerKey: first.key })
  observe('allow', 'agent', { controller: run.startedByActorId, publisher: delivery.eventPublisher },
    { workflowRunId: run.id, deliveryId: delivery.id })
  const pending = await publish()
  assert.equal(pending.response.statusCode, 202)
  assert.ok(pending.job)
  await setRole('member')
  const refused = await publish()
  assert.equal(refused.response.statusCode, 403)
  assert.equal(refused.job, null)
  observe('deny', 'api', { status: 403, requestId: refused.request }, { newJobs: 0 })
  await dispatch(pending.job)
  const runs = await f.prisma.workflowRun.count({ where: { installationId: installation.id } })
  const deliveries = await f.prisma.agentTriggerDelivery.count({ where: { triggerId: trigger.id } })
  assert.deepEqual([runs, deliveries], [1, 1])
  observe('deny', 'agent', { pendingJob: pending.job.id, originalRequest: pending.request },
    { newRuns: runs - 1, newDeliveries: deliveries - 1 })
})
