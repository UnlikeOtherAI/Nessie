import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { resolveChannelOwningTeamId, runTriggerContributorsAreCurrent } from '@nessie/db'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import type { DecisionModelClient, HumanAuthorityAdmission, ModelClient, PgRealtimeTransport } from '@nessie/runtime'
import { OrchestrateDecideJobPayloadSchema } from '@nessie/schemas'
import { addPersonalAssistantPresence, createLivePersonDisplayResolver } from '@nessie/team-admin'
import { triggerResourceApi } from '../../../api/test/fixtures/trigger-resource-api.js'
import { registerAgentConversationRoutes } from '../../../api/src/routes/agent-conversations.js'
import { registerCreateThreadMessageRoute } from '../../../api/src/routes/thread-message-create.js'
import { registerVoiceRoutes } from '../../../api/src/routes/voice.js'
import { registerMcpEndpointRoutes } from '../../../api/src/routes/mcp-endpoint.js'
import { mintAgentAccessCredential } from '../../../api/src/services/mcp-agent/agent-credential.js'
import { ensurePersonalAssistantAgent } from '../../../api/src/services/personal-assistant.js'
import { createUoaIdentityDirectory } from '../../../api/src/services/uoa-identity-directory.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { createNestedRunAuthority } from '../../src/run/execute/nested-manual-authority.js'
import { claimRunForExecution, releaseExecutorFence } from '../../src/run/execute/lifecycle.js'
import { assertHumanRunScope, HumanAuthorityDeferredError } from '../../src/run/human-authority.js'
import { executeOrchestrateDecideJob } from '../../src/run/orchestrate.js'
import { ACCESS_DENIED_MESSAGE, openReadablePage } from '../../src/run/pa-tools/knowledge-page-gate.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { setupTriggerResources } from './trigger-resource-fixture.js'
import { freezeChatResourcePlan } from './run-chat-resource-plan.js'
import { scriptedPageRead } from './run-chat-resource-sink.js'

