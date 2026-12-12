import { createHash } from 'node:crypto'
import { CASES, type GroupCase } from '../cases.js'
import { heldOutCollaborationFixtures } from './collaboration.js'
import { heldOutCommunicationsFixtures } from './communications.js'
import { heldOutContentFixtures } from './content.js'
import { heldOutDynamicFixtures } from './dynamic.js'
import { heldOutOperationsFixtures } from './operations.js'
import { HELDOUT_LANGUAGES, type HeldOutCaseFixture } from './types.js'

export const HELDOUT_CASE_BANK_VERSION = 1
export const HELDOUT_REPEATS = 1
export const HELDOUT_FIXTURES: readonly HeldOutCaseFixture[] = [
  ...heldOutCollaborationFixtures,
  ...heldOutContentFixtures,
  ...heldOutCommunicationsFixtures,
  ...heldOutOperationsFixtures,
  ...heldOutDynamicFixtures,
]

/** Reuse frozen operation and rubric metadata; only the four held-out questions differ. */
export const HELDOUT_CASES: readonly GroupCase[] = HELDOUT_FIXTURES.map(fixture => {
  const original = CASES.find(scenario => scenario.id === fixture.caseId)
  if (!original) throw new Error(`Unknown held-out pairing ${fixture.caseId}.`)
  return {
    id: original.id,
    capabilityId: original.capabilityId,
    operationIds: [...original.operationIds],
    rubric: original.rubric,
    variants: HELDOUT_LANGUAGES.map(language => ({
      id: `heldout-${language}-natural`, language, phrasing: 'synonym' as const,
      prompt: fixture.prompts[language],
    })),
  }
})

/** Compiled fixture provenance; the complete suite identity also binds settings, setup and catalog. */
export const getToolGroupHeldOutCaseBankMetadata = () => ({
  version: HELDOUT_CASE_BANK_VERSION,
  hash: createHash('sha256').update(JSON.stringify({ version: HELDOUT_CASE_BANK_VERSION,
    cases: HELDOUT_CASES,
    equivalence: HELDOUT_FIXTURES.map(({ caseId, source, target, scope, literals }) =>
      ({ caseId, source, target, scope, literals })),
  })).digest('hex'),
})
