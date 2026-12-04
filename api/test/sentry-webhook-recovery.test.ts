import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { extractTriggerLaunchOrigin } from '@nessie/runtime'
import { updateAgentTrigger } from '@nessie/team-admin'
import type { SentryWebhookEvent } from '@nessie/schemas'
import { dispatchWebhookTrigger } from '../../worker/src/control/trigger-webhook.js'
import { reattemptTriggerDelivery } from '../../worker/src/control/trigger-retry-dispatch.js'
import { retryFailedTriggerDeliveries } from '../../worker/src/control/trigger-delivery-retry.js'
import { seedSentry } from '../../worker/test/db/sentry-webhook-fixture.js'
import { pauseAgentTrigger, resumeAgentTrigger } from '../src/services/trigger-crud.js'
import { reauthorizeAgentTrigger } from '../src/services/trigger-reauthorize.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
const event = (patch: Partial<SentryWebhookEvent> = {}): SentryWebhookEvent => ({ issueId: '123',
  projectSlug: 'nessie-server', kind: 'issue', title: 'HTTP 404', level: 'error',
  seenAt: '2026-11-10T09:00:00.000Z', ...patch })

runDatabaseTest('ordinary Sentry Pause and Resume leave a failed old receipt behind', async t => {
  const prisma = new PrismaClient()
  const s = await seedSentry(prisma, { defaultBoard: false })
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const scope = { organizationId: s.organization.id, triggerId: s.trigger.id }
  const receipt = await prisma.agentTriggerDelivery.create({ data: {
    triggerId: s.trigger.id, dedupeKey: 'webhook:previous', status: 'failed', source: 'webhook', payload: event(),
  } })
  assert.equal((await pauseAgentTrigger(prisma, scope))?.status, 'paused')
  assert.equal((await resumeAgentTrigger(prisma, scope, { userId: s.user.id }, s.actorContext))?.status, 'active')
  const unchanged = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: receipt.id } })
  assert.equal(unchanged.launchRevision, receipt.launchRevision)
  assert.equal(unchanged.nextRetryAt, null)
})

runDatabaseTest('explicit Sentry repair leaves a receipt already adopted by a batch run alone', async t => {
  const prisma = new PrismaClient()
  const s = await seedSentry(prisma, { defaultBoard: false })
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  await prisma.board.update({ where: { id: s.board.id }, data: { archivedAt: new Date() } })
  const input = { triggerId: s.trigger.id, dedupeKey: 'already-adopted', payload: event() }
  await assert.rejects(dispatchWebhookTrigger(prisma, input, s.admission), /configured board/)
  const original = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: {
    triggerId: s.trigger.id, dedupeKey: 'webhook:already-adopted',
  } })
  await prisma.run.create({ data: { agentId: s.agent.id, threadId: s.thread.id, status: 'completed',
    drainedTriggerDeliveryIds: [original.id] } })
  await prisma.board.update({ where: { id: s.board.id }, data: { archivedAt: null } })
  const scope = { organizationId: s.organization.id, triggerId: s.trigger.id }
  assert.equal((await resumeAgentTrigger(prisma, scope, { userId: s.user.id }, s.actorContext))?.status, 'active')
  await dispatchWebhookTrigger(prisma, input, s.admission)
  const retained = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: original.id } })
  assert.equal(retained.launchRevision, original.launchRevision)
  assert.equal(retained.nextRetryAt, null)
  assert.equal(retained.status, 'failed')
  assert.equal(await prisma.task.count({ where: { projectId: s.project.id, typeId: s.bug.id } }), 0)
})

runDatabaseTest('Sentry destination repair replays its retained receipt and refuses invalid routes', async t => {
  const prisma = new PrismaClient()
  const s = await seedSentry(prisma, { defaultBoard: false })
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  await prisma.board.update({ where: { id: s.board.id }, data: { archivedAt: new Date() } })
  const payload = event()
  await assert.rejects(dispatchWebhookTrigger(prisma,
    { triggerId: s.trigger.id, dedupeKey: 'retry', payload }, s.admission),
    /configured board/)
  const failure = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: s.trigger.id,
    dedupeKey: 'webhook:retry' } })
  assert.equal(failure.status, 'failed')
  assert.equal(failure.retryCount, 0)
  assert.equal(failure.nextRetryAt, null)
  const stopped = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.trigger.id } })
  assert.equal(stopped.status, 'error')
  assert.equal(stopped.healthReason, 'sentry_destination_unavailable')
  assert.equal(await prisma.queueJob.count({ where: { topic: 'trigger.health-alert',
    payload: { path: ['triggerId'], equals: s.trigger.id } } }), 1)
  const scope = { organizationId: s.organization.id, triggerId: s.trigger.id }
  await assert.rejects(resumeAgentTrigger(prisma, scope, { userId: s.user.id }, s.actorContext), /active native board/)
  await assert.rejects(updateAgentTrigger(prisma, scope, { enabled: true }, { actorContext: s.actorContext }),
    /Use Reauthorize or Resume/)
  await prisma.board.update({ where: { id: s.board.id }, data: { archivedAt: null } })
  assert.equal((await resumeAgentTrigger(prisma, scope, { userId: s.user.id }, s.actorContext))?.status, 'active')
  const rearmed = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: failure.id } })
  assert.ok(rearmed.nextRetryAt)
  await retryFailedTriggerDeliveries(prisma, (client, input) => reattemptTriggerDelivery(client, input, s.admission))
  assert.equal((await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: failure.id } })).status, 'delivered')
  assert.equal(await prisma.task.count({ where: { projectId: s.project.id, typeId: s.bug.id } }), 1)
  await assert.rejects(updateAgentTrigger(prisma, scope, { config: { sentry: { ...s.settings,
    routes: [{ projectSlug: 'nessie-server', epicId: randomUUID() }] } } },
    { actorContext: s.actorContext }), /epic/)
  const foreignProject = await prisma.project.create({
    data: { organizationId: s.organization.id, name: 'Other team' } })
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



