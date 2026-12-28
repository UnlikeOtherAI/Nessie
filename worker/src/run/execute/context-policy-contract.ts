import { z } from 'zod'
import type { ContextPolicy, PolicyFixture } from '@deep/agent'

const PolicyRoute = z.object({ provider: z.string().min(1), model: z.string().min(1),
  reasoningEffort: z.string().min(1),
  protocol: z.enum(['openai_chat','messages','responses','jev_evaluate','jev_systemone']) }).strict()
export const PolicyUtilityPurpose = z.enum(['utility', 'follow_up_review', 'reviewer', 'decision'])
export const PolicyExperimentConfig = z.object({
  configurationHash: z.string().regex(/^[a-f0-9]{64}$/),
  route: PolicyRoute,
  auxiliaryRoutes: z.object({ utility: PolicyRoute.optional(), follow_up_review: PolicyRoute.optional(),
    reviewer: PolicyRoute.optional(), decision: PolicyRoute.optional() }).strict().optional(),
  billingBasis: z.enum(['provider_charge','customer_tariff','quota_tokens']),
  measurementMode: z.enum(['priced', 'unpriced']), currency: z.string().length(3).nullable(),
  repeats: z.number().int().min(3).max(5), maxTrials: z.number().int().positive().max(64),
  maxCostRatio: z.number().positive().lt(1), maxTokenRatio: z.number().positive().lt(1),
}).strict().refine(value => value.measurementMode === 'priced' ? value.currency !== null && value.billingBasis !== 'quota_tokens'
  : value.currency === null && value.billingBasis === 'quota_tokens')
export type PolicyExperimentConfiguration = z.infer<typeof PolicyExperimentConfig>
export const PolicyOutcome = z.object({ outcomePassed: z.boolean(), assignmentPreserved: z.boolean(),
  authorityPreserved: z.boolean(), protocolValid: z.boolean(), evidenceResolved: z.boolean() }).strict()
export const PolicyRunReceipt = z.object({ runId: z.string().uuid(),
  inferenceInvocationIds: z.array(z.string().min(1)).min(1).max(256) }).strict()
export type PolicyRunResult = z.infer<typeof PolicyRunReceipt>
export type ContextPolicyFixtureProgram = {
  fixture: PolicyFixture
  /** Must enqueue the existing product runner with this immutable policy and shared root. */
  resetAndRun: (input: { experimentId: string; rootRunId: string; fixture: PolicyFixture;
    policy: ContextPolicy; repeat: number; configurationHash: string }) => Promise<PolicyRunResult>
  /** Verify persisted fixture/reset provenance; a caller's fixture label is never proof. */
  verifyReset: (input: { fixture: PolicyFixture; runId: string }) => Promise<boolean>
  /** A server-owned outcome oracle, independent of the tested model's assertions. */
  evaluate: (input: { fixture: PolicyFixture; runId: string }) => Promise<z.infer<typeof PolicyOutcome>>
}
// Code-owned startup function directory, never experiment, membership or execution authority.
// eslint-disable-next-line no-restricted-syntax -- startup code registry; experiment state is durable
const programs = new Map<string, ContextPolicyFixtureProgram>()
/** Register code-owned frozen programs at startup, not model-generated code or client verdicts. */
export const registerContextPolicyFixture = (program: ContextPolicyFixtureProgram): void => {
  const existing = programs.get(program.fixture.id)
  if (existing && (JSON.stringify(existing.fixture) !== JSON.stringify(program.fixture)
    || existing.resetAndRun !== program.resetAndRun || existing.verifyReset !== program.verifyReset
    || existing.evaluate !== program.evaluate)) {
    throw new Error('Frozen context policy fixture changed')
  }
  programs.set(program.fixture.id, program)
}
export const contextPolicyFixtureProgram = (fixture: PolicyFixture): ContextPolicyFixtureProgram => {
  const program = programs.get(fixture.id)
  if (!program || JSON.stringify(program.fixture) !== JSON.stringify(fixture)) {
    throw new Error('Frozen context policy fixture is unavailable or changed; register it before recovery')
  }
  return program
}

export const TrainingReceipt = z.object({ fixtureId: z.string().min(1), run: PolicyRunReceipt }).strict()
export type ContextPolicyTrainingReceipt = z.infer<typeof TrainingReceipt>
