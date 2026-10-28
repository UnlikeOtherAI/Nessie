import { createHash } from 'node:crypto'
import { CASES } from './cases.js'
import { discoveryInventory } from './catalog.js'
import { getToolGroupFixtureSetup, type ToolGroupFixtureSetup } from './fixture-setup.js'

export const TOOL_GROUP_MODEL_PRESETS = {
  'deepseek-flash': { provider: 'deepseek', serviceId: 'deepseek', modelName: 'deepseek-flash' },
  'qwen3.8-27b': { provider: 'openai-compatible', serviceId: 'alibaba', modelName: 'qwen3.8-27b' },
  'anthropic/claude-haiku-5.5': { provider: 'openai-compatible', serviceId: 'vercel',
    modelName: 'anthropic/claude-haiku-5.5' },
} as const
export type ToolGroupModelPreset = keyof typeof TOOL_GROUP_MODEL_PRESETS
export const TOOL_GROUP_EVALUATION_SETTINGS = {
  maxTurns: 8, maxOutputTokens: 2048, maxTotalOutputTokens: 16_384, reasoningEffort: 'medium', repeats: 2,
} as const
export const TOOL_GROUP_EVALUATION_PROTOCOL = 'tool-group-selection-v1'

export type ToolGroupTrialSelector = {
  bankHash: string
  caseId: string
  variantId: string
  modelPreset: ToolGroupModelPreset
  repeat: 1 | 2
  trialId: string
}
export type ToolGroupTrial = ToolGroupTrialSelector & {
  capabilityId: string
  language: string
  phrasing: string
}

const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const toolGroupEvaluationBankHash = ({ caseBankHash, catalogueHash, fixtureSetup }: {
  caseBankHash: string; catalogueHash: string; fixtureSetup: ToolGroupFixtureSetup
}): string => hash({ protocol: TOOL_GROUP_EVALUATION_PROTOCOL, caseBankHash, catalogueHash, fixtureSetup,
  models: TOOL_GROUP_MODEL_PRESETS, settings: TOOL_GROUP_EVALUATION_SETTINGS })

const identity = () => {
  const inventory = discoveryInventory()
  const caseBankHash = hash(CASES)
  const catalogueHash = inventory.fingerprint
  const fixtureSetup = getToolGroupFixtureSetup()
  const bankHash = toolGroupEvaluationBankHash({ caseBankHash, catalogueHash, fixtureSetup })
  return { bankHash, caseBankHash, catalogueHash, fixtureSetup, inventory }
}

/** Deterministic UUID identity, never a client-provided idempotency key for arbitrary content. */
const trialId = (selector: Omit<ToolGroupTrialSelector, 'trialId'>): string => {
  const bytes = createHash('sha256').update(JSON.stringify(selector)).digest().subarray(0, 16)
  bytes[6] = (bytes[6]! & 0x0f) | 0x50
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const buildManifest = () => {
  const { bankHash, caseBankHash, catalogueHash, fixtureSetup, inventory } = identity()
  const trials: ToolGroupTrial[] = []
  for (const modelPreset of Object.keys(TOOL_GROUP_MODEL_PRESETS) as ToolGroupModelPreset[]) {
    for (const scenario of CASES) for (const variant of scenario.variants) for (const repeat of [1, 2] as const) {
      const selector = { bankHash, caseId: scenario.id, variantId: variant.id, modelPreset, repeat }
      trials.push({ ...selector, trialId: trialId(selector), capabilityId: scenario.capabilityId,
        language: variant.language, phrasing: variant.phrasing })
    }
  }
  return { protocol: TOOL_GROUP_EVALUATION_PROTOCOL, bankHash, caseBankHash, catalogueHash, fixtureSetup,
    settings: TOOL_GROUP_EVALUATION_SETTINGS, models: TOOL_GROUP_MODEL_PRESETS,
    cases: CASES.map(scenario => ({ caseId: scenario.id, capabilityId: scenario.capabilityId,
      variants: scenario.variants.map(({ id, language, phrasing }) => ({ variantId: id, language, phrasing })) })),
    inventory, trials, mode: 'PLAN_ONLY' as const, taskExecution: 'NOT_RUN' as const,
    fullWorkerLoop: 'NOT_RUN' as const, realHandlerExecution: 'NOT_RUN' as const }
}
export type ToolGroupEvaluationManifest = ReturnType<typeof buildManifest>
// This is code-owned immutable input, not per-process trial or authority state.
const fixedManifest = buildManifest()
export const getToolGroupEvaluationManifest = (): ToolGroupEvaluationManifest => structuredClone(fixedManifest)

export const validateToolGroupTrialSelector = (selector: ToolGroupTrialSelector) => {
  const keys = ['bankHash', 'caseId', 'variantId', 'modelPreset', 'repeat', 'trialId']
  if (!selector || Object.keys(selector).some(key => !keys.includes(key))) {
    throw new Error('Only fixed tool-group trial selectors are accepted.')
  }
  const bank = fixedManifest
  if (selector.bankHash !== bank.bankHash) throw new Error('The tool-group evaluation bank has changed.')
  const trial = bank.trials.find(row => row.caseId === selector.caseId && row.variantId === selector.variantId
    && row.modelPreset === selector.modelPreset && row.repeat === selector.repeat && row.trialId === selector.trialId)
  if (!trial) throw new Error('Unknown or mismatched fixed tool-group trial identity.')
  return { ...trial, profile: TOOL_GROUP_MODEL_PRESETS[trial.modelPreset],
    caseBankHash: bank.caseBankHash, catalogueHash: bank.catalogueHash,
    fixtureSetup: structuredClone(bank.fixtureSetup) }
}

/** Disjoint deterministic partitions allow separate owners without changing the bank or trial IDs. */
export const selectToolGroupTrials = (input: {
  modelPreset?: ToolGroupModelPreset; caseId?: string; variantId?: string; language?: string
  partition?: { index: number; count: number }
} = {}): ToolGroupTrialSelector[] => {
  const partition = input.partition ?? { index: 0, count: 1 }
  if (!Number.isSafeInteger(partition.count) || partition.count < 1 || !Number.isSafeInteger(partition.index)
    || partition.index < 0 || partition.index >= partition.count) throw new Error('Invalid trial partition.')
  return fixedManifest.trials.filter((trial, index) => index % partition.count === partition.index
    && (!input.modelPreset || trial.modelPreset === input.modelPreset)
    && (!input.caseId || trial.caseId === input.caseId) && (!input.variantId || trial.variantId === input.variantId)
    && (!input.language || trial.language === input.language))
    .map(({ bankHash, caseId, variantId, modelPreset, repeat, trialId: id }) =>
      ({ bankHash, caseId, variantId, modelPreset, repeat, trialId: id }))
}
