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
  type PolicyRunResult, type ContextPolicyTrainingReceipt } from './context-policy-contract.js'
import { readRootPolicyUsage, verifyPolicyUsageScope } from './context-policy-accounting.js'
import { admitPolicyTraining, verifyPolicyTraining } from './context-policy-training.js'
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
  input: { agentId: string; rootRunId: string; config: unknown; fixtures: PolicyFixture[];
    trainingReceipts: ContextPolicyTrainingReceipt[] }) => {
  const agent = await requireContextPolicyOwner(prisma, actor, input.agentId)
  if (!agent.contextLearningEnabled) throw new Error('Explicitly enable context learning before an experiment')
  const config = PolicyExperimentConfig.parse(input.config)
  const fixtures = Fixtures.parse(input.fixtures)
  validatePolicyFixtures(fixtures)
  for (const fixture of fixtures) contextPolicyFixtureProgram(fixture)
  const required = 1 + fixtures.filter(f => f.split !== 'train').length * config.repeats * 2
  if (required > config.maxTrials) throw new Error('Finite trial allowance cannot cover the declared paired protocol')
  const root = await requirePolicyRunReadable(prisma, actor, input.rootRunId)
  const budget = z.object({ limits: GoalLimitsSchema }).passthrough().parse(root.goalBudgetState)
  if (budget.limits.maxCalls === undefined || budget.limits.maxCalls < required || root.agentId !== agent.id) throw new Error('Experiment requires its finite admitted agent root')
  const baselineRevision = agent.activeContextPolicyRevision ?? DEFAULT_CONTEXT_POLICY.revision
  const training = await admitPolicyTraining(prisma, actor, { rootRunId: root.id, fixtures, config,
    baselineRevision, receipts: input.trainingReceipts })
  const experiment = await prisma.contextPolicyExperiment.create({ data: { agentId: agent.id,
    organizationId: actor.organizationId, teamId: actor.teamId!, rootRunId: root.id,
    config: json(config), fixtures: json(fixtures), trainingRunIds: json(training) } })
  return experiment.id
}

