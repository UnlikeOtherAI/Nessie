import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { enqueueOrchestrateDecide, runTriggerContributorsAreCurrent } from '@nessie/db'
import { PrismaClient } from '@prisma/client'
import type { DecisionModelClient } from '@nessie/runtime'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import {
  AuthorizedActionContextSchema, DEFAULT_CHANNEL_DECISION_POLICY,
  OrchestrateDecideJobPayloadSchema, RunExecuteJobPayloadSchema, type ChannelDecisionPolicy,
} from '@nessie/schemas'
import { createLivePersonDisplayResolver, updateChannel } from '@nessie/team-admin'
import { revalidateChannelPolicyRun } from '../../worker/src/run/execute/channel-policy-admission.js'
import { admitTriggerMessageLineage } from '../../worker/src/run/execute/private-conversation-lineage.js'
import { executeRunJob } from '../../worker/src/run/execute/run-job.js'
import { admitRunJob } from '../../worker/src/run/execute/run-job-admission.js'
import type { ExecutionDependencies } from '../../worker/src/run/execute/types.js'
import { loadOrchestrationContext } from '../../worker/src/run/orchestrate-context.js'
import { dispatchOrchestratorDecisions } from '../../worker/src/run/orchestrate-dispatch.js'
import { evaluateChannelPolicy } from '../../worker/src/run/orchestrate-policy.js'
import { listThreadMessages } from '../src/services/message-read-model.js'
import { seed } from './disclosure-read-fixtures.js'
import { checkSponsoredChild } from '../../worker/test-harness/nested-sponsored-start.js'

const databaseName = 'nessie_channel_policy_permissions_test'
const runFixture = process.env.NESSIE_CHANNEL_POLICY_PERMISSION_FIXTURE === '1' ? test : test.skip

