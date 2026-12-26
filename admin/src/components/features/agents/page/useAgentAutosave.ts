import { ApiClientError } from '@nessie/client-core'
import { useQueryClient } from '@tanstack/react-query'
import type { AgentContextStrategy, AgentModelFundingSchema, AgentThinking, PendingCoreFile } from '@nessie/schemas'
import { useEffect, useRef, useState } from 'react'
import type { z } from 'zod'
import i18n from '../../../../i18n/i18n'
import { useUpdateAgent } from '../../../../facades/agents/hooks'
import { agentKeys } from '../../../../facades/agents/keys'
import { useAssignAgentModelFunding } from '../../../../facades/agents/model-funding'
import type {
  AgentDesignerAction, AgentDesignerActions, AgentEffortValue, AgentFormState,
} from '../../../../facades/designer/types'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { usePrepareLocalInferenceBinding } from '../../../../facades/local-inference/hooks'
import { useAutosave } from '../../../../hooks/useAutosave'
import type { AgentModelOption, AgentRecord } from '../../../../lib/api-client'
import { fundingModelIdentity, isSharedDefaultChoice } from '../designer/model-funding-options'
import { storedThinking } from '../../model-tiers/thinking-options'
import { tierOfOption } from '../../model-tiers/tier-options'
import { modelOptionUsesExecutor, modelSelectionUpdate, type ChosenModelOption } from '../designer/model-options'

type Funding = z.infer<typeof AgentModelFundingSchema>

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

const MODEL_STATE = [
  'model', 'provider', 'modelSubscriptionId', 'localInferenceHostId', 'localManifestDigest',
] as const
type ModelKey = (typeof MODEL_STATE)[number]
type StoredAgent = Pick<AgentFormState, Exclude<AgentField, 'model'> | ModelKey>
type StoredKey = keyof StoredAgent

