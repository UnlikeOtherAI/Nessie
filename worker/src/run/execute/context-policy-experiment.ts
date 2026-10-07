import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ContextPolicySchema, contextPolicyHash, evaluateContextPolicyGate, hashJsonValue,
  proposeContextPolicyPromotion, validatePolicyFixtures, type ContextPolicy, type PolicyFixture,
  type PolicyTrial } from '@deep/agent'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { AgentEditActor } from '@nessie/runtime'
import { GoalLimitsSchema } from '@nessie/schemas'
import { DEFAULT_CONTEXT_POLICY, requireContextPolicyOwner } from './context-policy-store.js'
import { contextPolicyFixtureProgram, PolicyExperimentConfig, PolicyOutcome, PolicyRunReceipt,
  type PolicyRunResult } from './context-policy-contract.js'
import { readPolicyRunEvidence, requirePolicyRunReadable } from './context-policy-evidence.js'

const Fixtures = z.array(z.object({ id: z.string().min(1), split: z.enum(['train', 'dev', 'heldout']),
  resetHash: z.string().min(1), outcomeHash: z.string().min(1) }).strict()).max(32)
const Proposal = ContextPolicySchema.omit({ revision: true, parentRevision: true })
const Receipt = z.object({ fixtureId: z.string(), repeat: z.number().int().nonnegative(),
  policyRevision: z.string(), run: PolicyRunReceipt, ledgerHash: z.string() }).strict()
const Receipts = z.array(Receipt).max(64)
const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue

const loadExperiment = async (prisma: PrismaClient, actor: AgentEditActor, id: string) => {
  const experiment = await prisma.contextPolicyExperiment.findFirstOrThrow({ where: { id,
    organizationId: actor.organizationId, teamId: actor.teamId! } })
  const agent = await requireContextPolicyOwner(prisma, actor, experiment.agentId)
  if (!agent.contextLearningEnabled) throw new Error('Context policy learning is disabled')
  const config = PolicyExperimentConfig.parse(experiment.config)
  const fixtures = Fixtures.parse(experiment.fixtures)
  validatePolicyFixtures(fixtures)
  for (const fixture of fixtures) contextPolicyFixtureProgram(fixture)
  const root = await requirePolicyRunReadable(prisma, actor, experiment.rootRunId)
  const budget = z.object({ reservations: z.array(z.object({ state: z.enum(['reserved','confirmed','unknown','unused']) }).passthrough()) }).passthrough().parse(root.goalBudgetState)
  if (budget.reservations.some(entry => entry.state === 'unknown')) throw new Error('Unknown experiment usage requires reconciliation')
  return { experiment, agent, config, fixtures }
}

