import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { resolveChannelOwningTeamId, runTriggerContributorsAreCurrent } from '@nessie/db'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import type { ModelClient, PgRealtimeTransport } from '@nessie/runtime'
import { OrchestrateDecideJobPayloadSchema } from '@nessie/schemas'
import { addPersonalAssistantPresence } from '@nessie/team-admin'
import { triggerResourceApi } from '../../../api/test/fixtures/trigger-resource-api.js'
import { registerAgentConversationRoutes } from '../../../api/src/routes/agent-conversations.js'
import { registerCreateThreadMessageRoute } from '../../../api/src/routes/thread-message-create.js'
import { registerVoiceRoutes } from '../../../api/src/routes/voice.js'
import { ensurePersonalAssistantAgent } from '../../../api/src/services/personal-assistant.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { assertContributingRunAuthority } from '../../src/run/execute/nested-manual-authority.js'
import { createWorkerHumanAuthority } from '../../src/run/human-authority.js'
import { executeOrchestrateDecideJob } from '../../src/run/orchestrate.js'
import { ACCESS_DENIED_MESSAGE, openReadablePage } from '../../src/run/pa-tools/knowledge-page-gate.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { setupTriggerResources } from './trigger-resource-fixture.js'
import { freezeChatResourcePlan } from './run-chat-resource-plan.js'
import { scriptedPageRead } from './run-chat-resource-sink.js'