export const setupChatResources = async (t: TestContext) => {
  const exact = process.env.NESSIE_CHAT_ENTRY_THIRD === '1'
  if (exact) {
    assert.ok(process.env.DATABASE_URL, 'the exact comparison requires a disposable database')
    const database = new URL(process.env.DATABASE_URL)
    assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(database.hostname),
      'the exact comparison requires loopback Postgres')
  }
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
  const ownJoined = await addPersonalAssistantPresence(prisma, { organizationId, teamId, channelId, userId })
  assert.equal(ownJoined.kind, 'created')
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
  const plan = freezeChatResourcePlan(t, scope, { userId: presence.id, agentId: assistantId }, pages, exact)
  const senderApi = await triggerResourceApi(t, scope, authorId, { register(app, base) {
    const deps = { ...base, sharedModelClient: null, messageMemoryCaptureConfig: null,
      personDisplays: createLivePersonDisplayResolver(), uoaIdentityDirectory: createUoaIdentityDirectory() }
    registerAgentConversationRoutes(app, deps)
    registerCreateThreadMessageRoute(app, deps)
    registerVoiceRoutes(app, deps)
    registerMcpEndpointRoutes(app, deps)
  } })
  const presenceApi = await triggerResourceApi(t, { ...scope, userId: presence.id }, authorId)
  const post = async (url: string, body: Record<string, unknown>) => {
    const response = await senderApi.post(url, body)
    assert.equal(response.statusCode, 201, response.body)
    const data = response.json().data
    const messageId = data.message?.id ?? data.messageId
    assert.equal(typeof messageId, 'string')
    plan.save('ingress-' + messageId, { method: 'POST', url, body, status: response.statusCode,
      messageId, organizationId, teamId, authenticatedUserId: userId, response: data })
    return data
  }
  type Recipient = { agentId: string; principalUserId?: string }
  const ordinary: Recipient = { agentId: scope.agentId }
  const personal: Recipient = { agentId: assistantId, principalUserId: presence.id }
  const ownPersonal: Recipient = { agentId: assistantId, principalUserId: userId }
  const send = async (threadId: string, recipients: Recipient[], rootMessageId?: string): Promise<string> => {
    const data = await post(`/api/v1/messaging/threads/${threadId}/messages`, { content: 'PodÃƒÂ­vej se prosÃƒÂ­m na obÃ„â€º strÃƒÂ¡nky.',
      agentMentions: recipients.map(recipient => ({ type: 'agent', ...recipient })), rootMessageId })
    return data.message.id
  }
  const mcpSend = async (threadId: string, content: string) => {
    const { token } = await mintAgentAccessCredential(prisma, { ...tenant, userId,
      label: 'Conversation fixture', scopes: ['channels_write'] })
    const name = 'nessie_channels_message_send'
    const result = await senderApi.callTool(token, name, { threadId, content })
    assert.equal(typeof result.messageId, 'string', JSON.stringify(result))
    plan.save('ingress-' + result.messageId, { transport: 'mcp', name, threadId, content,
      organizationId, teamId, authenticatedUserId: userId, response: result })
    return result.messageId as string
  }
  const dispatch = async (messageId: string, recipients: Recipient[], decisionClient?: DecisionModelClient,
    humanAuthorityAdmission?: HumanAuthorityAdmission) => {
    const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `orchestrate:${messageId}` } })
    const payload = OrchestrateDecideJobPayloadSchema.parse(job.payload)
    assert.equal(payload.actorContext.actor.actorId, userId)
    assert.equal(payload.actorContext.tenant.teamId, teamId)
    plan.save('dispatch-' + randomUUID(), { jobId: job.id, messageId, threadId: payload.threadId,
      channelId: payload.channelId, topic: job.topic, sender: payload.actorContext.actor.actorId,
      requestId: payload.actorContext.actionContext.requestId, candidates: payload.channelAgents,
      mentions: payload.agentMentions, selectedPeople: payload.selectedMentionUserIds,
      purpose: payload.actorContext.actionContext.purpose })
    for (const r of recipients) assert.ok(payload.channelAgents.some(a => a.id === r.agentId
      && a.principalUserId === r.principalUserId), 'the real chat producer selected this recipient')
    const transport = { publishWs: async () => {}, publishSse: async () => {} }
    const realtimeTransport = transport as unknown as PgRealtimeTransport
    const modelClient = { chat: async () => '{"action":"none"}' } as unknown as ModelClient
    await executeOrchestrateDecideJob({ prisma, realtimeTransport, modelClient,
      ...(decisionClient ? { decisionClient } : {}), ...(humanAuthorityAdmission ? { humanAuthorityAdmission } : {}) }, payload)
  }
  const observe = async (label: string, runId: string, recipient: Recipient, occurrence: string,
    requestedArm: 'allow' | 'deny') => {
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
    const effective = payload.actorContext.actionContext.effectiveUserId ?? payload.actorContext.actor.actorId
    assert.equal(effective, recipient.principalUserId ?? userId)
    assert.equal(await runTriggerContributorsAreCurrent(prisma, runId), true)
    const deps = { prisma, humanAuthorityAdmission: s.admission }
    const authorize = async () => {
      await assertHumanRunScope(prisma, runId, payload.actorContext)
      return createNestedRunAuthority(deps, payload.actorContext, runId)()
    }
    const proof = await prisma.$queryRaw<{ verified: boolean; deliveryIds: string[] }[]>`
      SELECT verified, trigger_delivery_ids AS "deliveryIds" FROM independent_run_admission_receipts
      WHERE run_id = ${runId}::uuid`
    assert.equal(proof[0]?.verified, true)
    const channel = row.thread.channel
    const owningTeamId = await resolveChannelOwningTeamId(prisma, { organizationId, channelId: channel.id })
    const context = { actorContext: payload.actorContext, consumedSources: createConsumedSourceSink(),
      agentId: row.agentId, agentKind: row.agent.agentKind, prisma, channel: { ...channel, owningTeamId },
      run: { id: runId, threadId: row.threadId, messageId: payload.messageId, interactive: payload.interactive },
      realtimeTransport: { publishDocumentEphemeral: async () => {} } } as unknown as BuiltinToolRuntimeContext
    for (const [index, page] of pages.entries()) {
      const arm = plan.rows.find(row => row.label === label && row.target === page.id && row.arm === requestedArm)
      if (!arm) continue
      const grants = await prisma.knowledgeSpaceMember.findMany({ where: { spaceId: page.spaceId },
        orderBy: { userId: 'asc' }, select: { userId: true } })
      assert.equal(JSON.stringify([page.spaceId, grants.map(grant => grant.userId)]), arm.grantRevision)
      assert.equal(arm.recipient, row.agentId)
      plan.save(arm.attempts.worker + '-admission', { arm, runId, occurrence, verifiedReceipt: proof,
        actor: payload.actorContext.actor, tenant: payload.actorContext.tenant,
        effectiveUserId: payload.actorContext.actionContext.effectiveUserId ?? payload.actorContext.actor.actorId,
        deliveries: receipts.map(d => ({ id: d.id, triggerId: d.triggerId, source: d.source, payload: d.payload })) })
      const sender = await senderApi.observeRead(page.id)
      assert.equal(sender.status, index === 0 && (!exact || requestedArm === 'allow') ? 200 : 403, sender.body)
      const api = effective === presence.id ? await presenceApi.observeRead(page.id) : sender
      plan.save(arm.attempts.api + '-decision', { arm, requestId: api.requestId, status: api.status,
        senderRequestId: sender.requestId, senderStatus: sender.status, principal: api.principal, team: api.team })
      plan.save(arm.attempts.api + '-effect', { arm, requestId: api.requestId,
        body: api.body, senderBody: sender.body })
      assert.equal(api.status, arm.arm === 'allow' ? 200 : 403, api.body)
      assert.equal(api.body.includes(page.marker), arm.arm === 'allow')
      if (exact && api.status === 200) assert.equal(JSON.parse(api.body).data.latestVersion.id, page.versionId)
      if (effective !== userId) {
        await assert.rejects(authorize(), (error: unknown) =>
          error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'denied')
        const execution = await prisma.run.findUniqueOrThrow({ where: { id: runId },
          select: { status: true, startedAt: true, _count: { select: { toolCalls: true } } } })
        assert.equal(execution.startedAt, null)
        assert.equal(execution._count.toolCalls, 0)
        plan.save(arm.attempts.worker + '-start', { arm, runId, occurrence, execution })
        plan.save(arm.attempts.worker + '-decision', { arm, runId, stage: 'admission', authority: 'denied' })
        plan.save(arm.attempts.worker + '-effect', { arm, runId, requests: [], effects: [], execution })
        return false
      }
      await authorize()
      const claim = await claimRunForExecution(prisma, runId, { steeringRequesterUserId: userId })
      assert.equal(claim.claimed, label !== 'steer', 'a steer continues the claimed run')
      if (claim.claimed) t.after(() => releaseExecutorFence(runId))
      plan.save(arm.attempts.worker + '-start', { arm, runId, occurrence, claimed: claim.claimed,
        jobRequestId: payload.actorContext.actionContext.requestId, worker: 'claimRunForExecution' })
      const gate = await openReadablePage(context, page.id)
      plan.save(arm.attempts.worker + '-decision', { arm, runId, occurrence,
        grantDecision: 'refused' in gate ? gate.refused : 'allow',
        triggerIds: receipts.map(d => ({ id: d.id, triggerId: d.triggerId, payload: d.payload })) })
      const sink = await scriptedPageRead(context, page.id, arm.attempts.worker, exact ? page.versionId : undefined)
      plan.save(arm.attempts.worker + '-effect', { arm, runId, occurrence, ...sink })
      const [output] = sink.effects
      assert.ok(output)
      assert.equal('refused' in gate, arm.arm === 'deny')
      if (api.status === 200) {
        assert.ok(output.includes(page.marker), `${label}: ${output}`)
        if (exact) assert.ok(output.includes(`versionId=${page.versionId}`))
      }
      else { assert.equal(output, ACCESS_DENIED_MESSAGE); assert.ok(!output.includes(page.marker)) }
      t.diagnostic(JSON.stringify({ label, runId, occurrence, agentId: row.agentId, issuer: userId,
        principal: row.principalUserId, pageId: page.id, sender: sender.status, effective: api.status,
        tool: output.includes(page.marker) ? 'read' : 'denied' }))
    }
    return true
  }
  const findRun = (messageId: string, agentId = scope.agentId) => prisma.run.findFirstOrThrow({
    where: { triggerMessageId: messageId, agentId } })
  const finish = (id: string) => prisma.run.update({ where: { id }, data: { status: 'completed' } })
  const revokePageGrant = async () => {
    const { count } = await prisma.knowledgeSpaceMember.deleteMany({
      where: { spaceId: pages[0].spaceId, userId },
    })
    assert.equal(count, 1)
    plan.save('revoked-page-grant', { pageId: pages[0].id, versionId: pages[0].versionId,
      spaceId: pages[0].spaceId, userId, deletedGrants: count })
  }
  const claimForSteer = async (runId: string) => {
    const claim = await claimRunForExecution(prisma, runId, { steeringRequesterUserId: userId })
    if (claim.claimed) t.after(() => releaseExecutorFence(runId))
    return claim
  }
  return { ...s, exact, revokePageGrant, claimForSteer, post, send, mcpSend, dispatch, ordinary, personal, ownPersonal, observe, findRun, finish }
}
