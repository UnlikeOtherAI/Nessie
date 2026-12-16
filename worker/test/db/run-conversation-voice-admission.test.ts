import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { requireVoiceOccurrence } from '../../../api/src/services/voice/voice-occurrence.js'
import { admitConversationMessage, assertRunAdmission, captureRunAuthorityOrigin, drainPendingThreadMessages,
  runTriggerContributorsAreCurrent } from '@nessie/db'
import { seedConsumedChatIngress } from '../../../packages/db/test/chat-launch-fixture.js'
import { seedLiveness } from '../../../packages/db/test/run-liveness-fixture.js'
import { runToolConfinement } from '../../src/run/execute/run-tool-confinement.js'
import { assertConversationVoiceAuthority } from '../../src/run/execute/conversation-voice-authority.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('voice handoff keeps the admitted call across queue retention, deferred work and child runs', async t => {
  const db = new PrismaClient()
  const seed = await seedLiveness(db)
  const { agentId, organizationId, threadId } = seed
  const { channel } = await db.thread.findUniqueOrThrow({ where: { id: threadId }, include: { channel: true } })
  const { id: channelId, teamId } = channel
  const { id: userId } = await db.user.create({ data: {} })
  const installation = await db.voiceInstallation.create({ data: { organizationId, userId, platform: 'web' } })
  t.after(async () => {
    await db.voiceInstallation.delete({ where: { id: installation.id } })
    await seed.cleanup()
    await db.user.delete({ where: { id: userId } })
    await db.$disconnect()
  })
  await db.organizationMember.create({ data: { organizationId, userId } })
  await db.teamMember.create({ data: { teamId, userId } })
  await db.agent.update({ where: { id: agentId }, data: { teamId, visibility: 'team' } })
  await db.channelMember.create({ data: { channelId, userId } })
  await db.agentBinding.create({ data: { agentId, channelId } })
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: userId },
    tenant: { organizationId, teamId }, actionContext: { requestId: randomUUID() } })
  const call = await db.voiceSession.create({ data: { organizationId, userId, agentId, threadId, channelId,
    installationId: installation.id, ledgerSessionId: randomUUID(), model: 'synthetic',
    credentialExpiresAt: new Date(0), maxToolCalls: 4, maxDurationMs: 60_000 } })
  const source = async (sessionId?: string) => {
    const message = await db.message.create({ data: { role: 'user', threadId, userId, content: 'Continue in chat',
      metadata: { purpose: 'voice.handoff', correlationId: call.id } } })
    const actorContext = sessionId ? { ...actor, actionContext: {
      ...actor.actionContext, purpose: 'voice.handoff', correlationId: sessionId } } : actor
    const input = { agentId, threadId, channelId, messageId: message.id, actorContext }
    await seedConsumedChatIngress(db, input)
    return input
  }
  const issue = (input: Awaited<ReturnType<typeof source>>) => db.$transaction(tx =>
    admitConversationMessage(tx, input.actorContext, input))
  const handoff = await source(call.id)
  await assert.rejects(issue(handoff), /CHAT_START_AUTHORITY_REQUIRED/)
  await requireVoiceOccurrence(db, actor, call, true)
  await db.voiceSession.update({ where: { id: call.id }, data: { status: 'ended', endedAt: new Date() } })
  const parent = await db.agentTriggerDelivery.findUniqueOrThrow({ where: { id: call.id } })
  const admitted = await issue(handoff)
  assert.equal((await issue(handoff)).replay, true)
  const delivery = await db.agentTriggerDelivery.findUniqueOrThrow({ where: { id: admitted.triggerDeliveryId } })
  assert.equal((delivery.payload as Prisma.JsonObject)['parentDeliveryId'], parent.id)
  assert.equal((delivery.payload as Prisma.JsonObject)['parentTriggerId'], parent.triggerId)
  const ordinary = await issue(await source())
  const typed = await db.agentTriggerDelivery.findUniqueOrThrow({ where: { id: ordinary.triggerDeliveryId } })
  assert.equal((typed.payload as Prisma.JsonObject)['parentDeliveryId'], undefined)
  const run = await db.run.create({ data: { agentId, threadId, triggerId: admitted.triggerId,
    triggerDeliveryId: delivery.id, triggerMessageId: handoff.messageId, status: 'completed' } })
  await captureRunAuthorityOrigin(db, run.id, actor, { agentId, threadId })
  await assertRunAdmission(db, { ...handoff, runId: run.id })
  const child = await db.run.create({ data: { agentId, threadId, launchParentRunId: run.id, status: 'completed' } })
  await assertRunAdmission(db, { agentId, threadId, runId: child.id })
  const [proof] = await db.$queryRaw<{ parent: string; root: string }[]>`
    SELECT nested_lineage->>'parentDeliveryId' AS parent, nested_lineage->>'rootDeliveryId' AS root
    FROM independent_run_admission_receipts WHERE run_id = ${child.id}::uuid`
  assert.deepEqual(proof, { parent: delivery.id, root: parent.id })
  const voiceHandoff = await assertConversationVoiceAuthority({ prisma: db }, child.id)
  assert.equal(voiceHandoff, true)
  const context = { voiceHandoff, agent: { id: agentId, agentKind: 'shared' }, run: child, channel } as never
  for (const toolName of ['tool_catalog', 'context_view', 'kb_page_read', 'web_search']) {
    assert.equal(await runToolConfinement(db, { context, actorContext: actor, toolName, args: {} }), null, toolName)
  }
  for (const toolName of ['web_search', 'kb_search', 'ticket_list']) {
    assert.equal((await runToolConfinement(db, { context, actorContext: actor, toolName,
      args: { present: true } }))?.source, 'voice_handoff', toolName)
  }
  for (const toolName of ['system_tool_feedback', 'agent_specialist_delegate', 'kb_document_compose', 'kb_document_edit', 'ticket_update', 'ticket_transition',
    'outcome_job_start', 'spawn_subtask', 'connector_write']) {
    const denial = await runToolConfinement(db, { actorContext: actor, toolName, args: {},
      context })
    assert.equal(denial?.source, 'voice_handoff', toolName)
  }
  // Agent retirement withdraws conversation access while retaining the historical delivery.
  await db.agent.update({ where: { id: agentId }, data: { deletedAt: new Date() } })
  assert.equal(await runTriggerContributorsAreCurrent(db, child.id), true)
  await assert.rejects(assertConversationVoiceAuthority({ prisma: db }, child.id), /authorize it again/)
  await db.agent.update({ where: { id: agentId }, data: { deletedAt: null } })
  await assertConversationVoiceAuthority({ prisma: db }, child.id)
  const pending = await source(call.id)
  const next = await issue(pending)
  await db.runThreadPendingMessage.create({ data: { ...pending, interactive: true,
    triggerDeliveryId: next.triggerDeliveryId, triggerId: next.triggerId } })
  const consumed = [handoff, pending].map(s => 'orchestrate:' + s.messageId)
  await db.queueJob.deleteMany({ where: { idempotencyKey: { in: consumed } } })
  await db.voiceInstallation.update({ where: { id: installation.id }, data: { revokedAt: new Date() } })
  assert.equal(await runTriggerContributorsAreCurrent(db, run.id), false)
  assert.equal(await runTriggerContributorsAreCurrent(db, child.id), false)
  await db.voiceInstallation.update({ where: { id: installation.id }, data: { revokedAt: null } })
  assert.equal(await runTriggerContributorsAreCurrent(db, child.id), true)
  await db.channelMember.deleteMany({ where: { userId, channelId } })
  assert.equal(await runTriggerContributorsAreCurrent(db, run.id), false)
  await db.channelMember.create({ data: { userId, channelId } })
  await db.agentTrigger.update({ where: { id: parent.triggerId }, data: { enabled: false } })
  await assert.rejects(issue(await source(call.id)), /CHAT_START_AUTHORITY_REQUIRED/)
  assert.equal(await runTriggerContributorsAreCurrent(db, child.id), false)
  assert.equal(await drainPendingThreadMessages(db, { threadId, agentId }), null)
  assert.equal(await db.runThreadPendingMessage.count({ where: { agentId, threadId } }), 0)
})