runFixture('channel policy receives only room-wide context and rechecks a queued authorizer', async (t) => {
  const url = process.env.DATABASE_URL
  assert.ok(url, 'DATABASE_URL must point to the disposable fixture database')
  assert.equal(new URL(url).pathname, `/${databaseName}`)
  const prisma = new PrismaClient({ transactionOptions: { timeout: 30_000 } })
  const suffix = randomUUID()
  let cleanupThreadId: string | undefined
  t.after(async () => {
    if (cleanupThreadId) {
      await prisma.queueJob.deleteMany({ where: { payload: { path: ['threadId'], equals: cleanupThreadId } } })
    }
    await prisma.organization.deleteMany({ where: { name: `disclosure-org-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })
  const room = await seed(prisma, suffix)
  cleanupThreadId = room.threadId
  const source = await prisma.channel.create({ data: {
    organizationId: room.organizationId, teamId: room.teamId, projectId: room.projectId,
    visibility: 'private', label: 'Fixture sources', slug: `source-${suffix.slice(0, 8)}`,
    members: { create: { userId: room.insiderId } },
  } })
  const restrictedAgent = await prisma.agent.create({ data: {
    organizationId: room.organizationId, teamId: room.teamId, name: 'Restricted fixture recorder',
  } })
  await prisma.agentBinding.createMany({ data: [room.agentId, restrictedAgent.id].map(agentId => ({
    channelId: room.channelId, agentId,
  })) })
  const actor = (userId: string) => AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId },
    tenant: { organizationId: room.organizationId, teamId: room.teamId },
    actionContext: { effectiveUserId: userId, requestId: randomUUID() },
  })
  const authorizer = actor(room.insiderId)
  const sender = actor(room.outsiderId)
  const policy: ChannelDecisionPolicy = {
    ...DEFAULT_CHANNEL_DECISION_POLICY, enabled: true, questions: [
      { id: 'record', instructions: 'Se má zapsat dnešní dohoda?', options: [
        { id: 'skip', description: 'Leave the record alone' },
        { id: 'file', description: 'Record the decision', followUp: {
          agentId: room.agentId, instructions: 'Zapiš dohodu.',
        } },
      ] },
    ],
  }
  assert.ok(await updateChannel(prisma, {
    organizationId: room.organizationId, teamId: room.teamId, channelId: room.channelId,
    userId: room.insiderId, actorContext: authorizer, decisionPolicy: policy,
  }, { settings: null, uoaConfigured: false }))
  const saved = await prisma.channel.findUniqueOrThrow({ where: { id: room.channelId } })

  const allowed = 'POLICY_FIXTURE_ROOM_MARKER'
  const withheld = 'POLICY_FIXTURE_PRIVATE_MARKER'
  const roomTurn = await prisma.message.create({ data: {
    threadId: room.threadId, role: 'assistant', agentId: room.agentId, content: allowed,
  } })
  const privateTurn = await prisma.message.create({ data: {
    threadId: room.threadId, role: 'assistant', agentId: restrictedAgent.id, content: withheld,
    basisScopes: { create: { organizationId: room.organizationId, scopeId: source.id, scopeType: 'channel' } },
  } })
  // More restricted messages than fit in the bounded classifier history must
  // leave the permitted context intact.
  for (let i = 0; i < 6; i++) {
    await prisma.message.create({ data: {
      threadId: room.threadId, role: 'assistant', agentId: restrictedAgent.id, content: `${withheld}_${i}`,
      basisScopes: { create: { organizationId: room.organizationId, scopeId: source.id, scopeType: 'channel' } },
    } })
  }
  const personDisplays = createLivePersonDisplayResolver()
  const readHistory = async (viewer: typeof sender) => new Map((await listThreadMessages(prisma, room.threadId, {
    organizationId: room.organizationId, teamId: room.teamId,
    sourceActor: viewer, viewerUserId: viewer.actor.actorId, personDisplays,
  })).data.map(row => [row.id, row]))
  const senderHistory = await readHistory(sender)
  assert.equal(senderHistory.get(roomTurn.id)?.content, allowed)
  assert.equal(senderHistory.get(privateTurn.id)?.restricted, true)
  assert.equal(senderHistory.get(privateTurn.id)?.content, '')
  assert.equal((await readHistory(authorizer)).get(privateTurn.id)?.content, withheld, 'calibrate the withheld twin')

  const decide = async (engagement: string, custom: string) => {
    const message = await prisma.message.create({ data: {
      content: 'jo, dyť sme se dohodly', role: 'user', threadId: room.threadId, userId: room.outsiderId,
    } })
    const payload = OrchestrateDecideJobPayloadSchema.parse({
      actorContext: sender, channelId: room.channelId, threadId: room.threadId,
      content: message.content, messageId: message.id, role: 'user',
      channelAgents: [
        { id: room.agentId, name: 'Recorder', role: 'Record decisions', systemPrompt: null },
        { id: restrictedAgent.id, name: restrictedAgent.name, role: 'Archive decisions', systemPrompt: null },
      ],
    })
    const context = await loadOrchestrationContext({ prisma }, payload, saved, undefined, true, message.createdAt)
    let decisionsRead = 0
    const decisionClient: DecisionModelClient = { evaluate: async ({ state, questions, usage }) => {
      decisionsRead++
      assert.equal(usage.actorId, room.outsiderId)
      assert.deepEqual(state.following_agents, [room.agentId])
      assert.ok(JSON.stringify(state).includes(allowed))
      assert.ok(!JSON.stringify(state).includes(withheld))
      const picks: Record<string, string> = {
        agent: room.agentId, engagement, reaction: 'r0', custom_record: custom,
      }
      return Object.fromEntries(Object.entries(questions).map(([key, question]) => {
        const choice = picks[key] ?? Object.keys(question.criteria)[0]!
        return [key, { type: 'choice', choice, probabilities: Object.fromEntries(
          Object.keys(question.criteria).map(option => [option, Number(option === choice)]),
        ) }]
      }))
    } }
    const result = await evaluateChannelPolicy({ prisma, decisionClient }, {
      payload, policy, authorizer: saved.decisionPolicyAuthorizer, snapshot: null,
      context, structuralDecisions: null, restrictedTrigger: false,
    })
    assert.equal(decisionsRead, 1)
    return { ...result, payload }
  }
  const realtimeTransport = {
    publishSse: async () => undefined, publishWs: async () => undefined,
  } as unknown as ExecutionDependencies['realtimeTransport']
  const dispatch = (decision: Awaited<ReturnType<typeof decide>>) => dispatchOrchestratorDecisions(
    { prisma, realtimeTransport }, decision.payload, saved, decision.decisions, decision.authorizer,
  )
  const reply = await decide('reply', 'skip')
  assert.deepEqual(reply.decisions.map(x => x.action), ['reply'])
  for (const engagement of ['leave_to_human', 'no_action']) {
    const silence = await decide(engagement, 'skip')
    assert.deepEqual(silence.decisions, [])
    await dispatch(silence)
    assert.equal(await prisma.messageReaction.count({ where: { messageId: silence.payload.messageId } }), 0)
  }
  const reaction = await decide('acknowledge', 'skip')
  await dispatch(reaction)
  assert.equal(await prisma.messageReaction.count({
    where: { messageId: reaction.payload.messageId, agentId: room.agentId },
  }), 1)
  assert.equal(await prisma.run.count({ where: { threadId: room.threadId } }), 0)
  assert.equal(await prisma.agentTrigger.count({ where: { agentId: room.agentId } }), 0)
  const selected = await decide('acknowledge', 'file')
  assert.deepEqual(selected.decisions.map(x => x.action), ['acknowledge', 'reply'])
  assert.ok(selected.decisions.some(x => x.action === 'reply' && x.policyWork))
  assert.equal(await enqueueOrchestrateDecide(prisma, selected.payload,
    `orchestrate:${selected.payload.messageId}`), true)
  // The source's current restriction is recorded after classification and
  // enters the kickoff through the same transition as a delayed dispatch.
  await prisma.messageBasisScope.create({ data: {
    messageId: selected.payload.messageId, organizationId: room.organizationId,
    scopeId: source.id, scopeType: 'channel',
  } })
  await dispatch(selected)
  await dispatch(selected)
  const runs = await prisma.run.findMany({
    where: { threadId: room.threadId }, include: { triggerDelivery: { include: { trigger: true } } },
  })
  assert.equal(runs.length, 1)
  const [run] = runs
  assert.ok(run?.triggerDelivery)
  assert.equal(run.triggerDelivery.source, 'channel_policy')
  assert.equal(run.triggerDelivery.trigger.type, 'event')
  assert.equal(run.triggerDelivery.trigger.eventName, 'channel.policy')
  assert.deepEqual(run.triggerDelivery.payload, {
    organizationId: room.organizationId, teamId: room.teamId,
    speakerId: room.outsiderId, speakerSubject: null, ownerId: room.insiderId, ownerSubject: null,
    principalUserId: null, messageId: selected.payload.messageId, kickoffId: run.triggerMessageId,
  })
  assert.equal(await prisma.messageReaction.count({
    where: { messageId: selected.payload.messageId, agentId: room.agentId },
  }), 1)
  const kickoffId = run.triggerMessageId
  assert.ok(kickoffId)
  const kickoff = await prisma.message.findUniqueOrThrow({
    where: { id: kickoffId },
    include: { basisScopes: true, disclosureSources: true, thread: { include: { channel: true } } },
  })
  assert.equal(kickoff.role, 'system')
  const jobs = await prisma.queueJob.findMany({ where: { runId: run.id, topic: 'run.execute' } })
  assert.equal(jobs.length, 1)
  const queued = RunExecuteJobPayloadSchema.parse(jobs[0]?.payload)
  assert.equal(queued.messageId, kickoffId)
  assert.equal(queued.interactive, false)
  assert.equal(queued.actorContext.actor.actorId, room.insiderId)
  const receipt = await prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId: run.id } })
  assert.equal(receipt.verified, true)
  assert.deepEqual(receipt.triggerDeliveryIds, [run.triggerDelivery.id])
  assert.equal(await runTriggerContributorsAreCurrent(prisma, run.id, queued), true)
  assert.equal(await runTriggerContributorsAreCurrent(prisma, run.id, {
    ...queued, actorContext: sender,
  }), false)
  let inferenceAccesses = 0
  const deps = { prisma, realtimeTransport, modelClient: new Proxy({}, { get() {
    inferenceAccesses++
    throw new Error('This fixture never enters inference')
  } }) } as unknown as ExecutionDependencies
  const attempt = { attempt: 1, maxAttempts: 1 }
  assert.ok(await admitRunJob(deps, queued, attempt))
  const consumedSources = createConsumedSourceSink()
  await admitTriggerMessageLineage(prisma, consumedSources, kickoff)
  assert.deepEqual(consumedSources.list(), [{ scopeType: 'channel', scopeId: source.id }])
  const runContext = {
    channel: { ...saved, owningTeamId: room.teamId, teamId: room.teamId, systemChannelType: null },
    consumedSources,
  }
  const refreshed = await revalidateChannelPolicyRun(prisma, queued, runContext)
  assert.equal(refreshed.actorContext.actionContext.effectiveUserId, room.insiderId)
  const denied = await checkSponsoredChild(prisma, run, {
    ...room, root: run.triggerDelivery.id, subject: room.outsiderId,
  })
  await prisma.channelMember.delete({
    where: { channelId_userId: { channelId: source.id, userId: room.insiderId } },
  })
  const revokedHistory = await readHistory(authorizer)
  assert.equal(revokedHistory.get(roomTurn.id)?.content, allowed)
  assert.equal(revokedHistory.get(privateTurn.id)?.restricted, true)
  assert.equal(revokedHistory.get(privateTurn.id)?.content, '')
  await assert.rejects(revalidateChannelPolicyRun(prisma, queued, runContext), {
    name: 'ChannelDecisionPolicyError', message: /can no longer read its saved context/,
  })
  await denied(/can no longer read its saved context/)
  await executeRunJob(deps, queued, attempt)
  assert.equal(inferenceAccesses, 0)
  const stopped = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
  assert.equal(stopped.status, 'cancelled')
  assert.equal(stopped.startedAt, null)
  await prisma.user.update({ where: { id: room.outsiderId }, data: { uoaSub: `rebound-${suffix}` } })
  assert.equal(await runTriggerContributorsAreCurrent(prisma, run.id, queued), false)
  await denied(/authorize it again/)
})
