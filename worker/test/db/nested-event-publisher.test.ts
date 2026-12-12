import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { runTriggerContributorsAreCurrent } from '@nessie/db'
import { triggerResourceApi } from '../../../api/test/fixtures/trigger-resource-api.js'
import { planProducerCase } from '../../test-harness/producer-observation.js'
import { admitSponsoredChild } from '../../test-harness/nested-sponsored-start.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { prepareNestedEventPublishers } from '../../src/run/execute/nested-event-publishers.js'
import { claimRunForExecution } from '../../src/run/execute/lifecycle.js'
import { HumanAuthorityDeferredError } from '../../src/run/human-authority.js'
import { setupTriggerResources } from './trigger-resource-fixture.js'

test('open event descendants retain the signed publisher and recheck their role at the physical claim', {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const f = await setupTriggerResources(t)
  const { prisma, scope, authorId } = f
  const api = await triggerResourceApi(t, scope, authorId)
  const membership = { organizationId_userId: { organizationId: scope.organizationId, userId: authorId } }
  await prisma.organizationMember.update({ where: membership, data: { role: 'admin' } })
  assert.notEqual(scope.userId, authorId)
  const thread = await prisma.thread.create({ data: { channelId: scope.channelId } })
  const { trigger, eventType } = await f.createTrigger(thread.id, 'event', 'private')
  const observe = planProducerCase(['07.01', 'physical-run-admission', 'inherited-event-publisher',
    'recheck-event-publisher-on-descendant-claim', 'resume', 'child-agent'], {
    actor: authorId, agent: scope.agentId, team: scope.teamId, resource: thread.id, fixtureRevision: trigger.id,
  }, { allow: 'original publisher holds the team admin grant', deny: 'original publisher has lost the admin grant',
    partial: 'POST publishes an event. The child claims work as a separate agent.' })
  const key = randomUUID()
  const accepted = await api.postEvent(eventType, key)
  assert.equal(accepted.statusCode, 202, accepted.body)
  const job = await prisma.queueJob.findFirstOrThrow({ where: {
    topic: 'trigger.event.dispatch',
    payload: { path: ['actorContext', 'actionContext', 'requestId'],
      equals: String(accepted.headers['x-fixture-request-id']) },
  } })
  observe('allow', 'api', { requestId: accepted.headers['x-fixture-request-id'], actor: authorId, status: accepted.statusCode },
    { queueJobId: job.id })
  await dispatchEventTriggers(prisma, TriggerEventDispatchJobPayloadSchema.parse(job.payload), {}, f.admission, job.id)
  const delivery = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: trigger.id } })
  assert.deepEqual(delivery.eventPublisher, { organizationId: scope.organizationId, teamId: scope.teamId,
    userId: authorId, requestId: accepted.headers['x-fixture-request-id'], queueJobId: job.id, callerKey: key })
  const [legacy] = await prisma.$queryRaw<Array<{ subject: string | null }>>`
    SELECT nested_event_publisher_subject(jsonb_populate_record(NULL::agent_trigger_deliveries,
      to_jsonb(d) - 'event_publisher'), ${scope.organizationId}::uuid, ${scope.teamId}::uuid) AS subject
    FROM agent_trigger_deliveries d WHERE d.id = ${delivery.id}::uuid`
  assert.deepEqual(legacy, { subject: null })
  const parent = await prisma.run.findUniqueOrThrow({ where: { triggerDeliveryId: delivery.id } })
  const root = (await f.queuedPayload(parent.id)).actorContext
  assert.equal(root.actor.actorId, scope.agentId)
  assert.equal(root.actionContext.effectiveUserId, scope.userId)
  await prisma.queueJob.delete({ where: { id: job.id } })
  const nested = await admitSponsoredChild(prisma, parent, { ...scope, subject: authorId, root: delivery.id })
  assert.equal(nested.actor.actor.actorType, 'agent')
  assert.equal(nested.actor.actionContext.effectiveUserId, undefined)
  assert.equal(nested.actor.actionContext.uoaIdentity, undefined)
  await nested.current()
  const deps = { prisma, humanAuthorityAdmission: f.admission }
  const first = await prepareNestedEventPublishers(deps, nested.child.id)
  assert.ok(first)
  assert.ok((await claimRunForExecution(prisma, nested.child.id, {}, first)).claimed)
  observe('allow', 'agent', { delivery: delivery.id, publisher: authorId, reader: root.actionContext.effectiveUserId },
    { child: nested.child.id, retry: nested.retry.id, started: (await prisma.run.findUniqueOrThrow({
      where: { id: nested.child.id }, select: { startedAt: true } })).startedAt })
  const pending = await prepareNestedEventPublishers(deps, nested.retry.id)
  assert.ok(pending)
  await prisma.organizationMember.update({ where: membership, data: { role: 'member' } })
  const denied = await api.postEvent(eventType, randomUUID())
  assert.equal(denied.statusCode, 403, denied.body)
  assert.equal(denied.headers['x-fixture-actor-id'], authorId)
  observe('deny', 'api', { requestId: denied.headers['x-fixture-request-id'], actor: authorId, status: denied.statusCode },
    { response: denied.json() })
  await assert.rejects(nested.current(), HumanAuthorityDeferredError)
  await assert.rejects(claimRunForExecution(prisma, nested.retry.id, {}, pending), HumanAuthorityDeferredError)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: nested.retry.id } })).startedAt, null)
  assert.equal(await runTriggerContributorsAreCurrent(prisma, nested.retry.id), false)
  observe('deny', 'agent', { retry: nested.retry.id, delivery: delivery.id, publisher: authorId },
    { run: await prisma.run.findUniqueOrThrow({
      where: { id: nested.retry.id }, select: { id: true, startedAt: true },
    }) })
  await prisma.organizationMember.update({ where: membership, data: { role: 'admin' } })
  await nested.current()
  assert.equal(await runTriggerContributorsAreCurrent(prisma, nested.retry.id), true)
})
