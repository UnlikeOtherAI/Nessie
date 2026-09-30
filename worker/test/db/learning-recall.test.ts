import assert from 'node:assert/strict'
import type { LearningInput } from '@remember-ninja/learning'
import { LearningRunGuidance, LearningGuidanceWithdrawnError } from '../../src/run/execute/learning-guidance.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { ExecutionDependencies, RunContext } from '../../src/run/execute/types.js'
import { learningFixture, learningClient, fixtureRevision, fixtureDescriptor } from '../learning-fixture.js'
import { runDatabaseTest } from './support.js'
import { resolveLearningRecallScopes } from '../../src/run/execute/learning-recall-scopes.js'

runDatabaseTest('fresh recall loads the whole exact version, retains private lineage, and survives compaction without duplication', async t => {
  const f = await learningFixture(t)
  const revision = fixtureRevision(f.native.agentId, f.message.id)
  const source = revision.evidence[0]!.source
  const consumedSources = createConsumedSourceSink()
  const context = { channel: { id: f.native.channelId, organizationId: f.native.organizationId },
    agent: { id: f.native.agentId }, run: { id: f.native.runId, threadId: f.native.threadId },
    task: { id: f.task.id }, consumedSources } as RunContext
  let eligible = true
  const uses: string[] = []
  const client = learningClient((endpoint, body) => {
    if (endpoint === 'discover') return { descriptors: [fixtureDescriptor(revision, 1_200)] }
    if (endpoint === 'materialise') return { status: 'materialised', revision, dependencies: [], estimatedTokens: 1_200,
      sourceGraph: [{ revisionId: revision.revisionId, cohort: revision.cohort, sources: [source] }] }
    if (endpoint === 'eligibility') return { eligible, reason: eligible ? null : 'withdrawn' }
    assert.equal(endpoint, 'use')
    uses.push((body as LearningInput<'use'>).kind)
    return { acknowledged: true }
  })
  const guidance = new LearningRunGuidance({ prisma: f.prisma } as ExecutionDependencies, context, client, f.payload,
    async () => ({ source, content: f.message.content, basis: [{ scopeType: 'user', scopeId: f.native.ownerId }],
      channelId: f.native.channelId, teamId: f.native.teamId, publicChannel: false, humanAuthorId: f.native.ownerId,
      disclosureSources: [{ sourceChannelId: f.native.channelId, sourceAuthorUserId: f.native.ownerId }] }),
    async (_query, descriptors) => descriptors)
  await guidance.load('another browser task')
  assert.ok(revision.markdown.length > 220)
  assert.ok(guidance.contextText()?.includes(revision.markdown))
  assert.deepEqual(consumedSources.privateConversationSources(), [
    { sourceChannelId: f.native.channelId, sourceAuthorUserId: f.native.ownerId },
  ])
  const first = await guidance.preserveCompleteUnits([{ role: 'user', content: 'Continue the task' }])
  const compacted = await guidance.preserveCompleteUnits(first)
  assert.equal(compacted.length, first.length)
  assert.deepEqual(uses, ['retrieved', 'injected'])
  const pin = await f.prisma.learningRunMemory.findFirstOrThrow({ where: { runId: f.native.runId } })
  assert.equal(pin.bundleHash, revision.bundleHash)
  assert.equal(pin.state, 'injected')
  eligible = false
  await assert.rejects(guidance.preserveCompleteUnits(compacted), LearningGuidanceWithdrawnError)
  assert.equal((await f.prisma.learningRunMemory.findUniqueOrThrow({ where: { id: pin.id } })).state, 'withdrawn')
  assert.equal(uses.includes('applied'), false)
  assert.equal(uses.includes('outcome'), false)
})

runDatabaseTest('private recall checks both configured read scopes and shared destinations exclude personal guidance', async t => {
  const f = await learningFixture(t)
  const input = { actorContext: f.payload.actorContext, agentId: f.native.agentId, threadId: f.native.threadId }
  const shared = await f.prisma.learningCohort.create({ data: { organizationId: f.native.organizationId,
    userId: null, teamId: f.native.teamId, agentId: f.native.agentId, scope: 'shared',
    mode: 'remember', policyVersion: 'fixture-v1' } })
  t.after(async () => {
    const { PrismaClient } = await import('@prisma/client')
    const prisma = new PrismaClient()
    await prisma.learningCohort.deleteMany({ where: { id: shared.id } })
    await prisma.$disconnect()
  })
  assert.deepEqual(await resolveLearningRecallScopes(f.prisma, input), ['personal', 'shared'])
  await f.prisma.learningCohort.update({ where: { id: shared.id }, data: { mode: 'disabled' } })
  assert.deepEqual(await resolveLearningRecallScopes(f.prisma, input), ['personal'])
  await f.prisma.learningCohort.update({ where: { id: shared.id }, data: { mode: 'remember' } })
  await f.prisma.channel.update({ where: { id: f.native.channelId }, data: { visibility: 'public' } })
  assert.deepEqual(await resolveLearningRecallScopes(f.prisma, input), ['shared'])
})

