import { z } from 'zod'
import type { PolicyFixture } from '@deep/agent'
import type { PrismaClient } from '@prisma/client'
import type { AgentEditActor } from '@nessie/runtime'
import { contextPolicyFixtureProgram, PolicyOutcome, TrainingReceipt,
  type PolicyExperimentConfiguration, type ContextPolicyTrainingReceipt } from './context-policy-contract.js'
import { readPolicyRunEvidence } from './context-policy-evidence.js'

export const StoredTraining = z.object({ baselineRevision: z.string().min(1),
  receipts: z.array(TrainingReceipt.extend({ ledgerHash: z.string().min(1) })).min(1).max(32) }).strict()

/** Only exact server-reset training fixtures from this same finite spending root are admissible. */
export const admitPolicyTraining = async (prisma: PrismaClient, actor: AgentEditActor,
  input: { rootRunId: string; fixtures: PolicyFixture[]; config: PolicyExperimentConfiguration;
    baselineRevision: string; receipts: ContextPolicyTrainingReceipt[] }) => {
  const receipts = z.array(TrainingReceipt).min(1).max(32).parse(input.receipts)
  const runIds = new Set<string>()
  const invocationIds = new Set<string>()
  const stored: z.infer<typeof StoredTraining>['receipts'] = []
  for (const receipt of receipts) {
    const fixture = input.fixtures.find(item => item.id === receipt.fixtureId)
    if (!fixture || fixture.split !== 'train') throw new Error('Training receipt belongs to a development or heldout fixture')
    if (runIds.has(receipt.run.runId) || receipt.run.inferenceInvocationIds.some(id => invocationIds.has(id))) {
      throw new Error('Training physical receipt was reused')
    }
    const program = contextPolicyFixtureProgram(fixture)
    if (!await program.verifyReset({ fixture, runId: receipt.run.runId })) throw new Error('Training reset provenance changed')
    const evidence = await readPolicyRunEvidence(prisma, actor, input.rootRunId, receipt.run,
      input.config, input.baselineRevision)
    PolicyOutcome.parse(await program.evaluate({ fixture, runId: receipt.run.runId }))
    runIds.add(receipt.run.runId)
    for (const id of receipt.run.inferenceInvocationIds) invocationIds.add(id)
    stored.push({ ...receipt, ledgerHash: evidence.ledgerHash })
  }
  return StoredTraining.parse({ baselineRevision: input.baselineRevision, receipts: stored })
}

export const verifyPolicyTraining = async (prisma: PrismaClient, actor: AgentEditActor,
  input: { rootRunId: string; fixtures: PolicyFixture[];
    config: PolicyExperimentConfiguration; training: unknown }) => {
  const expected = StoredTraining.parse(input.training)
  const actual = await admitPolicyTraining(prisma, actor, { ...input,
    baselineRevision: expected.baselineRevision,
    receipts: expected.receipts.map(({ fixtureId, run }) => ({ fixtureId, run })) })
  if (actual.receipts.some((receipt, index) => receipt.ledgerHash !== expected.receipts[index]?.ledgerHash)) {
    throw new Error('Frozen training ledger changed')
  }
  return actual
}
