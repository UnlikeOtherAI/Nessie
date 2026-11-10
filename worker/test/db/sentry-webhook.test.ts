import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { type SentryWebhookEvent } from '@nessie/schemas'
import { sentryTaskId, updateAgentTrigger } from '@nessie/team-admin'
import { dispatchWebhookTrigger } from '../../src/control/trigger-webhook.js'
import { reattemptTriggerDelivery } from '../../src/control/trigger-retry-dispatch.js'
import { resolveTriggerExecutionOrigin } from '../../src/control/trigger-origin.js'
import { runDatabaseTest } from './support.js'
import { seedSentry } from './sentry-webhook-fixture.js'

const event = (patch: Partial<SentryWebhookEvent> = {}): SentryWebhookEvent => ({ issueId: '123',
  projectSlug: 'nessie-server', kind: 'issue', title: 'GET /missing: HTTP 404', level: 'error',
  shortId: 'SERVER-1', seenAt: '2026-11-10T09:00:00.000Z', count: 1, ...patch })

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
  await send(repeated, 'repeat')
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

runDatabaseTest('a destination failure recovers through the durable retry and invalid destinations are refused', async t => {
  const prisma = new PrismaClient()
  const s = await seedSentry(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  await prisma.task.update({ where: { id: s.settings.routes[0]!.epicId }, data: { archivedAt: new Date() } })
  const payload = event()
  await assert.rejects(dispatchWebhookTrigger(prisma, { triggerId: s.trigger.id, dedupeKey: 'retry', payload }, s.admission),
    /SENTRY_TICKET_CREATE_PARENT_CLOSED/)
  const failure = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: s.trigger.id,
    dedupeKey: 'webhook:retry' } })
  assert.equal(failure.status, 'failed')
  await prisma.task.update({ where: { id: s.settings.routes[0]!.epicId }, data: { archivedAt: null } })
  await reattemptTriggerDelivery(prisma, { triggerId: s.trigger.id, source: 'webhook', type: 'webhook',
    payload: failure.payload, dedupeKey: failure.dedupeKey!, reuseDeliveryId: failure.id, retryCount: 1 }, s.admission)
  assert.equal((await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: failure.id } })).status, 'delivered')
  assert.equal(await prisma.task.count({ where: { projectId: s.project.id, typeId: s.bug.id } }), 1)
  await assert.rejects(updateAgentTrigger(prisma, { organizationId: s.organization.id, triggerId: s.trigger.id }, { config: { sentry: { ...s.settings,
    routes: [{ projectSlug: 'nessie-server', epicId: randomUUID() }] } } },
    { actorContext: s.actorContext }), /epic/)
  const foreignProject = await prisma.project.create({ data: { organizationId: s.organization.id, name: 'Other team' } })
  const foreignTeam = await prisma.team.create({ data: { projectId: foreignProject.id, name: 'Other team' } })
  await prisma.project.update({ where: { id: foreignProject.id }, data: { teamId: foreignTeam.id } })
  await assert.rejects(updateAgentTrigger(prisma, { organizationId: s.organization.id, triggerId: s.trigger.id },
    { config: { sentry: { ...s.settings, projectId: foreignProject.id } } }, { actorContext: s.actorContext }),
    /project you may change in the selected team/)
  await prisma.channelMember.deleteMany({ where: { channelId: s.channel.id, userId: s.user.id } })
  await assert.rejects(dispatchWebhookTrigger(prisma, { triggerId: s.trigger.id, dedupeKey: 'revoked',
    payload: event({ issueId: '456' }) }, s.admission), /no longer a member/)
  assert.equal(await prisma.task.count({ where: { projectId: s.project.id, typeId: s.bug.id } }), 1)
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
    config: stored.config, triggerType: 'webhook' }), /authorizer/)
})