runDatabaseTest('an unavailable epic alerts once and its retained receipt completes after Resume', async t => {
  const prisma = new PrismaClient()
  const s = await seedSentry(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const epicId = s.settings.routes[0]!.epicId
  await prisma.task.update({ where: { id: epicId }, data: { archivedAt: new Date() } })
  await assert.rejects(dispatchWebhookTrigger(prisma, { triggerId: s.trigger.id, dedupeKey: 'epic', payload: event() },
    s.admission), /PARENT_CLOSED/)
  const failure = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: {
    triggerId: s.trigger.id, dedupeKey: 'webhook:epic' } })
  assert.equal(failure.retryCount, 0)
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.trigger.id } })).status, 'error')
  await prisma.task.update({ where: { id: epicId }, data: { archivedAt: null } })
  await resumeAgentTrigger(prisma, { organizationId: s.organization.id, triggerId: s.trigger.id },
    { userId: s.user.id }, s.actorContext)
  await retryFailedTriggerDeliveries(prisma, (client, input) => reattemptTriggerDelivery(client, input, s.admission))
  assert.equal((await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: failure.id } })).status, 'delivered')
  assert.equal(await prisma.task.count({ where: { projectId: s.project.id, typeId: s.bug.id } }), 1)
})

runDatabaseTest('Sentry reauthorization preserves its team and replays the retained signed delivery', async t => {
  const prisma = new PrismaClient()
  const s = await seedSentry(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const stored = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.trigger.id } })
  const origin = extractTriggerLaunchOrigin(stored.config as Record<string, unknown>)!
  assert.equal(origin.userId, s.user.id)
  assert.equal(Object.hasOwn(stored.config as object, 'authorizerOrigin'), false,
    'Sentry uses the existing launch lifecycle')
  await assert.rejects(dispatchWebhookTrigger(prisma,
    { triggerId: s.trigger.id, dedupeKey: 'expired', payload: event() },
    async () => ({ status: 'denied', interactionRequired: true })), /original authorization/)
  const scope = { organizationId: s.organization.id, triggerId: s.trigger.id }
  const failed = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: {
    triggerId: s.trigger.id, dedupeKey: 'webhook:expired' } })
  const stopped = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.trigger.id } })
  assert.equal(stopped.status, 'needs_reauthorization')
  await assert.rejects(resumeAgentTrigger(prisma, scope, { userId: s.user.id }, s.actorContext), /Reauthorize/)
  const moved = await reauthorizeAgentTrigger(prisma, { triggerId: s.trigger.id, isOrganizationAdmin: true,
    takeOver: true, actorContext: { ...s.actorContext, tenant: { ...s.actorContext.tenant, teamId: randomUUID() } } })
  assert.equal(moved.kind, 'error')
  if (moved.kind === 'error') assert.equal(moved.code, 'TRIGGER_TEAM_CHANGED')
  const result = await reauthorizeAgentTrigger(prisma, { triggerId: s.trigger.id,
    isOrganizationAdmin: true, actorContext: s.actorContext })
  assert.equal(result.kind, 'ok')
  if (result.kind !== 'ok') throw new Error(result.message)
  const repaired = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.trigger.id } })
  const refreshed = extractTriggerLaunchOrigin(repaired.config as Record<string, unknown>)!
  assert.equal(refreshed.organizationId, origin.organizationId)
  assert.equal(refreshed.teamId, origin.teamId)
  assert.equal(refreshed.userId, origin.userId)
  assert.equal(result.trigger.status, 'active')
  assert.ok((await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: failed.id } })).nextRetryAt)
  await retryFailedTriggerDeliveries(prisma, (client, input) => reattemptTriggerDelivery(client, input, s.admission))
  assert.equal((await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: failed.id } })).status, 'delivered')
  assert.equal(await prisma.task.count({ where: { projectId: s.project.id, typeId: s.bug.id } }), 1)
})

runDatabaseTest('Sentry repair and retained receipts commit or roll back with the caller transaction', async t => {
  const prisma = new PrismaClient()
  const s = await seedSentry(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  await assert.rejects(dispatchWebhookTrigger(prisma,
    { triggerId: s.trigger.id, dedupeKey: 'transaction', payload: event() },
    async () => ({ status: 'denied', interactionRequired: true })), /original authorization/)
  const delivery = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: {
    triggerId: s.trigger.id, dedupeKey: 'webhook:transaction' } })
  const repair = (transaction: Prisma.TransactionClient) => reauthorizeAgentTrigger(prisma,
    { transaction, triggerId: s.trigger.id, isOrganizationAdmin: true, actorContext: s.actorContext })
  await assert.rejects(prisma.$transaction(async tx => {
    assert.equal((await repair(tx)).kind, 'ok')
    assert.equal((await tx.agentTrigger.findUniqueOrThrow({ where: { id: s.trigger.id } })).status, 'active')
    assert.ok((await tx.agentTriggerDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).nextRetryAt)
    throw new Error('Roll back the fixture repair')
  }), /Roll back the fixture repair/)
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.trigger.id } })).status,
    'needs_reauthorization')
  assert.equal((await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).nextRetryAt, null)
  assert.equal((await prisma.$transaction(repair)).kind, 'ok')
  await retryFailedTriggerDeliveries(prisma, (client, input) => reattemptTriggerDelivery(client, input, s.admission))
  assert.equal((await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).status, 'delivered')
  assert.equal(await prisma.task.count({ where: { projectId: s.project.id, typeId: s.bug.id } }), 1)
})
