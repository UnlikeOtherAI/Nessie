import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { ensurePersonalAssistantHome, createLivePersonDisplayResolver } from '@nessie/team-admin'
import type { DecisionModelClient } from '@nessie/runtime'
import { OrchestrateDecideJobPayloadSchema } from '@nessie/schemas'
import { triggerResourceApi } from '../../api/test/fixtures/trigger-resource-api.js'
import { registerAgentConversationRoutes } from '../../api/src/routes/agent-conversations.js'
import { registerMcpEndpointRoutes } from '../../api/src/routes/mcp-endpoint.js'
import { registerRunRoutes } from '../../api/src/routes/runs.js'
import { registerApprovalRoutes } from '../../api/src/routes/approvals.js'
import { registerGoalRoutes } from '../../api/src/routes/goals.js'
import { createUoaIdentityDirectory } from '../../api/src/services/uoa-identity-directory.js'
import { ensurePersonalAssistantAgent } from '../../api/src/services/personal-assistant.js'
import { mintAgentAccessCredential } from '../../api/src/services/mcp-agent/agent-credential.js'
import { executeOrchestrateDecideJob, type OrchestrateDecideDeps } from '../src/run/orchestrate.js'
import type { setupTriggerResources } from '../test/db/trigger-resource-fixture.js'
import type { RouteDeps } from '../../api/src/routes/types.js'

type Fixture = Awaited<ReturnType<typeof setupTriggerResources>>
type Options = NonNullable<Parameters<typeof triggerResourceApi>[3]> & {
  messageContent?: string
  negotiatePaired?: boolean
}

