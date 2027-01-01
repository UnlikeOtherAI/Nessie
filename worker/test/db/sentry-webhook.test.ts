import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient, type Prisma } from '@prisma/client'
import { type SentryWebhookEvent } from '@nessie/schemas'
import { rearmSentryWebhookDeliveries, sentryTaskId } from '@nessie/team-admin'
import { dispatchSentryWebhook } from '../../src/control/sentry-webhook.js'
import { dispatchWebhookTrigger } from '../../src/control/trigger-webhook.js'
import { resolveTriggerExecutionOrigin } from '../../src/control/trigger-origin.js'
import { queueTriggerRun } from '../../src/control/trigger-run.js'
import { beforeBoardLock } from '../../../packages/team-admin/test/blocked-comment.js'
import { runDatabaseTest } from './support.js'
import { seedSentry } from './sentry-webhook-fixture.js'

const event = (patch: Partial<SentryWebhookEvent> = {}): SentryWebhookEvent => ({ issueId: '123',
  projectSlug: 'nessie-server', kind: 'issue', title: 'GET /missing: HTTP 404', level: 'error',
  shortId: 'SERVER-1', seenAt: '2026-11-10T09:00:00.000Z', count: 1, ...patch })

const loadTriggerTarget = async (prisma: PrismaClient, id: string) => {
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id }, include: { agent: true } })
  const { agent, agentId, targetChannelId, targetThreadId } = trigger
  assert.ok(agent && agentId && targetChannelId && targetThreadId)
  return { ...trigger, agent, agentId, targetChannelId, targetThreadId }
}

runDatabaseTest('concurrent deliveries create one Bug per issue and repeat events preserve human work without analysis', async t => {
  const prisma = new PrismaClient()
  const s = await seedSentry(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  assert.ok(!JSON.stringify(s.trigger).includes(s.secret), 'the saved trigger never returns its signing secret')
  const send = (payload: SentryWebhookEvent, dedupeKey = randomUUID()) => dispatchWebhookTrigger(prisma,
    { triggerId: s.trigger.id, dedupeKey, payload }, s.admission)
  await Promise.all([send(event()), send(event())])
  const taskId = sentryTaskId({ organizationId: s.organization.id, boardId: s.board.id,
    sentryOrganization: 'unlikeotherai', projectSlug: 'nessie-server', issueId: '123' })
  const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId } })
  assert.equal(task.parentTaskId, s.settings.routes[0]!.epicId)
  assert.equal(task.typeId, s.bug.id)
  assert.equal(task.assigneeAgentId, s.agent.id)
  assert.ok(task.detail!.includes('https://unlikeotherai.sentry.io/issues/123/'))
  const analysis = () => prisma.agentTriggerDelivery.findMany({ where: { triggerId: s.trigger.id, source: 'sentry:issue' } })
  assert.equal((await analysis()).length, 1)
  assert.equal(await prisma.message.count({ where: { threadId: s.thread.id } }), 1)
  await prisma.task.update({ where: { id: taskId }, data: { boardId: null, detail: 'Human investigation',
    status: 'done', priority: 'low', assigneeAgentId: null } })
  const repeated = event({ kind: 'event', count: 100, seenAt: '2026-11-10T12:00:00.000Z', release: 'new-release' })
  await beforeBoardLock(prisma, s.project.id, s.board.id, 'sharing', () => send(repeated, 'repeat'))
  await send(repeated, 'repeat')
  const updated = await prisma.task.findUniqueOrThrow({ where: { id: taskId } })
  assert.equal(updated.detail, 'Human investigation')
  assert.equal(updated.status, 'done')
  assert.equal(updated.priority, 'low')
  assert.equal(updated.assigneeAgentId, null)
  assert.match(updated.purpose!, /100 events.*new-release/)
  assert.equal((await analysis()).length, 1)
  await send(event({ kind: 'regression' }))
  await send(event({ kind: 'regression', seenAt: '2026-11-10T23:00:00.000Z' }))
  assert.equal((await analysis()).length, 2, 'one regression analysis per UTC day')
  for (const route of s.settings.routes.slice(1)) await send(event({ projectSlug: route.projectSlug }))
  const bugs = await prisma.task.findMany({ where: { projectId: s.project.id, typeId: s.bug.id } })
  assert.equal(bugs.length, 3)
  assert.deepEqual(new Set(bugs.map(bug => bug.parentTaskId)), new Set(s.settings.routes.map(route => route.epicId)))
})

runDatabaseTest('Sentry uses the captured human and selected destination project, never the agent ambient project', async t => {
  const prisma = new PrismaClient()
  const s = await seedSentry(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const stored = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.trigger.id } })
  const origin = resolveTriggerExecutionOrigin({ agent: { organizationId: s.organization.id,
    teamId: s.team.id, projectId: randomUUID() }, channelOrganizationId: s.organization.id,
    config: stored.config, triggerType: 'webhook' })
  assert.equal(origin.userId, s.user.id)
  assert.equal(origin.teamId, s.team.id)
  assert.equal(origin.projectId, s.project.id)
  assert.throws(() => resolveTriggerExecutionOrigin({ agent: { organizationId: s.organization.id,
    teamId: s.team.id, projectId: s.project.id }, channelOrganizationId: randomUUID(),
    config: stored.config, triggerType: 'webhook' }), /saved organization/)
})

