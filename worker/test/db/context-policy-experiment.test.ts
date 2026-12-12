import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Prisma, PrismaClient } from '@prisma/client'
import { hashJsonValue, type PolicyFixture } from '@deep/agent'
import { initialGoalBudget } from '@nessie/team-admin'
import { runDatabaseTest } from './support.js'
import { registerContextPolicyFixture } from '../../src/run/execute/context-policy-contract.js'
import { startContextPolicyExperiment, proposeContextPolicyCandidate, evaluateContextPolicyCandidate,
  verifyContextPolicyExperiment } from '../../src/run/execute/context-policy-experiment.js'
import { activateContextPolicy, rollbackContextPolicy } from '../../src/run/execute/context-policy-store.js'

// Synthetic durable transport receipts exercise database gates; they are not live-provider savings evidence.
runDatabaseTest('policy promotion on an ordinary root revalidates disjoint training, frozen dev spending, full heldout bill and rollback', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `policy-${randomUUID()}` } })
  // This isolated fixture has no IdP; product code creates no duplicate SSO identity.
  const user = await prisma.user.create({ data: { email: `policy-${randomUUID()}@example.test`, displayName: 'Fixture' } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Policy' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Policy' } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'owner' } })
  const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
    teamId: team.id, visibility: 'public', label: 'Policy', slug: randomUUID() } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { organizationId: org.id, teamId: team.id,
    ownerUserId: user.id, visibility: 'private', name: 'Policy', contextLearningEnabled: true, contextStrategy: 'agent_managed' } })
  const root = await prisma.run.create({ data: { threadId: thread.id, agentId: agent.id,
    status: 'completed', contextStrategy: 'agent_managed', contextPolicyRevision: 'agent-managed:1',
    // An ordinary root: no call, token or time limit is needed to run an experiment on it.
    goalBudgetState: initialGoalBudget() } })
  const actor = { organizationId: org.id, teamId: team.id, userId: user.id }
  const config = { configurationHash: hashJsonValue({ route: 'fixture-v1' }), route: { provider: 'kimi', model: 'k3',
    reasoningEffort: 'high', protocol: 'messages' }, billingBasis: 'provider_charge', measurementMode: 'priced',
  currency: 'USD', repeats: 3, maxTrials: 13, maxCostRatio: .9, maxTokenRatio: .9 }
  const fixtures: PolicyFixture[] = ['train','dev','heldout'].map(split => ({ id: `${root.id}:${split}`,
    split: split as PolicyFixture['split'], resetHash: `${root.id}:reset:${split}`, outcomeHash: 'oracle-v1' }))
  const binding = new Map<string, string>()
  let rejectHeldout = false
  const physicalRun = async (fixture: PolicyFixture | null, revision: string, tokens: number) => {
    const run = await prisma.run.create({ data: { threadId: thread.id, agentId: agent.id, status: 'completed',
      goalBudgetRootRunId: root.id, contextStrategy: 'agent_managed', contextPolicyRevision: revision } })
    if (fixture) binding.set(run.id, fixture.resetHash)
    const id = randomUUID()
    await prisma.tokenLedgerEvent.create({ data: { occurredAt: new Date(), organizationId: org.id,
      teamId: team.id, runId: run.id, agentId: agent.id, actorId: user.id, actorType: 'user',
      requestId: id, inferenceInvocationId: id, provider: 'kimi', model: 'k3', operationType: 'chat',
      inputTokens: tokens, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0,
      providerCostAmount: tokens / 100, providerCostCurrency: 'USD',
      metadata: { invocationId: id, latencyMs: 1, providerWire: { version: 1, requestId: id,
        payloadHash: hashJsonValue(run.id), payloadBytes: 100, model: 'k3', reasoningEffort: 'high', protocol: 'messages',
        messageOrderHash: hashJsonValue('messages'), toolSchemaHash: hashJsonValue([]),
        systemHash: hashJsonValue('system'), cacheHintsHash: hashJsonValue([]) } } } })
    return { runId: run.id, inferenceInvocationIds: [id] }
  }
  try {
    for (const fixture of fixtures) registerContextPolicyFixture({ fixture,
      verifyReset: ({ fixture: expected, runId }) => Promise.resolve(binding.get(runId) === expected.resetHash),
      resetAndRun: ({ policy }) => physicalRun(fixture, policy.revision,
        policy.revision === 'agent-managed:1' ? fixture.split === 'heldout' ? 100_000 : 100 : 1),
      evaluate: () => Promise.resolve({ outcomePassed: !(rejectHeldout && fixture.split === 'heldout'),
        assignmentPreserved: true, authorityPreserved: true, protocolValid: true, evidenceResolved: true }) })
    const train = await physicalRun(fixtures[0]!, 'agent-managed:1', 1)
    await assert.rejects(startContextPolicyExperiment(prisma, actor, { agentId: agent.id, rootRunId: root.id,
      config, fixtures, trainingReceipts: [{ fixtureId: fixtures[2]!.id, run: train }] }), /heldout/)
    const experimentId = await startContextPolicyExperiment(prisma, actor, { agentId: agent.id,
      rootRunId: root.id, config, fixtures, trainingReceipts: [{ fixtureId: fixtures[0]!.id, run: train }] })
    const revision = await proposeContextPolicyCandidate(prisma, actor, experimentId, async input => {
      assert.deepEqual(input.trainingRunIds, [train.runId])
      return { policy: { prompt: 'Keep exact work and compact redundant groups.', maxNoteBytes: 1000, maxBlocks: 32 },
        run: await physicalRun(null, 'agent-managed:1', 1) }
    })
    await evaluateContextPolicyCandidate(prisma, actor, experimentId)
    const experiment = await prisma.contextPolicyExperiment.findUniqueOrThrow({ where: { id: experimentId } })
    assert.equal(experiment.status, 'candidate')
    assert.equal(experiment.admittedTrials, 13)
    const gates = experiment.gateReceipts as Prisma.JsonObject
    assert((gates.developmentUsage as Prisma.JsonObject).allCost)
    assert(Number(gates.allCost) > Number((gates.developmentUsage as Prisma.JsonObject).allCost))
    await assert.rejects(prisma.contextPolicyExperiment.update({ where: { id: experimentId },
      data: { trainingRunIds: [] } }), /immutable/)
    rejectHeldout = true
    await assert.rejects(verifyContextPolicyExperiment(prisma, actor, experimentId), /promotion gates/)
    await assert.rejects(activateContextPolicy(prisma, actor, {
      agentId: agent.id, revision, expectedRevision: null,
    }), /promotion gates/)
    rejectHeldout = false
    await activateContextPolicy(prisma, actor, { agentId: agent.id, revision, expectedRevision: null })
    const activated = await prisma.agent.findUniqueOrThrow({ where: { id: agent.id } })
    assert.equal(activated.activeContextPolicyRevision, revision)
    await rollbackContextPolicy(prisma, actor, { agentId: agent.id, expectedRevision: revision })
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: agent.id } })).activeContextPolicyRevision, null)
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: root.id } })).contextPolicyRevision, 'agent-managed:1')

    // Usage that could not be counted never holds the work back: a second experiment on the same root
    // starts and proposes. Only its savings verdict waits, because the bill is not yet complete.
    await prisma.run.update({ where: { id: root.id }, data: { goalBudgetState: { ...initialGoalBudget(),
      reservations: [{ invocationId: randomUUID(), tokens: 10, calls: 1, toolCalls: 0, activeMs: 0, state: 'unknown' }] } } })
    const second = await startContextPolicyExperiment(prisma, actor, { agentId: agent.id,
      rootRunId: root.id, config, fixtures, trainingReceipts: [{ fixtureId: fixtures[0]!.id, run: train }] })
    await proposeContextPolicyCandidate(prisma, actor, second, async () => ({
      policy: { prompt: 'Keep exact work.', maxNoteBytes: 1000, maxBlocks: 32 },
      run: await physicalRun(null, 'agent-managed:1', 1) }))
    assert.equal((await prisma.contextPolicyExperiment.findUniqueOrThrow({ where: { id: second } })).admittedTrials, 1)
    await assert.rejects(verifyContextPolicyExperiment(prisma, actor, second, 'dev'), /unknown usage/)
  } finally {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
