import type { AgentContextStrategy, AgentThinking } from '@nessie/schemas'
import type { AgentEffortValue, AgentFormState } from '../../../../facades/designer/types'
import type { AgentModelOption } from '../../../../lib/api-client'
import { storedThinking } from '../../model-tiers/thinking-options'
import type { ChosenModelOption } from '../designer/model-options'

/** One change to an existing agent: the fields a control commits, the model as the option picked. */
export type AgentFieldPatch = {
  contextStrategy?: AgentContextStrategy
  effort?: AgentEffortValue
  model?: ChosenModelOption
  name?: string
  role?: string
  speakingStyle?: string
  systemPrompt?: string
  /** Thinking on the organisation's models; sent with a level whose offer it must fit. */
  thinking?: AgentThinking
  voiceName?: string
  /** Seals the instructions version this sitting left open; rides with whatever text is still waiting. */
  instructionsVersion?: true
}
export type AgentField = Exclude<keyof AgentFieldPatch, 'instructionsVersion'>

export const MODEL_STATE = [
  'model', 'provider', 'modelSubscriptionId', 'localInferenceHostId', 'localManifestDigest',
] as const
type ModelKey = (typeof MODEL_STATE)[number]
export type StoredAgent = Pick<AgentFormState, Exclude<AgentField, 'model'> | ModelKey>
export type StoredKey = keyof StoredAgent

export const storedFrom = (state: AgentFormState): StoredAgent => ({
  contextStrategy: state.contextStrategy,
  effort: state.effort,
  localInferenceHostId: state.localInferenceHostId,
  localManifestDigest: state.localManifestDigest,
  model: state.model,
  modelSubscriptionId: state.modelSubscriptionId,
  name: state.name,
  provider: state.provider,
  role: state.role,
  speakingStyle: state.speakingStyle,
  systemPrompt: state.systemPrompt,
  thinking: state.thinking,
  voiceName: state.voiceName,
})

type ModelChoice = Pick<AgentModelOption, 'model' | 'provider'>
  & Partial<Pick<AgentModelOption, 'localInferenceHostId' | 'localManifestDigest' | 'modelSubscriptionId'>>

export const modelState = (option: ModelChoice): Pick<StoredAgent, ModelKey> => ({
  localInferenceHostId: option.localInferenceHostId ?? '',
  localManifestDigest: option.localManifestDigest ?? '',
  model: option.model,
  modelSubscriptionId: option.modelSubscriptionId ?? '',
  provider: option.provider,
})

/** What a patch would store, written the way the server keeps it. */
export const storedValues = (patch: AgentFieldPatch): Partial<StoredAgent> => ({
  ...(patch.contextStrategy ? { contextStrategy: patch.contextStrategy } : {}),
  ...(patch.effort ? { effort: patch.effort } : {}),
  ...(patch.model ? modelState(patch.model) : {}),
  ...(patch.name === undefined ? {} : { name: patch.name.trim() }),
  ...(patch.role === undefined ? {} : { role: patch.role.trim() || 'assistant' }),
  ...(patch.speakingStyle === undefined ? {} : { speakingStyle: patch.speakingStyle.trim() }),
  ...(patch.systemPrompt === undefined ? {} : { systemPrompt: patch.systemPrompt }),
  ...(patch.thinking === undefined ? {} : { thinking: patch.thinking }),
  ...(patch.voiceName === undefined ? {} : { voiceName: patch.voiceName }),
})

export const storedKeys = (field: AgentField): readonly StoredKey[] => (field === 'model' ? MODEL_STATE : [field])

export const pick = (source: StoredAgent, keys: readonly StoredKey[]): Partial<StoredAgent> =>
  Object.fromEntries(keys.map((key) => [key, source[key]])) as Partial<StoredAgent>

/** The request body for the fields that changed; an emptied text is an explicit `null`. */
export const bodyOf = (changes: Partial<StoredAgent>) => ({
  ...(changes.contextStrategy ? { contextStrategy: changes.contextStrategy } : {}),
  ...(changes.effort ? { effort: changes.effort } : {}),
  ...(changes.name === undefined ? {} : { name: changes.name }),
  ...(changes.role === undefined ? {} : { role: changes.role }),
  ...(changes.speakingStyle === undefined ? {} : { speakingStyle: changes.speakingStyle || null }),
  ...(changes.systemPrompt === undefined ? {} : { systemPrompt: changes.systemPrompt }),
  // Standard is stored as nothing.
  ...(changes.thinking === undefined ? {} : { thinking: storedThinking(changes.thinking) }),
  ...(changes.voiceName === undefined ? {} : { voiceName: changes.voiceName || null }),
})