/** A durable slot is never refunded after uncertain execution or a crash. */
const admitTrial = async (prisma: PrismaClient, actor: AgentEditActor, id: string): Promise<void> => {
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`context-experiment:${id}`},0))`
    const row = await tx.contextPolicyExperiment.findUniqueOrThrow({ where: { id } })
    const agent = await requireContextPolicyOwner(tx, actor, row.agentId)
    const config = PolicyExperimentConfig.parse(row.config)
    if (!agent.contextLearningEnabled || row.status !== 'running' || row.admittedTrials >= config.maxTrials) {
      throw new Error('Context policy experiment is disabled, closed or exhausted')
    }
    await tx.contextPolicyExperiment.update({ where: { id }, data: { admittedTrials: { increment: 1 } } })
  })
}

export const startContextPolicyExperiment = async (prisma: PrismaClient, actor: AgentEditActor,
  input: { agentId: string; rootRunId: string; config: unknown; fixtures: PolicyFixture[]; trainingRunIds: string[] }) => {
  const agent = await requireContextPolicyOwner(prisma, actor, input.agentId)
  if (!agent.contextLearningEnabled) throw new Error('Explicitly enable context learning before an experiment')
  const config = PolicyExperimentConfig.parse(input.config)
  const fixtures = Fixtures.parse(input.fixtures)
  validatePolicyFixtures(fixtures)
  for (const fixture of fixtures) contextPolicyFixtureProgram(fixture)
  const required = 1 + fixtures.filter(f => f.split !== 'train').length * config.repeats * 2
  if (required > config.maxTrials) throw new Error('Finite trial allowance cannot cover the declared paired protocol')
  const trainingRunIds = z.array(z.string().uuid()).min(1).max(32).parse(input.trainingRunIds)
  for (const runId of trainingRunIds) await requirePolicyRunReadable(prisma, actor, runId)
  const root = await requirePolicyRunReadable(prisma, actor, input.rootRunId)
  const budget = z.object({ limits: GoalLimitsSchema }).passthrough().parse(root.goalBudgetState)
  if (budget.limits.maxCalls < required || root.agentId !== agent.id) throw new Error('Experiment requires its finite admitted agent root')
  const experiment = await prisma.contextPolicyExperiment.create({ data: { agentId: agent.id,
    organizationId: actor.organizationId, teamId: actor.teamId!, rootRunId: root.id,
    config: json(config), fixtures: json(fixtures), trainingRunIds: json(trainingRunIds) } })
  return experiment.id
}

export const proposeContextPolicyCandidate = async (prisma: PrismaClient, actor: AgentEditActor,
  experimentId: string, propose: (input: { rootRunId: string; trainingRunIds: string[];
    baseline: ContextPolicy }) => Promise<{ policy: unknown; run: PolicyRunResult }>): Promise<string> => {
  const { experiment, agent, config } = await loadExperiment(prisma, actor, experimentId)
  const baseline = agent.activeContextPolicyRevision ? ContextPolicySchema.parse((await prisma.agentContextPolicyRevision
    .findUniqueOrThrow({ where: { revision: agent.activeContextPolicyRevision } })).policy) : DEFAULT_CONTEXT_POLICY
  const trainingRunIds = z.array(z.string().uuid()).parse(experiment.trainingRunIds)
  for (const runId of trainingRunIds) await requirePolicyRunReadable(prisma, actor, runId)
  if (await prisma.agentContextPolicyRevision.count({ where: { experimentId } })) throw new Error('Experiment already proposed a policy')
  await admitTrial(prisma, actor, experimentId)
  try {
    // No dev/heldout case contents or tested-agent verdict is passed to the proposer.
    const result = await propose({ rootRunId: experiment.rootRunId, trainingRunIds, baseline })
    await readPolicyRunEvidence(prisma, actor, experiment.rootRunId, PolicyRunReceipt.parse(result.run), config)
    const policy = ContextPolicySchema.parse({ ...Proposal.parse(result.policy),
      revision: `context-policy:${randomUUID()}`, parentRevision: baseline.revision })
    await prisma.agentContextPolicyRevision.create({ data: { revision: policy.revision, agentId: agent.id,
      organizationId: actor.organizationId, teamId: actor.teamId!, parentRevision: baseline.revision,
      policy: json(policy), policyHash: contextPolicyHash(policy), experimentId } })
    return policy.revision
  } catch (error) {
    await prisma.contextPolicyExperiment.update({ where: { id: experimentId }, data: { status: 'failed' } })
    throw error
  }
}

const runTrial = async (prisma: PrismaClient, actor: AgentEditActor, experimentId: string,
  fixture: PolicyFixture, repeat: number, policy: ContextPolicy): Promise<void> => {
  const { experiment, config } = await loadExperiment(prisma, actor, experimentId)
  await admitTrial(prisma, actor, experimentId)
  const program = contextPolicyFixtureProgram(fixture)
  const run = PolicyRunReceipt.parse(await program.resetAndRun({ experimentId, rootRunId: experiment.rootRunId,
    fixture, policy, repeat, configurationHash: config.configurationHash }))
  const evidence = await readPolicyRunEvidence(prisma, actor, experiment.rootRunId, run, config, policy.revision)
  PolicyOutcome.parse(await program.evaluate({ fixture, runId: run.runId }))
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`context-experiment:${experimentId}`},0))`
    const row = await tx.contextPolicyExperiment.findUniqueOrThrow({ where: { id: experimentId } })
    const receipts = Receipts.parse(row.receipts)
    const ids = new Set(receipts.flatMap(receipt => receipt.run.inferenceInvocationIds))
    if (receipts.some(receipt => receipt.run.runId === run.runId)
      || run.inferenceInvocationIds.some(id => ids.has(id))) throw new Error('Trial was not reset to a fresh physical run')
    receipts.push({ fixtureId: fixture.id, repeat, policyRevision: policy.revision, run, ledgerHash: evidence.ledgerHash })
    await tx.contextPolicyExperiment.update({ where: { id: experimentId }, data: { receipts: json(receipts) } })
  })
}

