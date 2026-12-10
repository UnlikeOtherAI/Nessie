import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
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
import { loadOrchestrationContext } from '../../worker/src/run/orchestrate-context.js'
import { ensureChannelPolicyKickoff } from '../../worker/src/run/orchestrate-kickoff.js'
import { evaluateChannelPolicy } from '../../worker/src/run/orchestrate-policy.js'
import { listThreadMessages } from '../src/services/message-read-model.js'
import { seed } from './disclosure-read-fixtures.js'

const databaseName = 'nessie_channel_policy_permissions_test'
const runFixture = process.env.NESSIE_CHANNEL_POLICY_PERMISSION_FIXTURE === '1' ? test : test.skip

runFixture('channel policy receives only room-wide context and rechecks a queued authorizer', async (t) => {
  const url = process.env.DATABASE_URL
  assert.ok(url, 'DATABASE_URL must point to the disposable fixture database')
  assert.equal(new URL(url).pathname, `/${databaseName}`)
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { name: `disclosure-org-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })
  const room = await seed(prisma, suffix)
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
  const reply = await decide('reply', 'skip')
  assert.deepEqual(reply.decisions.map(x => x.action), ['reply'])
  assert.deepEqual((await decide('leave_to_human', 'skip')).decisions, [])
  assert.deepEqual((await decide('no_action', 'skip')).decisions, [])
  const selected = await decide('acknowledge', 'file')
  assert.deepEqual(selected.decisions.map(x => x.action), ['acknowledge', 'reply'])
  const followUp = selected.decisions.find(x => x.action === 'reply' && x.policyWork)
  assert.ok(followUp?.action === 'reply')
  // The source's current restriction is recorded after classification and
  // enters the kickoff through the same transition as a delayed dispatch.
  await prisma.messageBasisScope.create({ data: {
    messageId: selected.payload.messageId, organizationId: room.organizationId,
    scopeId: source.id, scopeType: 'channel',
  } })
  const kickoffId = await prisma.$transaction(tx => ensureChannelPolicyKickoff(tx, selected.payload, followUp))
  const kickoff = await prisma.message.findUniqueOrThrow({
    where: { id: kickoffId },
    include: { basisScopes: true, disclosureSources: true, thread: { include: { channel: true } } },
  })
  assert.equal(kickoff.role, 'system')
  const queued = RunExecuteJobPayloadSchema.parse({
    actorContext: selected.authorizer, agentId: room.agentId, interactive: false,
    messageId: kickoffId, runId: randomUUID(), taskId: randomUUID(),
    threadId: room.threadId, promptOverride: followUp.promptOverride,
  })
  const consumedSources = createConsumedSourceSink()
  await admitTriggerMessageLineage(prisma, consumedSources, kickoff)
  assert.deepEqual(consumedSources.list(), [{ scopeType: 'channel', scopeId: source.id }])
  const runContext = {
    channel: { ...saved, owningTeamId: room.teamId, teamId: room.teamId, systemChannelType: null },
    consumedSources,
  }
  const refreshed = await revalidateChannelPolicyRun(prisma, queued, runContext)
  assert.equal(refreshed.actorContext.actionContext.effectiveUserId, room.insiderId)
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
})
