import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyInstance } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { drainPendingThreadMessages } from '@nessie/db'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'

import { revalidateUnattendedTriggerRunAdmission } from '../../../worker/src/run/execute/scheduled-trigger-admission.js'
import { runKbPageReadTool } from '../../../worker/src/run/pa-tools/knowledge.js'
import { ACCESS_DENIED_MESSAGE } from '../../../worker/src/run/pa-tools/knowledge-page-gate.js'
import type { BuiltinToolRuntimeContext } from '../../../worker/src/run/tool-types.js'
import { createLocalHumanAuthorityFixture } from './local-human-authority.js'
import { admitManualTriggerChild } from './nested-manual-trigger.js'
import { createKnowledgeAccess, type KnowledgeRouteDeps } from '../../src/routes/knowledge-base-access.js'
import { registerKnowledgeSpaceRoutes } from '../../src/routes/knowledge-spaces.js'

export const verifyManualTeamTrigger = async (prisma: PrismaClient, app: FastifyInstance, scope: {
  agentId: string; channelId: string; threadId: string; triggerId: string; organizationId: string
  projectId: string; teamId: string; payer: string; invoker: string
}) => {
  const { agentId, triggerId, threadId, organizationId, projectId, teamId, payer, invoker } = scope
  const fire = (dedupeKey: string) => app.inject({ method: 'POST', url: `/api/triggers/${triggerId}/fire`,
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
  const replay = await fire('permitted')
  assert.equal(replay.statusCode, 202, replay.body)
  assert.equal(first.json().data.delivery.id, replay.json().data.delivery.id)
  assert.equal(replay.json().data.existing, true)
  assert.equal(await count(), 1)
  const receipt = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: first.json().data.delivery.id } })
  const tenant = { organizationId, projectId, teamId }
  assert.deepEqual(receipt.manualAuthority, {
    agentId, configuredByUserId: payer, invokerOrigin: { ...tenant, userId: invoker }, authorizerOrigin: { ...tenant, userId: payer },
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
  const run = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
  const admission = createLocalHumanAuthorityFixture(prisma).humanAuthority
  const recheck = () => revalidateUnattendedTriggerRunAdmission(prisma, { agent: { id: agentId }, channel, run },
    actorContext, admission)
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
    resourceType: 'knowledge_space', action: 'view', effect: 'allow', createdBy: payer,
    bindings: { create: { actorType: 'agent', actorId: agentId } } } })
  for (const [index, space] of [shared, ...privateSpaces].entries()) {
    const page = await provider.createPage({ ...tenant, spaceId: space.id, createdBy: space.createdBy ?? payer,
      authorId: space.createdBy ?? payer, authorType: 'user', title: space.name, body: '<p>Fixture contents</p>' })
    const result = await runKbPageReadTool(tool, { pageId: page.id }, {})
    if (index === 0) assert.match(result.outputPreview, /Fixture contents/)
    else assert.equal(result.outputPreview, ACCESS_DENIED_MESSAGE)
  }
  const comparator = AuthorizedActionContextSchema.parse({ actor: { actorId: agentId, actorType: 'agent' },
    tenant, actionContext: { requestId: randomUUID() } })
  const api = Fastify({ logger: false })
  let reader = comparator
  const deps = { prisma, knowledgeProvider: provider, requireActorContext: () => reader } as unknown as KnowledgeRouteDeps
  registerKnowledgeSpaceRoutes(api, deps, createKnowledgeAccess(deps))
  try {
    for (reader of [comparator, actorContext]) {
      const read = (id: string) => api.inject({ method: 'GET', url: `/api/knowledge-base/spaces/${id}` })
      const allowed = await read(shared.id)
      assert.equal(allowed.statusCode, 200, allowed.body)
      assert.equal(allowed.json().data.id, shared.id)
      for (const space of privateSpaces) {
        const denied = await read(space.id)
        assert.equal(denied.statusCode, 403, denied.body)
      }
    }
    const revoked = await prisma.policyRule.create({ data: { organizationId, scope: 'organization',
      scopeId: organizationId, resourceType: 'agent', action: 'invoke', effect: 'deny', createdBy: payer,
      bindings: { create: { actorType: 'user', actorId: invoker } } } })
    assert.equal(await recheck(), 'cancelled')
    await checkChildDenied()
    await prisma.policyRule.delete({ where: { id: revoked.id } })
  } finally {
    await api.close()
  }
}