/** Rebuild split gates from frozen fixture programs and immutable ledger receipts after restart. */
export const verifyContextPolicyExperiment = async (prisma: PrismaClient, actor: AgentEditActor, experimentId: string, requiredSplit?: 'dev') => {
  const { experiment, config, fixtures } = await loadExperiment(prisma, actor, experimentId)
  const root = await requirePolicyRunReadable(prisma, actor, experiment.rootRunId)
  const liability = z.object({ reservations: z.array(z.object({ state: z.string() }).passthrough()) }).passthrough().parse(root.goalBudgetState)
  if (liability.reservations.some(entry => entry.state === 'reserved' || entry.state === 'unknown')) {
    throw new Error('Experiment still has in-flight or unknown spending liability')
  }
  const candidateRow = await prisma.agentContextPolicyRevision.findFirstOrThrow({ where: { experimentId } })
  const candidate = ContextPolicySchema.parse(candidateRow.policy)
  if (contextPolicyHash(candidate) !== candidateRow.policyHash) throw new Error('Candidate policy integrity failed')
  const baseline = candidate.parentRevision === DEFAULT_CONTEXT_POLICY.revision ? DEFAULT_CONTEXT_POLICY
    : ContextPolicySchema.parse((await prisma.agentContextPolicyRevision.findUniqueOrThrow({
      where: { revision: candidate.parentRevision! } })).policy)
  const receipts = Receipts.parse(experiment.receipts)
  const trials: PolicyTrial[] = []
  for (const receipt of receipts) {
    const fixture = fixtures.find(f => f.id === receipt.fixtureId)
    if (!fixture || fixture.split === 'train') throw new Error('Trial fixture changed or crossed splits')
    const evidence = await readPolicyRunEvidence(prisma, actor, experiment.rootRunId, receipt.run, config, receipt.policyRevision)
    if (evidence.ledgerHash !== receipt.ledgerHash) throw new Error('Actual trial receipt changed')
    const outcome = PolicyOutcome.parse(await contextPolicyFixtureProgram(fixture).evaluate({ fixture, runId: receipt.run.runId }))
    trials.push({ fixtureId: fixture.id, repeat: receipt.repeat, policyRevision: receipt.policyRevision,
      configurationHash: config.configurationHash, resetHash: fixture.resetHash, outcomeHash: fixture.outcomeHash,
      ...evidence, ...outcome })
  }
  // Every proposal, retry and auxiliary inference rooted in this experiment remains charged.
  const runRows = await prisma.run.findMany({ where: { OR: [{ id: experiment.rootRunId },
    { goalBudgetRootRunId: experiment.rootRunId }, { delegationRootRunId: experiment.rootRunId }] }, select: { id: true } })
  const allUsage = await prisma.tokenLedgerEvent.findMany({ where: { runId: { in: runRows.map(r => r.id) },
    organizationId: actor.organizationId, teamId: actor.teamId!, inferenceInvocationId: { not: null } }, select: { runId: true, inferenceInvocationId: true } })
  let allTokens = 0; let allCost = 0
  for (const run of runRows) {
    const ids = allUsage.filter(row => row.runId === run.id).map(row => z.string().min(1).parse(row.inferenceInvocationId))
    if (!ids.length) continue
    const usage = await readPolicyRunEvidence(prisma, actor, experiment.rootRunId, { runId: run.id, inferenceInvocationIds: ids }, config)
    allTokens += usage.totalInputTokens + usage.outputTokens; allCost += usage.costCents ?? 0
  }
  const gateFor = (split: 'dev' | 'heldout') => {
    const selected = trials.filter(trial => fixtures.find(f => f.id === trial.fixtureId)?.split === split)
    const learningTokens = allTokens - selected.reduce((sum, trial) => sum + trial.totalInputTokens + trial.outputTokens, 0)
    const learningCostCents = config.measurementMode === 'priced'
      ? allCost - selected.reduce((sum, trial) => sum + (trial.costCents ?? 0), 0) : null
    return { selected, gate: evaluateContextPolicyGate({ fixtures, split, ...config,
      baselinePolicy: baseline, candidatePolicy: candidate, trials: selected, learningTokens, learningCostCents }) }
  }
  const dev = gateFor('dev')
  if (requiredSplit === 'dev') {
    if (!dev.gate.accepted) throw new Error(`Development gate failed: ${dev.gate.reasons.join('; ')}`)
    return { revision: candidate.revision, previousRevision: baseline.revision, status: 'candidate' as const, heldoutReceiptHash: '' }
  }
  const heldout = gateFor('heldout')
  const promotion = proposeContextPolicyPromotion({ baseline, candidate, dev: dev.gate, heldout: heldout.gate,
    heldoutTrials: heldout.selected })
  await prisma.contextPolicyExperiment.update({ where: { id: experimentId }, data: {
    gateReceipts: json({ promotion, dev: dev.gate, heldout: heldout.gate, allTokens, allCost,
      fixturesHash: hashJsonValue(fixtures), configHash: hashJsonValue(config), receiptsHash: hashJsonValue(receipts) }) } })
  return promotion
}

