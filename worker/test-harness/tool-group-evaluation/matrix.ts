/** Plan/export only. Live execution must use the authenticated fixed-bank product transport. */
import { parseArgs } from 'node:util'
import { execFileSync } from 'node:child_process'
import { getToolGroupEvaluationManifest, runToolGroupEvaluationBatch, selectToolGroupTrials,
  TOOL_GROUP_MODEL_PRESETS, type ToolGroupModelPreset } from '../../src/tool-groups.js'

const { values } = parseArgs({ options: {
  model: { type: 'string' }, case: { type: 'string' }, variant: { type: 'string' }, language: { type: 'string' },
  limit: { type: 'string', default: '1' }, partition: { type: 'string', default: '0' },
  partitions: { type: 'string', default: '1' },
} })
if (values.model && !Object.hasOwn(TOOL_GROUP_MODEL_PRESETS, values.model)) {
  throw new Error('Choose one of the three exact fixed model presets.')
}
const manifest = getToolGroupEvaluationManifest()
const selectors = selectToolGroupTrials({ modelPreset: values.model as ToolGroupModelPreset | undefined,
  caseId: values.case, variantId: values.variant, language: values.language,
  partition: { index: Number(values.partition), count: Number(values.partitions) } })
if (!selectors.length) throw new Error('No fixed trials match these exact filters and partition.')
const result = await runToolGroupEvaluationBatch({ selectors, limit: Number(values.limit) })
console.log(JSON.stringify({ sourceRevision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  protocol: manifest.protocol, bankHash: manifest.bankHash, caseBankHash: manifest.caseBankHash,
  catalogueHash: manifest.catalogueHash, fixtureSetup: manifest.fixtureSetup,
  settings: manifest.settings, models: manifest.models,
  totalBankTrials: manifest.trials.length, selectedPartitionTrials: selectors.length, ...result }))
