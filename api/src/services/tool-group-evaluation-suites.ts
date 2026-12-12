import { canonicalExecutorJson, ToolGroupEvaluationSuiteSchema,
  type ToolGroupEvaluationSuite } from '@nessie/schemas'
import type { evaluateToolGroupTrial, validateToolGroupTrialSelector } from '@nessie/worker/tool-groups'
import type { ToolGroupEvaluationDeps } from './tool-group-evaluation.js'
import { ToolGroupEvaluationError } from './tool-group-evaluation-authority.js'

/** Supplied by server composition from compiled fixture/rubric exports, never from a request. */
export type EvaluationSuiteDefinition = {
  manifest: ToolGroupEvaluationSuite
  validate: typeof validateToolGroupTrialSelector
  evaluate: typeof evaluateToolGroupTrial
}
export const evaluationSuites = (deps: ToolGroupEvaluationDeps): EvaluationSuiteDefinition[] => {
  if (!deps.suites) throw new ToolGroupEvaluationError('EVALUATION_SUITES_UNAVAILABLE',
    'The compiled evaluation suites are unavailable.', 503)
  const definitions = deps.suites()
  if (!definitions.length || new Set(definitions.map(row => row.manifest.suiteId)).size !== definitions.length) {
    throw new ToolGroupEvaluationError('EVALUATION_SUITES_UNAVAILABLE', 'The compiled evaluation suites are invalid.', 503)
  }
  return definitions.map(definition => ({ ...definition,
    manifest: ToolGroupEvaluationSuiteSchema.parse(definition.manifest) }))
}
export const evaluationSuite = (deps: ToolGroupEvaluationDeps, suiteId: string) => {
  const suite = evaluationSuites(deps).find(row => row.manifest.suiteId === suiteId)
  if (!suite) throw new ToolGroupEvaluationError('EVALUATION_SUITE_UNAVAILABLE', 'This compiled suite is unavailable.', 409)
  return suite
}
export const assertPinnedEvaluationSuite = (pinned: unknown, current: ToolGroupEvaluationSuite): void => {
  if (canonicalExecutorJson(pinned) !== canonicalExecutorJson(current)) {
    throw new ToolGroupEvaluationError('EVALUATION_CAMPAIGN_CHANGED', 'Create a campaign for the current compiled suite.', 409)
  }
}