runDatabaseTest('Sentry preserves a repaired delivery when its retry lease changes before analysis', async t => {
  const prisma = new PrismaClient()
  const s = await seedSentry(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const payload = event()
  const dedupeKey = 'repaired-webhook'
  const failed = await prisma.agentTriggerDelivery.create({ data: { triggerId: s.trigger.id,
    dedupeKey: `webhook:${dedupeKey}`, source: 'webhook', status: 'failed', payload } })
  await prisma.$transaction(async tx => {
    await tx.agentTrigger.update({ where: { id: s.trigger.id }, data: { signingSecret: randomUUID() } })
    await rearmSentryWebhookDeliveries(tx, s.trigger.id)
  })
  const trigger = await loadTriggerTarget(prisma, s.trigger.id)
  const repaired = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: failed.id } })
  assert.notEqual(failed.launchRevision, trigger.launchRevision)
  assert.equal(repaired.launchRevision, trigger.launchRevision)
  assert.ok(repaired.nextRetryAt)
  const input = { triggerId: trigger.id, dedupeKey, payload, launchRevision: trigger.launchRevision }
  const originalLease = new Date(Date.now() - 1_000)
  const setLease = (lease: Date) => prisma.agentTriggerDelivery.update({ where: { id: failed.id },
    data: { nextRetryAt: lease } })
  await setLease(originalLease)
  await dispatchSentryWebhook(prisma, input, trigger, s.admission,
    { reuseDeliveryId: failed.id, retryLeaseUntil: originalLease })
  const lease = new Date(Date.now() + 60_000)
  await setLease(lease)
  await dispatchSentryWebhook(prisma, input, trigger, s.admission)
  await dispatchSentryWebhook(prisma, input, trigger, s.admission,
    { reuseDeliveryId: failed.id, retryLeaseUntil: originalLease })
  assert.equal(await prisma.task.count({ where: { projectId: s.project.id, typeId: s.bug.id } }), 0)

  const successorLease = new Date(lease.getTime() + 60_000)
  let transactions = 0
  const replaceLeaseBeforeAnalysis = new Proxy(prisma, {
    get(target, property) {
      if (property === '$transaction') return async (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        if (++transactions === 2) await setLease(successorLease)
        return target.$transaction(work)
      }
      const value = Reflect.get(target, property)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  assert.equal(await dispatchSentryWebhook(replaceLeaseBeforeAnalysis, input, trigger, s.admission,
    { reuseDeliveryId: failed.id, retryLeaseUntil: lease }), 'scope_changed')
  assert.equal(await prisma.task.count({ where: { projectId: s.project.id, typeId: s.bug.id } }), 1)
  assert.equal(await prisma.run.count({ where: { triggerId: trigger.id } }), 0)
  const suspended = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: failed.id } })
  assert.equal(suspended.status, 'failed')
  assert.deepEqual(suspended.nextRetryAt, successorLease)

  const retry = { reuseDeliveryId: failed.id, retryLeaseUntil: successorLease }
  await dispatchSentryWebhook(prisma, input, trigger, s.admission, retry)
  await dispatchSentryWebhook(prisma, input, trigger, s.admission, retry)
  assert.equal(await prisma.run.count({ where: { triggerId: trigger.id } }), 1)
  const delivered = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: failed.id } })
  assert.equal(delivered.status, 'delivered')
  assert.equal(delivered.nextRetryAt, null)
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: trigger.id, source: 'sentry:issue' } }), 1)
})

runDatabaseTest('Sentry commit rechecks the generation after the author was admitted', async t => {
  const prisma = new PrismaClient()
  const s = await seedSentry(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const trigger = await loadTriggerTarget(prisma, s.trigger.id)
  const rotateAfterAdmission: typeof s.admission = Object.assign(async (...args: Parameters<typeof s.admission>) => {
    const decision = await s.admission(...args)
    await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { signingSecret: randomUUID() } })
    return decision
  }, { prepare: s.admission.prepare, consume: s.admission.consume })
  assert.equal(await dispatchSentryWebhook(prisma, { triggerId: trigger.id, dedupeKey: randomUUID(),
    payload: event(), launchRevision: trigger.launchRevision }, trigger, rotateAfterAdmission), 'scope_changed')
  assert.equal(await prisma.task.count({ where: { projectId: s.project.id, typeId: s.bug.id } }), 0)
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: trigger.id } }), 0)
})

runDatabaseTest('Sentry does not reuse a failed receipt with durable adoption evidence', async t => {
  const prisma = new PrismaClient()
  const s = await seedSentry(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const trigger = await loadTriggerTarget(prisma, s.trigger.id)
  const lease = new Date(Date.now() + 60_000)
  for (const source of ['webhook', 'sentry:issue'] as const) {
    const key = randomUUID()
    const dedupeKey = source === 'webhook' ? `webhook:${key}` : key
    const receipt = await prisma.agentTriggerDelivery.create({ data: { triggerId: trigger.id, source,
      dedupeKey, status: 'failed', nextRetryAt: lease, payload: event() } })
    await prisma.run.create({ data: { agentId: s.agent.id, threadId: s.thread.id, triggerId: trigger.id,
      triggerDeliveryId: receipt.id, status: 'completed' } })
    const retry = { reuseDeliveryId: receipt.id, retryLeaseUntil: lease }
    if (source === 'webhook') await dispatchSentryWebhook(prisma, { triggerId: trigger.id, dedupeKey: key,
      launchRevision: trigger.launchRevision, payload: event() }, trigger, s.admission, retry)
    else assert.equal(await queueTriggerRun(prisma, { trigger, dedupeKey, source, payload: event(),
      humanAuthorityAdmission: s.admission, retry }), 'scope_changed')
    const adopted = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: receipt.id } })
    assert.equal(adopted.status, 'failed')
    assert.equal(adopted.nextRetryAt, null)
  }
  assert.equal(await prisma.run.count({ where: { triggerId: trigger.id } }), 2)
  assert.equal(await prisma.task.count({ where: { projectId: s.project.id, typeId: s.bug.id } }), 0)
  assert.equal(await prisma.message.count({ where: { threadId: s.thread.id } }), 0)
})