export const proposeContextPolicyCandidate = async (prisma: PrismaClient, actor: AgentEditActor,
  experimentId: string, propose: (input: { rootRunId: string; trainingRunIds: string[];
    baseline: ContextPolicy }) => Promise<{ policy: unknown; run: PolicyRunResult }>): Promise<string> => {
  const { experiment, agent, config, fixtures } = await loadExperiment(prisma, actor, experimentId)
  const baseline = agent.activeContextPolicyRevision ? ContextPolicySchema.parse((await prisma
    .agentContextPolicyRevision
    .findUniqueOrThrow({ where: { revision: agent.activeContextPolicyRevision } })).policy) : DEFAULT_CONTEXT_POLICY
  const training = await verifyPolicyTraining(prisma, actor, { rootRunId: experiment.rootRunId,
    fixtures, config, training: experiment.trainingRunIds })
  if (training.baselineRevision !== baseline.revision) throw new Error('Baseline policy changed after training admission')
  const trainingRunIds = training.receipts.map(receipt => receipt.run.runId)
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
  if (!await program.verifyReset({ fixture, runId: run.runId })) throw new Error('Trial reset provenance changed')
  const training = await verifyPolicyTraining(prisma, actor, { rootRunId: experiment.rootRunId,
    fixtures: Fixtures.parse(experiment.fixtures), config, training: experiment.trainingRunIds })
  if (training.receipts.some(receipt => receipt.run.runId === run.runId
    || receipt.run.inferenceInvocationIds.some(id => run.inferenceInvocationIds.includes(id)))) {
    throw new Error('Training and evaluation physical receipts overlap')
  }
  const evidence = await readPolicyRunEvidence(prisma, actor, experiment.rootRunId, run, config, policy.revision)
  PolicyOutcome.parse(await program.evaluate({ fixture, runId: run.runId }))
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`context-experiment:${experimentId}`},0))`
    const row = await tx.contextPolicyExperiment.findUniqueOrThrow({ where: { id: experimentId } })
    const receipts = Receipts.parse(row.receipts)
    const ids = new Set(receipts.flatMap(receipt => receipt.run.inferenceInvocationIds))
    if (receipts.some(receipt => receipt.run.runId === run.runId)
      || run.inferenceInvocationIds.some(id => ids.has(id))) throw new Error('Trial was not reset to a fresh physical run')
    receipts.push({ fixtureId: fixture.id, repeat, policyRevision: policy.revision, run,
      ledgerHash: evidence.ledgerHash })
    await tx.contextPolicyExperiment.update({ where: { id: experimentId }, data: { receipts: json(receipts) } })
  })
}

/** Rebuild split gates from frozen fixture programs and immutable ledger receipts after restart. */
export const verifyContextPolicyExperiment = async (prisma: PrismaClient, actor: AgentEditActor,
  experimentId: string, requiredSplit?: 'dev') => {
  const { experiment, config, fixtures } = await loadExperiment(prisma, actor, experimentId)
  const root = await requirePolicyRunReadable(prisma, actor, experiment.rootRunId)
  const liability = z.object({ reservations: z.array(z.object({ state: z.string() }).passthrough()) })
    .passthrough().parse(root.goalBudgetState)
  if (liability.reservations.some(entry => entry.state === 'reserved' || entry.state === 'unknown')) {
    throw new Error('Experiment still has in-flight or unknown spending liability')
  }
  await verifyPolicyTraining(prisma, actor, { rootRunId: experiment.rootRunId,
    fixtures, config, training: experiment.trainingRunIds })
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
    if (!await contextPolicyFixtureProgram(fixture).verifyReset({ fixture, runId: receipt.run.runId })) {
      throw new Error('Frozen trial reset provenance changed')
    }
    const evidence = await readPolicyRunEvidence(prisma, actor, experiment.rootRunId, receipt.run, config,
      receipt.policyRevision)
    if (evidence.ledgerHash !== receipt.ledgerHash) throw new Error('Actual trial receipt changed')
    const outcome = PolicyOutcome.parse(await contextPolicyFixtureProgram(fixture).evaluate({ fixture,
      runId: receipt.run.runId }))
    trials.push({ fixtureId: fixture.id, repeat: receipt.repeat, policyRevision: receipt.policyRevision,
      configurationHash: config.configurationHash, resetHash: fixture.resetHash, outcomeHash: fixture.outcomeHash,
      ...evidence, ...outcome })
  }
  // Development freezes its actual scope before heldout work; heldout charges the entire search.
  const usage = await readRootPolicyUsage(prisma, actor, experiment.rootRunId, config)
  const previousGates = z.object({ developmentUsage: z.unknown().optional() }).passthrough()
    .parse(experiment.gateReceipts ?? {})
  if (requiredSplit === 'dev' && receipts.some(receipt => fixtures.find(f =>
    f.id === receipt.fixtureId)?.split === 'heldout')) {
    throw new Error('Development spending must be frozen before heldout execution')
  }
  const developmentUsage = previousGates.developmentUsage
    ? await verifyPolicyUsageScope(prisma, actor, experiment.rootRunId, config, previousGates.developmentUsage)
    : requiredSplit === 'dev' ? usage : null
  if (!developmentUsage) throw new Error('The development-time spending scope was not retained')
  const gateFor = (split: 'dev' | 'heldout') => {
    const selected = trials.filter(trial => fixtures.find(f => f.id === trial.fixtureId)?.split === split)
    const accounting = split === 'dev' ? developmentUsage : usage
    const learningTokens = accounting.allTokens - selected.reduce((sum, trial) =>
      sum + trial.totalInputTokens + trial.outputTokens, 0)
    const learningCostCents = config.measurementMode === 'priced'
      ? accounting.allCost - selected.reduce((sum, trial) => sum + (trial.costCents ?? 0), 0) : null
    return { selected, gate: evaluateContextPolicyGate({ fixtures, split, ...config,
      baselinePolicy: baseline, candidatePolicy: candidate, trials: selected, learningTokens, learningCostCents }) }
  }
  const dev = gateFor('dev')
  if (requiredSplit === 'dev') {
    if (!dev.gate.accepted) throw new Error(`Development gate failed: ${dev.gate.reasons.join('; ')}`)
    await prisma.contextPolicyExperiment.update({ where: { id: experimentId }, data: {
      gateReceipts: json({ developmentUsage, dev: dev.gate }) } })
    return { revision: candidate.revision, previousRevision: baseline.revision, status: 'candidate' as const,
      heldoutReceiptHash: '' }
  }
  const heldout = gateFor('heldout')
  const promotion = proposeContextPolicyPromotion({ baseline, candidate, dev: dev.gate, heldout: heldout.gate,
    heldoutTrials: heldout.selected })
  await prisma.contextPolicyExperiment.update({ where: { id: experimentId }, data: {
    gateReceipts: json({ developmentUsage, promotion, dev: dev.gate, heldout: heldout.gate,
      allTokens: usage.allTokens, allCost: usage.allCost,
      fixturesHash: hashJsonValue(fixtures), configHash: hashJsonValue(config),
        receiptsHash: hashJsonValue(receipts) }) } })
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
      for (const fixture of fixtures.filter(f => f.split === split)) {
        for (let repeat = 0; repeat < config.repeats; repeat += 1) {
          await runTrial(prisma, actor, experimentId, fixture, repeat, baseline)
          await runTrial(prisma, actor, experimentId, fixture, repeat, candidate)
        }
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
