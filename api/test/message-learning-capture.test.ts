import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { Prisma } from '@prisma/client'
import { Pool } from 'pg'
import { captureUserMessageMemory, rememberMessageRevision } from '@nessie/memory'
import type { ModelClient } from '@nessie/runtime'
import { PERSON_MESSAGE_AUTHORSHIP, type AuthorizedActionContext } from '@nessie/schemas'
import { createThreadMessage } from '../src/services/message-create.js'
import { structuralLearningAgentIds } from '../src/services/message-learning-capture.js'
import { guardLegacyMessageCapture, mayCaptureLegacyMessage } from '../src/services/message-memory-mode.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const seed = async (prisma: PrismaClient) => {
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@capture.test`, displayName: 'Capture fixture' } })
  const org = await prisma.organization.create({ data: { name: 'Capture test' } })
  const project = await prisma.project.create({ data: { name: 'Project', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 'Team', projectId: project.id } })
  const channel = await prisma.channel.create({ data: { label: 'Private', slug: `capture-${randomUUID()}`,
    organizationId: org.id, projectId: project.id, teamId: team.id, visibility: 'private',
    members: { create: { userId: user.id } } } })
  const agent = await prisma.agent.create({ data: { name: 'Assistant', organizationId: org.id } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, agentId: agent.id, title: 'Existing conversation' } })
  const cohort = await prisma.learningCohort.create({ data: { organizationId: org.id, userId: user.id,
    agentId: agent.id, scope: 'personal', mode: 'remember', policyVersion: 'capture-test' } })
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: org.id, projectId: project.id, teamId: team.id },
    actionContext: { requestId: randomUUID(), teamId: team.id,
      uoaIdentity: { subject: 'captured-subject', organizationId: 'external-org', teamId: 'external-team', tokenVersion: 3 } } }
  const scope = { actorContext: actor, agentIds: [agent.id], threadId: thread.id }
  const send = (content: string) => ({ authorship: PERSON_MESSAGE_AUTHORSHIP,
    actorContext: actor, userId: user.id, threadId: thread.id, content })
  return { user, org, team, channel, agent, thread, cohort, actor, scope, send,
    cleanup: async () => {
      const reviews = await prisma.learningReview.findMany({ where: { stream: { organizationId: org.id } }, select: { id: true } })
      await prisma.queueJob.deleteMany({ where: { OR: [
        { payload: { path: ['organizationId'], equals: org.id } },
        ...reviews.map(review => ({ payload: { path: ['reviewId'], equals: review.id } })),
      ] } })
      await prisma.learningCohort.deleteMany({ where: { organizationId: org.id } })
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.user.delete({ where: { id: user.id } })
    } }
}

test('structural agents exclude other people’s PA presences and unrelated room agents in dedicated conversations', () => {
  const agents = [{ id: 'ordinary' }, { id: 'mine', principalUserId: 'me' }, { id: 'theirs', principalUserId: 'other' }]
  assert.deepEqual(structuralLearningAgentIds(null, agents, 'me'), ['ordinary', 'mine'])
  assert.deepEqual(structuralLearningAgentIds('conversation-owner', agents, 'me'), ['conversation-owner'])
})

databaseTest('typed multilingual admissions, replies and replay share the message transaction and exact source hash', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const key = randomUUID()
    const first = await createThreadMessage(prisma, { ...s.send('Hele příště stručně, plz 😅 日本語も。'), clientMessageId: key })
    assert.equal(first.kind, 'created')
    if (first.kind !== 'created') return
    const reply = await createThreadMessage(prisma, { ...s.send('Jo! nikdy neodesílej bez schválení.'),
      rootMessageId: first.message.id, alsoSendToChannel: true })
    assert.equal(reply.kind, 'created')
    const replay = await createThreadMessage(prisma, { ...s.send('changed retry'), clientMessageId: key })
    assert.equal(replay.kind, 'replayed')
    const events = await prisma.learningEvidenceEvent.findMany({ where: { stream: { cohortId: s.cohort.id } }, orderBy: { sequence: 'asc' } })
    assert.equal(events.length, 2, 'broadcast is a copy, not a second human admission')
    assert.equal(events[0]!.sourceRevision, rememberMessageRevision(first.message))
    assert.equal(events[0]!.kind, 'human_admission')
    assert.equal(events[0]!.sourceRootId, first.message.id)
    assert.equal(events[0]!.sourceEpoch, 0)
    assert.equal((events[0]!.actorContext as AuthorizedActionContext).actionContext.uoaIdentity?.subject, 'captured-subject')
    assert.equal(await prisma.learningReview.count({ where: { stream: { cohortId: s.cohort.id } } }), 2)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: { startsWith: `learning-review:${s.cohort.id}:` } } }), 2)
    const synthetic = await createThreadMessage(prisma, { ...s.send('Voice model handoff'), authorship: undefined })
    assert.equal(synthetic.kind, 'created')
    assert.equal(await prisma.learningEvidenceEvent.count({ where: { stream: { cohortId: s.cohort.id } } }), 2)
    await prisma.learningCohort.update({ where: { id: s.cohort.id }, data: { mode: 'disabled' } })
    assert.equal((await createThreadMessage(prisma, s.send('Neukládat, prosím.'))).kind, 'created')
    assert.equal(await prisma.learningEvidenceEvent.count({ where: { stream: { cohortId: s.cohort.id } } }), 2)
    const shared = await prisma.learningCohort.create({ data: { organizationId: s.org.id,
      agentId: s.agent.id, scope: 'shared', teamId: s.team.id, mode: 'remember', policyVersion: 'test' } })
    assert.equal((await createThreadMessage(prisma, s.send('Still private.'))).kind, 'created')
    assert.equal(await prisma.learningEvidenceEvent.count({ where: { stream: { cohortId: shared.id } } }), 0)
    await prisma.channel.update({ where: { id: s.channel.id }, data: { visibility: 'public' } })
    assert.equal((await createThreadMessage(prisma, s.send('Společný postup pro tým.'))).kind, 'created')
    assert.equal(await prisma.learningEvidenceEvent.count({ where: { stream: { cohortId: shared.id } } }), 1)
  } finally { await s.cleanup(); await prisma.$disconnect() }
})

databaseTest('a later transaction failure rolls back message, evidence cursor, review and queue together', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const rollback = new Proxy(prisma, { get(target, property) {
    if (property === '$transaction') return (work: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      prisma.$transaction(async tx => { await work(tx); throw new Error('late source failure') })
    return Reflect.get(target, property, target) as unknown
  } })
  try {
    await assert.rejects(createThreadMessage(rollback, s.send('Je to jen test.')), /late source failure/u)
    assert.equal(await prisma.message.count({ where: { threadId: s.thread.id } }), 0)
    assert.equal(await prisma.learningEvidenceStream.count({ where: { cohortId: s.cohort.id } }), 0)
    assert.equal(await prisma.learningReview.count({ where: { stream: { cohortId: s.cohort.id } } }), 0)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: { startsWith: `learning-review:${s.cohort.id}:` } } }), 0)
    await assert.rejects(createThreadMessage(prisma, { ...s.send('No current user substitution'),
      actorContext: { ...s.actor, actionContext: { requestId: randomUUID() } } }), /captured_uoa_identity_required/u)
    assert.equal(await prisma.message.count({ where: { threadId: s.thread.id } }), 0)
  } finally { await s.cleanup(); await prisma.$disconnect() }
})

databaseTest('Remember and disabled cohorts block Thought writes, including a cutover during legacy inference', { timeout: 30_000 }, async () => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const s = await seed(prisma)
  try {
    for (const mode of ['remember', 'disabled'] as const) {
      await prisma.learningCohort.update({ where: { id: s.cohort.id }, data: { mode } })
      assert.equal(await mayCaptureLegacyMessage(prisma, s.scope), false)
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await assert.rejects(guardLegacyMessageCapture(client, s.scope), /disabled_by_cohort/u)
      } finally { await client.query('ROLLBACK'); client.release() }
    }
    await prisma.learningCohort.update({ where: { id: s.cohort.id }, data: { mode: 'legacy' } })
    assert.equal(await mayCaptureLegacyMessage(prisma, s.scope), true)
    let release!: () => void
    let reached!: () => void
    const paused = new Promise<void>(resolve => { reached = resolve })
    const resume = new Promise<void>(resolve => { release = resolve })
    const model = { embeddingModel: 'test', embed: async () => {
      reached(); await resume; throw new Error('test embedding unavailable')
    }, chatJson: async () => ({}) } as unknown as ModelClient
    const capture = captureUserMessageMemory({ organizationId: s.org.id, userId: s.user.id,
      threadId: s.thread.id, channelId: s.channel.id, messageId: randomUUID(), content: 'příště jinak',
      sourceAudience: 'channel', memoryOrigin: 'user_authored_team_message' }, {
      pool, modelClient: model, beforePersist: client => guardLegacyMessageCapture(client, s.scope),
    })
    const rejected = assert.rejects(capture, /disabled_by_cohort/u)
    await paused
    await prisma.learningCohort.update({ where: { id: s.cohort.id }, data: { mode: 'remember' } })
    release()
    await rejected
    assert.equal(await prisma.thought.count({ where: { organizationId: s.org.id } }), 0)
    // A shared cohort cannot silently widen a private source, and another
    // agent's Remember setting cannot disable this legacy owner's writer.
    await prisma.learningCohort.update({ where: { id: s.cohort.id }, data: { mode: 'legacy' } })
    await prisma.learningCohort.createMany({ data: [
      { organizationId: s.org.id, agentId: s.agent.id, scope: 'shared', teamId: s.team.id, mode: 'remember', policyVersion: 'test' },
      { organizationId: s.org.id, agentId: randomUUID(), scope: 'personal', userId: s.user.id, mode: 'remember', policyVersion: 'test' },
    ] })
    assert.equal(await mayCaptureLegacyMessage(prisma, s.scope), true)
    await prisma.channel.update({ where: { id: s.channel.id }, data: { visibility: 'public' } })
    assert.equal(await mayCaptureLegacyMessage(prisma, s.scope), false)
  } finally { await s.cleanup(); await prisma.$disconnect(); await pool.end() }
})