export const setupChatResources = async (t: TestContext) => {
  const s = await setupTriggerResources(t)
  const { prisma, scope, authorId } = s
  const { organizationId, projectId, teamId, channelId, userId } = scope
  const tenant = { organizationId, projectId, teamId }
  const presence = await prisma.user.create({ data: { displayName: 'Fixture PA member' } })
  s.extraUserIds.push(presence.id)
  await prisma.organizationMember.create({ data: { organizationId, userId: presence.id } })
  await prisma.projectMember.create({ data: { projectId, userId: presence.id } })
  await prisma.teamMember.create({ data: { teamId, userId: presence.id } })
  await prisma.channelMember.create({ data: { channelId, userId: presence.id } })
  const assistantId = await ensurePersonalAssistantAgent(prisma, organizationId)
  const joined = await addPersonalAssistantPresence(prisma, { organizationId, teamId, channelId, userId: presence.id })
  assert.equal(joined.kind, 'created')
  const makePage = async (spaceId: string) => {
    const marker = randomUUID()
    const page = await createNativeKnowledgeProvider(prisma).createPage({ ...tenant, spaceId,
      authorId, authorType: 'user', createdBy: authorId, title: 'Fixture page', body: `<p>${marker}</p>` })
    assert.ok(page.latestVersion)
    const grants = await prisma.knowledgeSpaceMember.findMany({ where: { spaceId }, orderBy: { userId: 'asc' },
      select: { userId: true } })
    return { id: page.id, marker, spaceId, versionId: page.latestVersion.id, members: grants.map(g => g.userId) }
  }
  const otherSpace = await createNativeKnowledgeProvider(prisma).createSpace({ ...tenant, createdBy: authorId,
    name: 'PA member fixture space', visibility: 'private', memberUserIds: [presence.id] })
  const pages = [await makePage(s.privateSpaceId), await makePage(otherSpace.id)] as const
  const plan = freezeChatResourcePlan(t, scope, { userId: presence.id, agentId: assistantId }, pages)
  const senderApi = await triggerResourceApi(t, scope, authorId, (app, deps) => {
    registerAgentConversationRoutes(app, deps)
    registerCreateThreadMessageRoute(app, deps)
    registerVoiceRoutes(app, deps)
  })
  const presenceApi = await triggerResourceApi(t, { ...scope, userId: presence.id }, authorId)
  const post = async (url: string, body: Record<string, unknown>) => {
    const response = await senderApi.post(url, body)
    assert.equal(response.statusCode, 201, response.body)
    return response.json().data
  }
  type Recipient = { agentId: string; principalUserId?: string }
  const ordinary: Recipient = { agentId: scope.agentId }
  const personal: Recipient = { agentId: assistantId, principalUserId: presence.id }
  const send = async (threadId: string, recipients: Recipient[], rootMessageId?: string): Promise<string> => {
    const data = await post(`/api/threads/${threadId}/messages`, { content: 'Podívej se prosím na obě stránky.',
      agentMentions: recipients.map(recipient => ({ type: 'agent', ...recipient })), rootMessageId })
    return data.message.id
  }
  const dispatch = async (messageId: string, recipients: Recipient[]) => {
    const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `orchestrate:${messageId}` } })
    const payload = OrchestrateDecideJobPayloadSchema.parse(job.payload)
    assert.equal(payload.actorContext.actor.actorId, userId)
    assert.equal(payload.actorContext.tenant.teamId, teamId)
    for (const r of recipients) assert.ok(payload.channelAgents.some(a => a.id === r.agentId
      && a.principalUserId === r.principalUserId), 'the real chat producer selected this recipient')
    const transport = { publishWs: async () => {}, publishSse: async () => {} }
    const realtimeTransport = transport as unknown as PgRealtimeTransport
    const modelClient = { chat: async () => '{"action":"none"}' } as unknown as ModelClient
    await executeOrchestrateDecideJob({ prisma, realtimeTransport, modelClient }, payload)
  }
  const observe = async (label: string, runId: string, recipient: Recipient, occurrence: string) => {
    const payload = await s.queuedPayload(runId)
    const row = await prisma.run.findUniqueOrThrow({ where: { id: runId }, include: { agent: true,
      thread: { include: { channel: true } } } })
    const receipts = await prisma.agentTriggerDelivery.findMany({ where: { id: { in:
      [...row.drainedTriggerDeliveryIds, ...(row.triggerDeliveryId ? [row.triggerDeliveryId] : [])] } } })
    assert.ok(receipts.some(d => { const proof = d.payload as Record<string, unknown>
      return proof.kind === 'conversation_message' && proof.subjectId === occurrence && proof.actorId === userId
        && proof.teamId === teamId && proof.principalUserId === (recipient.principalUserId ?? null) }))
    assert.equal(row.agentId, recipient.agentId)
    assert.equal(row.principalUserId, recipient.principalUserId ?? null)
    assert.equal(payload.actorContext.actor.actorId, userId)
    assert.equal(payload.actorContext.actionContext.effectiveUserId, recipient.principalUserId)
    assert.equal(await runTriggerContributorsAreCurrent(prisma, runId), true)
    const deps = { prisma, humanAuthorityAdmission: s.admission }
    assert.equal((await createWorkerHumanAuthority(deps, payload.actorContext)()).status, 'allowed')
    await assertContributingRunAuthority(deps, runId)
    const channel = row.thread.channel
    const owningTeamId = await resolveChannelOwningTeamId(prisma, { organizationId, channelId: channel.id })
    const context = { actorContext: payload.actorContext, consumedSources: createConsumedSourceSink(),
      agentId: row.agentId, agentKind: row.agent.agentKind, prisma, channel: { ...channel, owningTeamId },
      run: { id: runId, threadId: row.threadId, messageId: payload.messageId, interactive: payload.interactive },
      realtimeTransport: { publishDocumentEphemeral: async () => {} } } as unknown as BuiltinToolRuntimeContext
    for (const [index, page] of pages.entries()) {
      const arm = plan.rows.find(row => row.label === label && row.target === page.id)!
      assert.equal(arm.recipient, row.agentId)
      const sender = await senderApi.observeRead(page.id)
      assert.equal(sender.status, index === 0 ? 200 : 403, sender.body)
      const api = recipient.principalUserId ? await presenceApi.observeRead(page.id) : sender
      plan.save(arm.attempts.api + '-decision', { arm, requestId: api.requestId, status: api.status,
        senderRequestId: sender.requestId, senderStatus: sender.status })
      plan.save(arm.attempts.api + '-effect', { arm, requestId: api.requestId, body: api.body, senderBody: sender.body })
      assert.equal(api.status, arm.arm === 'allow' ? 200 : 403, api.body)
      assert.equal(api.body.includes(page.marker), arm.arm === 'allow')
      const gate = await openReadablePage(context, page.id)
      plan.save(arm.attempts.worker + '-decision', { arm, runId, occurrence,
        grantDecision: 'refused' in gate ? gate.refused : 'allow',
        triggerIds: receipts.map(d => ({ id: d.id, triggerId: d.triggerId, payload: d.payload })) })
      const sink = await scriptedPageRead(context, page.id, arm.attempts.worker)
      plan.save(arm.attempts.worker + '-effect', { arm, runId, occurrence, ...sink })
      const [output] = sink.effects
      assert.ok(output)
      assert.equal('refused' in gate, arm.arm === 'deny')
      if (api.status === 200) assert.ok(output.includes(page.marker), `${label}: ${output}`)
      else { assert.equal(output, ACCESS_DENIED_MESSAGE); assert.ok(!output.includes(page.marker)) }
      t.diagnostic(JSON.stringify({ label, runId, occurrence, agentId: row.agentId, issuer: userId,
        principal: row.principalUserId, pageId: page.id, sender: sender.status, effective: api.status,
        tool: output.includes(page.marker) ? 'read' : 'denied' }))
    }
  }
  const findRun = (messageId: string, agentId = scope.agentId) => prisma.run.findFirstOrThrow({
    where: { triggerMessageId: messageId, agentId } })
  const finish = (id: string) => prisma.run.update({ where: { id }, data: { status: 'completed' } })
  return { ...s, post, send, dispatch, ordinary, personal, observe, findRun, finish }
}
