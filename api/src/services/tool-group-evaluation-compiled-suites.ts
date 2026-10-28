import { ToolGroupEvaluationSuiteSchema } from '@nessie/schemas'
import { createToolGroupEvaluationSuite, getToolGroupFixtureSetup, getToolGroupRubricMetadata,
  getToolGroupHeldOutCaseBankMetadata, HELDOUT_CASES, HELDOUT_CASE_BANK_VERSION, HELDOUT_REPEATS,
  TOOL_GROUP_CORE_CASES, TOOL_GROUP_EVALUATION_SETTINGS } from '@nessie/worker/tool-groups'
import type { EvaluationSuiteDefinition } from './tool-group-evaluation-suites.js'

/** Server-owned fixture composition. This supplies no spending hook, authority or provider adapter. */
export const getCompiledToolGroupEvaluationSuites = (): EvaluationSuiteDefinition[] => {
  const { version, hash } = getToolGroupRubricMetadata()
  const rubric = { version, hash }
  const fixtureSetup = getToolGroupFixtureSetup()
  return [
    createToolGroupEvaluationSuite({ suiteId: 'core-v1', version: 1, cases: TOOL_GROUP_CORE_CASES,
      fixtureSetup, settings: TOOL_GROUP_EVALUATION_SETTINGS, rubric }),
    createToolGroupEvaluationSuite({ suiteId: 'heldout-v1', version: HELDOUT_CASE_BANK_VERSION, cases: HELDOUT_CASES,
      fixtureSetup, settings: { ...TOOL_GROUP_EVALUATION_SETTINGS, repeats: HELDOUT_REPEATS }, rubric,
      caseBankMetadata: getToolGroupHeldOutCaseBankMetadata() }),
  ].map(suite => ({ manifest: ToolGroupEvaluationSuiteSchema.parse(suite.manifest),
    validate: suite.validate, evaluate: suite.evaluate }))
}