export const evaluateContextPolicyCandidate = async (prisma: PrismaClient, actor: AgentEditActor,
  experimentId: string): Promise<void> => {
  const { experiment, fixtures, config } = await loadExperiment(prisma, actor, experimentId)
  if (experiment.status !== 'running' || Receipts.parse(experiment.receipts).length) {
    throw new Error('Interrupted experiments retain liabilities; start a fresh bounded experiment')
  }
  const candidate = ContextPolicySchema.parse((await prisma.agentContextPolicyRevision
    .findFirstOrThrow({ where: { experimentId } })).policy)
  const baseline = candidate.parentRevision === DEFAULT_CONTEXT_POLICY.revision ? DEFAULT_CONTEXT_POLICY
    : ContextPolicySchema.parse((await prisma.agentContextPolicyRevision.findUniqueOrThrow({
      where: { revision: candidate.parentRevision! } })).policy)
  try {
    for (const split of ['dev', 'heldout'] as const) {
      for (const fixture of fixtures.filter(f => f.split === split)) for (let repeat = 0; repeat < config.repeats; repeat += 1) {
        await runTrial(prisma, actor, experimentId, fixture, repeat, baseline)
        await runTrial(prisma, actor, experimentId, fixture, repeat, candidate)
      }
      if (split === 'dev') await verifyContextPolicyExperiment(prisma, actor, experimentId, 'dev')
    }
    await verifyContextPolicyExperiment(prisma, actor, experimentId)
    await prisma.contextPolicyExperiment.update({ where: { id: experimentId }, data: { status: 'candidate' } })
  } catch (error) {
    await prisma.contextPolicyExperiment.update({ where: { id: experimentId }, data: { status: 'failed' } })
    throw error
  }
}
