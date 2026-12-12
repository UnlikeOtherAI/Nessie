import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { enqueueQueueJob, publicEventOccurrenceKey } from '@nessie/db'
import { AuthorizedActionContextSchema, TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { triggerResourceApi } from '../../../api/test/fixtures/trigger-resource-api.js'
import { planProducerCase } from '../../test-harness/producer-observation.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { runDatabaseTest } from './support.js'
import { setupTriggerResources } from './trigger-resource-fixture.js'

runDatabaseTest('07.01 public event keys keep independent publishers, selected teams and event types', async t => {
  const f = await setupTriggerResources(t)
  const api = await triggerResourceApi(t, f.scope, f.authorId)
  const { organizationId, teamId, userId } = f.scope
  const { id: threadId } = await f.prisma.thread.create({ data: { channelId: f.scope.channelId } })
  const { eventType, trigger } = await f.createTrigger(threadId, 'event', 'private')
  const otherType = eventType + '.updated'
  const rule = await f.prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })
  const config = { ...(rule.config as Record<string, string>), events: [eventType, otherType] }
  const revised = await f.prisma.agentTrigger.update({ where: { id: rule.id }, data: { config } })
  const role = (id: string, value: 'member' | 'admin') => f.prisma.organizationMember.update({
    where: { organizationId_userId: { organizationId, userId: id } }, data: { role: value },
  })
  await role(userId, 'admin')
  await role(f.authorId, 'admin')
  const project = await f.prisma.project.create({ data: { name: 'Other team', organizationId } })
  const team = await f.prisma.team.create({ data: { name: 'Other team', projectId: project.id } })
  await f.prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await f.prisma.teamMember.createMany({ data: [f.authorId, userId].map(id => ({ userId: id, teamId: team.id })) })
  const other = await triggerResourceApi(t, { ...f.scope, projectId: project.id, teamId: team.id }, f.authorId)
  const key = 'retry:é/' + randomUUID()
  const observe = planProducerCase(['07.01', 'http', 'private-owner', 'invoke-entry', 'admission',
    'configured-destination'], { actor: f.authorId, agent: f.scope.agentId, team: teamId, resource: threadId,
    fixtureRevision: revised.launchRevision }, { allow: 'publishing administrator with a matching Trigger',
    deny: 'publishing administrator demoted after acceptance',
    partial: 'The signed publisher and configured private reader are distinct.' })
  const first = await api.postEvent(eventType, key)
  assert.equal(first.json().data.accepted, true)
  const replay = await api.postEvent(eventType, key)
  assert.equal(replay.json().data.existing, true)
  for (const response of [await api.postEvent(eventType, key, userId), await api.postEvent(otherType, key),
    await other.postEvent(eventType, key)]) {
    assert.equal(response.statusCode, 202, response.body)
    assert.equal(response.json().data.accepted, true)
  }
  const pending = await api.postEvent(eventType, key + ':later')
  assert.equal(pending.json().data.accepted, true)
  const where = { topic: 'trigger.event.dispatch', payload: { path: ['dedupeKey'], equals: key } }
  const jobs = await f.prisma.queueJob.findMany({ where })
  assert.equal(jobs.length, 4)
  assert.equal(new Set(jobs.map(j => j.idempotencyKey)).size, 4)
  const requestId = first.headers['x-fixture-request-id']
  const source = jobs.find(j =>
    TriggerEventDispatchJobPayloadSchema.parse(j.payload).actorContext.actionContext.requestId === requestId)
  assert.ok(source)
  observe('allow', 'api', { status: first.statusCode, requestId: first.headers['x-fixture-request-id'] },
    { acceptedJob: source.id, identicalReplay: replay.json().data.existing })
  const dispatch = (job: typeof jobs[number]) => dispatchEventTriggers(f.prisma,
    TriggerEventDispatchJobPayloadSchema.parse(job.payload), {}, f.admission, job.id)
  for (const job of jobs) await dispatch(job)
  const receipts = () => f.prisma.agentTriggerDelivery.findMany({ where: { triggerId: rule.id } })
  const deliveries = await receipts()
  assert.equal(deliveries.length, 3, 'two publishers and two types in this team, with no other-team delivery')
  const expected = jobs.map(j => ({ j, p: TriggerEventDispatchJobPayloadSchema.parse(j.payload) }))
    .filter(({ p }) => p.actorContext.tenant.teamId === teamId)
  for (const { j, p } of expected) {
    assert.ok(deliveries.some(d => (d.eventPublisher as { queueJobId?: string })?.queueJobId === j.id
      && d.source === p.source && (d.eventPublisher as { userId?: string }).userId === p.actorContext.actor.actorId))
  }
  const delivered = deliveries.find(d => (d.eventPublisher as { queueJobId?: string })?.queueJobId === source.id)
  assert.ok(delivered)
  observe('allow', 'agent', { publisher: delivered.eventPublisher }, { delivery: delivered.id })
  t.diagnostic(JSON.stringify({ controls: jobs.map(job => {
    const p = TriggerEventDispatchJobPayloadSchema.parse(job.payload)
    return { queue: job.id, eventType: p.eventType, team: p.actorContext.tenant.teamId,
      actor: p.actorContext.actor.actorId, request: p.actorContext.actionContext.requestId }
  }) }))
  await f.prisma.queueJob.deleteMany({ where })
  const retained = await api.postEvent(eventType, key)
  assert.equal(retained.json().data.accepted, true)
  await dispatch(await f.prisma.queueJob.findFirstOrThrow({ where }))
  assert.equal((await receipts()).length, deliveries.length)
  await role(f.authorId, 'member')
  const denied = await api.postEvent(eventType, key + ':forbidden')
  assert.equal(denied.statusCode, 403)
  const jobsWithKey = (value: string) => ({ topic: 'trigger.event.dispatch',
    payload: { path: ['dedupeKey'], equals: value } })
  const withheld = await f.prisma.queueJob.count({ where: jobsWithKey(key + ':forbidden') })
  assert.equal(withheld, 0)
  observe('deny', 'api', { status: denied.statusCode, requestId: denied.headers['x-fixture-request-id'] },
    { newJobs: withheld })
  const owed = await f.prisma.queueJob.findFirstOrThrow({ where: jobsWithKey(key + ':later') })
  await dispatch(owed)
  assert.equal((await receipts()).length, 3)
  observe('deny', 'agent', { pending: owed.id, requestId: pending.headers['x-fixture-request-id'] },
    { newDeliveries: (await receipts()).length - deliveries.length })
})

