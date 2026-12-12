import assert from 'node:assert/strict'
import type { startRoomHarness } from '../../../worker/test/db/room-run-harness.js'
import Fastify, { type FastifyInstance } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { drainPendingThreadMessages } from '@nessie/db'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { buildAgentActorContext } from '@nessie/team-admin/agent-run-start'

import { revalidateUnattendedTriggerRunAdmission } from '../../../worker/src/run/execute/scheduled-trigger-admission.js'
import { loadRunContext } from '../../../worker/src/run/execute/run-context.js'
import { runKbPageReadTool } from '../../../worker/src/run/pa-tools/knowledge.js'
import { ACCESS_DENIED_MESSAGE } from '../../../worker/src/run/pa-tools/knowledge-page-gate.js'
import type { BuiltinToolRuntimeContext } from '../../../worker/src/run/tool-types.js'
import { createLocalHumanAuthorityFixture } from './local-human-authority.js'
import { admitManualTriggerChild } from './nested-manual-trigger.js'
import { createKnowledgeAccess, type KnowledgeRouteDeps } from '../../src/routes/knowledge-base-access.js'
import { registerKnowledgePageReadRoutes } from '../../src/routes/knowledge-page-reads.js'

export const verifyManualTeamTrigger = async (prisma: PrismaClient, app: FastifyInstance, scope: {
  agentId: string; channelId: string; threadId: string; triggerId: string; organizationId: string
  projectId: string; teamId: string; payer: string; invoker: string
}, worker?: Pick<Awaited<ReturnType<typeof startRoomHarness>>, 'dispatch' | 'execute'>) => {
  const { agentId, triggerId, threadId, organizationId, projectId, teamId, payer, invoker } = scope
  const fire = (dedupeKey: string) => app.inject({ method: 'POST', url: `/api/v1/workflows/triggers/${triggerId}/fire`,
    payload: { dedupeKey, payload: { manualAuthority: { userId: payer } } } })
  const deny = await prisma.policyRule.create({ data: { organizationId, scope: 'organization',
    scopeId: organizationId, resourceType: 'agent', action: 'invoke', effect: 'deny', createdBy: payer,
    bindings: { create: { actorType: 'user', actorId: invoker } } } })
  const count = () => prisma.agentTriggerDelivery.count({ where: { triggerId, source: 'manual' } })
  const queuedStarts = () => prisma.queueJob.count({ where: { topic: 'run.execute',
    payload: { path: ['threadId'], equals: threadId } } })
  const startsBeforeDenial = await queuedStarts()
  const runsBeforeDenial = await prisma.run.count({ where: { agentId, threadId } })
  assert.equal((await fire('denied')).statusCode, 403)
  assert.equal(await queuedStarts(), startsBeforeDenial)
  assert.equal(await prisma.run.count({ where: { agentId, threadId } }), runsBeforeDenial)
  assert.equal(await count(), 0)
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { threadId } }), 0)
  await prisma.policyRule.delete({ where: { id: deny.id } })

  const first = await fire('permitted')
  assert.equal(first.statusCode, 202, first.body)
  assert.equal(first.json().data.delivery.dedupeKey, 'permitted')
  const replay = await fire(first.json().data.delivery.dedupeKey)
  assert.equal(replay.statusCode, 202, replay.body)
  assert.equal(first.json().data.delivery.id, replay.json().data.delivery.id)
  assert.equal(replay.json().data.existing, true)
  assert.equal(await count(), 1)
  const receipt = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: first.json().data.delivery.id } })
  const tenant = { organizationId, projectId, teamId }
  assert.deepEqual(receipt.manualAuthority, {
    agentId, configuredByUserId: payer, invokerOrigin: { ...tenant, userId: invoker },
    authorizerOrigin: { ...tenant, userId: payer },
  })
  const pending = await prisma.runThreadPendingMessage.findFirstOrThrow({ where: { triggerDeliveryId: receipt.id } })
  assert.equal(AuthorizedActionContextSchema.parse(pending.actorContext).actor.actorId, agentId)
  await prisma.run.updateMany({ where: { agentId, threadId }, data: { status: 'completed' } })
  const runId = await drainPendingThreadMessages(prisma, { agentId, threadId })
  assert.ok(runId)
  const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
    payload: { path: ['runId'], equals: runId } } })
  const queued = RunExecuteJobPayloadSchema.parse(job.payload)
  const { actorContext } = queued
  assert.equal(actorContext.actor.actorType, 'agent')
  assert.equal(actorContext.actor.actorId, agentId)
  assert.equal(actorContext.actionContext.effectiveUserId, undefined)
  assert.equal(actorContext.actionContext.uoaIdentity, undefined)
  assert.deepEqual(actorContext.actionContext.authorizerOrigin, { ...tenant, userId: payer })
  assert.equal((await fire('permitted')).json().data.runId, runId)
  assert.equal(await prisma.run.count({ where: { triggerDeliveryId: receipt.id } }), 1)

  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: scope.channelId } })
  const admission = createLocalHumanAuthorityFixture(prisma).humanAuthority
  const loaded = await loadRunContext(prisma, queued)
  assert.ok(loaded?.originalHumanActor)
  assert.equal(loaded.originalHumanActor.actor.actorId, agentId)
  assert.equal(loaded.originalHumanActor.tenant.projectId, undefined)
  const recheck = () => revalidateUnattendedTriggerRunAdmission(prisma, loaded, actorContext, admission)
  assert.equal(await recheck(), 'admitted')
  const sibling = await prisma.project.create({ data: { organizationId, teamId, name: 'Another team project' } })
  await prisma.agent.update({ where: { id: agentId }, data: { projectId: sibling.id } })
  assert.equal(await recheck(), 'admitted', 'the bound room and the agent can occupy different projects in one team')
  const unowned = await prisma.project.create({ data: { organizationId, name: 'Outside the selected team' } })
  await prisma.agent.update({ where: { id: agentId }, data: { projectId: unowned.id } })
  assert.equal(await recheck(), 'cancelled')
  await prisma.agent.update({ where: { id: agentId }, data: { projectId } })
  const binding = await prisma.agentBinding.findFirstOrThrow({ where: { agentId, channelId: channel.id } })
  await prisma.agentBinding.delete({ where: { id: binding.id } })
  assert.equal(await recheck(), 'cancelled')
  await prisma.agentBinding.create({ data: binding })
  assert.equal(await recheck(), 'admitted')
  const checkChildDenied = await admitManualTriggerChild(prisma, runId, scope, admission)
  const tool = { actorContext, prisma, agentId, agentKind: 'shared', channel: { ...channel, owningTeamId: teamId },
    run: { id: runId, messageId: queued.messageId, threadId }, toolCallId: null,
    realtimeTransport: { publishDocumentEphemeral: async () => undefined },
  } as unknown as BuiltinToolRuntimeContext
  const provider = createNativeKnowledgeProvider(prisma)
  const shared = await provider.createSpace({ ...tenant, createdBy: payer, visibility: 'project', name: 'Team work' })
  const privateSpaces = await Promise.all([payer, invoker].map(createdBy =>
    provider.createSpace({ ...tenant, createdBy, visibility: 'private', name: 'Personal notes' })))
  await prisma.policyRule.create({ data: { organizationId, scope: 'organization', scopeId: organizationId,
    resourceType: 'knowledge_page', action: 'read', effect: 'allow', createdBy: payer,
    bindings: { create: { actorType: 'agent', actorId: agentId } } } })
  const pageIds: string[] = []
  for (const [index, space] of [shared, ...privateSpaces].entries()) {
    const page = await provider.createPage({ ...tenant, spaceId: space.id, createdBy: space.createdBy ?? payer,
      authorId: space.createdBy ?? payer, authorType: 'user', title: space.name, body: '<p>Fixture contents</p>' })
    pageIds.push(page.id)
    const result = await runKbPageReadTool(tool, { pageId: page.id }, {})
    if (index === 0) assert.match(result.outputPreview, /Fixture contents/)
    else assert.equal(result.outputPreview, ACCESS_DENIED_MESSAGE)
  }
  // Ordinary REST session tokens represent people. Exercise the actual resource handler at its
  // admitted-actor boundary without assigning a human credential to the fixture agent.
  const independentAgent = buildAgentActorContext({ ...tenant, agentId, channelId: scope.channelId, threadId, source: 'manual' })
  const api = Fastify({ logger: false })
  let reader = independentAgent
  const deps = {
    prisma, knowledgeProvider: provider, requireActorContext: () => reader,
  } as unknown as KnowledgeRouteDeps
  registerKnowledgePageReadRoutes(api, deps, createKnowledgeAccess(deps))
  try {
    for (reader of [independentAgent, actorContext]) {
      const read = (id: string) => api.inject({ method: 'GET', url: `/api/v1/knowledge/pages/${id}` })
      const allowed = await read(pageIds[0]!)
      assert.equal(allowed.statusCode, 200, allowed.body)
      assert.equal(allowed.json().data.id, pageIds[0])
      assert.match(allowed.body, /Fixture contents/)
      for (const id of pageIds.slice(1)) {
        const denied = await read(id)
        assert.equal(denied.statusCode, 403, denied.body)
      }
    }
    const revoked = await prisma.policyRule.create({ data: { organizationId, scope: 'organization',
      scopeId: organizationId, resourceType: 'agent', action: 'invoke', effect: 'deny', createdBy: payer,
      bindings: { create: { actorType: 'user', actorId: invoker } } } })
    assert.equal(await recheck(), 'cancelled')
    await checkChildDenied()
    await prisma.policyRule.delete({ where: { id: revoked.id } })
    await prisma.run.update({ where: { id: runId }, data: { status: 'completed' } })
    const nextClick = await fire('next-click')
    assert.equal(nextClick.statusCode, 202, nextClick.body)
    const immediateRunId = nextClick.json().data.runId
    assert.ok(immediateRunId)
    assert.notEqual(immediateRunId, runId)
    const immediateJob = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
      payload: { path: ['runId'], equals: immediateRunId } } })
    const immediate = RunExecuteJobPayloadSchema.parse(immediateJob.payload).actorContext
    assert.deepEqual(immediate.actor, actorContext.actor)
    assert.deepEqual(immediate.tenant, actorContext.tenant)
    assert.deepEqual(immediate.actionContext.authorizerOrigin, actorContext.actionContext.authorizerOrigin)
    assert.equal(immediate.actionContext.effectiveUserId, undefined)
    if (worker) {
      const { resolveUtilityModel } = await import('../../../worker/src/run/execute/utility-model.js')
      const utility = await resolveUtilityModel(prisma, { organizationId, teamId }, 'medium')
      assert.equal(utility?.provider, 'openai')
      assert.equal(utility?.model, 'gpt-5-mini')
      // Serve a fixed loopback reply. The ordinary queue handler must write it as this agent.
      const text = 'The team trigger completed its fixture run.'
      const result = await worker.execute(immediateRunId, text)
      assert.equal(result.posted.agentId, agentId)
      assert.equal(result.posted.threadId, threadId)
      const calls = result.requests.map(body => JSON.parse(body) as { model: string; tools?: unknown[] })
      assert.ok(calls.some(call => call.tools?.length), 'the loopback sink received the executor turn')
      assert.ok(calls.every(call => call.model === 'gpt-5-mini'), 'every observed stage used the fixture model')

      const withdrawn = await fire('withdrawn-click')
      assert.equal(withdrawn.statusCode, 202, withdrawn.body)
      const { runId: withdrawnId, delivery } = withdrawn.json().data
      assert.ok(withdrawnId && withdrawnId !== immediateRunId)
      const target = { agentId, threadId, triggerId, triggerDeliveryId: delivery.id }
      const admitted = await prisma.run.findUniqueOrThrow({ where: { id: withdrawnId },
        select: { agentId: true, threadId: true, triggerId: true, triggerDeliveryId: true, status: true } })
      assert.deepEqual(admitted, { ...target, status: 'pending' })
      const replyCount = () => prisma.message.count({ where: { role: 'assistant', threadId } })
      const before = await replyCount()
      await prisma.agentBinding.delete({ where: { id: binding.id } })
      try {
        const { run, sinkCalls } = await worker.dispatch(withdrawnId)
        assert.equal(run.status, 'cancelled')
        assert.equal(run.startedAt, null)
        assert.equal(sinkCalls, 0)
        assert.equal(await replyCount(), before)
      } finally {
        await prisma.agentBinding.create({ data: binding })
      }
    }
  } finally {
    await api.close()
  }
}
