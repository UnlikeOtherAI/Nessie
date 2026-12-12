import { createHash } from 'node:crypto'
import { CASES, type GroupCase } from './cases.js'
import { discoveryInventory } from './catalog.js'
import { fingerprintToolGroupFixtureSetup, getToolGroupFixtureSetup,
  type ToolGroupFixtureSetup } from './fixture-setup.js'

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
export type ToolGroupEvaluationSettings = Omit<typeof TOOL_GROUP_EVALUATION_SETTINGS, 'repeats'> & { repeats: 1 | 2 }
export const TOOL_GROUP_EVALUATION_PROTOCOL = 'tool-group-selection-v1'
export type ToolGroupSuiteId = 'core-v1' | 'heldout-v1'
export type ToolGroupCaseBankMetadata = { version: number; hash: string }
export type ToolGroupBankDefinition = {
  cases: readonly GroupCase[]
  fixtureSetup: ToolGroupFixtureSetup
  settings: ToolGroupEvaluationSettings
  identity?: { suiteId: ToolGroupSuiteId; version: number; caseBankMetadata?: ToolGroupCaseBankMetadata }
}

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
/** Retained core-bank serialization; compiled non-core suites use their factory-bound identity. */
export const toolGroupEvaluationBankHash = ({ caseBankHash, catalogueHash, fixtureSetup }: {
  caseBankHash: string; catalogueHash: string; fixtureSetup: ToolGroupFixtureSetup
}): string => hash({ protocol: TOOL_GROUP_EVALUATION_PROTOCOL, caseBankHash, catalogueHash, fixtureSetup,
  models: TOOL_GROUP_MODEL_PRESETS, settings: TOOL_GROUP_EVALUATION_SETTINGS })

