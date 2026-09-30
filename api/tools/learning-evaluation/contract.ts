import { z } from 'zod'
import { contentHash, requestHash, procedureBundleHash, type LearningOutput } from '@remember-ninja/learning'

import { FIXTURE_BROWSER_CONTRACT, FIXTURE_APPLICABILITY } from '@nessie/memory'
export { FIXTURE_BROWSER_CONTRACT, FIXTURE_APPLICABILITY, FIXTURE_POLICY, FIXTURE_CHECKER } from '@nessie/memory'
export const EVALUATION_BUDGET = Object.freeze({
  maxActions: 12, maxContextTokens: 4000, maxOutputTokens: 300, timeoutMs: 30_000,
})
export const FixtureRequestSchema = z.object({
  revisionId: z.string().min(1), bundleHash: z.string().regex(/^[a-f0-9]{64}$/),
  caseId: z.enum(['held-out-cs', 'held-out-ja', 'held-out-recovery']),
  arm: z.enum(['memory', 'profile', 'url']),
}).strict()
export type FixtureRequest = z.infer<typeof FixtureRequestSchema>
export type FrozenMaterialisation = Extract<LearningOutput<'materialise'>, { status: 'materialised' }>

/** Fixture evidence cannot certify broader sites or silently substitute a changed bundle. */
export const assertFixtureMaterialisation = (input: FixtureRequest, materialised: FrozenMaterialisation): void => {
  const revision = materialised.revision
  if (revision.revisionId !== input.revisionId || revision.bundleHash !== input.bundleHash
    || procedureBundleHash(revision) !== revision.bundleHash
    || revision.role !== 'procedure' || revision.risk !== 'read_only'
    || revision.applicability !== FIXTURE_APPLICABILITY
    || revision.manifest?.applicabilityHash !== requestHash(FIXTURE_APPLICABILITY)
    || revision.manifest.browserContractVersion !== FIXTURE_BROWSER_CONTRACT
    || materialised.estimatedTokens > EVALUATION_BUDGET.maxContextTokens
    || contentHash(revision.markdown) !== revision.canonicalHash
    || materialised.dependencies.some(dependency => contentHash(dependency.markdown) !== dependency.canonicalHash)) {
    throw new Error('unsupported_or_changed_fixture_bundle')
  }
}

export type FixtureAction =
  | { kind: 'fill'; label: 'Search'; value: string }
  | { kind: 'click'; label: string }
  | { kind: 'done' }
  | { kind: 'request_human_help' }
export const FixtureActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('fill'), label: z.literal('Search'), value: z.string().max(200) }).strict(),
  z.object({ kind: z.literal('click'), label: z.string().min(1).max(200) }).strict(),
  z.object({ kind: z.literal('done') }).strict(), z.object({ kind: z.literal('request_human_help') }).strict(),
])
export type FixtureDriver = {
  kind: 'model' | 'scripted_contract_validation'
  next(input: { conversationId: string; instructions: string; goal: string; snapshot: string;
    history: readonly { action: FixtureAction; observation: string }[] }): Promise<FixtureAction>
}
