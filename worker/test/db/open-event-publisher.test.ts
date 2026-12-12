import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { triggerResourceApi } from '../../../api/test/fixtures/trigger-resource-api.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { prepareOpenEventPublisher } from '../../src/control/open-event-publisher.js'
import { createBoundWorkerAuthorityFixture } from '../../src/run/uoa-human-authority.fixture.js'
import { recordDeliveryFailure } from '../../src/control/trigger-delivery-retry.js'
import { revalidateUnattendedTriggerRunAdmission } from '../../src/run/execute/scheduled-trigger-admission.js'
import { reattemptTriggerDelivery } from '../../src/control/trigger-retry-dispatch.js'
import { planProducerCase } from '../../test-harness/producer-observation.js'
import { setupTriggerResources } from './trigger-resource-fixture.js'

test('07.01 the signed event publisher remains distinct from the private reader across replay and revocation',
  { skip: !process.env.DATABASE_URL }, async t => {
    const f = await setupTriggerResources(t)
    const api = await triggerResourceApi(t, f.scope, f.authorId)
    const { organizationId, teamId, userId: reader } = f.scope
    const { id: threadId } = await f.prisma.thread.create({ data: { channelId: f.scope.channelId } })
    assert.notEqual(reader, f.authorId)
    const { trigger, eventType } = await f.createTrigger(threadId, 'event', 'private')
    const rule = await f.prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })
    const observe = planProducerCase(['07.01', 'http', 'private-owner', 'verify-responsible-human', 'admission',
      'configured-destination'], { actor: f.authorId, agent: f.scope.agentId, team: teamId,
      resource: threadId, fixtureRevision: rule.launchRevision }, { allow: 'publisher is an organization admin',
      deny: 'the original publisher has lost the admin role',
      partial: 'HTTP publishes a fact. Worker admission resolves its publisher and a separate configured reader.' })
    const membership = { organizationId_userId: { organizationId, userId: f.authorId } }
    const grant = (role: 'admin' | 'member') => f.prisma.organizationMember.update({ where: membership, data: { role } })
    await grant('admin')
    const publish = async (key: string) => {
      const response = await api.postEvent(eventType, key)
      assert.equal(response.statusCode, 202, response.body)
      assert.equal(response.headers['x-fixture-actor-id'], f.authorId)
      assert.equal(response.headers['x-fixture-team-id'], teamId)
      return { job: await f.prisma.queueJob.findFirstOrThrow({ where: { topic: 'trigger.event.dispatch',
        payload: { path: ['actorContext', 'actionContext', 'requestId'],
          equals: String(response.headers['x-fixture-request-id']) },
      } }), requestId: response.headers['x-fixture-request-id'], key }
    }
    const allowed = await publish(randomUUID())
    const refused = await publish(randomUUID())
    const failed = await publish(randomUUID())
    const dispatch = (p: typeof allowed) => dispatchEventTriggers(f.prisma,
      TriggerEventDispatchJobPayloadSchema.parse(p.job.payload), {}, f.admission, p.job.id)
    assert.equal(typeof allowed.requestId, 'string')
    observe('allow', 'api', { requestId: allowed.requestId, userId: f.authorId, teamId, status: 202 },
      { acceptedJobId: allowed.job.id })
    await dispatch(allowed)
    const delivery = await f.prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: rule.id } })
    const receipt = { userId: f.authorId, organizationId, teamId,
      requestId: allowed.requestId, queueJobId: allowed.job.id, callerKey: allowed.key }
    assert.deepEqual(delivery.eventPublisher, receipt)
    const run = await f.prisma.run.findUniqueOrThrow({ where: { triggerDeliveryId: delivery.id } })
    const queued = await f.queuedPayload(run.id)
    const checkWake = () => revalidateUnattendedTriggerRunAdmission(f.prisma, {
      agent: { id: f.scope.agentId }, channel: { id: f.scope.channelId, organizationId }, run,
    }, queued.actorContext, f.admission)
    assert.equal(await checkWake(), 'admitted')
    const effective = queued.actorContext.actionContext.effectiveUserId
    assert.equal(effective, reader)
    observe('allow', 'agent', { receipt, effective, triggerId: rule.id }, { deliveryId: delivery.id, runId: run.id })
    // Use the same failure writer as an interrupted first dispatch; the retry must survive queue retention.
    const dedupeKey = `${failed.job.idempotencyKey}:${rule.id}`
    await recordDeliveryFailure(f.prisma, { triggerId: rule.id, dedupeKey, launchRevision: rule.launchRevision,
      visibilityRevision: delivery.visibilityRevision, payload: { eventType }, source: delivery.source!,
      publisherJobId: failed.job.id, error: new Error('synthetic transient delivery failure'), retryCount: 0 })
    const retry = await f.prisma.agentTriggerDelivery.findUniqueOrThrow({ where: {
      triggerId_dedupeKey: { triggerId: rule.id, dedupeKey },
    } })
    assert.deepEqual(retry.eventPublisher, { ...receipt, queueJobId: failed.job.id,
      requestId: failed.requestId, callerKey: failed.key })
    await f.prisma.queueJob.delete({ where: { id: failed.job.id } })
    await grant('member')
    assert.equal(await checkWake(), 'cancelled')
    const deniedKey = randomUUID()
    const denied = await api.postEvent(eventType, deniedKey)
    assert.equal(denied.statusCode, 403, denied.body)
    assert.equal(denied.headers['x-fixture-actor-id'], f.authorId)
    assert.equal(denied.headers['x-fixture-team-id'], teamId)
    const newJobs = await f.prisma.queueJob.count({ where: { topic: 'trigger.event.dispatch',
      payload: { path: ['actorContext', 'actionContext', 'requestId'],
          equals: String(denied.headers['x-fixture-request-id']) },
    } })
    assert.equal(newJobs, 0)
    observe('deny', 'api', { status: denied.statusCode, requestId: denied.headers['x-fixture-request-id'],
      userId: f.authorId, teamId }, { newJobs })
    await dispatch(refused)
    await dispatch(allowed)
    await reattemptTriggerDelivery(f.prisma, { triggerId: rule.id, source: delivery.source!, type: 'event',
      payload: retry.payload, retryCount: retry.retryCount, dedupeKey, reuseDeliveryId: retry.id,
      visibilityRevision: retry.visibilityRevision, retryLeaseUntil: retry.nextRetryAt! }, f.admission)
    const history = await f.prisma.agentTriggerDelivery.findMany({ where: { triggerId: rule.id } })
    assert.equal(history.length, 2)
    assert.deepEqual(history.find(r => r.id === delivery.id)?.eventPublisher, receipt)
    const skipped = history.find(r => r.id === retry.id)
    assert.equal(skipped?.status, 'skipped')
    assert.deepEqual(skipped.eventPublisher, retry.eventPublisher)
    const runs = await f.prisma.run.count({ where: { triggerId: rule.id } })
    assert.equal(runs, 1)
    observe('deny', 'agent', { previouslyAcceptedJob: refused.job.id, publisherRequestId: refused.requestId,
      retryPublisher: skipped.eventPublisher, retryStatus: skipped.status },
    { newRuns: runs - 1, newDeliveries: history.length - 2, originalRun: run.id })
  })

test('hosted publisher rechecks its original subject, remote administrator role and custody at commit', async () => {
  const f = createBoundWorkerAuthorityFixture()
  const scope = { organizationId: f.organizationId, teamId: f.teamId, userId: f.userId, uoaIdentity: f.identity }
  const prepare = (captured: unknown) => prepareOpenEventPublisher(captured, f.admission)
  f.state.role = 'admin'
  const active = await prepare(scope)
  assert.ok(await active.canCommit(f.prisma))
  assert.ok(f.state.requests > 0)
  f.state.role = 'member'
  assert.equal(await (await prepare(scope)).canCommit(f.prisma), false)
  f.state.role = 'admin'
  assert.equal(await (await prepare({ ...scope, uoaIdentity: { ...f.identity, teamId: randomUUID() } }))
    .canCommit(f.prisma), false)
  const original = await prepare(scope)
  f.credential.revokedAt = new Date()
  assert.equal(await original.canCommit(f.prisma), false)
  assert.equal(await (await prepare(null)).canCommit(f.prisma), false)
})