const storedFrom = (state: AgentFormState): StoredAgent => ({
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

const modelState = (option: ModelChoice): Pick<StoredAgent, ModelKey> => ({
  localInferenceHostId: option.localInferenceHostId ?? '',
  localManifestDigest: option.localManifestDigest ?? '',
  model: option.model,
  modelSubscriptionId: option.modelSubscriptionId ?? '',
  provider: option.provider,
})

/** What a patch would store, written the way the server keeps it. */
const storedValues = (patch: AgentFieldPatch): Partial<StoredAgent> => ({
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

const storedKeys = (field: AgentField): readonly StoredKey[] => (field === 'model' ? MODEL_STATE : [field])

const pick = (source: StoredAgent, keys: readonly StoredKey[]): Partial<StoredAgent> =>
  Object.fromEntries(keys.map((key) => [key, source[key]])) as Partial<StoredAgent>

/** The request body for the fields that changed; an emptied text is an explicit `null`. */
const bodyOf = (changes: Partial<StoredAgent>) => ({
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

// The field an assistant write lands in, by the reducer action or the tool call that makes it.
const ACTION_FIELDS: Partial<Record<AgentDesignerAction['type'], AgentField>> = {
  append_system_prompt: 'systemPrompt',
  set_context_strategy: 'contextStrategy',
  set_effort: 'effort',
  set_model_selection: 'model',
  set_name: 'name',
  set_role: 'role',
  set_speaking_style: 'speakingStyle',
  set_system_prompt: 'systemPrompt',
  set_voice_name: 'voiceName',
}
const TOOL_FIELDS: Partial<Record<string, AgentField>> = {
  set_model: 'model', set_name: 'name', set_role: 'role', set_system_prompt: 'systemPrompt',
}
// A long text keeps what was typed when its save is refused: Retry sends it again.
const KEPT_ON_REFUSAL: readonly AgentField[] = ['systemPrompt', 'speakingStyle']

/**
 * An existing agent saved as it is changed (docs/standards/design-system.md →
 * "Settings save as they change"). A choice is sent when it is made, a name
 * when the person leaves it or presses Enter, the instructions and manner when
 * typing rests — each through the existing PUT, with only the fields that
 * changed. A model-only reader's choice goes to the model assignment instead,
 * guarded by its revision: a refusal reloads the live assignment and says
 * when somebody else changed it meanwhile.
 *
 * A change that would leave the agent invalid — an empty name, a ChatGPT model
 * with reasoning off — is held, its rule shown on the field, and sent with the
 * change that makes it hold. The Design Assistant writes into the same form,
 * but what it writes is a proposal: drawn on the fields and saved only when the
 * person applies it. A field the person edits is theirs again.
 */
export const useAgentAutosave = ({
  actions, agent, funding, localNeedsReselect = false, modelOnly, selectedModel, state, instructionsReadable = true,
  coreDocuments, pendingFiles,
}: {
  actions: AgentDesignerActions
  /** The agent being edited; absent while one is created, when nothing saves until Create. */
  agent?: AgentRecord
  funding?: Funding
  /** The stored local model's binding no longer verifies: choosing it again prepares a new one. */
  localNeedsReselect?: boolean
  modelOnly: boolean
  selectedModel: AgentModelOption | undefined
  state: AgentFormState
  instructionsReadable?: boolean
  coreDocuments?: readonly { role: PendingCoreFile['role']; markdown: string }[]
  pendingFiles?: readonly PendingCoreFile[]
}) => {
  const enabled = Boolean(agent)
  const queryClient = useQueryClient()
  const { mutateAsync: updateAgent } = useUpdateAgent()
  const { mutateAsync: assignFunding } = useAssignAgentModelFunding(agent?.id ?? '', agent?.teamId ?? undefined)
  const { mutateAsync: prepareLocal } = usePrepareLocalInferenceBinding()
  const { dispatch } = actions

  const latest = useRef({ funding, localNeedsReselect, selectedModel, state })
  latest.current = { funding, localNeedsReselect, selectedModel, state }
  // What the server holds, as far as this page knows: the agent as the page
  // read it, then every save that landed.
  const stored = useRef<StoredAgent>(storedFrom(state))
  // The local binding the stored agent runs on, while its local model stays selected.
  const binding = useRef<string | null>(
    (modelOnly ? funding?.currentLocalBindingId : agent?.localInferenceBindingId) ?? null,
  )
  // The model assignment's revision, sent with each write to it and moved by each that lands.
  const version = useRef<string | null>(funding?.version ?? null)
  // A refused assignment write, waiting for the live assignment it reloads.
  const reload = useRef<{ sentVersion: string | null } | null>(null)
  const held = useRef<AgentFieldPatch>({})
  const failedFields = useRef<readonly AgentField[]>([])
  // What that save held. The form draws a refused choice back, so only this still has it, an own plan's yes with it.
  const refused = useRef<AgentFieldPatch>({})
  // Whether this sitting's instruction saves left a version open on the server.
  const instructionsOpen = useRef(false)
  const [message, setMessage] = useState<string | null>(null)
  const [instructionConflict, setInstructionConflict] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [proposed, setProposed] = useState<readonly AgentField[]>([])

  /** A newly chosen local model runs through a binding prepared for it; nothing is asked of the computer. */
  const bindingFor = async (agentId: string, option: ChosenModelOption): Promise<string> => {
    if (!option.localInferenceHostId || !option.localManifestDigest) {
      throw new Error(i18n.t('localInference.binding.modelUnavailable', { ns: 'settingsConnections' }))
    }
    // Its computer reports no context window: the field under the model asks for it, then saves again.
    if (option.source === 'local' && option.contextWindowTokens === undefined) {
      throw new Error(i18n.t('localInference.context.required', { ns: 'settingsConnections' }))
    }
    const prepared = await prepareLocal({
      agentId,
      hostId: option.localInferenceHostId,
      manifestDigest: option.localManifestDigest,
      modelName: option.model,
      ...(option.ownPlanForTeam ? { ownPlanForTeam: true as const } : {}),
    })
    return prepared.bindingId
  }

  const sendFunding = async (target: AgentRecord, option: ChosenModelOption) => {
    const live = latest.current.funding
    if (!live || option.selectionDisabled) return
    // A built-in also takes a private tier or local choice; its shared tier
    // is the way back and clears the choice rather than storing a copy.
    const boundId = modelOptionUsesExecutor(option) ? await bindingFor(target.id, option) : null
    const modelTier = tierOfOption(option)
    const selection = option.modelSubscriptionId ? {
      model: option.model, provider: option.provider, subscriptionId: option.modelSubscriptionId,
    } : boundId ? {
      localInferenceBindingId: boundId, model: option.model, provider: option.provider,
    } : target.systemManaged && modelTier && !isSharedDefaultChoice(option, target, live) ? { modelTier } : null
    // Another agent's own model is not this person's to clear.
    if (!selection && (!target.systemManaged || !live.canRevoke)) return
    const sentVersion = version.current
    try {
      const saved = await assignFunding({ expectedVersion: sentVersion, selection })
      version.current = saved.version
      reload.current = null
    } catch (error) {
      reload.current = { sentVersion }
      throw error
    }
    stored.current = { ...stored.current, ...modelState(option) }
    binding.current = boundId
  }

  const send = async (patch: AgentFieldPatch) => {
    if (!agent) return
    if (!instructionsReadable && (patch.systemPrompt !== undefined || patch.speakingStyle !== undefined
      || patch.instructionsVersion)) throw new Error(i18n.t('instructions.loadError', { ns: 'agentPage' }))
    const changes = Object.fromEntries(Object.entries(storedValues(patch))
      .filter(([key, value]) => stored.current[key as StoredKey] !== value)) as Partial<StoredAgent>
    // The same local model chosen again is a new selection while its binding cannot be verified.
    const reselect = Boolean(patch.model && latest.current.localNeedsReselect && modelOptionUsesExecutor(patch.model))
    const option = patch.model && (reselect || MODEL_STATE.some((key) => key in changes)) ? patch.model : undefined
    if (modelOnly) {
      if (option) await sendFunding(agent, option)
      return
    }
    const seal = patch.instructionsVersion === true && instructionsOpen.current
    if (Object.keys(changes).length === 0 && !seal && !option) return
    const boundId = option && modelOptionUsesExecutor(option) ? await bindingFor(agent.id, option) : null
    await updateAgent({
      agentId: agent.id,
      ...bodyOf(changes),
      ...(option ? modelSelectionUpdate(option, boundId, binding.current) : {}),
      ...(seal ? { instructionsVersion: true } : {}),
    })
    stored.current = { ...stored.current, ...changes }
    if (option) binding.current = boundId
    // An instructions or manner save leaves a version open until the tab is left (agent-documents.md).
    instructionsOpen.current = !seal && (instructionsOpen.current || 'systemPrompt' in changes || 'speakingStyle' in changes)
  }

  const autosave = useAutosave<AgentFieldPatch>(send, (patch, error) => {
    const fields = (Object.keys(patch) as (keyof AgentFieldPatch)[])
      .filter((field): field is AgentField => field !== 'instructionsVersion')
    failedFields.current = fields
    refused.current = patch
    const drawnBack = fields.filter((field) => !KEPT_ON_REFUSAL.includes(field)).flatMap(storedKeys)
    if (drawnBack.length > 0) dispatch({ fields: pick(stored.current, drawnBack), type: 'restore_fields' })
    setConflict(false)
    const coreConflict = error instanceof ApiClientError && error.status === 409
      && (error.code === 'AGENT_CORE_DRAFT_PENDING' || error.code === 'AGENT_CORE_STALE')
    setInstructionConflict(coreConflict)
    if (coreConflict && agent) void queryClient.invalidateQueries({ queryKey: agentKeys.documents(agent.id) })
    setMessage(coreConflict
      ? i18n.t(error.code === 'AGENT_CORE_DRAFT_PENDING' ? 'instructions.pendingSave' : 'instructions.changed',
        { ns: 'agentPage' })
      : formErrorMessage(error, i18n.t('errors.saveFailed', { ns: 'agentPage' })))
    if (reload.current) void queryClient.invalidateQueries({ queryKey: agentKeys.all })
  })
  const { flush, save, saveAfterRest } = autosave

  // A rejected autosave may leave local text in either field. Replace only
  // the resolved field and its saved baseline when the documents refresh.
  const previous = useRef(pendingFiles)
  useEffect(() => {
    const resolved = previous.current?.filter(file => !pendingFiles?.some(next => next.role === file.role))
    previous.current = pendingFiles
    for (const { role } of resolved ?? []) {
      const document = coreDocuments?.find(item => item.role === role)
      if (!document) continue
      const field = role === 'identity' ? 'systemPrompt' : 'speakingStyle'
      stored.current[field] = document.markdown
      dispatch({ type: 'restore_fields', fields: { [field]: document.markdown } })
      setProposed(fields => fields.filter(key => key !== field))
      if (!failedFields.current.includes(field)) continue
      failedFields.current = failedFields.current.filter(key => key !== field)
      if (!failedFields.current.length) {
        setInstructionConflict(false)
        setMessage(null)
      }
    }
  }, [coreDocuments, dispatch, pendingFiles])

  // The live assignment a refused write asked for: it is what the picker
  // shows now, and a revision other than the one sent means somebody else
  // changed it meanwhile.
  useEffect(() => {
    const pending = reload.current
    if (!pending || !funding) return
    reload.current = null
    version.current = funding.version
    binding.current = funding.currentLocalBindingId ?? null
    if (agent) {
      const live = fundingModelIdentity(agent, funding)
      stored.current = { ...stored.current, ...modelState(live) }
      dispatch({ fields: modelState(live), type: 'restore_fields' })
    }
    if (funding.version !== pending.sentVersion) setConflict(true)
  }, [agent, dispatch, funding])

  /** Sends a committed change, holding whatever part of it would leave the agent invalid. */
  const commit = (patch: AgentFieldPatch) => {
    if (!enabled) return
    const merged: AgentFieldPatch = { ...held.current, ...patch }
    const keep: AgentFieldPatch = {}
    if (merged.name !== undefined && !merged.name.trim()) {
      keep.name = merged.name
      delete merged.name
    }
    const provider = merged.model?.provider ?? latest.current.state.provider
    const effort = merged.effort ?? latest.current.state.effort
    if (provider === 'executor/chatgpt' && effort === 'none') {
      if (merged.model) keep.model = merged.model
      if (merged.effort) keep.effort = merged.effort
      delete merged.model
      delete merged.effort
    }
    held.current = keep
    setConflict(false)
    if (Object.keys(merged).length > 0) save(merged)
  }

  /** The fields as the form shows them now: what Apply sends, and Retry for a long text. */
  const valuesOf = (fields: readonly AgentField[]): AgentFieldPatch => {
    const { selectedModel: option, state: current } = latest.current
    const patch: Record<string, unknown> = {}
    for (const field of fields) {
      if (field !== 'model') patch[field] = current[field]
      else if (option) patch.model = option
    }
    return patch as AgentFieldPatch
  }

  /** Makes the refused choices again; a long text goes as it reads now. */
  const retry = () => {
    const fields = failedFields.current
    const choices = Object.fromEntries(fields.filter((field) => !KEPT_ON_REFUSAL.includes(field))
      .map((field) => [field, refused.current[field]])) as AgentFieldPatch
    dispatch({ fields: storedValues(choices), type: 'restore_fields' })
    commit({ ...choices, ...valuesOf(fields.filter((field) => KEPT_ON_REFUSAL.includes(field))) })
  }

  const unpropose = (field: AgentField) =>
    setProposed((current) => (current.includes(field) ? current.filter((item) => item !== field) : current))
  const propose = (field: AgentField | undefined) => {
    if (!field) return
    setProposed((current) => (current.includes(field) ? current : [...current, field]))
  }
  // Only what the assistant actually moved away from the stored agent is a proposal.
  const proposal = proposed.filter((field) => storedKeys(field).some((key) => state[key] !== stored.current[key]))

  /** The assistant's hands on the form: everything it writes waits for Apply. */
  const assistantActions: AgentDesignerActions = !enabled || modelOnly ? actions : {
    ...actions,
    applyToolCall: (name, args) => {
      propose(TOOL_FIELDS[name])
      actions.applyToolCall(name, args)
    },
    dispatch: (action) => {
      propose(ACTION_FIELDS[action.type])
      dispatch(action)
    },
  }

  /** A person's edits: drawn at once, saved when that kind of change is finished. */
  const edit = {
    commitName: () => commit({ name: latest.current.state.name }),
    commitRole: () => commit({ role: latest.current.state.role }),
    /** Leaving a typed field, or a preset pick: what is waiting goes now. */
    commitText: flush,
    /** Leaving the Instructions tab: what is waiting goes now and seals the version it was written into. */
    sealInstructions: () => {
      if (!enabled || !instructionsOpen.current) {
        flush()
        return
      }
      flush()
      save({ instructionsVersion: true })
    },
    contextStrategy: (contextStrategy: AgentContextStrategy) => {
      unpropose('contextStrategy')
      actions.setContextStrategy(contextStrategy)
      commit({ contextStrategy })
    },
    effort: (effort: AgentEffortValue) => {
      unpropose('effort')
      actions.setEffort(effort)
      commit({ effort })
    },
    /**
     * A new model. `thinking` rides with it when the new level does not offer
     * the agent's Thinking, so the agent is never saved with a choice its
     * level would refuse.
     */
    model: (option: ChosenModelOption, thinking?: AgentThinking) => {
      unpropose('model')
      actions.setModelSelection(option)
      if (thinking) actions.setThinking(thinking)
      commit({ model: option, ...(thinking ? { thinking } : {}) })
    },
    name: (name: string, afterRest = false) => {
      unpropose('name')
      actions.setName(name)
      // Native fields can leave the screen without a blur event. Clearing a
      // partial name also cancels the previous delayed value for this field.
      if (enabled && afterRest) saveAfterRest({ name: name.trim() ? name : undefined })
    },
    role: (role: string, afterRest = false) => {
      unpropose('role')
      actions.setRole(role)
      if (enabled && afterRest) saveAfterRest({ role })
    },
    speakingStyle: (speakingStyle: string) => {
      unpropose('speakingStyle')
      actions.setSpeakingStyle(speakingStyle)
      if (enabled) saveAfterRest({ speakingStyle })
    },
    thinking: (thinking: AgentThinking) => {
      unpropose('thinking')
      actions.setThinking(thinking)
      commit({ thinking })
    },
    systemPrompt: (systemPrompt: string) => {
      unpropose('systemPrompt')
      actions.setSystemPrompt(systemPrompt)
      if (enabled) saveAfterRest({ systemPrompt })
    },
    voiceName: (voiceName: string) => {
      unpropose('voiceName')
      actions.setVoiceName(voiceName)
      commit({ voiceName })
    },
  }

  return {
    assistantActions,
    edit,
    removeComputerModel: async () => {
      if (!agent || modelOnly || agent.visibility !== 'team' || !agent.localInferenceBindingId) return
      await updateAgent({ agentId: agent.id, localInferenceBindingId: null })
      const fields = modelState({ provider: 'local/ollama', model: '' })
      binding.current = null
      stored.current = { ...stored.current, ...fields }
      unpropose('model')
      dispatch({ fields, type: 'restore_fields' })
    },
    /** The assistant's unsaved changes, by field, and the two answers to them. */
    proposal: {
      apply: () => {
        setProposed([])
        commit(valuesOf(proposal))
      },
      discard: () => {
        setProposed([])
        dispatch({ fields: pick(stored.current, proposal.flatMap(storedKeys)), type: 'restore_fields' })
      },
      fields: proposal,
    },
    /** What the screen's one status line says. */
    status: {
      error: conflict ? i18n.t('autosave.conflict', { ns: 'common' }) : message,
      onRetry: conflict || instructionConflict ? undefined : retry,
      state: autosave.state === 'failed' && !message ? 'idle' as const : autosave.state,
    },
  }
}

export type AgentAutosave = ReturnType<typeof useAgentAutosave>