const identity = (definition: ToolGroupBankDefinition) => {
  const inventory = discoveryInventory()
  const caseBankHash = hash(definition.identity?.caseBankMetadata
    ? { cases: definition.cases, metadata: definition.identity.caseBankMetadata } : definition.cases)
  const catalogueHash = inventory.fingerprint
  const fixtureSetup = structuredClone(definition.fixtureSetup)
  const { settings } = definition
  // The original core identity retains its exact serialization; other suites bind their version too.
  const bankHash = hash({ protocol: TOOL_GROUP_EVALUATION_PROTOCOL, caseBankHash, catalogueHash, fixtureSetup,
    models: TOOL_GROUP_MODEL_PRESETS, settings, ...(definition.identity ? { suite: definition.identity } : {}) })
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

const validateDefinition = (definition: ToolGroupBankDefinition): void => {
  const settings = definition.settings
  if (settings.maxTurns !== 8 || settings.maxOutputTokens !== 2048 || settings.maxTotalOutputTokens !== 16_384
    || settings.reasoningEffort !== 'medium' || ![1, 2].includes(settings.repeats)) {
    throw new Error('A suite requires the admitted fixed inference bounds and one or two repeats.')
  }
  if (fingerprintToolGroupFixtureSetup(definition.fixtureSetup) !== definition.fixtureSetup.hash) {
    throw new Error('The compiled fixture setup fingerprint does not match its content.')
  }
  const ids = new Set<string>()
  if (!definition.cases.length) throw new Error('A compiled suite requires cases.')
  for (const scenario of definition.cases) {
    if (!scenario.id || ids.has(scenario.id) || !scenario.operationIds.length || !scenario.variants.length
      || new Set(scenario.variants.map(variant => variant.id)).size !== scenario.variants.length) {
      throw new Error('Compiled suite case and variant identities must be unique and complete.')
    }
    ids.add(scenario.id)
  }
  const provenance = definition.identity?.caseBankMetadata
  if (provenance && (!Number.isSafeInteger(provenance.version) || provenance.version < 1
    || !/^[a-f0-9]{64}$/.test(provenance.hash))) throw new Error('Invalid compiled case-bank provenance.')
}

/** Build identities from actual compiled inputs and the current catalog; no client input reaches this factory. */
export const createToolGroupEvaluationBank = (definition: ToolGroupBankDefinition) => {
  validateDefinition(definition)
  const { bankHash, caseBankHash, catalogueHash, fixtureSetup, inventory } = identity(definition)
  const trials: ToolGroupTrial[] = []
  for (const modelPreset of Object.keys(TOOL_GROUP_MODEL_PRESETS) as ToolGroupModelPreset[]) {
    for (const scenario of definition.cases) for (const variant of scenario.variants) {
      for (let repeat = 1; repeat <= definition.settings.repeats; repeat += 1) {
        const selector = { bankHash, caseId: scenario.id, variantId: variant.id, modelPreset, repeat: repeat as 1 | 2 }
        trials.push({ ...selector, trialId: trialId(selector), capabilityId: scenario.capabilityId,
          language: variant.language, phrasing: variant.phrasing })
      }
    }
  }
  if (trials.length > 936) throw new Error('A compiled suite exceeds the fixed campaign selector ceiling.')
  return { protocol: TOOL_GROUP_EVALUATION_PROTOCOL, bankHash, caseBankHash, catalogueHash, fixtureSetup,
    settings: structuredClone(definition.settings), models: structuredClone(TOOL_GROUP_MODEL_PRESETS),
    cases: definition.cases.map(scenario => ({ caseId: scenario.id, capabilityId: scenario.capabilityId,
      variants: scenario.variants.map(({ id, language, phrasing }) => ({ variantId: id, language, phrasing })) })),
    inventory, trials, mode: 'PLAN_ONLY' as const, taskExecution: 'NOT_RUN' as const,
    fullWorkerLoop: 'NOT_RUN' as const, realHandlerExecution: 'NOT_RUN' as const }
}
export type ToolGroupEvaluationManifest = ReturnType<typeof createToolGroupEvaluationBank>
// This is code-owned immutable input, not per-process trial or authority state.
const fixedManifest = createToolGroupEvaluationBank({ cases: CASES, fixtureSetup: getToolGroupFixtureSetup(),
  settings: TOOL_GROUP_EVALUATION_SETTINGS })
export const getToolGroupEvaluationManifest = (): ToolGroupEvaluationManifest => structuredClone(fixedManifest)

export const validateToolGroupTrialSelectorForBank = (
  bank: ToolGroupEvaluationManifest, selector: ToolGroupTrialSelector,
) => {
  const keys = ['bankHash', 'caseId', 'variantId', 'modelPreset', 'repeat', 'trialId']
  if (!selector || Object.keys(selector).some(key => !keys.includes(key))) {
    throw new Error('Only fixed tool-group trial selectors are accepted.')
  }
  if (selector.bankHash !== bank.bankHash) throw new Error('The tool-group evaluation bank has changed.')
  const trial = bank.trials.find(row => row.caseId === selector.caseId && row.variantId === selector.variantId
    && row.modelPreset === selector.modelPreset && row.repeat === selector.repeat && row.trialId === selector.trialId)
  if (!trial) throw new Error('Unknown or mismatched fixed tool-group trial identity.')
  return { ...trial, profile: structuredClone(TOOL_GROUP_MODEL_PRESETS[trial.modelPreset]),
    caseBankHash: bank.caseBankHash, catalogueHash: bank.catalogueHash,
    fixtureSetup: structuredClone(bank.fixtureSetup) }
}
export const validateToolGroupTrialSelector = (selector: ToolGroupTrialSelector) =>
  validateToolGroupTrialSelectorForBank(fixedManifest, selector)

/** Disjoint deterministic partitions allow separate owners without changing the bank or trial IDs. */
export type ToolGroupTrialSelection = {
  modelPreset?: ToolGroupModelPreset; caseId?: string; variantId?: string; language?: string
  partition?: { index: number; count: number }
}
export const selectToolGroupTrialsForBank = (
  bank: ToolGroupEvaluationManifest, input: ToolGroupTrialSelection = {},
): ToolGroupTrialSelector[] => {
  const partition = input.partition ?? { index: 0, count: 1 }
  if (!Number.isSafeInteger(partition.count) || partition.count < 1 || !Number.isSafeInteger(partition.index)
    || partition.index < 0 || partition.index >= partition.count) throw new Error('Invalid trial partition.')
  return bank.trials.filter((trial, index) => index % partition.count === partition.index
    && (!input.modelPreset || trial.modelPreset === input.modelPreset)
    && (!input.caseId || trial.caseId === input.caseId) && (!input.variantId || trial.variantId === input.variantId)
    && (!input.language || trial.language === input.language))
    .map(({ bankHash, caseId, variantId, modelPreset, repeat, trialId: id }) =>
      ({ bankHash, caseId, variantId, modelPreset, repeat, trialId: id }))
}
export const selectToolGroupTrials = (input: ToolGroupTrialSelection = {}): ToolGroupTrialSelector[] =>
  selectToolGroupTrialsForBank(fixedManifest, input)