runDatabaseTest('the upgrade and both writer generations reserve the same in-flight public event', async t => {
  const f = await setupTriggerResources(t)
  const actor = AuthorizedActionContextSchema.parse({ tenant: f.owner.tenant,
    actor: { actorType: 'user', actorId: f.authorId, roles: ['admin'] }, actionContext: { requestId: randomUUID() } })
  const key = '件:' + randomUUID()
  const type = 'shipment.arrived'
  const envelope = { actorContext: actor, eventType: type, source: 'event:' + type, payload: {}, dedupeKey: key }
  const oldKey = 'trigger-event:' + f.scope.organizationId + ':' + key
  const canonical = publicEventOccurrenceKey(actor, type, key)
  const migration = '20261210224500_scoped_open_event_occurrence'
  const sql = readFileSync(new URL(`../../../api/prisma/migrations/${migration}/migration.sql`, import.meta.url), 'utf8')
  const backfill = sql.match(/^UPDATE queue_jobs SET idempotency_key[^;]+;/m)?.[0]
  assert.ok(backfill)
  const reservations = [...sql.matchAll(/^UPDATE agent_trigger_deliveries d SET event_occurrence_key[^;]+;/gm)]
  assert.equal(reservations.length, 2)
  const thread = await f.prisma.thread.create({ data: { channelId: f.scope.channelId } })
  const { trigger } = await f.createTrigger(thread.id, 'event', 'private')
  await f.prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('CREATE TEMP TABLE queue_jobs (LIKE public.queue_jobs INCLUDING ALL) ON COMMIT DROP')
    const put = (idempotencyKey: string, payload = envelope) => enqueueQueueJob(tx, {
      idempotencyKey, payload, topic: 'trigger.event.dispatch',
    })
    assert.equal(await put(oldKey), true)
    await tx.$executeRawUnsafe('CREATE TEMP TABLE agent_trigger_deliveries ON COMMIT DROP AS '
      + 'SELECT id,trigger_id,dedupe_key,event_publisher,event_occurrence_key,source,created_at '
      + 'FROM public.agent_trigger_deliveries WITH NO DATA')
    const stored = JSON.stringify({
      userId: f.authorId, organizationId: f.scope.organizationId, teamId: f.scope.teamId,
    })
    await tx.$executeRaw`INSERT INTO pg_temp.agent_trigger_deliveries
      (id,trigger_id,dedupe_key,event_publisher,source,created_at) VALUES
      (gen_random_uuid(),${trigger.id}::uuid,${'event:' + trigger.id + ':' + key},NULL,${envelope.source},now()),
      (gen_random_uuid(),${trigger.id}::uuid,${'event:' + trigger.id + ':' + key + '.known'},
        ${stored}::jsonb,${envelope.source},now()),
      (gen_random_uuid(),${trigger.id}::uuid,${'event:' + trigger.id + ':' + key + '.unknown'},
        NULL,${envelope.source},now())`
    for (const [statement] of reservations) assert.equal(await tx.$executeRawUnsafe(statement), 1)
    const history = await tx.$queryRaw<{ key: string | null; publisher: unknown }[]>`
      SELECT event_occurrence_key AS key,event_publisher AS publisher FROM pg_temp.agent_trigger_deliveries`
    assert.ok(history.some(r => r.key === canonical + ':' + trigger.id && r.publisher === null))
    assert.ok(history.some(r => r.key === publicEventOccurrenceKey(actor, type, key + '.known') + ':' + trigger.id))
    assert.ok(history.some(r => r.key === null && r.publisher === null))
    assert.equal(await tx.$executeRawUnsafe(backfill), 1)
    await tx.$executeRawUnsafe('CREATE TRIGGER scope_public_event_queue_key BEFORE INSERT ON pg_temp.queue_jobs '
      + 'FOR EACH ROW EXECUTE FUNCTION public.scope_public_event_queue_key()')
    assert.equal(await put(canonical), false)
    assert.equal(await put(oldKey), false)
    const changed = { ...envelope, source: 'event:shipment.updated', eventType: 'shipment.updated' }
    assert.equal(await put(oldKey, changed), true)
    const rows = await tx.$queryRaw<{ k: string }[]>`SELECT idempotency_key AS k FROM pg_temp.queue_jobs`
    const expected = [canonical, publicEventOccurrenceKey(actor, changed.eventType, key)]
    assert.deepEqual(new Set(rows.map(r => r.k)), new Set(expected))
  }, { timeout: 30_000 })
})
