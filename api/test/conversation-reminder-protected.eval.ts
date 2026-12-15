import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { requireSyntheticReminderEnvironment } from './fixtures/reminder-proof-environment.js'
import { assertRunAdmission, captureRunAuthorityOrigin } from '@nessie/db'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { AGENT_REMINDER_PURPOSE, HumanAuthorizationOriginSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { buildAgentActorContext } from '@nessie/team-admin/agent-run-start'
import { triggerResourceApi } from './fixtures/trigger-resource-api.js'
import { startRoomHarness } from '../../worker/test/db/room-run-harness.js'
import { localFixtureAdmission } from '../../worker/test-harness/local-human-authority.js'
import { sweepDueAgentReminders } from '../../worker/src/control/agent-reminder-fire.js'
import { createConsumedSourceSink } from '../../worker/src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../../worker/src/run/tool-types.js'

test('the real reminder queue handler uses team agent authority at a protected document read', async t => {
  requireSyntheticReminderEnvironment()
  const worker = await startRoomHarness()
  t.after(() => worker.close())
  const f = await worker.seedRoom(t, ['Synthetic Sponsor', 'Synthetic Other'])
  const prisma = worker.prisma
  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: f.roomId } })
  const other = f.people['Synthetic Other']!
  const tenant = { organizationId: f.organizationId, teamId: f.teamId, projectId: f.projectId }
  const authorizerOrigin = HumanAuthorizationOriginSchema.parse({ ...tenant, userId: f.ownerId })
  const actorContext = buildAgentActorContext({ ...tenant, agentId: f.agentId, source: 'scheduler',
    channelId: f.roomId, threadId: f.roomThreadId, authorizerOrigin })
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: f.triggerId } })
  const delivery = await prisma.agentTriggerDelivery.create({ data: {
    triggerId: trigger.id, launchRevision: trigger.launchRevision, status: 'delivered', source: 'scheduler',
    dedupeKey: randomUUID(), deliveredAt: new Date(),
  } })
  const parent = await prisma.run.create({ data: { agentId: f.agentId, threadId: f.roomThreadId,
    triggerId: trigger.id, triggerDeliveryId: delivery.id, status: 'completed' } })
  await captureRunAuthorityOrigin(prisma, parent.id, actorContext)
  await assertRunAdmission(prisma, { runId: parent.id, agentId: f.agentId, threadId: f.roomThreadId })
  const api = await triggerResourceApi(t, {
    ...tenant, agentId: f.agentId, channelId: f.roomId, userId: f.ownerId,
  }, other)
  await prisma.policyRule.create({ data: { organizationId: f.organizationId, scope: 'organization',
    scopeId: f.organizationId, resourceType: 'knowledge_page', action: 'read', effect: 'allow', createdBy: f.ownerId,
    bindings: { create: { actorType: 'agent', actorId: f.agentId } } } })
  const provider = createNativeKnowledgeProvider(prisma)
  const publicText = 'SYNTHETIC_REMINDER_ALLOWED_6D2E'
  const privateText = 'SYNTHETIC_REMINDER_RESTRICTED_6D2E'
  async function document(visibility: 'project' | 'private', body: string) {
    const space = await provider.createSpace({
      ...tenant, createdBy: other, visibility, name: 'Synthetic document space',
    })
    const page = await provider.createPage({ ...tenant, createdBy: other, authorId: other, authorType: 'user',
      spaceId: space.id, title: 'Synthetic document', body: '<p>' + body + '</p>' })
    return { space, page }
  }
  const allowed = await document('project', publicText)
  const denied = await document('private', privateText)
  const allowedApi = await api.read(allowed.page.id, publicText, true)
  const deniedApi = await api.read(denied.page.id, privateText, false)
  const runtime = { actorContext, prisma, agentId: f.agentId, agentKind: 'shared',
    channel: { ...channel, owningTeamId: f.teamId }, consumedSources: createConsumedSourceSink(),
    ledgerIdentity: null, realtimeTransport: { publishWs: async () => undefined },
    run: { id: parent.id, threadId: f.roomThreadId, messageId: randomUUID(), interactive: false },
    toolCallId: randomUUID() } as unknown as BuiltinToolRuntimeContext
  const { executeBuiltinTool } = await import('../../worker/src/run/tools.js')
  const set = async (note: string) => {
    const result = await executeBuiltinTool('check_back_in', { minutes: 5, note }, runtime)
    assert.equal(result.success, true, result.output)
    const reminder = await prisma.agentReminder.findFirstOrThrow({
      where: { agentId: f.agentId, threadId: f.roomThreadId, status: 'pending', note },
    })
    await prisma.agentReminder.update({ where: { id: reminder.id }, data: { dueAt: new Date(Date.now() - 1_000) } })
    return reminder
  }
  const immediate = await set('Read fixture documents')
  const sweep = () => sweepDueAgentReminders(prisma, {
    limit: 20, humanAuthorityAdmission: localFixtureAdmission(prisma),
  })
  await sweep()
  await sweep()
  const wake = await prisma.agentTriggerDelivery.findFirstOrThrow({
    where: { source: AGENT_REMINDER_PURPOSE, dedupeKey: immediate.id },
  })
  const run = await prisma.run.findFirstOrThrow({ where: { triggerDeliveryId: wake.id } })
  const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
    payload: { path: ['runId'], equals: run.id } } })
  const queued = RunExecuteJobPayloadSchema.parse(job.payload)
  assert.equal(queued.actorContext.actor.actorId, f.agentId)
  assert.equal(queued.actorContext.actionContext.effectiveUserId, undefined)
  assert.equal(queued.actorContext.actionContext.authorizerOrigin?.userId, f.ownerId)
  const reply = 'The synthetic reminder completed.'
  const result = await worker.execute(run.id, reply, 'completed', [], [
    [{ toolName: 'tool_catalog', arguments: { action: 'load', operationIds: ['kb_page_read'] } }],
    [
      { toolName: 'kb_page_read', arguments: { pageId: allowed.page.id } },
      { toolName: 'kb_page_read', arguments: { pageId: denied.page.id } },
    ],
  ])
  assert.ok(result.sent.includes(publicText), 'allowed tool result never reached the loopback sink')
  assert.ok(result.sent.includes('You do not have access to this knowledge page.'),
    'restricted tool result was not independently denied')
  assert.ok(!result.sent.includes(privateText))
  assert.equal(result.posted.agentId, f.agentId)
  const blocked = await set('A wake with revoked sponsorship')
  await prisma.teamMember.delete({ where: { teamId_userId: { teamId: f.teamId, userId: f.ownerId } } })
  const countJobs = () => prisma.queueJob.count({ where: { topic: 'run.execute',
    payload: { path: ['threadId'], equals: f.roomThreadId } } })
  const before = await countJobs()
  await sweep()
  await sweep()
  assert.equal(await countJobs(), before)
  assert.equal(await prisma.agentTriggerDelivery.count({
    where: { source: AGENT_REMINDER_PURPOSE, dedupeKey: blocked.id },
  }), 0)
  assert.equal((await prisma.agentReminder.findUniqueOrThrow({ where: { id: blocked.id } })).status, 'cancelled')
  console.log(JSON.stringify({ section: 'conversation-reminder-protected-read', API: {
    principalKind: 'user', principal: f.ownerId, teamId: f.teamId,
    allowed: { ...allowedApi, pageId: allowed.page.id }, denied: { ...deniedApi, pageId: denied.page.id },
  }, worker: { principalKind: 'agent', principal: f.agentId, originalSponsor: f.ownerId, teamId: f.teamId,
    parentRunId: parent.id, occurrence: wake.id, triggerId: wake.triggerId, runId: run.id, jobId: job.id,
    allowedBodyObserved: true, deniedInToolOutput: true, deniedBodyObserved: false, approvedReplyId: result.posted.id,
    providerRequests: result.requests.length, revokedNewJobs: 0, revokedOccurrences: 0 },
  comparator: 'Authenticated local human versus distinct team agent, sharing selected team and document scope.' }))
})