export async function createSignedChatBulkEntry(t: TestContext, fixture: Fixture, options: Options,
  realtime: OrchestrateDecideDeps['realtimeTransport']) {
  const content = options.messageContent ?? 'Podívej se prosím na podklady v zadání.'
  const { prisma, scope } = fixture
  const { organizationId, teamId, projectId, userId } = scope
  const api = await triggerResourceApi(t, scope, fixture.authorId, {
    ...options, ordinaryThreadHistory: true, ticketSteer: false,
    register(app, base) {
      const deps = { ...base, sharedModelClient: null, messageMemoryCaptureConfig: null,
        personDisplays: createLivePersonDisplayResolver(), uoaIdentityDirectory: createUoaIdentityDirectory(),
        realtimeHub: realtime as unknown as RouteDeps['realtimeHub'] }
      registerAgentConversationRoutes(app, deps)
      registerMcpEndpointRoutes(app, deps)
      registerRunRoutes(app, deps)
      registerApprovalRoutes(app, deps)
      registerGoalRoutes(app, deps)
      options.register?.(app, deps)
    },
  })
  await api.prepareEvidenceActors([userId, fixture.authorId])
  const post = async (url: string, body: Record<string, unknown>, expected: readonly number[] = [201]) => {
    const signed = await api.observeSignedResource('POST', url, body)
    assert.ok(expected.includes(signed.status), signed.body)
    assert.equal(signed.principal, userId)
    assert.equal(signed.team, teamId)
    return { signed, data: JSON.parse(signed.body).data }
  }
  const conversation = (channelId: string, message?: string, openerId?: string) =>
    post('/api/v1/agents/' + scope.agentId + '/conversations', {
      channelId, ...(message ? { message, clientMessageId: openerId ?? randomUUID() } : {}),
    }, [200, 201])
  const direct = async () => {
    const agentId = await ensurePersonalAssistantAgent(prisma, organizationId)
    const home = await ensurePersonalAssistantHome(prisma, { organizationId, userId, teamId, agentId })
    const main = await prisma.thread.findUniqueOrThrow({ where: { id: home.threadId } })
    const thread = await prisma.thread.create({ data: { channelId: main.channelId, agentId, startedByUserId: userId } })
    return { threadId: thread.id, channelId: thread.channelId, agentId }
  }
  const bound = async () => {
    const channel = await prisma.channel.create({ data: {
      organizationId, projectId, teamId, label: 'Bound synthetic conversation', slug: 'chat-bulk-' + randomUUID(),
      members: { create: { userId, role: 'member' } },
    } })
    await prisma.agentBinding.create({ data: { agentId: scope.agentId, channelId: channel.id } })
    const opened = await conversation(channel.id)
    return { threadId: opened.data.conversation.id as string, channelId: channel.id, agentId: scope.agentId,
      openerId: randomUUID() }
  }
  const prepareThread = async (entry: string) => {
    if (entry === '01.03') return direct()
    if (entry === '01.04') return bound()
    const thread = await prisma.thread.create({ data: { channelId: scope.channelId } })
    return { threadId: thread.id, channelId: thread.channelId, agentId: scope.agentId }
  }
  const pairedTokens = new Map<string, string>()
  const prepare = async (entry: string, transport?: string) => {
    const thread = await prepareThread(entry)
    if (transport !== 'mcp') return { ...thread, paired: null }
    const { token, credential } = await mintAgentAccessCredential(prisma, {
      organizationId, projectId, teamId, userId, label: 'Synthetic signed chat batch', scopes: ['channels_write'],
    })
    pairedTokens.set(credential.id, token)
    assert.deepEqual(credential.scopes, ['channels_write'])
    const initializeAttempt = options.negotiatePaired ? randomUUID() : undefined
    const negotiation = initializeAttempt
      ? await api.withEvidenceAttempt(initializeAttempt, () => api.initializePairedChat(token)) : undefined
    return { ...thread, paired: { initializeAttempt, ...negotiation, credentialId: credential.id, organizationId: credential.organizationId,
      projectId: credential.projectId, teamId: credential.teamId, userId: credential.userId,
      scopes: credential.scopes, ingressAttempt: randomUUID() } }
  }
  const postMessage = async (threadId: string, agentId?: string, rootMessageId?: string) => {
    const result = await post('/api/v1/messaging/threads/' + threadId + '/messages', { content,
      ...(agentId ? { agentMentions: [{ type: 'agent', agentId }] } : {}),
      ...(rootMessageId ? { rootMessageId } : {}),
    })
    return { messageId: result.data.message.id as string, ingress: result.signed }
  }
  const sendPaired = async (target: Awaited<ReturnType<typeof prepare>>) => {
    const { paired, threadId } = target
    assert.ok(paired)
    const token = pairedTokens.get(paired.credentialId)
    assert.ok(token)
    const result = await api.withEvidenceAttempt(paired.ingressAttempt, () =>
      api.callTool(token, 'nessie_channels_message_send', { threadId, content }, paired.protocolVersion))
    assert.ok(typeof result.messageId === 'string')
    return { messageId: result.messageId, ingress: { tool: 'nessie_channels_message_send',
      ...paired, messageId: result.messageId } }
  }
  const dispatch = async (messageId: string, agentId: string, deps: OrchestrateDecideDeps) => {
    const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: 'orchestrate:' + messageId } })
    const payload = OrchestrateDecideJobPayloadSchema.parse(job.payload)
    assert.equal(payload.actorContext.actor.actorType, 'user')
    assert.equal(payload.actorContext.actor.actorId, userId)
    assert.equal(payload.actorContext.tenant.teamId, teamId)
    assert.ok(payload.channelAgents.some(agent => agent.id === agentId))
    const decisionClient: DecisionModelClient = { async evaluate() {
      return { engagement: { type: 'choice', choice: 'reply', probabilities: { reply: 1 } },
        agent: { type: 'choice', choice: agentId, probabilities: { [agentId]: 1 } } }
    } }
    await executeOrchestrateDecideJob({ ...deps, decisionClient }, payload)
    return { jobId: job.id, payload }
  }
  const start = async (entry: string, transport: string, target: Awaited<ReturnType<typeof prepare>>,
    deps: OrchestrateDecideDeps) => {
    const { agentId, channelId } = target
    let { threadId } = target
    let message
    if (entry === '01.04') {
      const opened = await conversation(channelId, content, 'openerId' in target ? target.openerId : undefined)
      threadId = opened.data.conversation.id as string
      const created = await prisma.thread.findUniqueOrThrow({ where: { id: threadId } })
      assert.equal(created.channelId, channelId)
      assert.equal(created.startedByUserId, userId)
      assert.equal(created.agentId, agentId)
      message = { messageId: opened.data.message.id as string, ingress: opened.signed }
    } else if (transport === 'mcp') message = await sendPaired(target)
    else {
      const root = entry === '01.02' ? await postMessage(threadId) : undefined
      message = await postMessage(threadId, entry === '01.07' || entry === '01.03' ? undefined : agentId,
        root?.messageId)
      if (root) assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: message.messageId } }))
        .rootMessageId, root.messageId)
    }
    const orchestra = await dispatch(message.messageId, agentId, deps)
    const run = await prisma.run.findFirstOrThrow({ where: { triggerMessageId: message.messageId, agentId, threadId } })
    return { run, evidence: { ...message, orchestra } }
  }
  return { api, prepare, start, postMessage, sendPaired, dispatch }
}
