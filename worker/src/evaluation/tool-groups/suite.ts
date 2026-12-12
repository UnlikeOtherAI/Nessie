import type { GroupCase } from './cases.js'
import { createToolGroupTrialEvaluator } from './evaluate.js'
import type { ToolGroupFixtureSetup } from './fixture-setup.js'
import { createToolGroupEvaluationBank, selectToolGroupTrialsForBank, validateToolGroupTrialSelectorForBank,
  type ToolGroupCaseBankMetadata, type ToolGroupEvaluationSettings, type ToolGroupSuiteId,
  type ToolGroupTrialSelection, type ToolGroupTrialSelector } from './manifest.js'

export type ToolGroupEvaluationSuiteInput = {
  suiteId: ToolGroupSuiteId
  version: number
  cases: readonly GroupCase[]
  fixtureSetup: ToolGroupFixtureSetup
  settings: ToolGroupEvaluationSettings
  rubric: { version: string; hash: string }
  caseBankMetadata?: ToolGroupCaseBankMetadata
}

/** Compiled server composition only; it accepts no authority, credentials or application dispatch function. */
export const createToolGroupEvaluationSuite = (input: ToolGroupEvaluationSuiteInput) => {
  const definition = structuredClone(input)
  if (!['core-v1', 'heldout-v1'].includes(definition.suiteId)
    || !Number.isSafeInteger(definition.version) || definition.version < 1) {
    throw new Error('Invalid compiled tool-group suite identity.')
  }
  if (!definition.rubric.version.trim() || definition.rubric.version.length > 100
    || !/^[a-f0-9]{64}$/.test(definition.rubric.hash)) throw new Error('Invalid compiled suite rubric identity.')
  const legacyCore = definition.suiteId === 'core-v1' && definition.version === 1 && !definition.caseBankMetadata
  const bank = createToolGroupEvaluationBank({ cases: definition.cases, fixtureSetup: definition.fixtureSetup,
    settings: definition.settings, ...(legacyCore ? {} : { identity: {
      suiteId: definition.suiteId, version: definition.version,
      ...(definition.caseBankMetadata ? { caseBankMetadata: definition.caseBankMetadata } : {}),
    } }) })
  // Exact API suite projection: detailed prompts, setup and inventory stay in the compiled evaluator.
  const manifest = {
    suiteId: definition.suiteId, bankHash: bank.bankHash, caseBankHash: bank.caseBankHash,
    catalogueHash: bank.catalogueHash, rubricVersion: definition.rubric.version, rubricHash: definition.rubric.hash,
    protocol: bank.protocol, settings: structuredClone(bank.settings), models: structuredClone(bank.models),
    trials: selectToolGroupTrialsForBank(bank),
  }
  return {
    manifest,
    validate: (selector: ToolGroupTrialSelector) => validateToolGroupTrialSelectorForBank(bank, selector),
    evaluate: createToolGroupTrialEvaluator({ bank, cases: definition.cases }),
    select: (selection: ToolGroupTrialSelection = {}) => selectToolGroupTrialsForBank(bank, selection),
    getManifest: () => structuredClone(bank),
  }
}

export type ToolGroupCompiledEvaluationSuite = ReturnType<typeof createToolGroupEvaluationSuite>