runDatabaseTest('disabling the read cohort withdraws loaded guidance before the next inference', async t => {
  const f = await learningFixture(t)
  const revision = fixtureRevision(f.native.agentId, f.message.id)
  const source = revision.evidence[0]!.source
  const context = { channel: { id: f.native.channelId, organizationId: f.native.organizationId },
    agent: { id: f.native.agentId }, run: { id: f.native.runId, threadId: f.native.threadId },
    task: { id: f.task.id }, consumedSources: createConsumedSourceSink() } as RunContext
  const client = learningClient(endpoint => {
    if (endpoint === 'discover') return { descriptors: [fixtureDescriptor(revision, 150)] }
    if (endpoint === 'materialise') return { status: 'materialised', revision, dependencies: [], estimatedTokens: 150,
      sourceGraph: [{ revisionId: revision.revisionId, cohort: revision.cohort, sources: [source] }] }
    if (endpoint === 'eligibility') return { eligible: true, reason: null }
    assert.equal(endpoint, 'use')
    return { acknowledged: true }
  })
  const guidance = new LearningRunGuidance({ prisma: f.prisma } as ExecutionDependencies, context, client, f.payload,
    async () => ({ source, content: f.message.content, basis: [], channelId: f.native.channelId,
      teamId: f.native.teamId, publicChannel: false, humanAuthorId: f.native.ownerId,
      disclosureSources: [{ sourceChannelId: f.native.channelId, sourceAuthorUserId: f.native.ownerId }] }),
    async (_query, descriptors) => descriptors)
  await guidance.load('browser task')
  await f.prisma.learningCohort.update({ where: { id: f.configuration.id }, data: { mode: 'disabled' } })
  await assert.rejects(guidance.preserveCompleteUnits([{ role: 'user', content: 'Continue' }]),
    (error: unknown) => error instanceof LearningGuidanceWithdrawnError && error.reason === 'cohort_read_mode_changed')
})

runDatabaseTest('an irrelevant descriptor is omitted before any canonical body is loaded', async t => {
  const f = await learningFixture(t)
  const revision = fixtureRevision(f.native.agentId, f.message.id)
  const context = { channel: { id: f.native.channelId, organizationId: f.native.organizationId },
    agent: { id: f.native.agentId }, run: { id: f.native.runId, threadId: f.native.threadId },
    task: { id: f.task.id }, consumedSources: createConsumedSourceSink() } as RunContext
  const client = learningClient(endpoint => {
    assert.equal(endpoint, 'discover', 'omitted descriptors must never materialise or record a use')
    return { descriptors: [fixtureDescriptor(revision, 150)] }
  })
  const guidance = new LearningRunGuidance({ prisma: f.prisma } as ExecutionDependencies, context, client, f.payload,
    async () => { throw new Error('source bodies should remain unloaded') }, async () => [])
  await guidance.load('unrelated task')
  assert.equal(guidance.contextText(), null)
  assert.equal(await f.prisma.learningRunMemory.count({ where: { runId: f.native.runId } }), 0)
})

runDatabaseTest('resume refuses a withdrawn or oversized exact version rather than injecting a shortened replacement', async t => {
  const f = await learningFixture(t)
  const revision = fixtureRevision(f.native.agentId, f.message.id)
  await f.prisma.learningRunMemory.create({ data: { organizationId: f.native.organizationId,
    runId: f.native.runId, revisionId: revision.revisionId, bundleHash: revision.bundleHash,
    state: 'injected', contextTokens: 1_200 } })
  const context = { channel: { id: f.native.channelId, organizationId: f.native.organizationId },
    agent: { id: f.native.agentId }, run: { id: f.native.runId, threadId: f.native.threadId },
    task: { id: f.task.id }, consumedSources: createConsumedSourceSink() } as RunContext
  const client = learningClient((endpoint) => {
    assert.equal(endpoint, 'materialise')
    return { status: 'not_materialised', reason: 'budget_exceeded' }
  })
  const guidance = new LearningRunGuidance({ prisma: f.prisma } as ExecutionDependencies, context, client, f.payload)
  await assert.rejects(guidance.load('resume'), /Start a fresh task context/)
  assert.equal(guidance.contextText(), null)
})
